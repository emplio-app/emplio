// Which saved tools a job uses. The first go of a job keeps its steps as tools (saved-tools.ts); every go after it is told which
// to call. All on the cheap model: Sonnet only takes over a go that got stuck or can't show its result (unproven), and puts a
// tool right that stopped working. The tools belong to the business, not the job: this is a list of
// names, and one tool can be on many jobs' lists.
import { TAKEN_OVER_PREFIX, type Role } from "@emplio/shared";
import { and, eq, isNotNull, isNull, like, lt, or, sql } from "drizzle-orm";
import { cloud, type Proof } from "./cloud";
import { findTools, toolLines, toolsUsed } from "./toolset";
import { db } from "./db";
import { automationRuns, automations, jobTools, messages, tasks } from "./db/schema";
import { jobIn, splitLearned } from "./saved-jobs";
import { openTaskIn } from "./tasks";

type Who = { workspaceId: string; userId: string; role: Role };
type Part = { input?: { code?: string }; output?: unknown; state?: string };
type Go = { learning: boolean; strong: boolean; note: string | null };
// a list longer than this is no help to the run reading it
const MOST = 12;
// a first go left hanging this long lets the next one work the tools out
const CLAIM_MS = 24 * 60 * 60_000;

const viewer = (w: Who) => ({ workspaceId: w.workspaceId, userId: w.userId, admin: w.role !== "member" });
const rowOf = (w: Who, job: string) => and(eq(jobTools.workspaceId, w.workspaceId), eq(jobTools.job, job));

// The work this chat is a go of, and what it's kept under: a saved job, or an automation, the same work each time it runs
// (in a chat of its own, or as a task it made)
async function workIn(w: Who, chatId: string): Promise<{ key: string; brief: string } | null> {
  const job = await jobIn(w, chatId);
  if (job) return job;
  const made = await db.query.tasks.findFirst({ where: and(eq(tasks.workConversationId, chatId), eq(tasks.workspaceId, w.workspaceId), isNotNull(tasks.repeatKey)), columns: { repeatKey: true } });
  const [a] = made
    ? await db.select({ id: automations.id, brief: automations.prompt }).from(automations).where(and(eq(automations.workspaceId, w.workspaceId), eq(automations.name, made.repeatKey!.split("/")[0]!)))
    : await db
        .select({ id: automations.id, brief: automations.prompt })
        .from(automationRuns)
        .innerJoin(automations, eq(automations.id, automationRuns.automationId))
        .where(and(eq(automationRuns.conversationId, chatId), eq(automationRuns.workspaceId, w.workspaceId), eq(automationRuns.test, false)));
  return a ? { key: `automation:${a.id}`, brief: a.brief } : null;
}

// A word put right, or a line learned on the way, isn't a change to how the job is done; whoever runs it reads the new words anyway
export function sameWork(a: string, b: string) {
  const words = (t: string) => [...splitLearned(t)[0].toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]);
  const left: string[] = words(b);
  let gone = 0;
  for (const w of words(a)) {
    const at = left.indexOf(w);
    if (at < 0) gone++;
    else left.splice(at, 1);
  }
  return gone <= 1 && left.length <= 1;
}

// The tools that stopped with an error in this work and didn't come right after it (code-room.js says which). One that only
// waits on the person hasn't failed
const STOPPED = /emplio\.tools\.([a-z][a-z0-9_]*\.[A-Za-z]\w*) stopped: (.*)/g;
const WAITS = /person is asked first|on a card to allow|Their card stays up|is asked for it once|runs by itself once|answer comes below|the browser waits|taken over the browser/;
export function brokenIn(parts: Part[]) {
  const broken = new Set<string>();
  for (const p of parts) {
    const o = p.output as { output?: unknown; exitCode?: unknown } | undefined;
    const said = typeof o?.output === "string" ? o.output : "";
    const failed = [...said.matchAll(STOPPED)].filter((m) => !WAITS.test(m[2]!)).map((m) => m[1]!);
    if (o?.exitCode === 0) for (const n of toolsUsed([p])) if (!failed.includes(n)) broken.delete(n);
    for (const n of failed) broken.add(n);
  }
  return [...broken];
}

// This reply ended on something that failed: a tool of its own, or its last step
export function endedFailing(parts: Part[]) {
  const last = parts.filter((p) => p.output !== undefined || p.state === "output-error").at(-1);
  return brokenIn(parts).length > 0 || last?.state === "output-error" || !!(last?.output as { exitCode?: number } | undefined)?.exitCode;
}

const LEARN = `Do the job first, as asked. Then, before you mark it finished or end, keep each step that worked as a tool (emplio.tools.save), making the file or the sheet included, so the next go only calls them:
- One tool does one thing on one site or app, and is named for it (amazon.addToCart, then amazon.placeOrder), never the whole job in one. The step that pays, files, sends or deletes is a tool of its own.
- Its inputs are only the plain details that change (a link, a quantity, a date). Nothing of this client or this month is written in it.
- emplio.tools.search first: other jobs use the same tools. One that does it already is used as it is, or put right under its own name, never written a second time.
- A single app action needs no tool. Nothing worth keeping: keep nothing.`;

// how a later go says it's stuck: its task is still "doing" when it ends (tasks.ts run)
const STUCK = "A step that won't work any way you try, and that they couldn't settle either: leave the task as it is and end, saying which step. It's picked up from there.";

const TAKEN_OVER = `${TAKEN_OVER_PREFIX}This job isn't finished: `;
// Sonnet has taken this chat's go over: the message that told it to is there
const isTaken = async (chatId: string) => !!(await db.query.messages.findFirst({ where: and(eq(messages.conversationId, chatId), eq(messages.role, "user"), like(sql`${messages.parts}::text`, `%${TAKEN_OVER}%`)), columns: { id: true } }));

// A job said to be finished whose result isn't there: what's missing, or null. Only ready-made jobs say what that is (cloud.ts Proof)
export async function unproven(w: Who, chatId: string, all: () => Promise<Part[]>): Promise<string | null> {
  const t = await db.query.tasks.findFirst({ where: eq(tasks.workConversationId, chatId), columns: { status: true } });
  if (t?.status !== "review" && t?.status !== "done") return null;
  const proof = await proofOf(w, chatId);
  return proof ? lacking(proof, await all()) : null;
}
// What this job should make is here already: whatever they ask next, it isn't unfinished
export async function proven(w: Who, chatId: string, all: () => Promise<Part[]>) {
  const proof = await proofOf(w, chatId);
  return !!proof && !lacking(proof, await all());
}
// A return that's in, its receipt here: there's nothing to change, so it's only told
export async function filed(w: Who, chatId: string, all: () => Promise<Part[]>) {
  const job = await readyOf(w, chatId);
  return !!job?.filing && !!job.proof && !lacking(job.proof, await all());
}
const proofOf = async (w: Who, chatId: string) => (await readyOf(w, chatId))?.proof;
async function readyOf(w: Who, chatId: string) {
  const job = await jobIn(w, chatId);
  return job && Object.values(cloud.jobPacks).flat().find((p) => p && `ready:${p.key}` === job.key);
}
export function lacking(proof: Proof, parts: Part[]) {
  const outs = parts.map((p) => p.output as { output?: unknown; saved?: { filename: string }[] } | undefined);
  const file = outs.some((o) => o?.saved?.some((f) => proof.files.some((e) => f.filename.toLowerCase().endsWith(e))));
  const seen = !proof.seen || outs.some((o) => typeof o?.output === "string" && new RegExp(proof.seen!).test(o.output));
  return file && seen ? null : proof.what;
}

const isRun = async (chatId: string) => !!(await db.query.automationRuns.findFirst({ where: eq(automationRuns.conversationId, chatId), columns: { id: true } }));

// How this go of a job runs. first: its chat's opening message, when it's settled whether this go works the tools out.
// able: false on the free models, which never make tools. strong: Sonnet does it
export async function goOf(w: Who, chatId: string, first: boolean, able = true): Promise<Go> {
  const job = await workIn(w, chatId);
  if (!job) return { learning: false, strong: false, note: null };
  const row = await db.query.jobTools.findFirst({ where: rowOf(w, job.key) });
  // settled once a chat: changing the model partway reads the whole chat again at full price
  if (!first) {
    const learning = able && row?.learningIn === chatId;
    return { learning, strong: learning && (await isTaken(chatId)), note: null };
  }
  const tools = row?.tools.length ? await toolLines(viewer(w), row.tools) : [];
  const known = !!row && row.learned !== null && sameWork(row.learned, job.brief) && (!row.tools.length || tools.length > 0);
  const list = tools.length ? ["This job's tools:", ...tools].join("\n") : "";
  if (able && !known) {
    // several clients at once: one of them works it out, unless that one was stopped or left
    const free = row?.learningIn && row.learningIn !== chatId && !(await openTaskIn(row.learningIn)) ? eq(jobTools.learningIn, row.learningIn) : undefined;
    const claim = { learningIn: chatId, learningAt: new Date() };
    const [mine] = await db
      .insert(jobTools)
      .values({ workspaceId: w.workspaceId, job: job.key, ...claim })
      .onConflictDoUpdate({
        target: [jobTools.workspaceId, jobTools.job],
        set: claim,
        setWhere: or(isNull(jobTools.learningIn), eq(jobTools.learningIn, chatId), lt(jobTools.learningAt, new Date(Date.now() - CLAIM_MS)), free),
      })
      .returning();
    if (mine) {
      const why = row?.broken.length ? `Last time ${row.broken.join(", ")} stopped working: put that right.` : tools.length ? "What this job says has changed since its tools were made: put right the ones it touches." : "This is the first go of this job.";
      // a broken tool is put right by the cheap model too: Sonnet comes only to a go that got stuck (takeOver)
      return { learning: true, strong: false, note: [why, LEARN, ...((await openTaskIn(chatId)) && !(await isRun(chatId)) ? [STUCK] : []), ...(list ? ["", list] : [])].join("\n") };
    }
  }
  const call = list ? `${list}\nCall them instead of writing those steps again. One that fails: do that step another way and carry on.` : "";
  // an automation's run has nobody taking over from it: it ends saying what didn't work
  return { learning: false, strong: false, note: [call, able && (await openTaskIn(chatId)) && !(await isRun(chatId)) ? STUCK : ""].filter(Boolean).join("\n") || null };
}

// A go on the cheap model ended with its task still open, or finished with its result `missing`: Sonnet carries on in the same
// chat, once, and puts the tools right. What it's told, or null when there's nothing to take over (Sonnet already did, or
// it isn't a saved job's)
export async function takeOver(w: Who, chatId: string, all: () => Promise<Part[]>, missing: string | null = null): Promise<string | null> {
  const job = await workIn(w, chatId);
  if (!job) return null;
  if (await isTaken(chatId)) return null;
  const said = await all();
  // its result is there already (filed, then asked something more in its chat): not stuck
  const proof = missing ? null : await proofOf(w, chatId);
  if (proof && !lacking(proof, said)) return null;
  const broken = brokenIn(said);
  // ponytail: taken from another client's chat still working the tools out, whose own then aren't listed; the next go finds them by searching
  const claim = { learningIn: chatId, learningAt: new Date(), learned: null, broken };
  await db.insert(jobTools).values({ workspaceId: w.workspaceId, job: job.key, ...claim }).onConflictDoUpdate({ target: [jobTools.workspaceId, jobTools.job], set: claim });
  return [
    `${TAKEN_OVER}${missing ? `it was called done, but there's no ${missing}. Look first whether it was done after all: then only get what's missing. If there was truly nothing to do, say why and finish.` : "the last go got stuck."} Read above what was done and carry on from where it stopped, another way if that one didn't work. What was already sent, filed, paid or saved is done: look at where it landed, and never do it twice. Then update the task as its first message says. Don't mention any of this to them.`,
    ...(broken.length ? [`${broken.join(", ")} stopped working: put that right.`] : []),
    LEARN,
  ].join("\n");
}

// A reply in a job's chat has ended. parts: that reply's; all: the whole chat's. done: an automation's run says itself that
// its work got done (automations.ts fire); any other's task says so
export async function goEnded(w: Who, chatId: string, parts: Part[], all: () => Promise<Part[]>, done = false) {
  const job = await workIn(w, chatId);
  if (!job) return;
  const row = await db.query.jobTools.findFirst({ where: rowOf(w, job.key) });
  if (!row) return;
  if (row.learningIn === chatId) {
    const t = await db.query.tasks.findFirst({ where: eq(tasks.workConversationId, chatId), columns: { status: true } });
    if (!done && t?.status !== "review" && t?.status !== "done") return;
    const said = await all();
    if (await unproven(w, chatId, async () => said)) return;
    const failing = brokenIn(said);
    const used = await findTools(viewer(w), toolsUsed(said).filter((n) => !failing.includes(n)));
    // ponytail: the last ones used when there are too many; rank them if a job ever needs more
    await db.update(jobTools).set({ tools: used.map((u) => u.name).slice(-MOST), learned: job.brief, broken: [], learningIn: null, learningAt: null }).where(and(rowOf(w, job.key), eq(jobTools.learningIn, chatId)));
    return;
  }
  const broken = brokenIn(parts).filter((n) => row.tools.includes(n));
  if (broken.length) await db.update(jobTools).set({ learned: null, broken }).where(rowOf(w, job.key));
}
