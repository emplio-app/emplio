// Which saved tools a job uses. The first go of a job keeps its steps as tools, on the strong model when the job is a hard one
// (saved-tools.ts); every go after it runs on the cheap one, told which tools to call. Worked out again only when the job's
// brief really changes or one of its tools stops working. The tools belong to the business, not the job: this is a list of
// names, and one tool can be on many jobs' lists.
import type { Role } from "@emplio/shared";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { findTools, toolLines, toolsUsed } from "./agents";
import { db } from "./db";
import { jobTools, tasks } from "./db/schema";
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

const LEARN = `Do the job first, as asked. Then, before you mark it finished, keep each step that worked as a tool (emplio.tools.save), making the file or the sheet included, so the next go only calls them:
- One tool does one thing on one site or app, and is named for it (amazon.addToCart, then amazon.placeOrder), never the whole job in one. The step that pays, files, sends or deletes is a tool of its own.
- Its inputs are only the plain details that change (a link, a quantity, a date). Nothing of this client or this month is written in it.
- emplio.tools.search first: other jobs use the same tools. One that does it already is used as it is, or put right under its own name, never written a second time.
- A single app action needs no tool. Nothing worth keeping: keep nothing.`;

// Hard: worked on a site that needs signing in to or filing on, or its tools have broken before. The strong model costs about
// eight times the cheap one for a first go (Dec 26), and on simple jobs the cheap one's tools worked as well
// ponytail: by its words; have a model judge it if jobs land on the wrong side
const ON_SITE = /\bportals?\b|\bsign(ing)?[ -]?in\b|\blog(ging)?[ -]?in\b|\bon (a|the|their|its) (web)?site\b|https?:\/\/\S*\.gov\b/i;
export const isHard = (job: { name: string; brief: string; skills: string[] }, broken: string[] = []) =>
  broken.length > 0 || job.skills.some((s) => s.endsWith("-site")) || /^file\b/i.test(job.name) || ON_SITE.test(`${job.name}\n${job.brief}`);

// How this go of a job runs. first: its chat's opening message, when it's settled whether this go works the tools out
export async function goOf(w: Who, chatId: string, first: boolean): Promise<{ learning: boolean; hard: boolean; note: string | null }> {
  const job = await jobIn(w, chatId);
  if (!job) return { learning: false, hard: false, note: null };
  const row = await db.query.jobTools.findFirst({ where: rowOf(w, job.key) });
  const hard = isHard(job, row?.broken);
  // settled once a chat: changing the model partway reads the whole chat again at full price
  if (!first) return { learning: row?.learningIn === chatId, hard, note: null };
  const tools = row?.tools.length ? await toolLines(viewer(w), row.tools) : [];
  const known = !!row && row.learned !== null && sameWork(row.learned, job.brief) && (!row.tools.length || tools.length > 0);
  const list = tools.length ? ["This job's tools:", ...tools].join("\n") : "";
  if (!known) {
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
      return { learning: true, hard, note: [why, LEARN, ...(list ? ["", list] : [])].join("\n") };
    }
  }
  return { learning: false, hard, note: list ? `${list}\nCall them instead of writing those steps again, and keep no new tools on this go. One that fails: do that step another way and carry on.` : null };
}

// A reply in a job's chat has ended. parts: that reply's; all: the whole chat's
export async function goEnded(w: Who, chatId: string, parts: Part[], all: () => Promise<Part[]>) {
  const job = await jobIn(w, chatId);
  if (!job) return;
  const row = await db.query.jobTools.findFirst({ where: rowOf(w, job.key) });
  if (!row) return;
  if (row.learningIn === chatId) {
    const t = await db.query.tasks.findFirst({ where: eq(tasks.workConversationId, chatId), columns: { status: true } });
    if (t?.status !== "review" && t?.status !== "done") return;
    const used = await findTools(viewer(w), toolsUsed(await all()));
    // ponytail: the last ones used when there are too many; rank them if a job ever needs more
    await db.update(jobTools).set({ tools: used.map((u) => u.name).slice(-MOST), learned: job.brief, broken: [], learningIn: null, learningAt: null }).where(and(rowOf(w, job.key), eq(jobTools.learningIn, chatId)));
    return;
  }
  const broken = brokenIn(parts).filter((n) => row.tools.includes(n));
  if (broken.length) await db.update(jobTools).set({ learned: null, broken }).where(rowOf(w, job.key));
}
