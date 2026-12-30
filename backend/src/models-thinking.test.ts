// Claude refusing earlier thinking because the chat before it changed (models.ts retryUnthought).
import { expect, test } from "bun:test";
import { APICallError, wrapLanguageModel } from "ai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { retryUnthought } from "./models";

const REFUSED = "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.";
const thought = { openrouter: { reasoning_details: [{ type: "reasoning.text", text: "hm", signature: "s", format: "anthropic-claude-v1", index: 0 }] } };
const prompt = [
  { role: "user", content: [{ type: "text", text: "hi" }] },
  { role: "assistant", content: [{ type: "reasoning", text: "hm", providerOptions: thought }, { type: "tool-call", toolCallId: "c", toolName: "code", input: {}, providerOptions: thought }], providerOptions: thought },
  { role: "tool", content: [{ type: "tool-result", toolCallId: "c", toolName: "code", output: { type: "text", value: "3" } }] },
] as never;

// OpenRouter's real provider on a host that answers with `error` while any thinking is sent
const on = (error: string, sent: string[]) =>
  wrapLanguageModel({
    model: createOpenRouter({
      apiKey: "x",
      fetch: (async (_url: unknown, init: RequestInit) => {
        const body = String(init.body);
        sent.push(body);
        if (body.includes("reasoning_details")) return Response.json({ error: { message: "Provider returned error", code: 400, metadata: { raw: error } } }, { status: 400 });
        if (JSON.parse(body).stream) return new Response('data: {"id":"1","choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
        return Response.json({ id: "1", model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
      }) as never,
    })("m"),
    middleware: [retryUnthought()],
  });

test("refused earlier thinking: asked again without it, the step and its result kept", async () => {
  for (const how of ["doGenerate", "doStream"] as const) {
    const sent: string[] = [];
    await on(REFUSED, sent)[how]({ prompt });
    expect(sent.length).toBe(2);
    expect(sent[1]).toContain('"tool_calls"');
    expect(sent[1]).toContain('"tool_call_id":"c"');
  }
});

test("any other refusal fails as before", async () => {
  const sent: string[] = [];
  const e = await Promise.resolve(on("max_tokens is too large", sent).doGenerate({ prompt })).catch((e) => e);
  expect(APICallError.isInstance(e)).toBe(true);
  expect(sent.length).toBe(1);
});
