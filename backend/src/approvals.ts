// The OK a risky app action needs (@emplio/shared isRisky: sends, deletes for good, money, sharing; gmail.send_email).
// Other writes (an upload, a new task) just run: asking for every one had people tapping Allow dozens of times a day.
// `emplio apps run` asks here first; the chat shows a card with Allow / Always allow / Deny and the command waits
// for the answer. Runs without asking: actions the provider marks read-only, ones this person said
// "Always allow" to, and, in chats, businesses that picked "Just do it" while Settings offered it. Runs nobody is watching
// (automations, the background agent) get only the first two, plus what their automation lists and an owner or admin
// allowed (automations.ts); anything else is refused.
// Each ask is a row (the approvals table): the card, their answer and how the action went. The screens read that;
// Emplio reads only what its command returned (chat.ts toModelOutput), so to it an allowed action just ran.
import { CARD_DONE_PREFIX, CARD_NO, CARD_OK, actionTitle, isRisky, type AllowedAction, type Approval } from "@emplio/shared";
import { generateId } from "ai";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { context } from "./auth";
import { db } from "./db";
import { approvals, users, workspaceMembers } from "./db/schema";
import { postMessage, replyFromNotification } from "./chat";
import { isFiling, isGrave } from "./pages";
import { connectCard, getAction, providerFor, runAction } from "./integrations";
import { type Changed, notify } from "./live";

// an OK card asked or answered: the chat's cards, and the jobs list, which shows a job waiting on one
const CARDS: Changed[] = ["approvals", "jobs"];
import type { Session } from "./sandbox";

// In a chat the command waits this long for the answer. In a job (tasks.ts work) it doesn't wait: the job does what else it
// can, ends, can't be called done, and carries on once they answer (tellJob). Either way the card stays up until it's
// answered, over restarts too (loadCards), and an answer after the command moved on is carried out here.
const WAIT_MS = 10 * 60_000;
// allowed and still to be done by the job: good for this long, then it asks again
const PASS_MS = 24 * 60 * 60_000;
// answered while others are still open: the job hears of them together, or after this long
const REST_MS = 2 * 60_000;
const REMIND_MS = 24 * 60 * 60_000;

// how every "it waits on a card" begins (sandbox.ts codeStep: the turn ends there)
export const NOT_YET = "NOT DONE YET: ";

type Waiting = { workspaceId: string; userId: string; conversationId: string; showIn: string | null; card: Approval; edited?: (note: string) => void; hear: (said: string) => void; decide: (d: NonNullable<Approval["decision"]>) => void };
const waiting = new Map<string, Waiting>();
type How = NonNullable<(typeof approvals.$inferSelect)["how"]>;
// run: missing after a restart
type Later = { workspaceId: string; userId: string; conversationId: string; showIn: string | null; card: Approval; how: How | null; run?: () => Promise<unknown> };
// ponytail: the open cards nobody waits on, one server's copy of the table (loadCards)
const later = new Map<string, Later>();
// being carried out right now: card id to its chat
const busy = new Map<string, string>();
// answered, and whoever asked not told yet: card id to its chat
const telling = new Map<string, string>();
// Once an answer that's on its way has reached the job: the cards still open then. Looked at in between, a job they just
// answered would seem to have stopped for nothing
// ponytail: looks every 100 ms, for 2 minutes at most (a slow page after their OK)
export async function settledCards(chatId: string) {
  for (const end = Date.now() + 2 * 60_000; [...telling.values()].includes(chatId) && Date.now() < end; ) await Bun.sleep(100);
  return openCardsIn(chatId);
}

// Allowed, but it can't be done from here (the page has closed, the server restarted): the job does it again, and it goes
// through without another card. The message is for the job: what to do
export class Again extends Error {}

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
  return !(s.allowedActions?.includes(action) || (await alwaysAllowed(s.workspaceId, s.user.id)).includes(action));
}

const setAllowed = (workspaceId: string, userId: string, value: ReturnType<typeof sql>) =>
  db
    .update(workspaceMembers)
    .set({ alwaysAllowed: value })
    .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)));

// An ask's answer or outcome, kept; their open apps look again.
const keep = (id: string, userId: string, set: Partial<Pick<typeof approvals.$inferInsert, "decision" | "result" | "passedAt" | "untold">>) =>
  db.update(approvals).set(set).where(eq(approvals.id, id)).then(() => notify(userId, CARDS));

// Whether a card in this chat is still waiting for their tap (the next-step card stays away then, chat.ts).
export const waitingIn = async (chatId: string) =>
  !!(await db.query.approvals.findFirst({
    where: and(eq(approvals.showIn, chatId), isNull(approvals.decision)),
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

// What may share a card with others and be allowed in one tap. Money, deleting, access and filings are read one at a time
const ALONE = /(^|[_.])(delete|destroy|purge|erase|wipe|empty|remove|pay|payment|payout|refund|charge|transfer|withdraw|order|buy|purchase|permission|permissions|acl|grant|revoke|mutation|execute|raw|sql|proxy|file|filing|submit)(s|es|ed|ing)?([_.]|$)/i;
export const mayShare = (a: Pick<Approval, "action" | "title" | "oneOff" | "box" | "job">) =>
  !a.oneOff && !a.box && !a.job && !/^(browser|http)\./.test(a.action) && !ALONE.test(a.action.slice(a.action.indexOf(".") + 1).replace(/([a-z0-9])([A-Z])/g, "$1_$2")) && !isGrave(a.title) && !isFiling(a.title);

const passes = (conversationId: string, action: string) =>
  and(eq(approvals.conversationId, conversationId), eq(sql`${approvals.card}->>'action'`, action), gt(approvals.passedAt, new Date(Date.now() - PASS_MS)));
// The same thing, allowed before and not done yet: goes through, once. Its card, which now hears how it went
async function usePass(conversationId: string, action: string, input: unknown) {
  const [row] = await db.update(approvals).set({ passedAt: null }).where(and(passes(conversationId, action), sql`${approvals.card}->'input' = ${JSON.stringify(input ?? null)}::jsonb`)).returning();
  return row?.card;
}
// What a page showed, a clock or a countdown in it aside
const facts = (lines: string[]) => new Set(lines.map((l) => l.replace(/\b\d{1,2}:\d{2}(:\d{2})?(\s?[ap]m)?\b/gi, "").replace(/\s+/g, " ").trim().toLowerCase()).filter(Boolean));
export function sameFacts(was: { page: string; facts: string[] }, now: { page: string; facts: string[] }) {
  const [a, b] = [facts(was.facts), facts(now.facts)];
  // a page with nothing to read around the button: at least the same page
  return a.size || b.size ? a.size === b.size && [...a].every((x) => b.has(x)) : was.page === now.page;
}
// A button on a site they allowed before the page closed: pressed now if the page says what it said then. "changed": it
// doesn't, so they're asked again
export async function usePress(conversationId: string, action: string, now: { button: string; page: string; facts: string[] }): Promise<"go" | "changed" | null> {
  const mine = and(eq(approvals.conversationId, conversationId), eq(sql`${approvals.card}->>'action'`, action), inArray(approvals.decision, ["once", "always"]), gt(approvals.createdAt, new Date(Date.now() - 7 * PASS_MS)));
  const pressed = (await db.select({ how: approvals.how }).from(approvals).where(mine)).some((r) => r.how?.press?.opens && r.how.press.button === now.button && sameFacts(r.how.press, now));
  if (pressed) return "go";
  const rows = (await db.select().from(approvals).where(passes(conversationId, action))).filter((r) => r.how?.press?.button === now.button);
  if (!rows.length) return null;
  const same = rows.find((r) => sameFacts(r.how!.press!, now));
  const [used] = await db.update(approvals).set({ passedAt: null }).where(and(inArray(approvals.id, same ? [same.id] : rows.map((r) => r.id)), isNotNull(approvals.passedAt))).returning({ id: approvals.id, userId: approvals.userId });
  if (!used) return null;
  if (same) await keep(used.id, used.userId, { result: { ok: true } });
  return same ? "go" : "changed";
}

// null: go ahead. A string: why not, for the agent. `account`: an app action's; `own`: an action that isn't an app's.
// wait false: the card goes up and the command moves on at once; an Allow later runs it then (as after a timeout).
// For asks that come after something was already done (an automation saved, then its runs allowed): a code-mode
// ask that waits is redone whole after the command (Deferred), and the redo would do that something twice.
// editable: the person can change the card's text fields (an email's body) before allowing; the changes are made to
// `input` itself, so the caller runs what they allowed, and it's handed a note saying what they changed, for Emplio.
// Only for callers that run that same object (sandbox.ts apps, mcp.ts); not saved tools, whose card shows other words.
export async function approve(s: Session, action: string, input: unknown, { account, own, wait: asked = true, editable, box, job, picture, press, readFile }: { account?: string; own?: Own; wait?: boolean; editable?: (note: string) => void; box?: Approval["box"]; job?: Approval["job"]; picture?: string; press?: How["press"]; readFile?: (path: string) => Promise<Uint8Array> } = {}): Promise<string | null> {
  // a job's run (tasks.ts work): nobody is there to tap now, so its card waits in the job's chat, and the job with it
  // a button or a code on a page, in a job: nothing goes on without it, so the job's turn ends with the card (chat.ts stopWhen)
  // and the answer starts the next, seconds or days later
  const stops = !!s.ownWork && action.startsWith("browser.");
  const wait = asked && !s.task && !stops;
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
  // they allowed it already, and it couldn't be done then
  if (!s.automation && !box) {
    const passed = await usePass(s.conversationId, action, input);
    if (passed) return s.notify?.({ ...passed, decision: "once" }), null;
  }
  // no such action, or the provider couldn't say: unknown is never taken for safe
  if (!detail) return `error: couldn't check what ${action} does, so it wasn't run and nothing changed. If the name is right (emplio apps actions <app>), try again in a moment.`;
  if (s.automation)
    return `error: ${action} is risky, and a run nobody is watching may only do what its automation lists under actions: and ${s.user.name} allowed (or what they've said "Always allow" to). Don't do it another way: say in your last message exactly what you'd do, and that it needs adding to the automation's actions and allowing in Automations.`;
  // asked live, while code-mode code runs (sandbox.ts liveRoutes): asked after the command instead, as without code mode
  if (s.live && wait) throw new Deferred();
  if (!s.notify) return `error: ${action} needs ${s.user.name}'s OK first, which can't be asked from here. Leave it to the main chat.`;

  const WAITS = (title: string) =>
    stops ? `${NOT_YET}${title} waits for ${s.user.name}, on a card. Nothing was pressed or typed. The job stops here by itself, and goes on from this step once they answer.` :
    `${NOT_YET}${title} waits for ${s.user.name}'s OK, on a card. Nothing was sent, pressed or changed. Now do everything else that doesn't depend on it; if more needs their OK, ask for that too, so they answer it all together. Then end your reply in a few words. The job stays open and carries on by itself once they answer: don't say it's done, don't ask for it again (no question about it, no task update: the card asks), and don't do it another way.`;
  // asked already in this job, word for word
  const open = (s.task || stops) && [...later.values()].find((l) => l.conversationId === s.conversationId && l.card.action === action && Bun.deepEquals(l.card.input, input));
  if (open) return WAITS(open.card.title);

  const app = own ? { name: own.appName, logo: own.logo } : await connectCard(action.split(".")[0]!).catch(() => null);
  const card: Approval = {
    id: crypto.randomUUID(),
    action,
    app: action.split(".")[0]!,
    appName: app?.name ?? action.split(".")[0]!,
    logo: app?.logo,
    title: detail.title ?? actionTitle(action),
    input,
    ...(asks && { oneOff: true }),
    ...(editable && { editable: true }),
    ...(box && { box }),
    ...(job && { job }),
    ...(picture && { picture }),
  };
  if (mayShare(card)) card.together = true;
  const how: How = { ...(!own && { app: true }), ...(account && { account }), ...(press && { press }) };
  const showIn = s.conversationId;
  await db.insert(approvals).values({ id: card.id, workspaceId: s.workspaceId, userId: s.user.id, conversationId: s.conversationId, showIn, card, how });
  notify(s.user.id, CARDS);
  s.notify(card);
  // asked in a task's chat: the task waits on the person until it's answered. A job still at work waits once it has nothing
  // else to do (tasks.ts run), so they're asked once
  if (!s.task) void import("./tasks").then((t) => t.cardAsked(showIn, card.title)).catch((error) => console.error("marking the task waiting failed", error));
  const keepLater = () => {
    const run = own?.run ?? (() =>
      runAction({ workspaceId: s.workspaceId, userId: s.user.id }, action, input, { conversationId: s.conversationId, account, readFile }).catch((error: Error) => {
        // the file it attaches is on a computer that has slept since: the job sends it, with its computer
        if (hasFile(input) && /^no file |only be attached/.test(error.message)) throw new Again("do it again now, the same.");
        throw error;
      }));
    later.set(card.id, { workspaceId: s.workspaceId, userId: s.user.id, conversationId: s.conversationId, showIn, card, how, run });
  };
  if (!wait) {
    keepLater();
    if (s.task || stops) return WAITS(card.title);
    return `Asked ${s.user.name} on a card to allow ${card.title}. If they tap Allow it's done then and you'll see it in this chat; the card stays up until they answer. Say in a few words that it's waiting for their OK; don't ask it again.`;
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
    return `error: no answer from ${s.user.name} yet, so ${action} wasn't run. Their card stays up: if they tap Allow it's done then and you'll see it in this chat. Say in a few words that it's waiting for their OK; don't ask it again.`;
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
  return [...waiting.values(), ...later.values()].filter(here).map((c) => ({ id: c.card.id, title: c.card.title, action: c.card.action, workspaceId: c.workspaceId, userId: c.userId }));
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
    // answered already, or gone: its card closes too
    await db.update(approvals).set({ decision: "timeout" }).where(and(eq(approvals.id, id), eq(approvals.userId, userId), isNull(approvals.decision)));
    notify(userId, CARDS);
    return false;
  }
  later.delete(id);
  busy.set(id, l.conversationId);
  telling.set(id, l.conversationId);
  const allowed = decision !== "deny";
  // what the job hears if the server stops before it's done
  await keep(id, userId, { decision, untold: { chat: `You allowed ${l.card.title}.`, again: allowed, job: allowed ? `${l.card.title}: they allowed it, and the server restarted as it was being done. Check whether it went through; only if it didn't, do it now.` : `${l.card.title}: ${CARD_NO}.` } });
  if (decision === "always" && !l.card.oneOff)
    await setAllowed(workspaceId, userId, sql`array_append(array_remove(${workspaceMembers.alwaysAllowed}, ${l.card.action}), ${l.card.action})`);
  // what came of it, for the chat the card came from (it had stopped waiting): it carries on with this
  let got = "";
  let again = "";
  const text =
    decision === "deny"
      ? `You said no to ${l.card.title}, so it wasn't done.`
      : await (l.run ?? savedRun(l))().then(
          (out) => {
            // a command of ours says what went wrong instead of throwing it
            const failed = typeof out === "string" && out.match(/^error: (.*)/)?.[1];
            if (failed) throw new Error(failed);
            return (got = clip(shown(out)) ?? ""), keep(id, userId, { result: { ok: true, output: clip(shown(out)) } });
          },
        ).then(() => `Done: ${l.card.title} (you allowed it).${note ? `\n\n${note}` : ""}`).catch(
          async (error: unknown) => {
            if (error instanceof Again) return (again = error.message), l.card.box?.old ? "Getting a new one now." : `You allowed ${l.card.title}. Doing it now.`;
            const why = error instanceof Error ? error.message : "something went wrong";
            await keep(id, userId, { result: { ok: false, text: why.slice(0, 300) } });
            return `You allowed ${l.card.title}, but it failed: ${why}.`;
          },
        );
  const name = await nameOf(userId);
  const what = `${l.card.title} (${l.card.action})`;
  const job = again
    ? l.card.box
      ? l.card.box.old
        ? `${what}: ${name} is here now. The page had closed, so nothing was typed: open it again and ask for a new code straight away.`
        : `${what}: ${name} answered, but ${again}`
      : `${what}: ${name} allowed it. It isn't done yet: ${again} It goes through without another card as long as it's exactly what they saw${l.how?.press ? "" : `: ${JSON.stringify(l.card.input)}`}.${note ? `\n${note}` : ""}`
    : decision === "deny"
      ? said
        ? `${what}: they didn't allow it as it is, so it wasn't done. What they said: "${said}". Do as they say: if it's to go out changed, run it again with the change.`
        : `${what}: ${CARD_NO}. Don't retry it unchanged or do it another way.`
      : text.startsWith("Done")
        ? `${what}: ${CARD_OK}.${got ? `\nIts result:\n${got}` : ""}${note ? `\n\n${note}` : ""}`
        : `${what}: ${text.replace(/^You allowed .*?, but it failed/, "they allowed it, but it failed")}`;
  await keep(id, userId, { ...(again && !l.card.box && { passedAt: new Date() }), untold: { job, chat: text, ...(again && { again: true }) } });
  busy.delete(id);
  // not awaited: a reply running in the chat now holds it (chat.ts holdChat), and the button shouldn't wait for that
  // a page waits with its job: told at once, whatever else is still open
  void tellJob(l.conversationId, workspaceId, userId, l.card.action.startsWith("browser.")).catch((error) => console.error("telling a job about its card failed", id, error)).finally(() => telling.delete(id));
  return text;
}

// In a chat they answered in time, and the page had closed all the same: pressed again, the same, it goes through
export const passPress = (conversationId: string, action: string, button: string) => db.update(approvals).set({ passedAt: new Date() }).where(lastPress(conversationId, action, button));
// It was pressed, and only opened something on the page: pressing it again on the way to the next button asks nothing
export const pressOpens = (conversationId: string, action: string, button: string) =>
  db.update(approvals).set({ how: sql`jsonb_set(${approvals.how}, '{press,opens}', 'true')` }).where(lastPress(conversationId, action, button));
const lastPress = (conversationId: string, action: string, button: string) =>
  eq(approvals.id, sql`(select id from approvals where conversation_id = ${conversationId} and card->>'action' = ${action} and how->'press'->>'button' = ${button} and decision in ('once', 'always') order by created_at desc limit 1)`);

// After a restart: an app's action is still known whole; anything else is done again by whoever asked
const hasFile = (v: unknown): boolean => !!v && typeof v === "object" && ((Object.keys(v).join() === "file") || Object.values(v).some(hasFile));
const savedRun = (l: Later) => async () => {
  if (l.how?.app && !hasFile(l.card.input)) return runAction({ workspaceId: l.workspaceId, userId: l.userId }, l.card.action, l.card.input, { conversationId: l.conversationId, account: l.how.account });
  throw new Again(l.card.box ? "the page it was for has closed. Open it again and ask for a new one." : l.how?.press ? OPEN_AGAIN(l.how.press.button) : "do it again now, the same.");
};
export const OPEN_AGAIN = (button: string) => `the page has closed or moved on. Go back to it and put it back just as it was first (the same things in the cart, the same words in the boxes), then press "${button}".`;

// What they answered, for whoever asked: a job carries on from it; in a chat it's said there. Others still open in that chat
// are waited for a little, so three answers are one message and the job starts once
const holding = new Map<string, ReturnType<typeof setTimeout>>();
async function tellJob(chatId: string, workspaceId: string, userId: string, now = false) {
  clearTimeout(holding.get(chatId));
  holding.delete(chatId);
  const doing = [...busy].filter(([, chat]) => chat === chatId).map(([id]) => id);
  if (!now && (doing.length || openCardsIn(chatId).length)) {
    holding.set(chatId, setTimeout(() => void tellJob(chatId, workspaceId, userId, true).catch((error) => console.error("telling a job about its cards failed", chatId, error)), REST_MS));
    return;
  }
  const mine = and(eq(approvals.conversationId, chatId), isNotNull(approvals.untold), ...(doing.length ? [notInArray(approvals.id, doing)] : []));
  const rows = await db.select({ id: approvals.id, untold: approvals.untold }).from(approvals).where(mine).orderBy(asc(approvals.createdAt));
  if (!rows.length) return;
  await db.update(approvals).set({ untold: null }).where(inArray(approvals.id, rows.map((r) => r.id)));
  const told = rows.map((r) => r.untold!);
  const words = `${CARD_DONE_PREFIX}${await nameOf(userId)} has now answered ${told.length > 1 ? "the Allow cards" : "the Allow card"} you stopped waiting on.\n${told.map((t) => t.job).join("\n\n")}\nCarry on from where you stopped, without redoing what's done, and report as usual.`;
  const tasks = await import("./tasks");
  if (await tasks.carryOn(chatId, workspaceId, words)) return void notify(userId, ["chats"]);
  // said here only when nothing carries on: a job's own next words say it. Still to be done: the chat's Emplio does it
  if (told.some((t) => t.again)) await replyFromNotification(userId, chatId, words, { error: (obj: unknown, msg: string) => console.error(msg, obj) });
  else await postMessage(chatId, { id: generateId(), role: "assistant", parts: [{ type: "text", text: told.map((t) => t.chat).join("\n\n") }] });
  notify(userId, ["chats"]);
}

// Its work is called off: nothing allowed for it is done later
export const dropPasses = (chatId: string) => db.update(approvals).set({ passedAt: null, untold: null }).where(eq(approvals.conversationId, chatId));

// A code's card whose page is gone: what it shows is too old by the time they come back, and typing it would be for nothing.
// It asks whether they're here instead, and a fresh one is got then (savedRun)
async function makeOld(l: Later) {
  if (!l.card.box || l.card.box.old) return;
  l.card.box = { label: l.card.box.label, old: true };
  delete l.run;
  await db.update(approvals).set({ card: l.card }).where(and(eq(approvals.id, l.card.id), isNull(approvals.decision)));
  notify(l.userId, CARDS);
}
// This chat's browser has closed (browser.ts)
export async function pageClosed(chatId: string) {
  // a chat still waiting on one stops: its card stays up as the others do
  for (const w of [...waiting.values()]) if (w.conversationId === chatId && w.card.box) w.decide("timeout");
  await Bun.sleep(0);
  for (const l of [...later.values()]) if (l.conversationId === chatId) await makeOld(l);
}

// The cards still open when the server last stopped
export async function loadCards() {
  for (const r of await db.select().from(approvals).where(isNull(approvals.decision))) if (!later.has(r.id) && !waiting.has(r.id)) later.set(r.id, { workspaceId: r.workspaceId, userId: r.userId, conversationId: r.conversationId, showIn: r.showIn, card: r.card, how: r.how });
  // the way into its page went with the server
  for (const l of later.values()) if (!l.run) await makeOld(l);
}
// And the answers nobody was told of
export async function tellLeft() {
  const untold = await db.selectDistinctOn([approvals.conversationId], { chat: approvals.conversationId, workspaceId: approvals.workspaceId, userId: approvals.userId }).from(approvals).where(isNotNull(approvals.untold));
  for (const u of untold) await tellJob(u.chat, u.workspaceId, u.userId).catch((error) => console.error("telling a job about its card failed", u.chat, error));
}

// Open for a day: they're reminded, once. may: whether it's a fair hour for them (tasks.ts chase, which runs this)
export async function remindCards(may: (userId: string) => Promise<boolean>, send: (workspaceId: string, userId: string, text: string) => Promise<unknown>) {
  const rows = await db.select().from(approvals).where(and(isNull(approvals.decision), isNull(approvals.remindedAt), lte(approvals.createdAt, new Date(Date.now() - REMIND_MS)))).orderBy(asc(approvals.createdAt));
  for (const who of new Set(rows.map((r) => `${r.workspaceId}/${r.userId}`))) {
    const [workspaceId, userId] = who.split("/") as [string, string];
    const mine = rows.filter((r) => r.workspaceId === workspaceId && r.userId === userId);
    if (!(await may(userId))) continue;
    await db.update(approvals).set({ remindedAt: new Date() }).where(inArray(approvals.id, mine.map((r) => r.id)));
    await send(workspaceId, userId, mine.length === 1 ? `Still waiting for your OK: ${mine[0]!.card.title}` : `${mine.length} things still wait for your OK.`).catch((error) => console.error("reminding about a card failed", userId, error));
  }
}

export async function approvalRoutes(app: FastifyInstance) {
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

  // several at once, from one card: the ones they left on it, and the ones they took off
  app.post<{ Body: { allow: string[]; deny?: string[] } }>(
    "/approvals",
    { schema: { body: { type: "object", required: ["allow"], properties: { allow: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" } }, deny: { type: "array", maxItems: 100, items: { type: "string", format: "uuid" } } } } } },
    async (req, reply) => {
      const ctx = await context(req, reply);
      if (!ctx) return;
      const { allow, deny = [] } = req.body;
      // only what may be allowed together, whatever the page sent
      const shared = allow.filter((id) => (waiting.get(id) ?? later.get(id))?.card.together);
      let done = 0;
      for (const id of deny) if (await decide(id, ctx.workspaceId, ctx.userId, "deny")) done++;
      for (const id of shared) if (await decide(id, ctx.workspaceId, ctx.userId, "once")) done++;
      if (!done) return reply.code(404).send({ error: "These have been answered already. Open the chat to see." });
      return { ok: true, done };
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
  // a saved tool allowed before Dec 28, 2026: tools ask nothing now
  const list = (await alwaysAllowed(workspaceId, userId)).filter((a) => !a.startsWith("tools."));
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
