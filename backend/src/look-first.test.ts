import { afterAll, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { conversations, messages, notes, savedJobs, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { sameWork } from "./job-tools";
import { lookFirst } from "./look-first";
import { addJob, jobsCommand, keepNote, keptFrom, listJobs, splitLearned, undoKept } from "./saved-jobs";
import { siteCallsFrom, sitesCommand } from "./site-calls";
import { taskMessage, tasksCommand } from "./tasks";
import { theirWords } from "./their-words";
import { listNotes } from "./notes";

const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `look-test-${tag}` }).returning();
const [owner] = await db.insert(users).values({ email: `look-${tag}@example.com`, name: "owner" }).returning();
await db.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: owner!.id, role: "owner" });
const boss = { workspaceId: ws!.id, userId: owner!.id, role: "owner" as const };
const newChat = async (kind: "chat" | "background" = "chat") => (await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, title: "x", kind }).returning())[0]!.id;
const ago = (min: number) => new Date(Date.now() - min * 60_000);
let clock = 600;
// one after another in the chat, as they'd be saved
const say = async (chat: string, text: string, at = ago(clock--), role: "user" | "assistant" = "user") => {
  const c = await db.query.conversations.findFirst({ where: eq(conversations.id, chat) });
  const last = (await db.select().from(messages).where(eq(messages.conversationId, chat))).sort((a, b) => +a.createdAt - +b.createdAt).at(-1);
  const id = crypto.randomUUID();
  await db.insert(messages).values({ id, conversationId: chat, role, parts: [{ type: "text", text }], createdAt: at, parentId: last?.id ?? null });
  if (c && "headId" in c) await db.update(conversations).set({ headId: id } as never).where(eq(conversations.id, chat));
};
const done = async (from: string | null, title: string, more: Partial<typeof tasks.$inferInsert> = {}) => {
  const work = await newChat("background");
  const [t] = await db.insert(tasks).values({ workspaceId: ws!.id, title, status: "done", doneAt: new Date(), requesterId: owner!.id, conversationId: from, workConversationId: work, createdAt: ago(60), ...more }).returning();
  return t!;
};
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(inArray(users.id, [owner!.id]));
});

test("nothing there already: a job starts straight away", async () => {
  expect(await lookFirst(boss, await newChat(), {}, {}, { title: "Plan the office party" })).toBeNull();
});

test("a job from this chat is shown before another starts; the same again starts it, and all of one step go together", async () => {
  const chat = await newChat();
  const had = await done(chat, "Take screenshots of the shop");
  const reply = {};
  const one = {};
  const said = (await lookFirst(boss, chat, reply, one, { title: "Mark the clicks" }))!;
  expect(said).toStartWith("error: not started yet");
  expect(said).toContain(had.id.slice(0, 8));
  // the rest of that step waits too, though it has been shown now
  expect(await lookFirst(boss, chat, reply, one, { title: "Mark the clicks" })).toContain("not started yet");
  const two = {};
  expect(await lookFirst(boss, chat, reply, two, { title: "Mark the clicks" })).toBeNull();
  // the second of two in one step isn't stopped for work that was found after the first began
  await done(null, "Budget for the harbour project");
  expect(await lookFirst(boss, chat, reply, two, { title: "Harbour project budget" })).toBeNull();
  // the next message looks again
  expect(await lookFirst(boss, chat, {}, {}, { title: "Mark the clicks" })).toContain("not started yet");
});

test("a saved job that says the same work, and like work from another chat, are shown", async () => {
  await addJob(boss, { name: "Website guide", hint: "steps with pictures", brief: "Open it and write each step.", forClient: false });
  const past = await done(await newChat(), "Quarterly rent roll for tower B");
  const said = (await lookFirst(boss, await newChat(), {}, {}, { title: "Guide for a new website", about: "Guide for a new website, every click" }))!;
  expect(said).toContain("- Website guide (steps with pictures)");
  const other = (await lookFirst(boss, await newChat(), {}, {}, { title: "Rent roll, quarterly, tower C" }))!;
  // its chat, which is what history show opens
  expect(other).toContain(`- ${past.workConversationId!.slice(0, 8)} Quarterly rent roll`);
});

test("starting a saved job is stopped only by a go of it from this chat, for the same client", async () => {
  const chat = await newChat();
  const job = (await listJobs(boss)).find((j) => j.name === "Website guide")!;
  expect(await lookFirst(boss, chat, {}, {}, { title: job.name, job: job.key })).toBeNull();
  const go = await done(chat, "Website guide", { job: job.key });
  expect(await lookFirst(boss, chat, {}, {}, { title: job.name, job: job.key })).toContain(go.id.slice(0, 8));
  expect(await lookFirst(boss, chat, {}, {}, { title: job.name, job: job.key, clients: [crypto.randomUUID()] })).toBeNull();
});

test("emplio tasks add asks look only for Emplio's own work starting now", async () => {
  const chat = await newChat();
  const asked: string[] = [];
  const look = async (w: { title: string }) => (asked.push(w.title), "error: not started yet");
  const w = { ...boss, workspaceName: "x", userName: "owner", userEmail: "o@example.com" };
  expect(await tasksCommand(w, chat, ["add", "Make the deck"], undefined, false, look)).toStartWith("error: not started yet");
  expect(await tasksCommand(w, chat, ["add", "Call the bank", "--to", "me"], undefined, false, look)).toStartWith("added");
  expect(await tasksCommand(w, chat, ["add", "Check the price", "--due", "2099-01-01"], undefined, false, look)).toStartWith("added");
  expect(asked).toEqual(["Make the deck"]);
});

test("their words: what they typed, oldest first, none of ours, up to when it was asked", async () => {
  const chat = await newChat();
  await say(chat, "write an SOP for the shop");
  await say(chat, "Sure", undefined, "assistant");
  await say(chat, "[Job result. id 1] made it");
  await say(chat, "include the checkout too");
  const mid = new Date();
  await say(chat, "thanks", new Date(Date.now() + 60_000));
  expect(await theirWords(chat, { before: mid })).toEqual(["write an SOP for the shop", "include the checkout too"]);
  expect(await theirWords(chat, { most: 1 })).toEqual(["thanks"]);
  const m = taskMessage({ id: "1", title: "SOP", asker: "Asha", due: null, run: 1, notes: "8 steps", chat: null, back: true, said: ["include the checkout too"] });
  expect(m).toContain('- "include the checkout too"');
});

test("kept as it closes: judged on all they asked and put right, linked to the work, shown with Undo where they asked", async () => {
  const chat = await newChat();
  await say(chat, "make a manual for the billing screen", ago(61));
  const t = await done(chat, "Screenshots of the billing screen");
  await say(chat, "every button must be circled", ago(30));
  await jobsCommand(boss, t.workConversationId!, ["learned", "The menu opens on hover, not on a click"]);
  const note = (await keepNote(boss, t.workConversationId!))!;
  for (const s of ["make a manual for the billing screen", "every button must be circled", "opens on hover"]) expect(note).toContain(s);
  expect(await jobsCommand(boss, t.workConversationId!, ["add", "Screen manual", "--brief", "Circle every button.", "--own", "yes"])).toStartWith("added");
  const job = (await listJobs(boss)).find((j) => j.name === "Screen manual")!;
  expect((await db.query.tasks.findFirst({ where: eq(tasks.id, t.id) }))!.job).toBe(job.key);
  for (const c of [chat, t.workConversationId!]) expect(await keptFrom(boss, c)).toMatchObject([{ id: job.key, text: "Screen manual", place: "Home", job: "saved" }]);
  expect(await keptFrom(boss, await newChat())).toEqual([]);
  // more from them: asked whether the job itself changes; the change can be undone
  expect(await keepNote(boss, t.workConversationId!)).toContain("Circle every button.");
  await jobsCommand(boss, t.workConversationId!, ["update", job.key, "--brief", "Circle every button in red."]);
  expect(await keptFrom(boss, chat)).toMatchObject([{ job: "changed" }]);
  await undoKept(boss, job.key);
  expect((await listJobs(boss)).find((j) => j.key === job.key)!.brief).toBe("Circle every button.");
  expect(await keptFrom(boss, chat)).toEqual([]);
});

test("what went wrong on the way is asked about by name, in a go of a saved job too; a wait for their OK isn't wrong", async () => {
  const { slipOf } = await import("./chat");
  expect(slipOf("Filling the form", { exitCode: 1, output: " line 5: x\n Error: browser press: that isn't there to use right now." })).toBe("Filling the form: browser press: that isn't there to use right now.");
  expect(slipOf("Filling the form", { exitCode: 0, output: "err RunError: browser fill: that ref isn't on this page" })).toContain("that ref isn't on this page");
  expect(slipOf("Ordering", { exitCode: 1, output: `Error: "Place Order" wasn't pressed: it can't be undone, so the person is asked first` })).toBeNull();
  expect(slipOf("Reading", { exitCode: 0, output: "The page says error: none today" })).toBeNull();
  const job = await addJob(boss, { name: "Boiler check", brief: "Read the boiler page.", forClient: false });
  const t = await done(null, "Boiler check", { job: job.key });
  expect(await keepNote(boss, t.workConversationId!)).toBeNull();
  expect(await keepNote(boss, t.workConversationId!, ["Filling the form: that isn't there"])).toContain("- Filling the form: that isn't there");
});

test("undo on one just kept takes it off Home", async () => {
  const t = await done(null, "Visitor badges");
  await jobsCommand(boss, t.workConversationId!, ["add", "Visitor badges", "--brief", "Print them."]);
  const [k] = await keptFrom(boss, t.workConversationId!);
  await undoKept(boss, k!.id);
  expect(await db.query.savedJobs.findFirst({ where: eq(savedJobs.id, k!.id) })).toBeUndefined();
});

test("a line learned in a go of a saved job is in the job at once, and doesn't make its tools be worked out again", async () => {
  const job = await addJob(boss, { name: "Meter reading", brief: "Read the meter page.", forClient: false });
  const t = await done(null, "Meter reading", { job: job.key, status: "doing", doneAt: null });
  await jobsCommand(boss, t.workConversationId!, ["learned", "Press Refresh twice"]);
  await jobsCommand(boss, t.workConversationId!, ["learned", "press refresh twice"]);
  const now = (await listJobs(boss)).find((j) => j.key === job.key)!.brief;
  expect(splitLearned(now)).toEqual(["Read the meter page.", ["press refresh twice"]]);
  expect(sameWork(job.brief, now)).toBe(true);
  // rewritten from its own chat: the lines stay; rewritten by the person: as they wrote it
  await jobsCommand(boss, t.workConversationId!, ["update", job.key, "--brief", "Read the meter page. In red."]);
  expect(splitLearned((await listJobs(boss)).find((j) => j.key === job.key)!.brief)).toEqual(["Read the meter page. In red.", ["press refresh twice"]]);
  await jobsCommand(boss, await newChat(), ["update", job.key, "--brief", "Read the meter page."]);
  expect(splitLearned((await listJobs(boss)).find((j) => j.key === job.key)!.brief)[1]).toEqual([]);
  expect(await jobsCommand(boss, t.workConversationId!, ["learned", "password is hunter2"])).toStartWith("error:");
});

test("what's learned about a site is told to the next job that opens it, and is in nobody's notes", async () => {
  const by = { userId: owner!.id, chatId: await newChat("background") };
  expect(await sitesCommand(ws!.id, ["learned", "https://www.shop.example/cart", "Prices load after a scroll"], by)).toContain("shop.example");
  const opened = await siteCallsFrom(ws!.id, Buffer.from(JSON.stringify({ page: "www.shop.example" })).toString("base64"), new Set());
  expect(opened).toContain("Prices load after a scroll");
  expect((await listNotes(boss, "company")).length + (await listNotes(boss, "me")).length).toBe(0);
  const [n] = await db.select().from(notes).where(eq(notes.site, "shop.example"));
  expect(await sitesCommand(ws!.id, ["list", "shop.example"])).toContain(n!.id.slice(0, 8));
  expect(await sitesCommand(ws!.id, ["unlearn", n!.id.slice(0, 8)])).toBe("taken out");
  expect(await sitesCommand(ws!.id, ["list", "shop.example"])).toBe("Nothing saved for shop.example.");
});
