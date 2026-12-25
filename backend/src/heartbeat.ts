import { generateId, type UIMessage } from "ai";
import { and, asc, desc, eq, gt, isNull, like, max, notInArray, notLike, or } from "drizzle-orm";
import { BRIEF_PREFIX, REPORT_PREFIX, JOB_NOTE_PREFIX, JOBS_DONE_PREFIX, WORKERS_DONE_PREFIX, type Settings, type Task } from "@emplio/shared";
import { personFor } from "./automations";
import { foldIdleChats, generateReply, quiet } from "./chat";
import { heldBack, mainChat, post } from "./channels";
import { db } from "./db";
import { activity, conversations, messages, workspaceMembers, workspaces } from "./db/schema";
import { isReplying, notify } from "./live";
import { settingsFor } from "./settings";
import { chase, line, listTasks, suggestionsFor } from "./tasks";
import { phoneAppUrl } from "./logins";
import { readChats, SILENT } from "./reader";
import { at, dayIn as day, hourIn, minuteIn, timezoneOf, when as time } from "./time";

// Everyone on the team, the owner too, gets a morning brief and an end-of-day report (Settings → Schedule), on their own
// clock, run as them in their main chat: made with what they may see (their tasks, their calendar and email) and only
// for them. It says nothing when there's nothing for them. The same timer sends people's task reminders (`chase`).
// Nothing here sees everyone's things: an agent that read every chat as the owner once put a private amount from an
// email into the company's notes, and staff got it. What a chat teaches is saved in that chat, by the person's say-so.
// ponytail: one ticker in this process; the claim is a compare-and-set, so a second server wouldn't double-fire

export const HEARTBEAT = "heartbeat";
// Every day and hour below is on the clock of the person the round is for (the owner's, or the staff
// member's): their morning, their evening, their "today" (time.ts).

type Kind = "brief" | "report";

const staffBrief = (name: string, last: Date | null, tasks: string, tz: string) => `${BRIEF_PREFIX}Morning brief for ${name}. Nobody asked for this; ${name} reads it first thing. It's about their day only, never the owner's matters or anyone else's.
1. If their calendar is connected (\`emplio apps list\`), today's meetings. If their email is connected, what came in ${last ? `since ${time(last, tz)}` : "since yesterday"} that needs a reply from them.
2. Their tasks, below: late, due today, waiting on someone.
3. "Morning, <their first name>!" then at most 3 lines of under 12 simple words each, one thing each, most important first: a meeting, a task due today or late since yesterday, an email that needs them. No ids, no counts. Don't do the work now and don't message anyone. No sign-off. If there's nothing at all for them today, reply with exactly ${SILENT} and nothing else.

Their tasks:
${tasks}`;

const staffReport = (name: string, tasks: string, tz: string) => `${REPORT_PREFIX}End-of-day report for ${name}. Nobody asked for this; ${name} reads it this evening. It's about their day only, never the owner's matters or anyone else's.
1. What they did today: their tasks below, and \`emplio history search\` / \`emplio activity --since ${day(new Date(), tz)}\` for what they worked on with you.
2. One or two lines of under 12 simple words each: "Done: <the few that matter>." and "Tomorrow: <the first thing>.", plus one thing they should do before they log off, if any. No ids, no counts, no greeting or sign-off. Don't do the work now and don't message anyone.
3. If nothing at all happened for them today and nothing is open, reply with exactly ${SILENT} and nothing else.

Their tasks:
${tasks}`;

// The business's tasks as of now, for the brief and the report: late, due today, waiting, done today. `mine`:
// only the ones this person does or asked for (a staff brief).
// ponytail: listTasks' 500 rows, soonest due first; a done-today query if a business has more
async function taskSummary(workspaceId: string, userId: string, tz: string, mine = false) {
  const all = await listTasks({ workspaceId, userId, role: mine ? "member" : "owner" }, { mine });
  const today = day(new Date(), tz);
  const due = (t: Task) => (t.dueAt ? new Date(t.dueAt) : null);
  const open = all.filter((t) => t.status === "todo" || t.status === "doing" || t.status === "waiting");
  // Dec 3 (owner's call): a late task is told once more, in the first brief after it went late, then left to the
  // Tasks list: no daily "late" line, no count of the pile
  const late = open.filter((t) => due(t) && due(t)! < new Date());
  const newlyLate = late.filter((t) => due(t)! > new Date(Date.now() - 86_400_000));
  const todays = open.filter((t) => !late.includes(t) && due(t) && day(due(t)!, tz) === today);
  const groups: [string, Task[]][] = [
    ["Late since yesterday", newlyLate],
    ["Due today", todays],
    ["Waiting (not due yet)", open.filter((t) => t.status === "waiting" && !late.includes(t) && !todays.includes(t))],
    ["Done today", all.filter((t) => t.doneAt && day(new Date(t.doneAt), tz) === today)],
  ];
  // a busy business has hundreds: the first few of each, and how many more (the brief counts them, it doesn't list them)
  const text = groups
    .flatMap(([name, ts]) => (ts.length ? [`${name} (${ts.length}):`, ...ts.slice(0, 15).map((t) => line(t, tz)), ...(ts.length > 15 ? [`…and ${ts.length - 15} more`] : []), ""] : []))
    .join("\n")
    .trim();
  return text || "(none late, due today, waiting or done today)";
}

// What the AI's own tasks found since `since` (tasks.ts work): they don't message anyone unless they need a
// person, so the brief and the report are where their results reach people. `userId`: only theirs (a staff member's).
// ponytail: the latest 40; a busier day is counted, not listed
async function taskResults(workspaceId: string, since: Date, tz: string, userId?: string) {
  const rows = await db
    .select({ summary: activity.summary, createdAt: activity.createdAt })
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, workspaceId),
        // and automations' runs: what came of each, told or not (automations.ts)
        or(and(eq(activity.kind, "task"), like(activity.summary, "Worked on task %")), and(eq(activity.kind, "automation"), like(activity.summary, "Automation %"))),
        gt(activity.createdAt, since),
        userId ? eq(activity.userId, userId) : undefined,
      ),
    )
    .orderBy(asc(activity.createdAt));
  if (!rows.length) return "";
  const shown = rows.slice(-40);
  return [
    `\n\nWhat your own tasks did since ${time(since, tz)} (not sent to anyone yet: put the ones that matter in, as results; skip routine "nothing new" ones):`,
    ...shown.map((r) => `- ${time(r.createdAt, tz)}: ${r.summary.replace(/^Worked on task /, "")}`),
    ...(rows.length > shown.length ? [`…and ${rows.length - shown.length} earlier`] : []),
  ].join("\n");
}

// A business's working day (Settings → Schedule): from its morning brief to an hour after its report, 8pm
// without one. Rounds, briefs and the report happen only inside it.
export const workingDay = (s: Pick<Settings, "briefHour" | "reportHour">) => {
  const report = s.reportHour === "off" ? null : Number(s.reportHour);
  return { start: Number(s.briefHour) || 9, end: report === null ? 20 : report + 1, report };
};

// A business's or person's own minute in the first quarter hour of the working day, the same every day (from its id)
export const startMinute = (id: string) => (parseInt(id.replace(/[^0-9a-f]/gi, "").slice(-4), 16) || 0) % 15;
const waitsToStart = (id: string, hour: number, start: number, tz: string) => hour === start && minuteIn(tz) < startMinute(id);

async function tick() {
  // readers run at any hour
  await readChats().catch((error) => console.error("reading chats failed", error));
  // not awaited: the notes can take a while, and each chat is claimed so the next tick skips it
  void foldIdleChats().catch((error) => console.error("compacting idle chats failed", error));
  // each person's reminders, in their own work hours (tasks.ts)
  await chase().catch((error) => console.error("task reminders failed", error));
  const waitingOnSetup = new Set((await db.select({ id: workspaces.id }).from(workspaces).where(and(isNull(workspaces.heartbeatAt), isNull(workspaces.setupDoneAt), isNull(workspaces.setupSkippedAt)))).map((w) => w.id));
  // everyone, on their own clock: their brief, once a day, on the first tick of their working
  // day (none after noon: a brief that late isn't one), and their report from the report hour to the working day's end
  // ponytail: looks up every staff member's zone each minute; keep the zone on the member row if there are thousands
  for (const m of await db.select().from(workspaceMembers)) {
    const settings = await settingsFor(m.workspaceId);
    const hours = workingDay(settings);
    if (settings.checkIns === "off" || (m.role !== "owner" && !settings.staffBriefs)) continue;
    // a new business has none until the owner has briefed Emplio (setup.ts) or skipped that; one that's been running keeps them
    if (waitingOnSetup.has(m.workspaceId)) continue;
    const tz = await timezoneOf(m.userId);
    const hour = hourIn(tz);
    const last = hour < 12 ? m.briefAt : m.reportAt;
    if (last && day(last, tz) === day(new Date(), tz)) continue;
    if (hour < 12 && hour >= hours.start && !waitsToStart(m.userId, hour, hours.start, tz)) void briefFor(m, "brief").catch((error) => console.error("staff brief failed", m.workspaceId, m.userId, error));
    else if (hour >= 12 && hours.report !== null && hour >= hours.report && hour < hours.end) void briefFor(m, "report").catch((error) => console.error("staff report failed", m.workspaceId, m.userId, error));
  }
}

// A person's brief or report is a turn in their main chat: it's about their day, and short.
export async function briefFor(m: typeof workspaceMembers.$inferSelect, kind: "brief" | "report" = "brief") {
  const person = await personFor(m.workspaceId, m.userId);
  if (!person) return;
  const chatId = await mainChat(m.workspaceId, m.userId);
  // they're talking in it: next minute
  if (isReplying(chatId)) return;
  if (await heldBack(m.workspaceId)) return;
  const who = and(eq(workspaceMembers.workspaceId, m.workspaceId), eq(workspaceMembers.userId, m.userId));
  // claim it: another tick (or server) that read the same briefAt gets nothing
  const [col, prev] = kind === "report" ? [workspaceMembers.reportAt, m.reportAt] : [workspaceMembers.briefAt, m.briefAt];
  const [claimed] = await db
    .update(workspaceMembers)
    .set(kind === "report" ? { reportAt: new Date() } : { briefAt: new Date() })
    .where(and(who, prev ? eq(col, prev) : isNull(col)))
    .returning({ userId: workspaceMembers.userId });
  if (!claimed) return;
  const tz = await timezoneOf(m.userId);
  // a quiet team: no report, and a brief only when they have something late or due today
  const idle = await quietDays({ id: m.workspaceId, createdAt: m.createdAt });
  // the day it crosses the line, once (the brief is claimed once a day)
  if (idle >= PAUSE_DAYS && idle < PAUSE_DAYS + 1 && kind === "brief" && m.role === "owner") await post(m.workspaceId, m.userId, PAUSED, { email: `Check-ins paused for ${person.workspaceName}` });
  if (idle >= PAUSE_DAYS || (idle >= SLOW_DAYS && (kind === "report" || !/^(Late since yesterday|Due today) \(/m.test(await taskSummary(m.workspaceId, m.userId, tz, true))))) return;
  const since = kind === "report" ? at(day(new Date(), tz), "00:00", tz) : (m.briefAt ?? new Date(Date.now() - 86_400_000));
  const tasks = (await taskSummary(m.workspaceId, m.userId, tz, true)) + (await taskResults(m.workspaceId, since, tz, m.userId));
  const text = kind === "report" ? staffReport(person.userName, tasks, tz) : staffBrief(person.userName, m.briefAt, tasks, tz);
  const note = await run(person, chatId, { id: generateId(), role: "user", parts: [{ type: "text", text }] });
  // already in the main chat: only their phone still needs it
  if (note) await post(m.workspaceId, m.userId, note + (kind === "brief" ? await suggested(m.workspaceId, m.userId) : ""), { inChat: true, email: `${LABEL[kind]} for ${person.workspaceName}` });
}

// The AI's turn in a check-in chat; its last words, or null when it had nothing to say.
async function run(person: NonNullable<Awaited<ReturnType<typeof personFor>>>, chatId: string, message: UIMessage) {
  const log = { error: (obj: unknown, msg: string) => console.error(`check-in ${person.workspaceId}: ${msg}`, obj) };
  let failed = false;
  for await (const chunk of (await generateReply(person, chatId, message, log, HEARTBEAT))!) if (chunk.type === "error") failed = true;
  // nothing new was said: its last words would be the previous round's, sent again as if new
  if (failed) return null;
  // the reply is saved when it lets go of the chat (holdChat)
  await quiet(chatId);
  return outcome(chatId, person.userId, message.id);
}

// The brief names the first few suggestions waiting for them, each a link to it in Tasks (Start or Hide there)
async function suggested(workspaceId: string, userId: string) {
  const list = await suggestionsFor(workspaceId, userId);
  return list.length ? `\n\nSuggested: ${list.map((t) => `[${t.title}](${phoneAppUrl()}/tasks?task=${t.id.slice(0, 8)})`).join(" · ")}` : "";
}

const LABEL: Record<Kind, string> = { brief: "Morning brief", report: "End of day" };

// Nobody on the team has written to the AI for a while: check-ins nobody reads only cost. After SLOW_DAYS the
// day is just the morning brief, and only when something is new; after PAUSE_DAYS nothing, with one note to the
// owner that day. Anyone writing again brings them back (this is worked out each time, nothing to undo).
const SLOW_DAYS = 3;
const PAUSE_DAYS = 7;
const PAUSED = "I've paused my check-ins: nobody has messaged me for a week. Send me anything and they start again.";

// Days since anyone on the team last wrote to the AI themselves (not a check-in, task, automation or job report).
export async function quietDays(w: Pick<typeof workspaces.$inferSelect, "id" | "createdAt">) {
  const [row] = await db
    .select({ at: max(activity.createdAt) })
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, w.id),
        eq(activity.kind, "message"),
        // what chat.ts records for a turn nobody typed (older entries have no byPerson mark)
        notInArray(activity.summary, ["Check-in started", "Task started"]),
        notLike(activity.summary, 'Automation "%'),
        notLike(activity.summary, `${WORKERS_DONE_PREFIX.trim()}%`),
        notLike(activity.summary, `${JOBS_DONE_PREFIX.trim()}%`),
        notLike(activity.summary, `${JOB_NOTE_PREFIX.trim()}%`),
      ),
    );
  return (Date.now() - (row?.at ?? w.createdAt).getTime()) / 86_400_000;
}

// The check-in's final words, or null when it had nothing to say: then it isn't sent anywhere or marked unread,
// and the chat hides it (hideSilent), but it stays in the chat's history for the agent's next round.
// Only this round's own reply: a round that saved none (it stopped before answering) must not send the last round's again.
async function outcome(chatId: string, userId: string, roundId: string) {
  const [reply] = await db
    .select({ id: messages.id, parts: messages.parts })
    .from(messages)
    .where(and(eq(messages.conversationId, chatId), eq(messages.role, "assistant"), eq(messages.parentId, roundId)))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  const texts = ((reply?.parts ?? []) as UIMessage["parts"]).flatMap((p) => (p.type === "text" && p.text.trim() ? [p.text.trim()] : []));
  // a line and then the marker: the line is what they meant to say
  const last = texts[texts.length - 1]?.replace(SILENT, "").trim() || null;
  if (last) return last;
  await db.update(conversations).set({ unread: false }).where(eq(conversations.id, chatId));
  notify(userId, ["chats"]);
  return null;
}

// Rounds that ended with nothing to say, taken out of what the chat shows (the round's message and its reply).
export function hideSilent<M extends { role: string; parts: unknown }>(rows: M[]) {
  const silent = (m: M) => {
    const texts = ((m.parts ?? []) as { type: string; text?: string }[]).flatMap((p) => (p.type === "text" && p.text?.trim() ? [p.text.trim()] : []));
    return m.role === "assistant" && texts.at(-1) === SILENT;
  };
  return rows.filter((m, i) => !silent(m) && !(m.role === "user" && rows[i + 1] && silent(rows[i + 1]!)));
}

export function startHeartbeat() {
  setInterval(() => void tick().catch((error) => console.error("check-in timer failed", error)), 60_000);
}
