import { expect, test } from "bun:test";
import { localLive } from "./local-live.js";

const token = "0f8fad5b-d9cb-469f-a165-70867728950e";

test("a command's request goes out on the link and its answer comes back; nothing goes out while the link is down", async () => {
  const sent = [];
  let live;
  live = localLive((m) => (sent.push(m), setTimeout(() => live.answer({ rid: m.rid, status: 200, text: `answer to ${m.tag}` }), 5), true));
  const base = await live.base();
  const post = (url) => fetch(url, { method: "POST", body: "AQID" });
  expect((await post(`${base}/live/${token}/HIST?data=1`)).status).toBe(503);
  live.online(true);
  const r = await post(`${base}/live/${token}/HIST?data=1`);
  expect([r.status, await r.text()]).toEqual([200, "answer to HIST"]);
  expect(sent[0]).toMatchObject({ ev: "live", token, tag: "HIST", query: { data: "1" }, body: "AQID" });
  // without the secret
  expect((await post(`${base.replace(/\/[^/]+$/, "/wrong")}/live/${token}/HIST`)).status).toBe(404);
  live.close();
});

test("the link going down mid-request answers 504, and a link that won't take it 503", async () => {
  const live = localLive(() => true);
  live.online(true);
  const base = await live.base();
  const pending = fetch(`${base}/live/${token}/HIST`, { method: "POST", body: "x" });
  await Bun.sleep(20);
  live.online(false);
  expect((await pending).status).toBe(504);
  const refusing = localLive(() => false);
  refusing.online(true);
  expect((await fetch(`${await refusing.base()}/live/${token}/HIST`, { method: "POST", body: "x" })).status).toBe(503);
  live.close();
  refusing.close();
});
