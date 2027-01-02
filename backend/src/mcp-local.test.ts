import { afterAll, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
// @ts-expect-error the app is plain JavaScript
import { LocalMcp } from "../../desktop/src/mcp.js";
import { attach, type Socket } from "./devices";
import { DeviceTransport } from "./mcp";

process.env.ENCRYPTION_KEY ??= "test-key-test-key-test-key-test-key";

// Every Mac made here goes offline after these tests: one left connected answers nothing else, and later files'
// lookups on the person's computers wait on it (browser-connection.test.ts timed out on the browser list)
const macs: EventEmitter[] = [];
afterAll(() => macs.forEach((events) => events.emit("close")));

// the Mac app's end: a real LocalMcp starting a real MCP server, reached through the device link
function mac(allow: boolean) {
  const events = new EventEmitter();
  macs.push(events);
  const app = new LocalMcp({ ask: async () => allow, allowed: () => [], remember: () => {}, emit: (m: object) => events.emit("message", JSON.stringify(m)) });
  const socket: Socket = {
    send: (d: string) => {
      const m = JSON.parse(d);
      if (m.m === "mcp.open") void app.open(m.p);
      else if (m.m === "mcp.send") app.send(m.p);
      else if (m.m === "mcp.close") app.close(m.p);
    },
    ping: () => {},
    close: () => {},
    terminate: () => {},
    on: ((e: string, fn: (...a: any[]) => void) => void events.on(e, fn)) as Socket["on"],
  };
  return { conn: attach({ id: crypto.randomUUID(), userId: "u1", name: "mac" }, socket), app };
}

// the app starts these through a Unix shell only (desktop/src/mcp.js); Windows without $SHELL has none yet
test.skipIf(process.platform === "win32" && !process.env.SHELL)("a local MCP server's tools can be listed and called through the device link", async () => {
  const { conn, app } = mac(true);
  const client = new Client({ name: "t", version: "1" });
  await client.connect(new DeviceTransport(conn, "k1", `bun ${import.meta.dir}/test-fixtures/echo-mcp.ts`));
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["echo"]);
  const r = (await client.callTool({ name: "echo", arguments: { text: "hi" } })) as { content: { text: string }[] };
  expect(r.content[0]!.text).toBe("you said hi");
  await client.close();
  app.closeAll();
});

test("when the person says no on their Mac, the reason comes back", async () => {
  const { conn } = mac(false);
  const t = new DeviceTransport(conn, "k2", "echo hi");
  const client = new Client({ name: "t", version: "1" });
  await expect(client.connect(t)).rejects.toThrow();
  expect(t.reason).toBe("the person said no on their Mac");
});
