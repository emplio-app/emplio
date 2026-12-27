import { expect, test } from "bun:test";
import { stepCountIs, streamText, tool } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { z } from "zod";
import { askLine, keepingSent, parseNextStep, promises, sameAsk, writeNextStep } from "./next-step";

const card = { summary: "Invoice sent to Acme, payment pending.", question: "Should I remind them on Friday?", buttons: ["Yes, remind them", "Not yet"] };

test("a well-formed card is read, even wrapped in a code fence", () => {
  expect(parseNextStep(JSON.stringify(card))).toEqual(card);
  expect(parseNextStep("```json\n" + JSON.stringify(card) + "\n```")).toEqual(card);
});

test("silence or a broken card shows nothing", () => {
  expect(parseNextStep("[SILENT]")).toBeNull();
  expect(parseNextStep('{"summary": "cut off')).toBeNull();
  expect(parseNextStep(JSON.stringify({ ...card, buttons: ["Only one"] }))).toBeNull();
  expect(parseNextStep(JSON.stringify({ ...card, question: "" }))).toBeNull();
});

test("a button that only promises an answer drops the card; a real go-ahead doesn't", () => {
  for (const b of ["Send the repo", "I'll share it", "I’ll type it", "Yes, I'll send them", "Share the link", "Tell you later", "Send my logo", "Name the repository"]) expect(promises(b)).toBe(true);
  for (const b of ["Yes, send it", "Send it", "Send the email", "Not yet", "Daily", "Weekly", "Yes, share it", "Yes, send them", "I'll decide later", "Let me think"]) expect(promises(b)).toBe(false);
  expect(parseNextStep(JSON.stringify({ ...card, buttons: ["Send the repo", "Not yet"] }))).toBeNull();
});

test("a reply's card is kept on its row: opening the chat later shows it, and closing it keeps it closed", async () => {
  const { db } = await import("./db");
  const { conversations, messages, users, workspaces } = await import("./db/schema");
  const { closeNextStep, nextStep } = await import("./chat");
  const { eq } = await import("drizzle-orm");
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `next-step-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `next-step-test-${tag}@example.com` }).returning();
  try {
    const chat = crypto.randomUUID();
    await db.insert(conversations).values({ id: chat, workspaceId: ws!.id, userId: user!.id, title: "t", kind: "main" });
    const card = { summary: "The email to Sarah is drafted.", question: "Send it now?", buttons: ["Yes, send it", "Not yet"] };
    await db.insert(messages).values([
      { id: `u-${tag}`, conversationId: chat, role: "user", parts: [{ type: "text", text: "draft it" }] },
      { id: `a-${tag}`, conversationId: chat, role: "assistant", parts: [{ type: "text", text: "Drafted. Send it?" }], parentId: `u-${tag}`, nextStep: { card } },
    ]);
    await db.update(conversations).set({ headId: `a-${tag}` }).where(eq(conversations.id, chat));
    const bill = { workspaceId: ws!.id, userId: user!.id, conversationId: chat };
    expect((await nextStep(bill)).card).toEqual(card);
    await closeNextStep(chat);
    expect((await nextStep(bill)).card).toBeNull();
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("a cache mark on an assistant message goes inside its text, where OpenRouter passes it on", async () => {
  const { markInText } = await import("./models");
  const cc = { type: "ephemeral" };
  const sent = JSON.stringify({ messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "Hello", cache_control: cc }] });
  expect(JSON.parse(markInText(sent)).messages[1]).toEqual({ role: "assistant", content: [{ type: "text", text: "Hello", cache_control: cc }] });
  // nothing marked: the body goes as it was
  const plain = JSON.stringify({ messages: [{ role: "assistant", content: "Hello" }], cache_control: cc });
  expect(markInText(plain)).toBe(plain);
});

test("the reply's own ask line becomes the card and never shows", async () => {
  let card: unknown = null;
  const parts = ["Your draft is ready.\n", "[as", "k: Send it to Sarah now? | Yes, send it", " | Not yet]"].map((text) => ({ type: "text-delta", id: "1", text }));
  const chunks = [{ type: "text-start", id: "1" }, ...parts, { type: "text-end", id: "1" }];
  const out: { type: string; text?: string }[] = [];
  await new ReadableStream({ start: (c) => (chunks.forEach((x) => c.enqueue(x)), c.close()) })
    .pipeThrough(askLine<{ type: string; id?: string; text?: string }>((c) => (card = c)))
    .pipeTo(new WritableStream({ write: (x) => void out.push(x) }));
  expect(out.filter((x) => x.type === "text-delta").map((x) => x.text).join("")).toBe("Your draft is ready.\n");
  expect(card).toEqual({ summary: "Send it to Sarah now?", question: "Send it to Sarah now?", buttons: ["Yes, send it", "Not yet"] });
});

test("an ask line written on the end of the reply's last line is taken out too", async () => {
  let card: unknown = null;
  const parts = ["Want me to have that drafted for your OK? [a", "sk: Draft the Proseware welcome email? | Yes, draft it | Not yet]"].map((text) => ({ type: "text-delta", id: "1", text }));
  const chunks = [{ type: "text-start", id: "1" }, ...parts, { type: "text-end", id: "1" }];
  const out: { type: string; text?: string }[] = [];
  await new ReadableStream({ start: (c) => (chunks.forEach((x) => c.enqueue(x)), c.close()) })
    .pipeThrough(askLine<{ type: string; id?: string; text?: string }>((c) => (card = c)))
    .pipeTo(new WritableStream({ write: (x) => void out.push(x) }));
  expect(out.filter((x) => x.type === "text-delta").map((x) => x.text).join("").trim()).toBe("Want me to have that drafted for your OK?");
  expect(card).toEqual({ summary: "Draft the Proseware welcome email?", question: "Draft the Proseware welcome email?", buttons: ["Yes, draft it", "Not yet"] });
});

test("sameAsk: a question reworded is the same; a new one isn't", () => {
  expect(sameAsk("Send you the bank check result when it's in?", "Want me to send the bank check result as soon as it's in?")).toBe(true);
  expect(sameAsk("Keep the Fabrikam reminder on hold", "Keep the Fabrikam reminder on hold")).toBe(true);
  expect(sameAsk("Want me to check on the Fabrikam invoice next?", "Want me to remind you about the AWS bill tomorrow morning?")).toBe(false);
  expect(sameAsk("Want me to check your bank for the Fabrikam ₹18,400 credit?", "Want me to chase Fabrikam once you've checked your bank statement?")).toBe(false);
});

test("the card is asked on exactly what the reply last sent, cut down or folded, its own steps included", async () => {
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
  const asked: { prompt: unknown[] }[] = [];
  let n = 0;
  const model = new MockLanguageModelV4({
    doStream: async (o) => {
      asked.push(o as never);
      const last = ++n === 3;
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            ...(last ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Done." }, { type: "text-end", id: "t" }] : [{ type: "tool-call", toolCallId: `c${n}`, toolName: "code", input: "{}" }]),
            { type: "finish", finishReason: { unified: last ? "stop" : "tool-calls", raw: undefined }, usage },
          ] as never[],
        }),
      };
    },
    doGenerate: async (o) => (asked.push(o as never), { content: [{ type: "text", text: "[SILENT]" }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }) as never,
  });
  const tools = { code: tool({ inputSchema: z.object({}), execute: async () => "ok" }) };
  const sent = { instructions: "old notes", messages: [{ role: "user" as const, content: "a long story" }, { role: "assistant" as const, content: "read" }, { role: "user" as const, content: "go" }] };
  // the second step cuts the chat and changes the notes, as trimSteps and a fold do
  const result = streamText({ model, tools, ...sent, stopWhen: stepCountIs(5), prepareStep: keepingSent(sent, async ({ messages }) => (n === 1 ? { instructions: "new notes", messages: messages.slice(2) } : {})) });
  await result.consumeStream();
  await writeNextStep({ model, tools, providerOptions: {} }, sent.instructions, [...sent.messages, ...(await result.response).messages]);
  const plain = (p: unknown[]) => JSON.parse(JSON.stringify(p));
  const [last, card] = [plain(asked[2]!.prompt), plain(asked[3]!.prompt)];
  expect(card.slice(0, last.length)).toEqual(last);
  // the reply, then the ask
  expect(card.length).toBe(last.length + 2);
  expect(last[0]).toMatchObject({ role: "system", content: "new notes" });
});
