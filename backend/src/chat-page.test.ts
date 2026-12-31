import { expect, test } from "bun:test";
import { forScreen, pageStart } from "./chat";

test("a page starts on someone's message, so a prompt and its reply stay together", () => {
  const path = ["user", "assistant", "assistant", "user", "assistant", "assistant"].map((role) => ({ role }));
  expect(pageStart(path, 6, 2)).toBe(3);
  expect(pageStart(path, 3, 2)).toBe(0);
  expect(pageStart(path, 6, 100)).toBe(0);
});

test("the screen gets thinking with words, no provider data, and code only for the console, long logs on request", () => {
  const long = "x".repeat(501);
  const parts = [
    { type: "reasoning", text: "", providerMetadata: { sealed: 1 } },
    { type: "reasoning", text: "shown", providerMetadata: { big: 1, emplio: { ms: 3200 } } },
    { type: "text", text: "hi", providerMetadata: { big: 1 } },
    { type: "tool-bash", toolCallId: "a", input: { command: long, description: "d" }, output: { output: long, exitCode: 0, plan: [1] }, callProviderMetadata: { big: 1 }, resultProviderMetadata: { big: 1 } },
    { type: "tool-bash", toolCallId: "b", input: { command: "ls" }, output: { output: "ok", did: [{ text: "Reading a.pdf" }] } },
  ];
  const theirs = forScreen("m1", parts) as Record<string, any>[];
  expect(theirs[2]).toEqual({ type: "tool-bash", toolCallId: "a", input: { description: "d" }, output: { exitCode: 0, plan: [1] } });
  expect(theirs[3]).toEqual({ type: "tool-bash", toolCallId: "b", input: {}, output: { did: [{ text: "Reading a.pdf" }] } });
  const [thought, text, tool, small] = forScreen("m1", parts, true) as Record<string, any>[];
  expect(thought).toEqual({ type: "reasoning", text: "shown", ms: 3200 });
  expect(text).toEqual({ type: "text", text: "hi" });
  expect(tool!.cut).toBe("m1");
  expect(tool!.input).toEqual({ command: `${"x".repeat(500)}…`, description: "d" });
  expect(tool!.output.output).toBeUndefined();
  // what the chat draws from a command stays
  expect(tool!.output.exitCode).toBe(0);
  expect(tool!.output.plan).toEqual([1]);
  expect(tool!.callProviderMetadata).toBeUndefined();
  expect(tool!.resultProviderMetadata).toBeUndefined();
  expect(small).toEqual({ type: "tool-bash", toolCallId: "b", input: { command: "ls" }, output: { output: "ok", did: [{ text: "Reading a.pdf" }] } });
});

test("thinking is timed, keeping the provider's own data", async () => {
  const { timeThinking } = await import("./chat");
  const chunks = [
    { type: "reasoning-start", id: "r", providerMetadata: { anthropic: { a: 1 } } },
    { type: "reasoning-end", id: "r" },
  ];
  const out: any[] = [];
  await new ReadableStream({ start: (c) => (chunks.forEach((x) => c.enqueue(x)), c.close()) })
    .pipeThrough(timeThinking<any>())
    .pipeTo(new WritableStream({ write: (c) => void out.push(c) }));
  expect(out[1].providerMetadata.anthropic).toEqual({ a: 1 });
  expect(typeof out[1].providerMetadata.emplio.ms).toBe("number");
});
