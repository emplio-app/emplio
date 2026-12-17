import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { conversations, jobs, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { addClient } from "./clients";
import { cardAnswered, cardAsked, chase, listTasks, REVIEW_DAYS, startDueTasks, SUGGEST_DAYS, suggestionsFor, tasksCommand, updateTask } from "./tasks";

// against the local database, with no model: every task Emplio finishes waits for a look
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `tasks-all-${tag}` }).returning();
const [user] = await db.insert(users).values({ email: `tasks-all-${tag}@example.com`, name: "Sarah" }).returning();
await db.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: user!.id, role: "owner" });
const who = { workspaceId: ws!.id, userId: user!.id, role: "owner" as const };
const main = crypto.randomUUID();
await db.insert(conversations).values({ id: main, workspaceId: ws!.id, userId: user!.id, title: "main", kind: "main" });
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
});
const task = (values: Partial<typeof tasks.$inferInsert>) =>
  db.insert(tasks).values({ workspaceId: ws!.id, title: "t", requesterId: user!.id, ...values }).returning().then((r) => r[0]!);
const get = async (id: string) => (await db.query.tasks.findFirst({ where: eq(tasks.id, id) }))!;

test("a client named in the main chat never sticks to it, a guessed one never labels a chat, and none clears it", async () => {
  const c = await addClient(who, { name: `Soulchef ${tag}`, stage: "prospect" });
  if (!c.ok) throw new Error(c.error);
  const chatOf = async (id: string) => (await db.query.conversations.findFirst({ where: eq(conversations.id, id) }))!.clientId;
  await tasksCommand(who, main, ["add", "Order the menus", "--client", c.client.slug]);
  expect(await chatOf(main)).toBeNull();
  // a Check-ins chat labelled before this fix passes nothing on
  const checkins = crypto.randomUUID();
  await db.insert(conversations).values({ id: checkins, workspaceId: ws!.id, userId: user!.id, title: "Check-ins", kind: "background", clientId: c.client.id });
  expect(await tasksCommand(who, checkins, ["add", `Renew the domain ${tag}`])).not.toContain("Soulchef");
  // a plain chat: a guessed client tags the task but not the chat
  const plain = crypto.randomUUID();
  await db.insert(conversations).values({ id: plain, workspaceId: ws!.id, userId: user!.id, title: "x", kind: "chat" });
  await tasksCommand(who, plain, ["add", `Call Soulchef ${tag} about dates`]);
  expect(await chatOf(plain)).toBeNull();
  await tasksCommand(who, plain, ["add", "Book the van", "--client", c.client.slug]);
  expect(await chatOf(plain)).toBe(c.client.id);
  const [t] = await db.select().from(tasks).where(eq(tasks.title, "Book the van"));
  await tasksCommand(who, plain, ["update", t!.id, "--client", ""]);
  expect((await get(t!.id)).clientId).toBeNull();
});

test("Emplio finishing its own task leaves it ready for review; a person's task it marks is done", async () => {
  const own = await task({ title: "Send the quote", status: "doing" });
  const theirs = await task({ title: "Call Acme", status: "todo", assigneeId: user!.id });
  await tasksCommand(who, main, ["done", own.id]);
  await tasksCommand(who, main, ["update", theirs.id, "--status", "done"]);
  expect((await get(own.id)).status).toBe("review");
  expect((await get(theirs.id)).status).toBe("done");
});

test("ready for review and nobody looked: it resolves itself after a few days", async () => {
  const old = await task({ status: "review", updatedAt: new Date(Date.now() - (REVIEW_DAYS + 1) * 86_400_000) });
  const fresh = await task({ status: "review" });
  await chase();
  expect((await get(old.id)).status).toBe("done");
  expect((await get(fresh.id)).status).toBe("review");
});

test("a task Emplio works in its own chat: what it handed off there stops with it, and an OK card makes it wait", async () => {
  const chatId = crypto.randomUUID();
  await db.insert(conversations).values({ id: chatId, workspaceId: ws!.id, userId: user!.id, title: "Task: month end", kind: "background" });
  const own = await task({ title: "Month end", status: "doing", workConversationId: chatId });
  await cardAsked(chatId, "Send email");
  expect(await get(own.id)).toMatchObject({ status: "waiting", waitingOn: "your OK: Send email" });
  await cardAnswered(chatId);
  expect(await get(own.id)).toMatchObject({ status: "doing", waitingOn: null });
  await cardAsked(chatId, "Which bank?", "answer");
  expect(await get(own.id)).toMatchObject({ status: "waiting", waitingOn: "your answer: Which bank?" });
  await cardAnswered(chatId);
  expect((await get(own.id)).status).toBe("doing");
  const jobChat = crypto.randomUUID();
  await db.insert(conversations).values({ id: jobChat, workspaceId: ws!.id, userId: user!.id, title: "job", kind: "job" });
  const [job] = await db.insert(jobs).values({ workspaceId: ws!.id, userId: user!.id, conversationId: chatId, chatId: jobChat, depth: 1, name: "bank feeds", status: "asking", report: "Question: which bank?" }).returning();
  expect((await updateTask(who, own.id, { status: "cancelled" })).ok).toBe(true);
  expect((await db.query.jobs.findFirst({ where: eq(jobs.id, job!.id) }))!.status).toBe("stopped");
});

test("a suggestion waits for Start or Hide: never run on its own, never twice, gone after a few days", async () => {
  const said = await tasksCommand(who, main, ["suggest", `Draft reply to Northwind ${tag}`, "--notes", "they asked for dates"]);
  expect(said).toStartWith("suggested");
  const [s] = await suggestionsFor(ws!.id, user!.id);
  expect(s!.title).toBe(`Draft reply to Northwind ${tag}`);
  await startDueTasks();
  expect((await get(s!.id)).status).toBe("suggested");
  expect(await tasksCommand(who, main, ["suggest", `draft reply to northwind ${tag}`])).toContain("already suggested");
  // hidden: out of the list, and never suggested again
  await updateTask(who, s!.id, { status: "hidden" });
  expect((await listTasks(who)).some((t) => t.id === s!.id)).toBe(false);
  expect(await tasksCommand(who, main, ["suggest", `Draft reply to Northwind ${tag}`])).toContain("hid");
  const old = await task({ status: "suggested", createdAt: new Date(Date.now() - (SUGGEST_DAYS + 1) * 86_400_000) });
  const late = await task({ status: "suggested", dueAt: new Date(Date.now() - 60_000) });
  await chase();
  expect((await get(old.id)).status).toBe("cancelled");
  expect((await get(late.id)).status).toBe("cancelled");
});
