import { expect, test } from "bun:test";
import type { UIMessageChunk } from "ai";
import { addApp, catchUp, doingNow, follow, notify, onScreen, paced, settle } from "./live";

test("catching up joins words and keeps only a command's latest progress", () => {
  const chunks = [
    { type: "text-start", id: "a" },
    { type: "text-delta", id: "a", delta: "Hello " },
    { type: "text-delta", id: "a", delta: "there" },
    { type: "text-end", id: "a" },
    { type: "tool-input-start", toolCallId: "t", toolName: "bash" },
    { type: "tool-input-delta", toolCallId: "t", inputTextDelta: "{\"a\":" },
    { type: "tool-input-delta", toolCallId: "t", inputTextDelta: "1}" },
    { type: "tool-output-available", toolCallId: "t", output: 1, preliminary: true },
    { type: "tool-output-available", toolCallId: "t", output: 2, preliminary: true },
  ] as UIMessageChunk[];
  expect(catchUp(chunks)).toEqual([
    { type: "text-start", id: "a" },
    { type: "text-delta", id: "a", delta: "Hello there" },
    { type: "text-end", id: "a" },
    { type: "tool-input-start", toolCallId: "t", toolName: "bash" },
    { type: "tool-input-delta", toolCallId: "t", inputTextDelta: "{\"a\":1}" },
    { type: "tool-output-available", toolCallId: "t", output: 2, preliminary: true },
  ] as UIMessageChunk[]);
});

test("a nudge names the lists that changed, to each of the person's open apps", () => {
  const got: string[] = [];
  const socket = { OPEN: 1, readyState: 1, send: (s: string) => got.push(s), on: () => {} } as never;
  addApp("u-live-test", socket);
  notify("u-live-test", ["tasks"]);
  expect(got.map((s) => JSON.parse(s))).toEqual([{ type: "changed", what: ["tasks"] }]);
});

test("what a running reply is doing is its latest action's own words, and nothing once it's over", async () => {
  const chunks = [
    { type: "tool-input-available", toolCallId: "1", toolName: "code", input: { description: "Opening the store", code: "x" } },
    { type: "tool-input-available", toolCallId: "2", toolName: "code", input: { description: "Taking a picture of the cart", code: "x" } },
    { type: "tool-output-available", toolCallId: "2", output: "ok" },
    { type: "tool-input-available", toolCallId: "3", toolName: "read", input: { path: "a.md" } },
  ];
  const reply = follow("doing-now", "nobody", new ReadableStream({ start: (c) => (chunks.forEach((x) => c.enqueue(x as never)), c.close()) }));
  await Bun.sleep(20);
  expect(doingNow("doing-now")).toBe("Taking a picture of the cart");
  settle("doing-now", reply);
  expect(doingNow("doing-now")).toBeNull();
});

test("a reply being written shows what a step is, never its code or what that printed", () => {
  const screen = onScreen();
  const input = { description: 'Counting "June" rows', code: "SECRET", timeout: 60 };
  const written = JSON.stringify(input);
  const chunks = [
    { type: "tool-input-start", toolCallId: "1", toolName: "code" },
    ...(written.match(/.{1,7}/g) ?? []).map((inputTextDelta) => ({ type: "tool-input-delta", toolCallId: "1", inputTextDelta })),
    { type: "tool-input-available", toolCallId: "1", toolName: "code", input },
    { type: "tool-output-available", toolCallId: "1", output: { did: [{ text: "Reading a.pdf", on: true }], now: "Reading a.pdf" }, preliminary: true },
    { type: "tool-output-available", toolCallId: "1", output: { output: "SECRET", note: "SECRET", exitCode: 0, did: [{ text: "Reading a.pdf" }] } },
    { type: "tool-output-error", toolCallId: "1", errorText: "SECRET" },
    { type: "tool-input-start", toolCallId: "2", toolName: "read" },
    { type: "tool-input-delta", toolCallId: "2", inputTextDelta: '{"path":"a.md"}' },
  ] as UIMessageChunk[];
  const out = chunks.map(screen).filter((c) => !!c) as any[];
  expect(JSON.stringify(out)).not.toContain("SECRET");
  const typed = out.filter((c) => c.type === "tool-input-delta" && c.toolCallId === "1");
  expect(typed.map((c) => c.inputTextDelta)).toEqual([`{"description":${JSON.stringify(input.description)}`]);
  expect(out.find((c) => c.type === "tool-input-available").input).toEqual({ description: input.description, timeout: 60 });
  expect(out.filter((c) => c.type === "tool-output-available").at(-1).output).toEqual({ exitCode: 0, did: [{ text: "Reading a.pdf" }] });
  // other tools go as they are
  expect(out.at(-1)).toEqual(chunks.at(-1));
});

test("words come out evenly, never hold up the reply, and all of them are there when a step starts", async () => {
  const words = Array.from({ length: 60 }, (_, i) => ({ type: "reasoning-delta", id: "r", delta: `w${i} ` }));
  let sentBy = 0;
  let stepBy = 0;
  const began = Date.now();
  async function* reply() {
    yield* words.slice(0, 30);
    await Bun.sleep(100);
    yield* words.slice(30);
    yield { type: "tool-input-start", toolCallId: "t", toolName: "code" };
    yield { type: "text-delta", id: "a", delta: "All  done\n\nnow " };
    sentBy = Date.now() - began;
  }
  const got: UIMessageChunk[] = [];
  for await (const c of paced(reply() as never)) {
    if (c.type === "tool-input-start") stepBy = Date.now() - began;
    got.push(c);
  }
  expect(sentBy).toBeLessThan(150);
  expect(stepBy).toBeLessThan(200);
  const step = got.findIndex((c) => c.type === "tool-input-start");
  const said = (cs: UIMessageChunk[]) => cs.map((c) => ("delta" in c ? c.delta : "")).join("");
  expect(said(got.slice(0, step))).toBe(words.map((w) => w.delta).join(""));
  expect(said(got.slice(step))).toBe("All  done\n\nnow ");
  const broken = (async function* () { yield words[0]; throw new Error("cut off"); })();
  expect((async () => { for await (const _ of paced(broken as never)); })()).rejects.toThrow("cut off");
});
