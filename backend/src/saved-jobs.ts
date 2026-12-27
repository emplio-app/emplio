// Jobs: kinds of work to start again with a tap (Home). Ready-made ones for the kind of business (cloud.ts jobPacks), and
// ones saved from work done before (saved_jobs). Starting one makes a task of Emplio's for each client (tasks.ts), so a go of
// it has its own chat, its Allow cards and its questions like any task. The app and `emplio jobs` share these functions.
import { JOB_ASK, JOB_FILES, JOB_FILLED, JOB_NOTE, type JobInput, type JobStart, type Role, type SavedJob } from "@emplio/shared";
import { and, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { record } from "./activity";
import { context } from "./auth";
import { heldBack } from "./channels";
import { findClient, listClients } from "./clients";
import { cloud, type ReadyMade } from "./cloud";
import { db } from "./db";
import { automations, jobTools, savedJobs, tasks, workspaces } from "./db/schema";
import { isOwnFile } from "./files";
import { count, parseArgs } from "./records";
import { isOwnWork, makeTask } from "./tasks";
import { timezoneOf } from "./time";

type Who = { workspaceId: string; userId: string; role: Role };
type Row = typeof savedJobs.$inferSelect;
export class JobError extends Error {}
const READY = "ready:";
const isAdmin = (w: Pick<Who, "role">) => w.role !== "member";
const today = async (userId: string) => new Date().toLocaleDateString("en-CA", { timeZone: await timezoneOf(userId) });

// The month a job is for now and its due date: the next one that hasn't passed, or this month's for a filing
export function timing(job: Pick<ReadyMade, "monthly" | "day" | "days" | "months" | "filing">, day: string): { period: string | null; dueOn: string | null } {
  if (!job.monthly) return { period: null, dueOn: null };
  if (!job.day) return { period: day.slice(0, 7), dueOn: null };
  let [y, m] = day.split("-").map(Number) as [number, number];
  for (;;) {
    const dueOn = `${y}-${String(m).padStart(2, "0")}-${String(job.days?.[m] ?? job.day).padStart(2, "0")}`;
    if ((dueOn >= day || job.filing) && (!job.months || job.months.includes(m))) return { period: dueOn.slice(0, 7), dueOn };
    if (++m > 12) (m = 1), y++;
  }
}
// {month} and the like: the month before the period
export function forMonth(text: string, period: string | null) {
  if (!period) return text;
  const before = new Date(`${period}-01T00:00Z`);
  before.setUTCMonth(before.getUTCMonth() - 1);
  const year = before.getUTCFullYear();
  // a financial year from April
  // ponytail: India's; take the start month from the business when packs for other countries come
  const m = (before.getUTCMonth() + 9) % 12;
  const start = m < 9 ? year : year - 1;
  const words: Record<string, string> = {
    month: before.toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" }),
    year: String(year),
    quarter: ["Quarter 1 (Apr - Jun)", "Quarter 2 (Jul - Sep)", "Quarter 3 (Oct - Dec)", "Quarter 4 (Jan - Mar)"][Math.floor(m / 3)]!,
    fy: `${start}-${String(start + 1).slice(2)}`,
  };
  return text.replace(/\{(\w+)\}/g, (all, w: string) => words[w] ?? all);
}

// what a person can fill in: tidy, and never a password (logins.ts keeps those) or a code
export function tidyInputs(raw: JobInput[]): JobInput[] {
  const seen = new Set<string>();
  return raw.flatMap((i) => {
    const label = i.label.replace(/\s+/g, " ").trim().slice(0, 60);
    const options = i.kind === "choice" || i.kind === "several" ? [...new Set(i.options.map((o) => o.trim().slice(0, 60)).filter(Boolean))].slice(0, 12) : [];
    if (!label || /\b(password|passcode|pin|otp|cvv|card number)\b/i.test(label) || seen.has(label.toLowerCase())) return [];
    seen.add(label.toLowerCase());
    // a choice of nothing is a plain box
    return [{ label, kind: (i.kind === "choice" || i.kind === "several") && options.length < 2 ? ("text" as const) : i.kind, options: options.length < 2 ? [] : options, each: !!i.each }];
  }).slice(0, 8);
}

async function packFor(workspaceId: string) {
  const w = await db.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId), columns: { kind: true } });
  return cloud.jobPacks[w?.kind ?? "other"] ?? cloud.jobPacks.other ?? [];
}
const seen = (w: Who) => and(eq(savedJobs.workspaceId, w.workspaceId), or(eq(savedJobs.shared, true), eq(savedJobs.userId, w.userId)));

// A job with the words still to be filled in for its month, and that month
type Found = { job: SavedJob; period: string | null };
const fromPack = (p: ReadyMade, day: string, w: Who): Found => {
  const t = timing(p, day);
  return {
    period: t.period,
    job: { key: READY + p.key, name: p.name, hint: p.hint, group: p.group, brief: p.brief, forClient: true, inputs: p.inputs ?? [], skills: p.skills ?? [], readyMade: true, private: false, dueOn: t.dueOn, mine: isAdmin(w) },
  };
};
const fromRow = (r: Row, w: Who, pack: ReadyMade | undefined, day: string): Found => {
  const t = pack ? timing(pack, day) : { period: day.slice(0, 7), dueOn: null };
  return {
    period: t.period,
    job: { key: r.readyMade ? READY + r.readyMade : r.id, name: r.name, hint: r.hint, group: r.group, brief: r.brief, forClient: r.forClient, inputs: r.inputs, skills: r.skills, readyMade: !!r.readyMade, private: !r.shared, dueOn: t.dueOn, mine: isAdmin(w) || r.userId === w.userId },
  };
};
async function all(w: Who): Promise<Found[]> {
  const [rows, pack, day] = await Promise.all([db.select().from(savedJobs).where(seen(w)).orderBy(savedJobs.createdAt), packFor(w.workspaceId), today(w.userId)]);
  const own = new Map(rows.flatMap((r) => (r.readyMade ? [[r.readyMade, r] as const] : [])));
  return [
    // theirs first, the newest on top
    ...rows.filter((r) => !r.readyMade && !r.removed).reverse().map((r) => fromRow(r, w, undefined, day)),
    ...pack.flatMap((p) => {
      const r = own.get(p.key);
      return r?.removed ? [] : [r ? fromRow(r, w, p, day) : fromPack(p, day, w)];
    }),
  ];
}
const shown = ({ job, period }: Found): SavedJob => ({
  ...job,
  name: forMonth(job.name, period),
  hint: forMonth(job.hint, period),
  brief: forMonth(job.brief, period),
  inputs: job.inputs.map((i) => ({ ...i, label: forMonth(i.label, period) })),
});
export const listJobs = async (w: Who) => (await all(w)).map(shown);

// the kinds of work there are, with each message to Emplio, so one that fits is started and not made up again
export const JOBS_HEADING = "Saved jobs (one fits what they ask: `emplio jobs start \"<name>\"`, never loose tasks or a new automation for work one already does):";
const LISTED = 40;
const forChat = async (w: Who) => {
  // homeOnly: a job for any piece of work asks what to do; in a chat they've just said it, so it's done and not started as one
  const homeOnly = new Set((await packFor(w.workspaceId)).flatMap((p) => (p.homeOnly ? [READY + p.key] : [])));
  return (await listJobs(w)).filter((j) => !homeOnly.has(j.key));
};
const named = (jobs: SavedJob[]) => jobs.map((j) => j.name + (j.hint ? ` (${j.hint})` : "")).join("; ");
// the first of them, their own before the ready-made ones; the same with every message, so it's sent once a chat
export const jobsNote = async (w: Who) => {
  const list = await forChat(w);
  return list.length ? [JOBS_HEADING, named(list.slice(0, LISTED)) + (list.length > LISTED ? "; more: emplio jobs list" : "")].join("\n") : "";
};
// Of the ones past that list, those that read like this message, closest first
// ponytail: by shared words; by meaning, if a job said in other words keeps being missed
export const jobsNear = async (w: Who, said: string) => {
  const words = workWords(said);
  if (!words.size) return "";
  const near = (await forChat(w))
    .slice(LISTED)
    .map((j) => ({ j, n: [...workWords(`${j.name} ${j.hint}`)].filter((x) => words.has(x)).length }))
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n)
    .slice(0, 8);
  return near.length ? `More saved jobs, close to this message (start one if it fits): ${named(near.map((x) => x.j))}` : "";
};

// by its key, the start of its id, or its name
async function find(w: Who, q: string): Promise<Found> {
  const list = await all(w);
  // its name, with or without the hint it was listed with
  const s = q.trim().toLowerCase().replace(/\s*\([^()]*\)$/, "");
  const names = (f: Found) => [f.job.name, shown(f).name].map((n) => n.toLowerCase());
  const exact = list.filter((f) => f.job.key === s || names(f).includes(s));
  const hits = exact.length ? exact : list.filter((f) => (s.length >= 6 && f.job.key.startsWith(s)) || names(f).some((n) => n.includes(s)));
  if (hits.length === 1) return hits[0]!;
  throw new JobError(hits.length ? `"${q}" could be ${hits.map((h) => h.job.name).join(", ")}; say which` : `no job "${q}" (emplio jobs list)`);
}

export const jobKey = async (w: Who, q: string) => (await find(w, q)).job.key;

// The job this chat is a go of, its month still to be filled in
export async function jobIn(w: Who, chatId: string): Promise<SavedJob | null> {
  const t = await db.query.tasks.findFirst({ where: and(eq(tasks.workConversationId, chatId), eq(tasks.workspaceId, w.workspaceId), isNotNull(tasks.job)), columns: { job: true } });
  return t ? ((await all(w)).find((f) => f.job.key === t.job)?.job ?? null) : null;
}

// Words that say what the work is: not small ones, not what any job says, not a month or a number, not a client's name
const COMMON = new Set("make made create give send check find with from that this them their each every client clients please file files list using into about work today excel word document spreadsheet january february march april june july august september october november december".split(" "));
export function workWords(text: string, names: string[] = []) {
  const skip = new Set(names.flatMap((n) => n.toLowerCase().match(/\p{L}+/gu) ?? []));
  // report, reports, reporting: the same word
  return new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !COMMON.has(w) && !skip.has(w)).map((w) => w.slice(0, 6)));
}
// Theirs that are done and read like this one, closest first; whether it's really the same work is the job's own call (keepNote)
// ponytail: by shared words over their last 300; by meaning, if same work in other words keeps being missed
export function alike<T extends { title: string }>(title: string, past: T[], names: string[] = []): T[] {
  const mine = workWords(title, names);
  const share = (t: T) => {
    const its = workWords(t.title, names);
    return [...its].filter((w) => mine.has(w)).length / Math.max(1, Math.min(mine.size, its.size));
  };
  return past.map((t) => ({ t, s: share(t) })).filter((x) => x.s >= 0.3).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.t);
}

// Asked as a job closes, once: is it one to keep? Whoever just did it knows the steps, and what past ones were like is
// looked up here, not left to its memory. Null: it's a go of a saved job or an automation already, or it isn't done
export const KEEP = "Will this work come again?";
export async function keepNote(w: Who, chatId: string): Promise<string | null> {
  const t = await db.query.tasks.findFirst({ where: and(eq(tasks.workConversationId, chatId), eq(tasks.workspaceId, w.workspaceId), isNull(tasks.assigneeId)) });
  if (!t || t.job || t.repeatKey || (t.status !== "done" && t.status !== "review")) return null;
  const past = await db
    .select({ title: tasks.title, doneAt: tasks.doneAt })
    .from(tasks)
    .where(and(eq(tasks.workspaceId, w.workspaceId), eq(tasks.requesterId, w.userId), ne(tasks.id, t.id), isNull(tasks.assigneeId), isNotNull(tasks.workConversationId), isNull(tasks.job), isNull(tasks.repeatKey), inArray(tasks.status, ["done", "review"])))
    .orderBy(desc(tasks.createdAt))
    .limit(300);
  const close = alike(t.title, past, (await listClients(w)).map((c) => c.name));
  return [
    `${KEEP} Decide it yourself, don't ask them. They rarely say so: judge by the kind of work. Yes when a business does it every month, quarter or year, or for each client, person or supplier (a sales summary, a filing, a welcome checklist, a payment reminder), and the same steps would do it with other details; yes too when it's been done before (below). Yes: keep it as a saved job now, before your answer.`,
    ...(close.length ? ["Done for them before, and see if it's the same kind of work:", ...close.map((c) => `- ${c.title}${c.doneAt ? ` (${c.doneAt.toISOString().slice(0, 10)})` : ""}`)] : []),
    "To keep it: `emplio jobs add \"<general name>\" --brief \"<the steps that worked, in order, and what a complete result has>\" --fill \"<what changes each time>\"`, for any client and month: no name, amount or date of this one. For the business itself, not a client: `--own yes`.",
    "No, for something tied to one occasion or one person, a question, a test or a lookup, or when a saved job does it already: keep nothing. Either way, say nothing about this in your answer.",
  ].join("\n");
}

// What Emplio reads when one starts: the job, what was filled in, and what it should do with what it learns
export function briefFor(job: Pick<SavedJob, "key" | "brief">, start: Pick<JobStart, "answers" | "note" | "files">, period: string | null) {
  const answers = (start.answers ?? []).filter((a) => a.value.trim());
  return [
    forMonth(job.brief, period),
    ...(answers.length ? ["", JOB_FILLED, ...answers.map((a) => `- ${a.label}: ${a.value.trim()}`)] : []),
    ...(start.files?.length ? ["", `${JOB_FILES}${start.files.map((f) => f.filename).join(", ")}`] : []),
    ...(start.note?.trim() ? ["", `${JOB_NOTE}${start.note.trim()}`] : []),
    "",
    `${JOB_ASK} in one go, then do it to the end. It's a saved job: something they correct that holds every time goes into it (\`emplio jobs update ${job.key} --brief "<all of it, with the change>"\`), never what was only for this client or this time.`,
  ].join("\n");
}

// One task of Emplio's for each client given (none: the business's own work). repeatKey: never a second for the same one
export async function startJob(w: Who, q: string, start: JobStart, o: { conversationId?: string; repeatKey?: (slug: string) => string | undefined } = {}) {
  const { job, period } = await find(w, q);
  const paused = await heldBack(w.workspaceId);
  if (paused) throw new JobError(paused);
  if (start.files?.some((f) => !isOwnFile(f.url, w.workspaceId))) throw new JobError("that file isn't one of this business's");
  const clients = [];
  for (const c of new Set(start.clients ?? [])) {
    const found = await findClient(w, c);
    if (typeof found === "string") throw new JobError(found);
    clients.push(found);
  }
  // for the business itself: said as what was filled in, so it isn't asked which client
  const own = start.own && (await db.query.workspaces.findFirst({ where: eq(workspaces.id, w.workspaceId), columns: { name: true } }));
  const made = [];
  for (const c of clients.length ? [...(own ? [null] : []), ...clients] : [null]) {
    const row = await makeTask({
      workspaceId: w.workspaceId,
      title: forMonth(job.name, period).slice(0, 300),
      notes: briefFor(job, own && !c ? { ...start, answers: [{ label: "Client", value: `${own.name} (our own firm)` }, ...(start.answers ?? [])] } : start, period),
      requesterId: w.userId,
      clientId: c?.id ?? null,
      conversationId: o.conversationId ?? null,
      job: job.key,
      files: start.files?.length ? start.files : null,
      private: job.private,
      repeatKey: o.repeatKey?.(c?.slug ?? "-"),
    });
    if (row) made.push(row);
  }
  if (made.length) record({ workspaceId: w.workspaceId, userId: w.userId, conversationId: o.conversationId, kind: "task", summary: `Started the job "${forMonth(job.name, period)}"${clients.length ? ` for ${clients.map((c) => c.name).join(", ")}` : ""}` });
  return made;
}

export type JobChange = Partial<Pick<SavedJob, "name" | "hint" | "group" | "brief" | "forClient" | "inputs" | "skills" | "private">>;
const clean = (c: JobChange) => ({
  ...(c.name !== undefined && { name: c.name.replace(/\s+/g, " ").trim().slice(0, 60) }),
  ...(c.hint !== undefined && { hint: c.hint.replace(/\s+/g, " ").trim().slice(0, 80) }),
  ...(c.group !== undefined && { group: c.group?.trim().slice(0, 40) || null }),
  ...(c.brief !== undefined && { brief: c.brief.trim().slice(0, 8000) }),
  ...(c.forClient !== undefined && { forClient: c.forClient }),
  ...(c.inputs !== undefined && { inputs: tidyInputs(c.inputs) }),
  ...(c.skills !== undefined && { skills: [...new Set(c.skills.map((s) => s.trim()).filter(Boolean))].slice(0, 6) }),
});

// A new one. An owner's or admin's is the whole team's unless kept private; anyone else's is only theirs: started by an owner, it
// would run with the owner's access on someone else's words
export async function addJob(w: Who, c: JobChange) {
  const v = clean(c);
  if (!v.name) throw new JobError("a job needs a name");
  if (!v.brief) throw new JobError("a job needs its brief: what to do, in plain words");
  // everyone may read it, so no client's name stays in it
  const names = (await listClients(w)).map((x) => x.name).filter((n) => n.length > 3);
  const without = (t: string) => names.reduce((s, n) => s.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu"), "the client"), t);
  const text = c.forClient === false ? { name: v.name, brief: v.brief } : { name: without(v.name), brief: without(v.brief) };
  const same = (await all(w)).find((f) => f.job.name.toLowerCase() === text.name.toLowerCase());
  if (same) throw new JobError(`there's a job "${same.job.name}" already: start it, or change it with emplio jobs update ${same.job.key}`);
  const [row] = await db.insert(savedJobs).values({ ...v, ...text, workspaceId: w.workspaceId, userId: w.userId, shared: isAdmin(w) && !c.private }).returning();
  record({ workspaceId: w.workspaceId, userId: w.userId, kind: "task", summary: `Saved the job "${row!.name}"` });
  return shown(fromRow(row!, w, undefined, await today(w.userId)));
}

const mayChange = (job: SavedJob) => {
  if (!job.mine) throw new JobError(`"${job.name}" is the whole team's: the owner or an admin changes it`);
};
const where = (w: Who, key: string) => and(eq(savedJobs.workspaceId, w.workspaceId), key.startsWith(READY) ? eq(savedJobs.readyMade, key.slice(READY.length)) : eq(savedJobs.id, key));

export async function updateJob(w: Who, q: string, c: JobChange) {
  const { job } = await find(w, q);
  mayChange(job);
  const v = clean(c);
  if (v.name === "" || v.brief === "") throw new JobError("a job needs a name and a brief");
  if (c.private !== undefined && !isAdmin(w)) throw new JobError("only the owner or an admin shares a job with the team");
  // shared by an owner or admin becomes theirs: it's their word the others start it on
  const share = c.private === undefined ? {} : { shared: !c.private, userId: w.userId };
  const set = { ...v, ...share, updatedAt: new Date() };
  const [row] = await db.update(savedJobs).set(set).where(where(w, job.key)).returning();
  // the first change to a ready-made one: this business's own version of it
  if (!row)
    await db.insert(savedJobs).values({ workspaceId: w.workspaceId, userId: w.userId, shared: true, name: job.name, hint: job.hint, group: job.group, brief: job.brief, forClient: job.forClient, inputs: job.inputs, skills: job.skills, readyMade: job.key.slice(READY.length), ...v });
  record({ workspaceId: w.workspaceId, userId: w.userId, kind: "task", summary: `Changed the job "${job.name}"` });
  return shown(await find(w, job.key));
}

export async function removeJob(w: Who, q: string) {
  const { job } = await find(w, q);
  mayChange(job);
  const on = await db.select({ name: automations.name }).from(automations).where(and(eq(automations.workspaceId, w.workspaceId), eq(automations.job, job.key)));
  if (on.length) throw new JobError(`it repeats by itself: stop that first (${on.map((a) => a.name).join(", ")})`);
  if (job.key.startsWith(READY))
    await db
      .insert(savedJobs)
      .values({ workspaceId: w.workspaceId, userId: w.userId, shared: true, name: job.name, brief: job.brief, readyMade: job.key.slice(READY.length), removed: true })
      .onConflictDoUpdate({ target: [savedJobs.workspaceId, savedJobs.readyMade], set: { removed: true, updatedAt: new Date() } });
  else await db.delete(savedJobs).where(where(w, job.key));
  await db.delete(jobTools).where(and(eq(jobTools.workspaceId, w.workspaceId), eq(jobTools.job, job.key)));
  record({ workspaceId: w.workspaceId, userId: w.userId, kind: "task", summary: `Removed the job "${job.name}"` });
  return job;
}

// --- `emplio jobs` ---

const KINDS = ["text", "long", "number", "date", "choice", "several", "yesno", "file"] as const;
// "Amount due (number, each); What to check (several: Prices | Stock)"
export function parseFill(text: string): JobInput[] | string {
  const out: JobInput[] = [];
  for (const part of text.split(";").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(.*?)(?:\s*\(([a-z]+)(,\s*each)?(?::\s*(.*))?\))?$/i.exec(part)!;
    const kind = (m[2]?.toLowerCase() ?? "text") as JobInput["kind"];
    if (!KINDS.includes(kind)) return `"${m[2]}" isn't a kind of answer: ${KINDS.join(", ")}`;
    out.push({ label: m[1]!, kind, each: !!m[3], options: (m[4] ?? "").split("|").map((o) => o.trim()).filter(Boolean) });
  }
  return tidyInputs(out);
}
const fillText = (i: JobInput) => `${i.label} (${i.kind}${i.each ? ", each" : ""}${i.options.length ? `: ${i.options.join(" | ")}` : ""})`;

export const USAGE = `usage: emplio jobs list                                 kinds of work to start again: ready-made ones and saved ones
       emplio jobs show <job>                           one, with its brief and what's filled in before it starts
       emplio jobs start <job> [--client <a,b>] [--note "<text>"] ["<what's filled in>=<value>"]...
                                                        do it now: a task of yours for each client, each in its own chat
       emplio jobs add "<name>" --brief "<what to do>" [--hint "<few words>"] [--group "<GST>"] [--fill "<...>"] [--skills a,b]
                        [--own yes] [--private yes]     save one. --own: for the business itself, not a client; --private: only this person's
       emplio jobs update <job> [the same options, --name]   change it (a ready-made one: this business's version of it)
       emplio jobs remove <job>                         take it off the list; work already done stays
The brief is said for any client and any month: never one client's name, amount or date; {month} is last month's name.
--fill: what a person fills in first, only what changes each time, at most 5: "Amount due (number, each); Files (file); Check (several: Prices | Stock)".
        kinds: ${KINDS.join(", ")}; each: differs from client to client. Never a password or a code.
To repeat one: emplio automations add, with job: <job> in its settings (emplio automations help).`;

// What the card asks before one starts from a chat: the job as it's called now, who it's for, and who it could be for
// when that wasn't said
export async function startAsk(w: Who, args: string[]) {
  const { words, opts } = parseArgs(args.slice(1));
  const { job, period } = await find(w, words.join(" "));
  const clients = [];
  for (const c of opts.client?.split(",").map((c) => c.trim()).filter(Boolean) ?? []) {
    const found = await findClient(w, c);
    if (typeof found === "string") throw new JobError(found);
    clients.push({ slug: found.slug, name: found.name });
  }
  const pick = job.forClient && !clients.length ? (await listClients(w)).filter((c) => !c.archivedAt).map((c) => ({ slug: c.slug, name: c.name })) : [];
  return { name: forMonth(job.name, period), clients, pick };
}

export async function jobsCommand(w: Who, conversationId: string, args: string[], data = false): Promise<string> {
  const [sub, ...rest] = args;
  const { words, opts, pairs } = parseArgs(rest);
  const yes = (v: string | undefined) => (v === undefined ? undefined : !/^(no|false|off|0)$/i.test(v.trim()));
  const line = (j: SavedJob) => [j.key.startsWith(READY) ? j.key : j.key.slice(0, 8), j.name + (j.hint ? ` (${j.hint})` : ""), j.forClient ? "for a client" : "for the business", ...(j.dueOn ? [`due ${j.dueOn}`] : []), ...(j.private ? ["private"] : [])].join("\t");
  const change = (): JobChange => {
    const inputs = opts.fill === undefined ? undefined : parseFill(opts.fill);
    if (typeof inputs === "string") throw new JobError(inputs);
    return {
      ...(opts.name !== undefined && { name: opts.name }),
      ...(opts.brief !== undefined && { brief: opts.brief }),
      ...(opts.hint !== undefined && { hint: opts.hint }),
      ...(opts.group !== undefined && { group: opts.group }),
      ...(inputs && { inputs }),
      ...(opts.skills !== undefined && { skills: opts.skills.split(",") }),
      ...(opts.own !== undefined && { forClient: !yes(opts.own) }),
      ...(opts.private !== undefined && { private: yes(opts.private) }),
    };
  };
  try {
    if (sub === "list") {
      const list = await listJobs(w);
      if (data) return JSON.stringify(list);
      return list.length ? list.map(line).join("\n") : "No jobs yet. Save one with emplio jobs add.";
    }
    if (sub === "show" && words[0]) {
      const j = shown(await find(w, words.join(" ")));
      if (data) return JSON.stringify(j);
      return [line(j), "", j.brief, ...(j.inputs.length ? ["", `Filled in first: ${j.inputs.map(fillText).join("; ")}`] : []), ...(j.skills.length ? [`Skills: ${j.skills.join(", ")}`] : [])].join("\n");
    }
    if (sub === "start" && words[0]) {
      const made = await startJob(w, words.join(" "), { clients: opts.client?.split(",").map((c) => c.trim()).filter(Boolean), note: opts.note, answers: [...pairs, ...Object.entries(opts).filter(([k]) => k !== "client" && k !== "note").map(([k, v]): [string, string] => [k.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()), v])].map(([label, value]) => ({ label, value })) }, { conversationId });
      return `started ${count(made.length, "task")}: ${made.map((t) => t.id.slice(0, 8)).join(", ")}. Each works in its own chat and shows under Doing on their Home; they're told there when it's done or needs them. Don't do it here too.`;
    }
    // kept by a job as it closes (keepNote), not asked for: only theirs, until they share it
    if (sub === "add" && words.length) {
      const own = await isOwnWork(conversationId);
      return `added ${line(await addJob(w, { ...change(), ...(own && { private: true }), name: words.join(" ") }))}${own ? "" : "\nIt's on their Home now, to start again with a tap."}`;
    }
    if (sub === "update" && words[0]) {
      const c = change();
      return Object.keys(c).length ? `updated ${line(await updateJob(w, words.join(" "), c))}` : USAGE;
    }
    if (sub === "remove" && words[0]) return `removed ${(await removeJob(w, words.join(" "))).name}`;
  } catch (error) {
    if (error instanceof JobError) return `error: ${error.message}`;
    throw error;
  }
  return USAGE;
}

// --- the app ---

const INPUT = { type: "object", required: ["label", "kind", "options", "each"], properties: { label: { type: "string", maxLength: 60 }, kind: { type: "string", enum: [...KINDS] }, options: { type: "array", maxItems: 12, items: { type: "string", maxLength: 60 } }, each: { type: "boolean" } } };
const CHANGE = {
  type: "object",
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 60 },
    hint: { type: "string", maxLength: 80 },
    group: { type: ["string", "null"], maxLength: 40 },
    brief: { type: "string", minLength: 1, maxLength: 8000 },
    forClient: { type: "boolean" },
    inputs: { type: "array", maxItems: 8, items: INPUT },
    skills: { type: "array", maxItems: 6, items: { type: "string", maxLength: 100 } },
    private: { type: "boolean" },
  },
};
const START = {
  type: "object",
  additionalProperties: false,
  properties: {
    clients: { type: "array", maxItems: 50, items: { type: "string", maxLength: 200 } },
    own: { type: "boolean" },
    answers: { type: "array", maxItems: 20, items: { type: "object", required: ["label", "value"], properties: { label: { type: "string", maxLength: 60 }, value: { type: "string", maxLength: 8000 } } } },
    files: { type: "array", maxItems: 20, items: { type: "object", required: ["url", "mediaType", "filename"], properties: { url: { type: "string", maxLength: 500 }, mediaType: { type: "string", maxLength: 200 }, filename: { type: "string", maxLength: 300 } } } },
    note: { type: "string", maxLength: 8000 },
  },
};

export async function savedJobRoutes(app: FastifyInstance) {
  const run = async <T>(reply: { code(n: number): { send(b: unknown): unknown } }, fn: () => Promise<T>) => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof JobError) return reply.code(400).send({ error: error.message });
      throw error;
    }
  };
  app.get("/saved-jobs", async (req, reply) => {
    const ctx = await context(req, reply);
    if (ctx) return listJobs(ctx);
  });
  app.post<{ Params: { key: string }; Body: JobStart }>("/saved-jobs/:key/start", { schema: { body: START } }, async (req, reply) => {
    const ctx = await context(req, reply);
    if (ctx) return run(reply, async () => ({ tasks: (await startJob(ctx, req.params.key, req.body)).map((t) => ({ id: t.id, chatId: t.workConversationId })) }));
  });
  app.patch<{ Params: { key: string }; Body: JobChange }>("/saved-jobs/:key", { schema: { body: CHANGE } }, async (req, reply) => {
    const ctx = await context(req, reply);
    if (ctx) return run(reply, () => updateJob(ctx, req.params.key, req.body));
  });
  app.delete<{ Params: { key: string } }>("/saved-jobs/:key", async (req, reply) => {
    const ctx = await context(req, reply);
    if (ctx) return run(reply, async () => (await removeJob(ctx, req.params.key), { ok: true }));
  });
}
