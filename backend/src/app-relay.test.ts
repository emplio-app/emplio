import { expect, test } from "bun:test";
import { attach } from "./devices";

process.env.WEBHOOK_URL = "https://emplio.example"; // live answers on (not a localhost server)
const { liveFor } = await import("./sandbox");

test("a request over a Mac's link is answered only for that Mac's own commands", async () => {
  const sent: unknown[] = [];
  const handlers: Record<string, (data?: unknown) => void> = {};
  const socket = { send: (s: string) => sent.push(JSON.parse(s)), ping() {}, close() {}, terminate() {}, on: (e: string, fn: (d?: unknown) => void) => void (handlers[e] = fn) };
  attach({ id: "dev1", userId: "u", name: "Mac", platform: "darwin" }, socket);
  const session = { workspaceId: "w", conversationId: "c", user: { id: "u", name: "A", email: "a@example.com" } } as never;
  const mine = liveFor(session, { id: "local:dev1:w" } as never, "k1", false, false)!;
  const other = liveFor(session, { id: "local:dev2:w" } as never, "k2", false, false)!;
  handlers.message!(JSON.stringify({ ev: "live", rid: 1, token: mine.token, tag: "WORK" }));
  handlers.message!(JSON.stringify({ ev: "live", rid: 2, token: other.token, tag: "WORK" }));
  await Bun.sleep(20);
  expect(sent).toContainEqual({ m: "live.answer", p: { rid: 1, status: 202, text: "" } });
  expect(sent).toContainEqual({ m: "live.answer", p: { rid: 2, status: 403, text: "" } });
  handlers.close!();
});
