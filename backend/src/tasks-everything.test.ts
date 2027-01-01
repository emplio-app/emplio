import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { conversations, messages, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { addClient } from "./clients";
import { cloud } from "./cloud";
import { RESUMED } from "./resume";
import { cardAnswered, cardAsked, chase, ended, listTasks, pickUp, picksUp, questionIn, REVIEW_DAYS, reopen, startDueTasks, SUGGEST_DAYS, tasksCommand, updateTask } from "./tasks";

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

test("an automation's run that started a job follows it while it goes: never done before the job is", async () => {
  const chat = crypto.randomUUID();
  await db.insert(conversations).values({ id: chat, workspaceId: ws!.id, userId: user!.id, title: "Automation: salary", kind: "background" });
  const run = await task({ title: "Start the salary", status: "review", toCheck: false, conversationId: chat, workConversationId: chat });
  const follows = async () => (await listTasks(who)).find((t) => t.id === run.id)!.following;
  expect(await follows()).toBeNull();
  const job = await task({ title: "Salary", status: "doing", conversationId: chat });
  expect(await follows()).toBe("doing");
  await db.update(tasks).set({ status: "waiting" }).where(eq(tasks.id, job.id));
  expect(await follows()).toBe("waiting");
  // files of its own to look over are still asked about
  await db.update(tasks).set({ toCheck: true }).where(eq(tasks.id, run.id));
  expect(await follows()).toBeNull();
  await db.update(tasks).set({ toCheck: false }).where(eq(tasks.id, run.id));
  await db.update(tasks).set({ status: "done" }).where(eq(tasks.id, job.id));
  expect(await follows()).toBeNull();
});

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

test("a task Emplio works in its own chat: an OK card or a question makes it wait", async () => {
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
});

test("a suggestion from before goes after a few days or once its time has passed", async () => {
  const old = await task({ status: "suggested", createdAt: new Date(Date.now() - (SUGGEST_DAYS + 1) * 86_400_000) });
  const late = await task({ status: "suggested", dueAt: new Date(Date.now() - 60_000) });
  await chase();
  expect((await get(old.id)).status).toBe("cancelled");
  expect((await get(late.id)).status).toBe("cancelled");
});

test("stopped is for good: it isn't tried again by itself, only when they write in its chat or start it", async () => {
  const chat = crypto.randomUUID();
  await db.insert(conversations).values({ id: chat, workspaceId: ws!.id, userId: user!.id, title: "x", kind: "background" });
  const t = await task({ title: "File it", status: "todo", job: "ready:gstr1", dueAt: new Date(Date.now() - 60_000), workConversationId: chat });
  await updateTask(who, t.id, { status: "cancelled" });
  await startDueTasks();
  await cardAnswered(chat, true);
  expect((await get(t.id)).status).toBe("cancelled");
  expect(await reopen(chat)).toBe(true);
  expect((await get(t.id)).status).toBe("doing");
  expect(await reopen(chat)).toBe(false);
});

test("one put off till tomorrow that asks them something needs them now; one a restart cut off isn't left as doing", async () => {
  const chat = crypto.randomUUID();
  await db.insert(conversations).values({ id: chat, workspaceId: ws!.id, userId: user!.id, title: "x", kind: "background" });
  const t = await task({ title: "File it", status: "todo", job: "ready:gstr1", dueAt: new Date(Date.now() + 86_400_000), workConversationId: chat });
  await cardAsked(chat, "sign in to the site", "answer");
  expect(await get(t.id)).toMatchObject({ status: "waiting", waitingOn: "your answer: sign in to the site" });
  await cardAnswered(chat);
  await db.insert(messages).values({ id: crypto.randomUUID(), conversationId: chat, role: "user", parts: [{ type: "text", text: "Try again" }], createdAt: new Date(Date.now() - 13 * 3_600_000) });
  await pickUp(await get(t.id));
  expect(await get(t.id)).toMatchObject({ status: "waiting", waitingOn: "a fix: it was cut off" });
});

test("a restart picks up a job hours in, but not one it already picked up, or an old one", () => {
  const told = (text: string, hours: number) => ({ parts: [{ type: "text", text }], createdAt: new Date(Date.now() - hours * 3_600_000) });
  expect(picksUp(told("[Task] Do it", 0.75))).toBe(true);
  expect(picksUp(told("[Task] Do it", 6))).toBe(true);
  expect(picksUp(told("[Task] Do it", 13))).toBe(false);
  expect(picksUp(told(RESUMED, 0.1))).toBe(false);
  expect(picksUp(undefined)).toBe(false);
});

test("what its last words ask them, and only that", () => {
  const text = (t: string) => ({ type: "text", text: t });
  const step = { type: "tool-code" };
  const asks = (...p: { type: string; text?: string }[]) => questionIn(p);
  expect(asks(step, text("The site still shows ₹0 in Sharma's cash ledger, so the ₹13,790.50 isn't there yet. Should I write to Sharma Textiles, or wait and check again later?"))).toBe("Should I write to Sharma Textiles, or wait and check again later?");
  expect(asks(text("**How do you want to go on?**\n\n* Write to the client\n* Wait"))).toBe("How do you want to go on?");
  expect(asks(text("No sales in December. File a nil return?\n\nI'll wait for your answer."))).toBe("File a nil return?");
  expect(asks(text("1. Which bank?\n2. Which month?"))).toBe("Which month?");
  // said before it went on working, an address, nothing at all, a plain ending
  for (const p of [[text("Is it filed? Let me look."), step], [text("It's at https://x.in/r?fy=2026 now.")], [step], [], [text("Filed. The receipt is below.")], [text("Why it stopped? The page was slow.\nI opened it again.\nIt's filed now.")]]) expect([p, asks(...p)]).toEqual([p, null]);
});

test("doing isn't set from another chat on a job with its own: what they said goes there", async () => {
  const chat = crypto.randomUUID();
  await db.insert(conversations).values({ id: chat, workspaceId: ws!.id, userId: user!.id, title: "x", kind: "background" });
  const t = await task({ title: "File it", status: "waiting", waitingOn: "your answer: which?", job: "ready:gstr1", workConversationId: chat });
  expect(await tasksCommand(who, main, ["update", t.id, "--status", "doing"])).toContain("tasks answer");
  expect((await get(t.id)).status).toBe("waiting");
  expect(await tasksCommand(who, chat, ["answer", t.id, "no sales"])).toContain("you're in its chat");
  // a note posted from it names its chat
  expect(await tasksCommand(who, chat, ["answer", chat.slice(0, 8), "no sales"])).toContain("you're in its chat");
  await tasksCommand(who, chat, ["update", t.id, "--status", "todo", "--due", "2099-01-01"]);
  expect(await get(t.id)).toMatchObject({ status: "todo", waitingOn: null });
});

test("finished work is only to read, unless it says they must check it or made a file", async () => {
  const chat = async (parts: unknown[] = []) => {
    const id = crypto.randomUUID();
    await db.insert(conversations).values({ id, workspaceId: ws!.id, userId: user!.id, title: "job", kind: "background" });
    const [ask, reply] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(messages).values([{ id: ask, conversationId: id, role: "user", parts: [{ type: "text", text: "go" }] }, { id: reply, conversationId: id, role: "assistant", parentId: ask, parts, createdAt: new Date(Date.now() + 1000) }] as never);
    await db.update(conversations).set({ headId: reply }).where(eq(conversations.id, id));
    return id;
  };
  const read = await task({ status: "doing", workConversationId: await chat() });
  await tasksCommand(who, read.workConversationId!, ["done", read.id]);
  expect(await get(read.id)).toMatchObject({ status: "review", toCheck: false });
  const draft = await task({ status: "doing", workConversationId: await chat() });
  await tasksCommand(who, draft.workConversationId!, ["done", "--check", draft.id]);
  expect(await get(draft.id)).toMatchObject({ status: "review", toCheck: true });
  const made = await task({ status: "doing", workConversationId: await chat([{ type: "dynamic-tool", output: { saved: [{ filename: "a.pdf" }] } }, { type: "text", text: "**The report is ready**\n- 3 pages" }]) });
  await tasksCommand(who, made.workConversationId!, ["update", made.id, "--status", "done"]);
  await ended(made.id, made.workConversationId!, "a look");
  expect(await get(made.id)).toMatchObject({ status: "review", toCheck: true, summary: "The report is ready\n3 pages" });
  // a return that's filed: its receipt is nothing to look over. Without its number it isn't filed, and is
  await db.update(workspaces).set({ kind: "accounting" }).where(eq(workspaces.id, ws!.id));
  const packs = cloud.jobPacks;
  cloud.jobPacks = { accounting: [{ key: "ret", group: "Tax", name: "File it", hint: "", brief: "File it.", filing: true, proof: { files: [".pdf"], seen: "\\bAA\\d{12,13}[A-Z0-9]\\b", what: "receipt" } }] };
  for (const [said, toCheck] of [["ARN AA2770797835230P", false], ["Saved", true]] as const) {
    const t = await task({ status: "doing", job: "ready:ret", workConversationId: await chat([{ type: "dynamic-tool", output: { output: said, saved: [{ filename: "receipt.pdf" }] } }, { type: "text", text: "It's filed" }]) });
    await tasksCommand(who, t.workConversationId!, ["done", t.id]);
    await ended(t.id, t.workConversationId!, "a look");
    expect([said, await get(t.id)]).toMatchObject([said, { status: "review", toCheck }]);
  }
  cloud.jobPacks = packs;
});
