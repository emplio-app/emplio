// The OK a risky app action needs (@emplio/shared isRisky: sends, deletes for good, money, sharing; gmail.send_email).
// Other writes (an upload, a new task) just run: asking for every one had people tapping Allow dozens of times a day.
// `emplio apps run` asks here first; the chat shows a card with Allow / Always allow / Deny and the command waits
// for the answer. Runs without asking: actions the provider marks read-only, ones this person said
// "Always allow" to, and, in chats, businesses whose Settings say "Just do it". Runs nobody is watching
// (automations, the background agent) get only the first two, plus what their automation lists and an owner or admin
// allowed (automations.ts); anything else is refused.
// Each ask is a row (the approvals table): the card, their answer and how the action went. The screens read that;
// Emplio reads only what its command returned (chat.ts toModelOutput), so to it an allowed action just ran.
import { CARD_DONE_PREFIX, actionTitle, isRisky, type AllowedAction, type Approval } from "@emplio/shared";
import { generateId } from "ai";
import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { context } from "./auth";
import { db } from "./db";
import { approvals, users, workspaceMembers } from "./db/schema";
import { postMessage } from "./chat";
import { cardAnswered, startedIn } from "./jobs";
import { connectCard, getAction, providerFor, runAction } from "./integrations";
import { type Changed, notify } from "./live";

// an OK card asked or answered: the chat's cards, and the jobs list, which shows a job waiting on one
const CARDS: Changed[] = ["approvals", "jobs"];
import type { Session } from "./sandbox";

// The command waits this long for the answer; the card stays answerable until VALID_MS, then it expires.
// An answer in between is carried out here and its result added to the chat (the agent has moved on).
const WAIT_MS = 10 * 60_000;
const VALID_MS = 24 * 60 * 60_000;

type Waiting = { workspaceId: string; userId: string; conversationId: string; showIn: string | null; card: Approval; edited?: (note: string) => void; hear: (said: string) => void; decide: (d: NonNullable<Approval["decision"]>) => void };
// ponytail: in memory, so a server restart drops pending asks (their rows are closed at the next start, approvalRoutes);
// fine for one server
const waiting = new Map<string, Waiting>();
type Later = { workspaceId: string; userId: string; conversationId: string; showIn: string | null; card: Approval; run: () => Promise<unknown> };
// ponytail: in memory too; after a restart a late answer gets "expired"
const later = new Map<string, Later>();


// ponytail: an action's details cached per process; read-only-ness doesn't change between runs
// Only real answers are kept: a provider having a bad moment comes back as null, and the next look should ask again.
const details = new Map<string, ReturnType<typeof getAction>>();
export const detailOf = (action: string, who: { workspaceId: string }) => {
  // by provider: the same action name can be Composio's for one business and ours for another (KEEP_ON_COMPOSIO)
  const key = `${providerFor(action.split(".")[0]!, who).name}:${action}`;
  const forget = () => (details.delete(key), null);
  if (!details.has(key)) details.set(key, getAction(action, who).then((d) => d ?? forget()).catch(forget));
  return details.get(key)!;
};

export async function alwaysAllowed(workspaceId: string, userId: string) {
  const row = await db.query.workspaceMembers.findFirst({
    where: and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
    columns: { alwaysAllowed: true },
  });
  return row?.alwaysAllowed ?? [];
}

// Whether an action that changes something would need asking, without asking (a git push held up by a command's time limit)
export async function mustAsk(s: Session, action: string) {
  if (s.settings.approvals === "auto" && !s.automation) return false;
  if (s.listedActions && action.startsWith("tools.") && !s.listedActions.includes(action)) return false;
  return !(s.allowedActions?.includes(action) || (await alwaysAllowed(s.workspaceId, s.user.id)).includes(action));
}

const setAllowed = (workspaceId: string, userId: string, value: ReturnType<typeof sql>) =>
  db
    .update(workspaceMembers)
    .set({ alwaysAllowed: value })
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));

// An ask's answer or outcome, kept; their open apps look again.
const keep = (id: string, userId: string, set: { decision?: NonNullable<Approval["decision"]>; result?: NonNullable<Approval["result"]> }) =>
  db.update(approvals).set(set).where(eq(approvals.id, id)).then(() => notify(userId, CARDS));

// Whether a card in this chat is still waiting for their tap (the next-step card stays away then, chat.ts).
export const waitingIn = async (chatId: string) =>
  !!(await db.query.approvals.findFirst({
    where: and(eq(approvals.showIn, chatId), isNull(approvals.decision), gt(approvals.createdAt, new Date(Date.now() - VALID_MS))),
    columns: { id: true },
  }));

// How the commands that asked went, for the cards they allowed: one such action per command, so the command's
// outcome is the action's.
export async function outcome(cards: Approval[], userId: string, result: { exitCode?: number; output?: unknown }) {
  const allowed = cards.filter((c) => c.decision === "once" || c.decision === "always");
  if (!allowed.length) return;
  const text = shown(result.output) ?? "";
  const failed = (result.exitCode ?? 0) !== 0 || text.startsWith("error:");
  const output = clip(text);
  for (const c of allowed)
    await keep(c.id, userId, { result: { ok: !failed, ...(failed && { text: text.replace(/^error:\s*/, "").split("\n")[0]!.slice(0, 300) }), ...(output && { output }) } });
}

// What an action gave back, for the card's Output: as text, cut to OUTPUT_MAX so a huge listing doesn't sit in every row
const OUTPUT_MAX = 4000;
const shown = (v: unknown) => (v == null ? undefined : (typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? String(v)).trim());
const clip = (text = "") => (text.length > OUTPUT_MAX ? `${text.slice(0, OUTPUT_MAX)}\n… ${text.length - OUTPUT_MAX} more characters not kept` : text) || undefined;

// What an action that isn't an app's is (an MCP tool), and how to do it if it's allowed after the command moved on.
// alwaysAsk: asked every time, whatever "Just do it" or "Always allow" say (installing a skill from outside)
type Own = { title: string; readOnly: boolean; appName: string; logo?: string; alwaysAsk?: boolean; run: () => Promise<unknown> };

// An action that needs asking, met while code-mode code runs: not asked then (the computer would wait on the person),
// but after the command, the usual way.
export class Deferred extends Error {}

export const TEST_NOT_DONE = (action: string, input: unknown) =>
  `[Test run: ${action} wasn't done; it's risky, and in a test only said. It would have run with: ${JSON.stringify(input)?.slice(0, 2000)}. Carry on as if it went through, and say this step in your last message.]`;

// null: go ahead. A string: why not, for the agent. `account`: an app action's; `own`: an action that isn't an app's.
// wait false: the card goes up and the command moves on at once; an Allow later runs it then (as after a timeout).
// For asks that come after something was already done (an automation saved, then its runs allowed): a code-mode
// ask that waits is redone whole after the command (Deferred), and the redo would do that something twice.
// editable: the person can change the card's text fields (an email's body) before allowing; the changes are made to
// `input` itself, so the caller runs what they allowed, and it's handed a note saying what they changed, for Emplio.
// Only for callers that run that same object (sandbox.ts apps, mcp.ts); not saved tools, whose card shows other words.
export async function approve(s: Session, action: string, input: unknown, { account, own, wait: asked = true, editable, box, job, picture }: { account?: string; own?: Own; wait?: boolean; editable?: (note: string) => void; box?: Approval["box"]; job?: Approval["job"]; picture?: string } = {}): Promise<string | null> {
  // a task's run (tasks.ts work): nobody is there to tap now, so its card waits in the task's chat and the run moves on
  const wait = asked && !s.task;
  // "Just do it" counts only where someone is watching; background runs change things only when "Always allow"ed
  const asks = !!own?.alwaysAsk;
  if (s.settings.approvals === "auto" && !s.automation && !asks) return null;
  const detail = own ?? (await detailOf(action, s));
  if (detail?.readOnly) return null;
  // an app's write that isn't risky (an upload, a new folder) runs, watched or not; Emplio's own asks are always asked
  if (!own && detail && !isRisky(action, detail)) return null;
  // an automation's test run: what it would do, not done, whatever is allowed (#391)
  if (s.testRun) return TEST_NOT_DONE(action, input);
  if (!asks && (await alwaysAllowed(s.workspaceId, s.user.id)).includes(action)) return null;
  // what the automation behind this run lists and was allowed
  if (!asks && s.allowedActions?.includes(action)) return null;
  // a saved tool made after the automation was set up, so never on its list to allow: part of the automation, so it runs
  if (!asks && s.listedActions && action.startsWith("tools.") && !s.listedActions.includes(action)) return null;
  // no such action, or the provider couldn't say: unknown is never taken for safe
  if (!detail) return `error: couldn't check what ${action} does, so it wasn't run and nothing changed. If the name is right (emplio apps actions <app>), try again in a moment.`;
  if (s.automation)
    return `error: ${action} is risky, and a run nobody is watching may only do what its automation lists under actions: and ${s.user.name} allowed (or what they've said "Always allow" to). Don't do it another way: say in your last message exactly what you'd do, and that it needs adding to the automation's actions and allowing in Automations.`;
  // asked live, while code-mode code runs (sandbox.ts liveRoutes): asked after the command instead, as without code mode
  if (s.live && wait) throw new Deferred();
  if (!s.notify) return `error: ${action} needs ${s.user.name}'s OK first, which can't be asked from here. Leave it to the main chat.`;

  const app = own ? { name: own.appName, logo: own.logo } : await connectCard(action.split(".")[0]!).catch(() => null);
  const card: Approval = {
    id: crypto.randomUUID(),
    action,
    app: action.split(".")[0]!,
    appName: app?.name ?? action.split(".")[0]!,
    logo: app?.logo,
    title: detail.title ?? actionTitle(action),
    input,
    expiresAt: new Date(Date.now() + VALID_MS).toISOString(),
    ...(asks && { oneOff: true }),
    ...(editable && { editable: true }),
    ...(box && { box }),
    ...(job && { job }),
    ...(picture && { picture }),
  };
  const showIn = await startedIn(s.conversationId);
  await db.insert(approvals).values({ id: card.id, workspaceId: s.workspaceId, userId: s.user.id, conversationId: s.conversationId, showIn, card });
  notify(s.user.id, CARDS);
  s.notify(card);
  // asked in a task's chat (by Emplio or an agent it handed to): the task waits on the person until it's answered
  void import("./tasks").then((t) => t.cardAsked(showIn, card.title)).catch((error) => console.error("marking the task waiting failed", error));
  const keepLater = () => {
    const run = own?.run ?? (() => runAction({ workspaceId: s.workspaceId, userId: s.user.id }, action, input, { conversationId: s.conversationId, account }));
    later.set(card.id, { workspaceId: s.workspaceId, userId: s.user.id, conversationId: s.conversationId, showIn, card, run });
    setTimeout(() => later.get(card.id) && (later.delete(card.id), void keep(card.id, s.user.id, { decision: "timeout" }).catch(() => {})), wait ? VALID_MS - WAIT_MS : VALID_MS);
  };
  if (!wait) {
    keepLater();
    return `Asked ${s.user.name} on a card to allow ${card.title}. If they tap Allow it's done then and you'll see it in this chat; the card stays up for ${VALID_MS / 3_600_000} hours. Say in a few words that it's waiting for their OK; don't ask it again.`;
  }
  let said = "";
  const decision = await new Promise<NonNullable<Approval["decision"]>>((resolve) => {
    const done = (d: NonNullable<Approval["decision"]>) => {
      clearTimeout(timer);
      waiting.delete(card.id);
      resolve(d);
    };
    const timer = setTimeout(() => done("timeout"), WAIT_MS);
    // Stop pressed: counts as no
    s.signal?.addEventListener("abort", () => done("deny"), { once: true });
    waiting.set(card.id, { workspaceId: s.workspaceId, userId: s.user.id, conversationId: s.conversationId, showIn, card, edited: editable, hear: (t) => (said = t), decide: done });
  });
  if (decision === "timeout") {
    keepLater();
    return `error: no answer from ${s.user.name} yet, so ${action} wasn't run. Their card stays up for ${VALID_MS / 3_600_000} hours: if they tap Allow it's done then and you'll see it in this chat; after that it expires. Say in a few words that it's waiting for their OK; don't ask it again.`;
  }
  s.notify({ ...card, decision });
  await keep(card.id, s.user.id, { decision });
  if (decision === "always" && !asks)
    await setAllowed(s.workspaceId, s.user.id, sql`array_append(array_remove(${workspaceMembers.alwaysAllowed}, ${action}), ${action})`);
  if (decision === "once" || decision === "always") return null;
  if (decision === "skipped")
    return `error: ${s.user.name} sent a message instead of answering the card, so ${card.title} (${action}) wasn't done and the card is gone. Their message comes next: go by it. A typed yes can't OK it: if they want it done, run it again (changed as they asked) and say in a few words to tap Allow on the new card.`;
  if (decision === "deny" && said) return `error: ${s.user.name} didn't allow ${card.title} (${action}) as it is; nothing was done. What they said: "${said}". Do as they say: if it's to go out changed, run it again with the change, which asks them on a new card.`;
  return decision === "deny"
    ? `error: ${s.user.name} said no to ${card.title} (${action}); nothing was done. They pressed no on purpose: something in it (the wording, who it goes to, the account, the timing) isn't what they want. Don't retry it unchanged or do it another way; politely ask what to change, and read their earlier messages for what they asked for.`
    : `error: ${action} wasn't run.`;
}

// The cards waiting for an answer in this chat (asked there, or by an agent and shown there), oldest first: a voice
// call denies them out loud, never allows them (voice.ts spokenAnswer)
export function openCardsIn(conversationId: string) {
  const here = (c: { conversationId: string; showIn: string | null }) => c.conversationId === conversationId || c.showIn === conversationId;
  return [...waiting.values(), ...later.values()].filter(here).map((c) => ({ id: c.card.id, title: c.card.title, workspaceId: c.workspaceId, userId: c.userId }));
}

// The person wrote a message instead of tapping: their open cards in that chat (asked there, or by an agent and shown there) are skipped (not done, no buttons),
// and a command waiting on one goes on, so the reply can end and their message go in. The skipped cards' ids, and
// whether a command was waiting.
export function moveOn(conversationId: string | null) {
  const ids: string[] = [];
  let waited = false;
  const here = (c: { conversationId: string; showIn: string | null }) => c.conversationId === conversationId || (!!conversationId && c.showIn === conversationId);
  for (const [id, w] of waiting) if (here(w)) ids.push(id), (waited = true), w.decide("skipped");
  for (const [id, l] of later)
    if (here(l)) ids.push(id), later.delete(id), void keep(id, l.userId, { decision: "skipped" }).catch(() => {});
  return { ids, waited };
}

// The person's answer to an ask, from whichever channel showed it: true when the waiting command takes it, how it
// went when the command had stopped waiting (done here), false if it expired or isn't theirs.
// The person's edits to an editable card, made to its input (the object the action runs with) and kept
// on the card. Anything in it can change, nested values and lists too. A note for Emplio with
// what they changed, so it doesn't go by its own draft; empty when nothing did.
const nameOf = async (userId: string) => (await db.query.users.findFirst({ where: eq(users.id, userId), columns: { name: true } }))?.name || "They";

// "items.0.quantity: 3" for each value that differs, "cc.1: removed" for one taken out
function differences(was: unknown, now: unknown, path: string, out: string[]) {
  if (JSON.stringify(was) === JSON.stringify(now)) return;
  if (was && now && typeof was === "object" && typeof now === "object" && Array.isArray(was) === Array.isArray(now)) {
    for (const k of new Set([...Object.keys(was), ...Object.keys(now)]))
      differences((was as Record<string, unknown>)[k], (now as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out);
    return;
  }
  const said = now === undefined ? "removed" : typeof now === "string" ? now : JSON.stringify(now);
  out.push(`${path}: ${said.length > 2000 ? `${said.slice(0, 2000)}…` : said}`);
}

async function applyEdits(card: Approval, next: unknown, name: string) {
  const input = card.input;
  // the whole input as they left it; changed in place, as the waiting action holds this same object
  if (!input || typeof input !== "object" || Array.isArray(input) || !next || typeof next !== "object" || Array.isArray(next)) return "";
  // what they typed in its box goes only to the page: not kept, not told
  if (card.box) return void Object.assign(input, { code: String((next as { code?: unknown }).code ?? "").slice(0, 100) }), "";
  const changed: string[] = [];
  differences(input, next, "", changed);
  if (!changed.length) return "";
  for (const k of Object.keys(input)) delete (input as Record<string, unknown>)[k];
  Object.assign(input, next);
  await db.update(approvals).set({ card }).where(eq(approvals.id, card.id));
  return `${name} edited the card before allowing it, so ${card.title} was done with their version, not your draft. What they changed:\n${changed.join("\n")}`;
}

export async function decide(id: string, workspaceId: string, userId: string, decision: NonNullable<Approval["decision"]>, changes?: Record<string, unknown>, said = ""): Promise<boolean | string> {
  // "Always allow" also OKs the other open cards for the same action, as a new ask of it wouldn't show a card
  const card = (waiting.get(id) ?? later.get(id))?.card;
  const same =
    decision === "always" && card && !card.oneOff
      ? [...waiting, ...later].filter(([k, c]) => k !== id && c.workspaceId === workspaceId && c.userId === userId && c.card.action === card.action && !c.card.oneOff).map(([k]) => k)
      : [];
  const done = await decideOne(id, workspaceId, userId, decision, changes, said);
  for (const k of same) void decideOne(k, workspaceId, userId, "once").catch(() => {});
  return done;
}

async function decideOne(id: string, workspaceId: string, userId: string, decision: NonNullable<Approval["decision"]>, changes?: Record<string, unknown>, said = ""): Promise<boolean | string> {
  const w = waiting.get(id);
  const mine = (c?: { workspaceId: string; userId: string }) => c?.workspaceId === workspaceId && c.userId === userId;
  const card = mine(w) ? w!.card : mine(later.get(id)) ? later.get(id)!.card : undefined;
  const note = (card?.editable || card?.box) && changes && decision !== "deny" ? await applyEdits(card, changes, await nameOf(userId)) : "";
  if (w && w.workspaceId === workspaceId && w.userId === userId) {
    if (note) w.edited?.(note);
    if (said) w.hear(said);
    w.decide(decision);
    void import("./tasks").then((t) => t.cardAnswered(w.showIn ?? w.conversationId)).catch(() => {});
    return true;
  }
  const l = later.get(id);
  if (!l || l.workspaceId !== workspaceId || l.userId !== userId) {
    // nothing can carry it out any more (it ran out, or the server restarted): its card closes too
    await db.update(approvals).set({ decision: "timeout" }).where(and(eq(approvals.id, id), eq(approvals.userId, userId), isNull(approvals.decision)));
    notify(userId, CARDS);
    return false;
  }
  later.delete(id);
  await keep(id, userId, { decision });
  if (decision === "always" && !l.card.oneOff)
    await setAllowed(workspaceId, userId, sql`array_append(array_remove(${workspaceMembers.alwaysAllowed}, ${l.card.action}), ${l.card.action})`);
  // what came of it, for the agent the card came from (it had stopped waiting): it carries on with this
  let got = "";
  const text =
    decision === "deny"
      ? `You said no to ${l.card.title}, so it wasn't done.`
      : await l.run().then(
          (out) => ((got = clip(shown(out)) ?? ""), keep(id, userId, { result: { ok: true, output: clip(shown(out)) } })).then(() => `Done: ${l.card.title} (you allowed it).${note ? `\n\n${note}` : ""}`),
          async (error: unknown) => {
            const why = error instanceof Error ? error.message : "something went wrong";
            await keep(id, userId, { result: { ok: false, text: why.slice(0, 300) } });
            return `You allowed ${l.card.title}, but it failed: ${why}.`;
          },
        );
  const name = await nameOf(userId);
  const told = `${name} has now answered the Allow card for ${l.card.title} (${l.card.action}) that you stopped waiting on: ${
    decision === "deny" ? (said ? `they didn't allow it as it is, so it wasn't done. What they said: "${said}". Do as they say: if it's to go out changed, run it again with the change.` : "they said no, so it wasn't done. Don't retry it unchanged or do it another way.") : text.startsWith("Done") ? `they allowed it and it was done.${got ? `\nIts result:\n${got}` : ""}${note ? `\n\n${note}` : ""}` : text.replace(/^You allowed/, "they allowed")
  }\nCarry on from where you stopped, without redoing what's done, and report as usual.`;
  // in the chat, so the AI employee knows how it went; an agent's chat: the agent carries on, and its report goes up as usual
  // not awaited: a reply running in the chat now holds it (chat.ts holdChat), and the button shouldn't wait for that
  // a task's chat whose run had ended: the task carries on there from this
  void cardAnswered(l.conversationId, told)
    .then(async (job) => {
      const tasks = await import("./tasks");
      if (job) await tasks.cardAnswered(l.showIn ?? l.conversationId);
      // said here only when nothing carries on: a task's own next words say it
      else if (!(await tasks.carryOn(l.conversationId, workspaceId, CARD_DONE_PREFIX + told))) await postMessage(l.conversationId, { id: generateId(), role: "assistant", parts: [{ type: "text", text }] });
    })
    .then(() => notify(userId, ["chats"]))
    .catch(() => {});
  return text;
}

export async function approvalRoutes(app: FastifyInstance) {
  // asks from before this start can't be answered any more: the commands that waited on them are gone
  await db.update(approvals).set({ decision: "timeout" }).where(isNull(approvals.decision));

  // a chat's cards, oldest first: the ones waiting show above the chat box, and each card in a reply takes its
  // answer and outcome from here
  app.get<{ Params: { id: string } }>("/conversations/:id/approvals", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    const rows = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.workspaceId, ctx.workspaceId), eq(approvals.userId, ctx.userId), or(eq(approvals.showIn, req.params.id), eq(approvals.conversationId, req.params.id))))
      .orderBy(desc(approvals.createdAt))
      .limit(300);
    return rows.reverse().map((r): Approval => ({ ...r.card, ...(r.decision && { decision: r.decision }), ...(r.result && { result: r.result }) }));
  });

  // the person answering a card in their chat, or on Home. said: with a no, what to change, in their words
  app.post<{ Params: { id: string }; Body: { decision: string; input?: Record<string, unknown>; said?: string } }>(
    "/approvals/:id",
    { schema: { body: { type: "object", required: ["decision"], properties: { decision: { enum: ["once", "always", "deny"] }, input: { type: "object" }, said: { type: "string", maxLength: 4000 } } } } },
    async (req, reply) => {
      const ctx = await context(req, reply);
      if (!ctx) return;
      const done = await decide(req.params.id, ctx.workspaceId, ctx.userId, req.body.decision as "once" | "always" | "deny", req.body.input, req.body.said?.trim());
      if (!done) return reply.code(404).send({ error: "This request has expired. Ask again in the chat." });
      return { ok: true, ...(typeof done === "string" && { result: done }) };
    },
  );

  // the person's "Always allow" list, for Settings
  app.get("/approvals/always", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    return alwaysAllowedNamed(ctx.workspaceId, ctx.userId);
  });

  app.delete<{ Params: { action: string } }>("/approvals/always/:action", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    await setAllowed(ctx.workspaceId, ctx.userId, sql`array_remove(${workspaceMembers.alwaysAllowed}, ${req.params.action})`);
    return alwaysAllowedNamed(ctx.workspaceId, ctx.userId);
  });
}

// The "Always allow" list as Settings shows it: each action named as its card was (the last "always" answer's), or,
// when that card is gone (its chat deleted), from the code name and the app's catalog name
export async function alwaysAllowedNamed(workspaceId: string, userId: string): Promise<AllowedAction[]> {
  const list = await alwaysAllowed(workspaceId, userId);
  if (!list.length) return [];
  const actionOf = sql<string>`${approvals.card}->>'action'`;
  const rows = await db
    .selectDistinctOn([actionOf], { card: approvals.card })
    .from(approvals)
    .where(and(eq(approvals.workspaceId, workspaceId), eq(approvals.userId, userId), eq(approvals.decision, "always"), inArray(actionOf, list)))
    .orderBy(actionOf, desc(approvals.createdAt));
  const cards = new Map(rows.map(({ card }) => [card.action, card]));
  // the app part of the code name: "github" in github.send_email, "posthog" in an MCP server's mcp.posthog.exec
  const appOf = (action: string) => action.slice(0, action.lastIndexOf(".")).replace(/^mcp\./, "");
  const missing = [...new Set(list.filter((a) => !cards.has(a)).map(appOf))];
  const names = new Map(await Promise.all(missing.map(async (app) => [app, (await connectCard(app).catch(() => null))?.name ?? app] as const)));
  return list.map((action) => {
    const card = cards.get(action);
    // a site's buttons: one yes was for all like it there
    if (card && action.startsWith("browser.press_on_")) return { action, title: "Press send and submit buttons", appName: card.appName };
    if (card) return { action, title: card.title === action ? actionTitle(action) : card.title, appName: card.appName };
    return { action, title: actionTitle(action), appName: names.get(appOf(action))! };
  });
}
