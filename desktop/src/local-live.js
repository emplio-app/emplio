// Emplio requests from commands running on this computer (their `emplio` command), carried over the app's own open
// link to the server (link.js) instead of each making a new connection. Only a command given the secret (the app adds
// it to each command it runs for a server that takes these) can use it. Link down, or too big: refused before sending
// (503, 413) and the command sends it straight instead. Cut off after sending: 504, since it may have been done.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

const LONGEST_MS = 900_000;

// send(message) -> whether it went out on the link
export function localLive(send, { max = 1024 * 1024 } = {}) {
  const secret = randomBytes(24).toString("base64url");
  const same = (s) => s.length === secret.length && timingSafeEqual(Buffer.from(s), Buffer.from(secret));
  const waiting = new Map();
  let n = 0;
  let up = false;
  const server = createServer((req, res) => {
    const end = (status, text = "") => res.writeHead(status, { "content-type": "text/plain" }).end(text);
    const m = /^\/([\w-]+)\/live\/([0-9a-f-]{36})\/([A-Z]+)(?:\?(.*))?$/.exec(req.url ?? "");
    if (!m || req.method !== "POST" || !same(m[1])) return end(404);
    if (!up) return end(503);
    const parts = [];
    let size = 0;
    req.on("data", (c) => ((size += c.length), size <= max && parts.push(c)));
    req.on("end", () => {
      if (size > max) return end(413);
      const rid = ++n;
      const timer = setTimeout(() => waiting.delete(rid) && end(504), LONGEST_MS);
      waiting.set(rid, (a) => (clearTimeout(timer), end(a.status, a.text)));
      const query = Object.fromEntries(new URLSearchParams(m[4] ?? ""));
      if (!send({ ev: "live", rid, token: m[2], tag: m[3], query, body: Buffer.concat(parts).toString() })) {
        clearTimeout(timer);
        waiting.delete(rid);
        end(503);
      }
    });
  });
  const ready = new Promise((resolve, reject) => (server.once("listening", resolve), server.once("error", reject)));
  server.listen(0, "127.0.0.1");
  return {
    base: async () => (await ready, `http://127.0.0.1:${server.address().port}/${secret}`),
    // the server's answer: { rid, status, text }
    answer(p) {
      waiting.get(p.rid)?.({ status: p.status ?? 500, text: p.text ?? "" });
      waiting.delete(p.rid);
    },
    // the link's state: going down cuts off what's on its way
    online(isUp) {
      up = isUp;
      if (isUp) return;
      for (const done of waiting.values()) done({ status: 504, text: "" });
      waiting.clear();
    },
    close: () => server.close(),
  };
}
