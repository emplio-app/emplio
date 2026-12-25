import { expect, test } from "bun:test";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// 16 bytes in plain base64, as a real browser insists
const realKey = (req: Request) => {
  const key = req.headers.get("sec-websocket-key") ?? "";
  return /^[A-Za-z0-9+/]{22}==$/.test(key) && Buffer.from(key, "base64").toString("base64") === key;
};

// python/near.py between a stand-in browser that answers and writes down what it's asked, and a stand-in agent-browser
async function between(answers: (method: string, params: any) => unknown) {
  const asked: string[] = [];
  const browser = Bun.serve({
    port: 0,
    fetch: (req, s) => (new URL(req.url).pathname === "/json/version" ? Response.json({ webSocketDebuggerUrl: `ws://127.0.0.1:${s.port}/devtools?token=t` }) : realKey(req) && s.upgrade(req) ? undefined : new Response("no", { status: 400 })),
    websocket: {
      perMessageDeflate: true,
      message(ws, data) {
        const m = JSON.parse(String(data));
        asked.push(m.method + (m.params?.expression ? ` ${m.params.expression}` : ""));
        const a = answers(m.method, m.params);
        ws.send(JSON.stringify({ id: m.id, ...(a instanceof Error ? { error: { message: a.message } } : { result: a ?? {} }), sessionId: m.sessionId }), true);
        if (m.method === "Page.navigate") ws.send(JSON.stringify({ method: "Page.loadEventFired", params: {} }));
        if (m.method === "Test.end") ws.close();
      },
    },
  });
  const file = join(mkdtempSync(join(tmpdir(), "near-")), "near");
  const near = Bun.spawn(["python3", join(import.meta.dir, "python/near.py"), file], { env: { PATH: process.env.PATH!, BROWSER_CDP_URL: `http://127.0.0.1:${browser.port}` }, stderr: "inherit" });
  while (!existsSync(file)) await Bun.sleep(20);
  const url = readFileSync(file, "utf8");
  const ws = new WebSocket(url);
  await new Promise((r) => (ws.onopen = r));
  let n = 0;
  const waiting = new Map<number, (m: any) => void>();
  const events: string[] = [];
  let ended = false;
  ws.onclose = () => (ended = true);
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id) waiting.get(m.id)!(m);
    else events.push(m.method);
  };
  const ask = (method: string, params?: unknown) => new Promise<any>((r) => (waiting.set(++n, r), ws.send(JSON.stringify({ id: n, method, params, sessionId: "s" }))));
  return { ask, asked, events, url, ended: () => ended, stop: () => (ws.close(), near.kill(), browser.stop(true)) };
}

const SCAN = "(mark [data-__ab-ci])";
const UNMARK = "(document.querySelectorAll('[data-__ab-ci]'))";
const look = async (ask: (m: string, p?: unknown) => Promise<any>) => {
  await ask("Browser.getVersion");
  await ask("DOM.enable");
  await ask("Accessibility.enable");
  const frames = await ask("Page.getFrameTree");
  const tree = await ask("Accessibility.getFullAXTree", {});
  await ask("Runtime.evaluate", { awaitPromise: false, expression: SCAN });
  const { nodeId } = (await ask("DOM.getDocument", { depth: 0 })).result.root;
  const { nodeIds } = (await ask("DOM.querySelectorAll", { nodeId, selector: "[data-__ab-ci]" })).result;
  const named = [];
  for (const id of nodeIds) named.push((await ask("DOM.describeNode", { nodeId: id })).result.name);
  await ask("Runtime.evaluate", { awaitPromise: false, expression: UNMARK });
  const url = await ask("Runtime.evaluate", { awaitPromise: true, expression: "location.href", returnByValue: true });
  return { frames: frames.result, tree: tree.result, named, url: url.result.value };
};

test("a look at the page is the same through it, asked all at once, and always of the page as it is now", async () => {
  let page = 1;
  const b = await between((method, params) =>
    method === "Browser.getVersion" ? { product: "Chrome" }
    : method === "Page.getFrameTree" ? { frameTree: { frame: { id: "f" } } }
    : method === "Accessibility.getFullAXTree" ? { nodes: [{ name: `page ${page}`.repeat(20_000) }] }
    : method === "DOM.getDocument" ? { root: { nodeId: page * 10 } }
    : method === "DOM.querySelectorAll" ? { nodeIds: [params.nodeId + 1, params.nodeId + 2] }
    : method === "DOM.describeNode" ? { name: `node ${params.nodeId}` }
    : params?.expression === "location.href" ? { value: `https://a.example/${page}` }
    : {});
  try {
    const first = await look(b.ask);
    expect(first).toEqual({ frames: { frameTree: { frame: { id: "f" } } }, tree: { nodes: [{ name: "page 1".repeat(20_000) }] }, named: ["node 11", "node 12"], url: "https://a.example/1" });
    b.asked.length = 0;
    page = 2;
    expect(await look(b.ask)).toEqual({ frames: first.frames, tree: { nodes: [{ name: "page 2".repeat(20_000) }] }, named: ["node 21", "node 22"], url: "https://a.example/2" });
    // nothing asked twice, and nothing it already knew
    expect(b.asked.filter((m) => m === "Accessibility.getFullAXTree")).toHaveLength(1);
    expect(b.asked.filter((m) => /Browser.getVersion|enable/.test(m))).toEqual([]);
    expect(b.asked).toContain(`Runtime.evaluate ${UNMARK}`);
  } finally {
    b.stop();
  }
}, 20_000);

test("steps go through once and in order, errors and events come back, and it ends with the browser", async () => {
  const b = await between((method) => (method === "DOM.getBoxModel" ? { model: 1 } : method === "Bad.one" ? new Error("no such thing") : {}));
  try {
    await b.ask("Page.navigate", { url: "x" });
    expect((await b.ask("Bad.one")).error.message).toBe("no such thing");
    await b.ask("DOM.scrollIntoViewIfNeeded", { backendNodeId: 5 });
    expect((await b.ask("DOM.getBoxModel", { backendNodeId: 5 })).result).toEqual({ model: 1 });
    await b.ask("DOM.resolveNode", { backendNodeId: 5, objectGroup: "agent-browser" });
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await b.ask("Input.dispatchMouseEvent", { type });
    await b.ask("Input.insertText", { text: "hi" });
    // the same script twice is run twice
    await b.ask("Runtime.evaluate", { expression: "n++" });
    await b.ask("Runtime.evaluate", { expression: "n++" });
    expect(b.asked).toEqual(["Page.navigate", "Bad.one", "DOM.scrollIntoViewIfNeeded", "DOM.getBoxModel", "DOM.resolveNode", ...Array(3).fill("Input.dispatchMouseEvent"), "Input.insertText", "Runtime.evaluate n++", "Runtime.evaluate n++"]);
    expect(b.events).toEqual(["Page.loadEventFired"]);
    // every time it connects, not most times
    for (let i = 0; i < 20; i++) {
      const again = new WebSocket(b.url);
      expect(await new Promise((r) => ((again.onopen = () => r("open")), (again.onclose = again.onerror = () => r("refused"))))).toBe("open");
      again.close();
    }
    // only who was given its address
    const other = new WebSocket(b.url.replace(/[^/]+$/, "guess"));
    await new Promise((r) => (other.onclose = other.onerror = r));
    void b.ask("Test.end");
    for (let i = 0; i < 50 && !b.ended(); i++) await Bun.sleep(20);
    expect(b.ended()).toBe(true);
  } finally {
    b.stop();
  }
}, 20_000);
