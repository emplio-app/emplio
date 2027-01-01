import { afterAll, beforeAll, expect, test } from "bun:test";
import { MODEL_IDS } from "@emplio/shared";
import { and, eq } from "drizzle-orm";
import { cloud } from "./cloud";
import { db } from "./db";
import { approvals, conversations, jobTools, messages, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { brokenIn, endedFailing, goEnded, goOf, lacking, proven, sameWork, takeOver } from "./job-tools";
import { makesTools, TOOL_MODEL } from "./models";
import { addJob, updateJob } from "./saved-jobs";
import { repliedIn } from "./tasks";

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

test("ended on something that failed, not on one it got past", () => {
  const ran = (exitCode: number, output = "") => ({ type: "tool-code", output: { exitCode, output } });
  expect(endedFailing([ran(1), ran(0), { output: undefined }])).toBe(false);
  expect(endedFailing([])).toBe(false);
  expect(endedFailing([ran(0), ran(1)])).toBe(true);
  expect(endedFailing([ran(0), { state: "output-error" }])).toBe(true);
  expect(endedFailing([ran(1, "emplio.tools.gst.openReturn stopped: no button"), ran(0)])).toBe(true);
});

test("one first go works the tools out, the rest run cheap until the brief changes or a tool breaks", async () => {
  const [a, b] = [await start(), await start()];
  const both = await Promise.all([goOf(w, a, true), goOf(w, b, true)]);
  expect(both.filter((g) => g.learning)).toHaveLength(1);
  // the cheap model works them out
  expect(both.some((g) => g.strong)).toBe(false);
  const [learner, other] = both[0]!.learning ? [a, b] : [b, a];
  // it may keep tools for the whole chat, and nothing is settled while it waits on the person
  expect(await goOf(w, learner, false)).toMatchObject({ learning: true, strong: false });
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
  expect(await goOf(w, await start(), true, false)).toEqual({ learning: false, strong: false, note: null });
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
  expect(again).toMatchObject({ learning: true, strong: false, note: expect.stringContaining("billing.unpaid stopped working") });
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
  await db.update(jobTools).set({ broken: [], learned: null, learningIn: null }).where(eq(jobTools.workspaceId, ws!.id));
  expect(await goOf(w, first, true)).toMatchObject({ learning: true, strong: false });
  // a first go that got stuck is taken over too, once
  const told = await takeOver(w, first, async () => []);
  expect(told).toContain("got stuck");
  await db.insert(messages).values({ id: crypto.randomUUID(), conversationId: first, role: "user", parts: [{ type: "text", text: told! }] });
  expect(await goOf(w, first, false)).toMatchObject({ learning: true, strong: true });
  expect(await takeOver(w, first, async () => [])).toBeNull();
  await status(first, "review");
  await goEnded(w, first, [], async () => []);
  const chat = await start();
  expect((await goOf(w, chat, true)).learning).toBe(false);
  const stopped = { input: { code: "emplio.tools.billing.unpaid()" }, output: { exitCode: 1, output: "Error: emplio.tools.billing.unpaid stopped: page changed" } };
  const over = await takeOver(w, chat, async () => [stopped]);
  expect(over).toContain("never do it twice");
  expect(over).toContain("billing.unpaid stopped working");
  await db.insert(messages).values({ id: crypto.randomUUID(), conversationId: chat, role: "user", parts: [{ type: "text", text: over! }] });
  // so its next reply is on Sonnet
  expect(await goOf(w, chat, false)).toMatchObject({ learning: true, strong: true });
  expect(await takeOver(w, chat, async () => [])).toBeNull();
  await status(chat, "review");
  await goEnded(w, chat, [], async () => [stopped]);
  expect(await row()).toMatchObject({ learned: expect.any(String), learningIn: null, broken: [], tools: [] });
});

test("a go waiting on an OK isn't stuck: nobody takes it over", async () => {
  await db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.workspaceId, ws!.id));
  const chat = await start();
  await db.update(conversations).set({ kind: "background" }).where(eq(conversations.id, chat));
  await goOf(w, chat, true);
  await db.insert(approvals).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, conversationId: chat, showIn: chat, card: { action: "x", app: "x", appName: "x", title: "Press FILE", input: {} } as never });
  await repliedIn(chat, { userId: owner!.id, userName: "owner" }, false);
  expect((await db.query.tasks.findFirst({ where: eq(tasks.workConversationId, chat) }))!.status).toBe("waiting");
  expect(await db.query.messages.findFirst({ where: eq(messages.conversationId, chat) })).toBeUndefined();
});

test("a go that asks them something waits for their answer: nobody takes it over, whatever had failed", async () => {
  await db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.workspaceId, ws!.id));
  const chat = await start();
  await db.update(conversations).set({ kind: "background" }).where(eq(conversations.id, chat));
  await goOf(w, chat, true);
  const id = crypto.randomUUID();
  const failed = { type: "tool-code", state: "output-available", toolCallId: "1", input: {}, output: { exitCode: 1, output: "emplio.tools.gst.openReturn stopped: no button" } };
  await db.insert(messages).values({ id, conversationId: chat, role: "assistant", parts: [failed, { type: "text", text: "There's no cash yet. Should I write to them, or wait?" }] } as never);
  await db.update(conversations).set({ headId: id }).where(eq(conversations.id, chat));
  await repliedIn(chat, { userId: owner!.id, userName: "owner" }, false);
  expect(await db.query.tasks.findFirst({ where: eq(tasks.workConversationId, chat) })).toMatchObject({ status: "waiting", waitingOn: "your answer: Should I write to them, or wait?" });
  expect(await db.query.messages.findMany({ where: eq(messages.conversationId, chat) })).toHaveLength(1);
});

test("a job whose result is there already isn't taken over for what they ask next", async () => {
  await db.update(tasks).set({ status: "cancelled" }).where(eq(tasks.workspaceId, ws!.id));
  const chat = await start();
  await db.update(tasks).set({ job: "ready:gstr1" }).where(eq(tasks.workConversationId, chat));
  const filed = [{ output: { output: "ARN AA2748988291822P", saved: [{ filename: "GSTR1.pdf" }] } }];
  const packs = cloud.jobPacks;
  cloud.jobPacks = { other: [{ key: "gstr1", name: "File GSTR-1", brief: "File it", hint: "", group: "GST", proof: { files: [".pdf"], seen: "ARN AA", what: "ARN" } }] };
  try {
    expect(await takeOver(w, chat, async () => filed)).toBeNull();
    expect([await proven(w, chat, async () => filed), await proven(w, chat, async () => [])]).toEqual([true, false]);
    expect(await takeOver(w, chat, async () => [])).toContain("got stuck");
  } finally {
    cloud.jobPacks = packs;
  }
});

test("a tool that stops to ask for their OK or a code hasn't failed", () => {
  const out = (why: string) => [{ input: { code: "await emplio.tools.gst.fileIt()" }, output: { exitCode: 1, output: `Error: emplio.tools.gst.fileIt stopped: ${why}` } }];
  expect(brokenIn(out('"FILE GSTR-1" wasn\'t pressed: it can\'t be undone, so the person is asked first'))).toEqual([]);
  expect(brokenIn(out("Asha is asked for it once this program ends"))).toEqual([]);
  expect(brokenIn(out("error: Asked Asha on a card to allow POST /send on api.example.com. If they tap Allow")))
    .toEqual([]);
  expect(brokenIn(out("browser press: that isn't there"))).toEqual(["gst.fileIt"]);
});

test("a job called done shows its result, or it isn't", () => {
  const filed = { files: [".pdf"], seen: "\\bAA\\d{12,13}[A-Z0-9]\\b", what: "ARN" };
  const pdf = { output: { output: "", saved: [{ filename: "GSTR1.PDF" }] } };
  const arn = { output: { output: "Filed. ARN AA2748988291822P" } };
  expect(lacking(filed, [pdf, arn])).toBeNull();
  expect(lacking(filed, [arn])).toBe("ARN");
  // only said by the AI, never printed by a step
  expect(lacking(filed, [pdf, { output: { output: "press FILE" } }])).toBe("ARN");
});

test("outside a job, only Sonnet or better keeps tools", () => {
  expect([MODEL_IDS.sonnet, MODEL_IDS.opus, TOOL_MODEL].map(makesTools)).toEqual([true, true, true]);
  expect([MODEL_IDS.haiku, MODEL_IDS.free].map(makesTools)).toEqual([false, false]);
});
