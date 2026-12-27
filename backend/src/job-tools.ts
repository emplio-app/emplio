// Which saved tools a job uses. The first go of a job runs on Sonnet and keeps its steps as tools
// (saved-tools.ts); every go after it runs on the cheap model, told which tools to call. Sonnet works them out again only when the
// job's brief really changes or one of its tools stops working, and takes over a go the cheap one couldn't finish. The tools belong to the business, not the job: this is a list of
// names, and one tool can be on many jobs' lists.
import { TAKEN_OVER_PREFIX, type Role } from "@emplio/shared";
import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import { findTools, toolLines, toolsUsed } from "./toolset";
import { db } from "./db";
import { automationRuns, automations, jobTools, tasks } from "./db/schema";
import { jobIn } from "./saved-jobs";
import { openTaskIn } from "./tasks";

type Who = { workspaceId: string; userId: string; role: Role };
type Part = { input?: { code?: string }; output?: unknown };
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

// A word put right isn't a change to how the job is done; whoever runs it reads the new words anyway
export function sameWork(a: string, b: string) {
  const words = (t: string) => [...t.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map((m) => m[0]);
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
const WAITS = /runs by itself once|answer comes below|the browser waits|taken over the browser/;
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

const LEARN = `Do the job first, as asked. Then, before you mark it finished or end, keep each step that worked as a tool (emplio.tools.save), making the file or the sheet included, so the next go only calls them:
- One tool does one thing on one site or app, and is named for it (amazon.addToCart, then amazon.placeOrder), never the whole job in one. The step that pays, files, sends or deletes is a tool of its own.
- Its inputs are only the plain details that change (a link, a quantity, a date). Nothing of this client or this month is written in it.
- emplio.tools.search first: other jobs use the same tools. One that does it already is used as it is, or put right under its own name, never written a second time.
- A single app action needs no tool. Nothing worth keeping: keep nothing.`;

// how a later go says it's stuck: its task is still "doing" when it ends (tasks.ts run)
const STUCK = "A step that won't work any way you try, and that they couldn't settle either: leave the task as it is and end, saying which step. It's picked up from there.";

const isRun = async (chatId: string) => !!(await db.query.automationRuns.findFirst({ where: eq(automationRuns.conversationId, chatId), columns: { id: true } }));

// How this go of a job runs. first: its chat's opening message, when it's settled whether this go works the tools out.
// able: false on the free models, which never make tools
export async function goOf(w: Who, chatId: string, first: boolean, able = true): Promise<{ learning: boolean; note: string | null }> {
  const job = await workIn(w, chatId);
  if (!job) return { learning: false, note: null };
  const row = await db.query.jobTools.findFirst({ where: rowOf(w, job.key) });
  // settled once a chat: changing the model partway reads the whole chat again at full price
  if (!first) return { learning: able && row?.learningIn === chatId, note: null };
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
      return { learning: true, note: [why, LEARN, ...(list ? ["", list] : [])].join("\n") };
    }
  }
  const call = list ? `${list}\nCall them instead of writing those steps again. One that fails: do that step another way and carry on.` : "";
  // an automation's run has nobody taking over from it: it ends saying what didn't work
  return { learning: false, note: [call, able && (await openTaskIn(chatId)) && !(await isRun(chatId)) ? STUCK : ""].filter(Boolean).join("\n") || null };
}

// A go on the cheap model ended with its task still open: Sonnet carries on in the same chat, once, and puts the tools right.
// What it's told, or null when there's nothing to take over (it was Sonnet's go already, or it isn't a saved job's)
export async function takeOver(w: Who, chatId: string, all: () => Promise<Part[]>): Promise<string | null> {
  const job = await workIn(w, chatId);
  if (!job) return null;
  const row = await db.query.jobTools.findFirst({ where: rowOf(w, job.key) });
  if (row?.learningIn === chatId) return null;
  const broken = brokenIn(await all());
  // ponytail: taken from another client's chat still working the tools out, whose own then aren't listed; the next go finds them by searching
  const claim = { learningIn: chatId, learningAt: new Date(), learned: null, broken };
  await db.insert(jobTools).values({ workspaceId: w.workspaceId, job: job.key, ...claim }).onConflictDoUpdate({ target: [jobTools.workspaceId, jobTools.job], set: claim });
  return [
    `${TAKEN_OVER_PREFIX}This job isn't finished: the last go got stuck. Read above what was done and carry on from where it stopped, another way if that one didn't work. What was already sent, filed, paid or saved is done: look at where it landed, and never do it twice. Then update the task as its first message says. Don't mention any of this to them.`,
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
    const failing = brokenIn(said);
    const used = await findTools(viewer(w), toolsUsed(said).filter((n) => !failing.includes(n)));
    // ponytail: the last ones used when there are too many; rank them if a job ever needs more
    await db.update(jobTools).set({ tools: used.map((u) => u.name).slice(-MOST), learned: job.brief, broken: [], learningIn: null, learningAt: null }).where(and(rowOf(w, job.key), eq(jobTools.learningIn, chatId)));
    return;
  }
  const broken = brokenIn(parts).filter((n) => row.tools.includes(n));
  if (broken.length) await db.update(jobTools).set({ learned: null, broken }).where(rowOf(w, job.key));
}
