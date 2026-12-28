import { expect, test } from "bun:test";
import { wrapLanguageModel } from "ai";
import { retryQuiet } from "./models";

type Part = Record<string, unknown> & { type: string };
const USAGE = { inputTokens: {}, outputTokens: {} };
const step = (id: string, code: string) => [{ type: "tool-input-start", id, toolName: "code" }, { type: "tool-input-delta", id, delta: code }, { type: "tool-input-end", id }, { type: "tool-call", toolCallId: id, toolName: "code", input: code }] as Part[];
const END = { type: "finish", finishReason: { unified: "stop" }, usage: USAGE } as Part;
// each call gives its parts, then ends, or goes quiet with its line open. null: it never begins
async function run(calls: ({ parts: Part[]; hangs?: boolean } | null)[], tries = 2, quiet = { writing: 30, thinking: 60 }) {
  let n = 0;
  const signals: AbortSignal[] = [];
  const model = wrapLanguageModel({
    model: {
      specificationVersion: "v4", provider: "fake", modelId: "fake", supportedUrls: {},
      doGenerate: async () => { throw new Error("no"); },
      doStream: async (o: { abortSignal: AbortSignal }) => {
        signals.push(o.abortSignal);
        const call = calls[n++];
        if (!call) return new Promise(() => {});
        return { stream: new ReadableStream({ start(c) { call.parts.forEach((p) => c.enqueue(p)); if (!call.hangs) c.close(); } }) };
      },
    } as never,
    middleware: retryQuiet(quiet, tries),
  });
  const { stream } = await model.doStream({ prompt: [] });
  const got: Part[] = [];
  for await (const p of stream as unknown as AsyncIterable<Part>) got.push(p);
  return { got, n, signals };
}
const START = { type: "stream-start", warnings: [] } as Part;

test("a step cut off halfway is asked for again, in the same place, and the quiet call is dropped", async () => {
  const { got, n, signals } = await run([{ parts: [START, ...step("a", "half").slice(0, 2)], hangs: true }, { parts: [START, ...step("b", "whole"), END] }]);
  expect(n).toBe(2);
  expect(signals.map((s) => s.aborted)).toEqual([true, false]);
  expect(got.filter((p) => p.type === "stream-start")).toHaveLength(1);
  expect(got.filter((p) => p.type === "tool-call")).toEqual([{ type: "tool-call", toolCallId: "a", toolName: "code", input: "whole" }]);
  expect(got.at(-1)!.type).toBe("finish");
});

test("half a step waits the short time, though the thinking before it was never closed", async () => {
  const at = Date.now();
  await run([{ parts: [START, { type: "reasoning-start", id: "r" }, ...step("a", "half").slice(0, 2)], hangs: true }, { parts: [START, ...step("b", "whole"), END] }], 2, { writing: 30, thinking: 5000 });
  expect(Date.now() - at).toBeLessThan(2000);
});

test("a step already asked for is never asked for twice", async () => {
  const { got, n } = await run([{ parts: [START, ...step("a", "press FILE"), ...step("b", "half").slice(0, 2)], hangs: true }]);
  expect(n).toBe(1);
  expect(got.filter((p) => p.type === "tool-call")).toHaveLength(1);
  expect(got.at(-1)).toMatchObject({ type: "finish", finishReason: { unified: "tool-calls" } });
});

test("one that never begins is asked again; quiet every time, the reply fails", async () => {
  expect((await run([null, { parts: [START, END] }])).n).toBe(2);
  const half = { parts: [START, { type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Hi" }], hangs: true };
  await expect(run([half, half, half])).rejects.toThrow("stopped answering");
});

test("all said but the line left open: done, not asked again", async () => {
  expect((await run([{ parts: [START, END], hangs: true }])).n).toBe(1);
});
