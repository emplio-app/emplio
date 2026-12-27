import { afterAll, beforeAll, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { conversations, jobTools, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { brokenIn, goEnded, goOf, sameWork, takeOver } from "./job-tools";
import { makesTools, TOOL_MODEL } from "./models";
import { addJob, updateJob } from "./saved-jobs";

// against the local database, with no model; the business has no files, so no tool of its list is ever found
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `job-tools-${tag}` }).returning();
const [owner] = await db.insert(users).values({ email: `job-tools-${tag}@example.com`, name: "owner" }).returning();
await db.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: owner!.id, role: "owner" });
const w = { workspaceId: ws!.id, userId: owner!.id, role: "owner" as const };
let key = "";
beforeAll(async () => void (key = (await addJob(w, { name: "Chase payments", brief: "Find what is unpaid, then write a reminder for each" })).key));
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, owner!.id));
});
const start = async () => {
  const [c] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, title: "x" }).returning();
  await db.insert(tasks).values({ workspaceId: ws!.id, title: "x", requesterId: owner!.id, status: "doing", job: key, workConversationId: c!.id });
  return c!.id;
};
const status = (chatId: string, s: "review" | "cancelled") => db.update(tasks).set({ status: s }).where(eq(tasks.workConversationId, chatId));
const row = () => db.query.jobTools.findFirst({ where: and(eq(jobTools.workspaceId, ws!.id), eq(jobTools.job, key)) });

test("one first go works the tools out, the rest run cheap until the brief changes or a tool breaks", async () => {
  const [a, b] = [await start(), await start()];
  const both = await Promise.all([goOf(w, a, true), goOf(w, b, true)]);
  expect(both.filter((g) => g.learning)).toHaveLength(1);
  const [learner, other] = both[0]!.learning ? [a, b] : [b, a];
  // it stays on the strong model for the whole chat, and nothing is settled while it waits on the person
  expect((await goOf(w, learner, false)).learning).toBe(true);
  await goEnded(w, learner, [], async () => []);
  expect((await row())!.learned).toBeNull();
  // stopped: the next go takes it over
  await status(learner, "cancelled");
  const c = await start();
  expect((await goOf(w, c, true)).learning).toBe(true);
  await status(c, "review");
  await goEnded(w, c, [], async () => []);
  expect((await row())!.learned).toContain("unpaid");
  expect(await goOf(w, await start(), true)).toMatchObject({ learning: false, note: expect.stringContaining("leave the task as it is") });
  // the free models make no tools
  expect(await goOf(w, await start(), true, false)).toEqual({ learning: false, note: null });
  // a word put right changes nothing, a new step does
  await updateJob(w, key, { brief: "Find what's unpaid, then write a reminder for each" });
  expect((await goOf(w, await start(), true)).learning).toBe(false);
  await updateJob(w, key, { brief: "Find what is unpaid, then write a reminder for each and log it in the sheet" });
  const d = await start();
  expect((await goOf(w, d, true)).learning).toBe(true);
  await status(d, "review");
  await goEnded(w, d, [], async () => []);
  // one on its list stops working in a later go
  await db.update(jobTools).set({ tools: ["billing.unpaid"] }).where(eq(jobTools.workspaceId, ws!.id));
  await goEnded(w, other, [{ input: { code: "emplio.tools.billing.unpaid()" }, output: { exitCode: 1, output: "Error: emplio.tools.billing.unpaid stopped: page changed" } }], async () => []);
  expect(await row()).toMatchObject({ learned: null, broken: ["billing.unpaid"] });
  const again = await goOf(w, await start(), true);
  expect(again.note).toContain("billing.unpaid stopped working");
});

test("a tool is broken when it stopped and never came right, not when it waits on the person", () => {
  const step = (output: string, exitCode = 1) => ({ input: { code: "await emplio.tools.mail.send(1)" }, output: { output, exitCode } });
  const stopped = "Error: emplio.tools.mail.send stopped: no such page";
  expect(brokenIn([step(stopped)])).toEqual(["mail.send"]);
  expect(brokenIn([step(stopped), step("sent", 0)])).toEqual([]);
  expect(brokenIn([step("emplio.tools.mail.send stopped: It runs by itself once Asha allows it")])).toEqual([]);
  // naming it in a report on what went wrong isn't it working again
  expect(brokenIn([step(stopped), { input: { code: "await emplio.report(\"mail failed\", { input: 'emplio.tools.mail.send(1) stopped' })" }, output: { output: "ok", exitCode: 0 } }])).toEqual(["mail.send"]);
  expect(sameWork("Send teh report", "Send the report")).toBe(true);
  expect(sameWork("Send the report", "Draft the report and wait for a yes")).toBe(false);
});

test("a go the cheap model couldn't finish is carried on by Sonnet in the same chat, once", async () => {
  await db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.workspaceId, ws!.id));
  const first = await start();
  await goOf(w, first, true);
  // Sonnet's own first go has nobody to take it over
  expect(await takeOver(w, first, async () => [])).toBeNull();
  await status(first, "review");
  await goEnded(w, first, [], async () => []);
  const chat = await start();
  expect((await goOf(w, chat, true)).learning).toBe(false);
  const stopped = { input: { code: "emplio.tools.billing.unpaid()" }, output: { exitCode: 1, output: "Error: emplio.tools.billing.unpaid stopped: page changed" } };
  const over = await takeOver(w, chat, async () => [stopped]);
  expect(over).toContain("never do it twice");
  expect(over).toContain("billing.unpaid stopped working");
  // so its next reply is on Sonnet
  expect((await goOf(w, chat, false)).learning).toBe(true);
  expect(await takeOver(w, chat, async () => [])).toBeNull();
  await status(chat, "review");
  await goEnded(w, chat, [], async () => [stopped]);
  expect(await row()).toMatchObject({ learned: expect.any(String), learningIn: null, broken: [], tools: [] });
});

test("only Sonnet or better keeps tools", () => {
  expect(["anthropic/claude-sonnet-5.5", "anthropic/claude-opus-5.5", TOOL_MODEL].map(makesTools)).toEqual([true, true, true]);
  expect(["anthropic/claude-haiku-5.5", "openrouter/free"].map(makesTools)).toEqual([false, false]);
});
