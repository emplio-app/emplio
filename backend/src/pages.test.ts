import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import * as pages from "./pages";

// needs a Chrome on this machine: skipped where there's none
const CHROME = [process.env.CHROMIUM_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"].find((p) => p && existsSync(p));
const got: string[] = [];
const site = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/api/expenses" && req.method === "POST") {
      const b = (await req.json()) as { amount: number };
      got.push(`${b.amount} ${req.headers.get("x-auth")}`);
      return Response.json({ id: got.length, amount: b.amount });
    }
    if (u.pathname === "/2b") return new Response("sheet", { headers: { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="2b.xlsx"' } });
    if (u.pathname === "/files") return new Response(`<title>Files</title><a href="/2b">Excel</a> <a id=m download="made.txt">Made here</a><script>m.href=URL.createObjectURL(new Blob(["made"]))</script>`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/api/guarded") return Response.json({ ok: true }, { headers: { "content-disposition": "attachment" } });
    if (u.pathname === "/lazy") return new Response(`<title>Lazy</title><h1>Words to read</h1><iframe src="/inner"></iframe><div style="height:9000px"></div><iframe loading=lazy src="/inner"></iframe><iframe src="/never"></iframe>`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/inner") return new Response("<p>Words in a frame</p>", { headers: { "content-type": "text/html" } });
    if (u.pathname === "/never") return new Promise<Response>(() => {});
    if (u.pathname === "/stuck") return new Response("<title>Stuck</title><button onclick='setTimeout(()=>{for(;;);},100)'>Go</button>", { headers: { "content-type": "text/html" } });
    if (u.pathname === "/api/slow") return Bun.sleep(700).then(() => new Response("late news"));
    if (u.pathname === "/api/collect") return new Promise<Response>(() => {});
    if (u.pathname === "/busy") return new Response(`<title>Busy</title><script>fetch("/api/collect",{method:"POST"})</script><h1>Busy</h1><p id=n>none</p><button onclick="let i=0;const m=setInterval(()=>{n.style.opacity=i/9;if(++i>9){clearInterval(m);fetch('/api/slow').then(()=>document.cookie='kept=yes')}},60)">Add</button><button onclick="fetch('/api/slow').then(r=>r.text()).then(t=>n.textContent=t)">News</button>`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/sum") return new Response(`<title>Sum</title><main><p>Period: December, FY 2026-27, the total of all its bills</p>${u.search ? "" : "<p>8,94,050.00</p>"}<a href="/evc">FILE STATEMENT</a></main>`, { headers: { "content-type": "text/html" } });
    if (u.pathname === "/evc") return new Response("<title>Sign</title><p>I declare that what is given here is true and correct, all of it</p><button>FILE GSTR-1 WITH EVC</button><button>FILE GSTR-1 WITH DSC</button>", { headers: { "content-type": "text/html" } });
    if (u.pathname === "/save") return new Response(`<title>Saved</title><p>${await req.text()}</p>`, { headers: { "content-type": "text/html" } });
    return new Response(`<title>Expenses</title><h1>Expenses</h1>
<label>Amount <input id=a></label><label>Type <select id=t><option>Food<option>Travel</select></label><label><input type=checkbox id=c> Paid</label>
<label>Password <input type=password id=p></label>
<button onclick="fetch('/api/expenses',{method:'POST',headers:{'content-type':'application/json','x-auth':'k1'},body:JSON.stringify({amount:+a.value,type:t.value})}).then(r=>r.json()).then(d=>{o.textContent='Saved '+d.amount+' '+t.value+' '+c.checked})">Save</button>
<button onclick="if(confirm('Sure?'))o.textContent='gone'">Delete</button><p id=o>nothing yet</p><input type=file id=f onchange="o.textContent=this.files[0].name">
<form method=post action=/save><input type=hidden name=code value=z9><input name=city></form><div style="height:3000px"></div><a href="/far">Far link</a>`, { headers: { "content-type": "text/html" } });
  },
});
const dir = mkdtempSync(join(tmpdir(), "pages-"));
mkdirSync(join(dir, "Default"));
mkdirSync(join(dir, "got"));
writeFileSync(join(dir, "Default", "Preferences"), JSON.stringify({ download: { default_directory: join(dir, "got"), prompt_for_download: false } }));
// CI's Ubuntu doesn't let Chromium make its sandbox, and it won't start without one; it only opens the page above
const chrome = CHROME ? Bun.spawn([CHROME, "--headless=new", ...(process.env.CI ? ["--no-sandbox"] : []), "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--host-resolver-rules=MAP plain-site.test 127.0.0.1", "--no-first-run", "about:blank"], { stdout: "ignore", stderr: Bun.file(join(dir, "chrome.log")) }) : null;
test("buttons that can't be undone, and ones that only look it", () => {
  for (const b of ["Pay ₹4,720", "Submit", "File GSTR-3B", "Place Order", "Delete", "Send", "Confirm booking", "Post", "Cancel subscription", "POST invoices send"]) expect([b, pages.isFinal(b)]).toEqual([b, true]);
  for (const b of ["Login", "Add to cart", "Remove", "Checkout", "Continue", "Save", "File Returns", "Files", "Send OTP", "Payment history", "Proceed to payment", "Search", "Filter", "Post a job", "Choose file"]) expect([b, pages.isFinal(b)]).toEqual([b, false]);
  for (const b of ["FILE STATEMENT", "FILE GSTR-1 WITH EVC", "File GSTR-3B with DSC", "File form", "e-Verify"]) expect([b, pages.isFiling(b)]).toEqual([b, true]);
  for (const b of ["Submit", "Send", "Choose file", "Save profile"]) expect([b, pages.isFiling(b)]).toEqual([b, false]);
});
afterAll(async () => {
  await pages.detach("t");
  chrome?.kill();
  await chrome?.exited;
  void site.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test.skipIf(!CHROME)("a page is opened, filled, saved, seen and its request sent again", async () => {
  const at = join(dir, "DevToolsActivePort");
  // a first start on CI can take a while
  for (let i = 0; i < 400 && !existsSync(at) && chrome!.exitCode === null; i++) await Bun.sleep(100);
  if (!existsSync(at)) throw new Error(`${CHROME} didn't start (${chrome!.exitCode}): ${readFileSync(join(dir, "chrome.log"), "utf8").slice(-1500)}`);
  await pages.attach("t", "b1", `http://127.0.0.1:${readFileSync(at, "utf8").split("\n")[0]}`, "", join(dir, "got"));
  const pictures: unknown[] = [];
  const asked: string[] = [];
  let yes = false;
  const out = { may: async (button: string) => (asked.push(button), yes), picture: async (j: Buffer) => pictures.push(j.length), save: async (_: Buffer, p: string) => p, file: async (p: string) => ({ name: p.split("/").pop()!, mimeType: "text/plain", buffer: Buffer.from("x") }) };
  const act = (what: string, args: unknown[] = [], o = {}) => pages.act("t", what, args, o, out);
  expect(await act("open", [`http://127.0.0.1:${site.port}/`])).toBe("Done.");
  const page = String(await act("read"));
  const ref = (name: string) => page.match(new RegExp(`"${name}"[^\\n]*?\\[ref=(\\w+)\\]`))![1]!;
  await act("fill", [{ [ref("Amount")]: "450", [ref("Type")]: "Travel", [ref("Paid")]: true, [ref("Password")]: "hunter2222" }]);
  await act("press", [ref("Save")]);
  await act("wait", ["text=Saved 450 Travel true"]);
  expect(got).toEqual(["450 k1"]);
  // where it went, for who's watching: each press once, at its spot, and never what was typed as a secret
  const { size, path } = (await pages.went("t", 1))!;
  expect(path.at(-1)).toMatchObject({ words: "Pressing Save", press: true });
  expect(path.length).toBe(5);
  expect(path.every((p) => p.x > 0 && p.x < size.width && p.y > 0 && p.y < size.height)).toBe(true);
  expect((await pages.went("t", 0))!.path).toEqual(path.slice(-1));
  const seen = (await pages.seen("t"))!;
  // half the page's own size, made here: Chrome shrinks the live page to do it
  const { width, height } = await sharp(seen.jpeg!).metadata();
  expect([width, height]).toEqual([Math.round(size.width / 2), Math.min(450, Math.round(size.height / 2))]);
  expect(seen.jpeg!.length).toBeGreaterThan(1000);
  expect(seen.text).toContain('button "Save"');
  expect(seen.text).not.toContain("hunter2222");
  expect(seen.text).not.toContain("Far link");
  const calls = (await pages.newCalls("t"))!;
  expect(calls.text).toContain("POST /api/expenses 200 sends {amount text, type text} returns {id text, amount text}".replaceAll(" text", ""));
  expect(await act("send", ["POST", "/api/expenses", { amount: 70 }])).toEqual({ id: 2, amount: 70 });
  expect(got[1]).toBe("70 k1");
  expect((await pages.newCalls("t"))!.text).toBe("");
  expect(await act("send", ["POST", "/save", "city=Pune"])).toContain("code=z9&city=Pune");
  // a site that never answers one doesn't hold the program
  pages.limits.send = 1000;
  const from = Date.now();
  await expect(act("send", ["GET", "/never"])).rejects.toThrow("didn't answer within 1 seconds. Reading changes nothing");
  await expect(act("send", ["POST", "/api/collect", { a: 1 }])).rejects.toThrow("may or may not have gone through");
  expect(Date.now() - from).toBeLessThan(6000);
  pages.limits.send = 45_000;
  expect(await act("send", ["GET", "/api/slow"])).toContain("late news");
  // what can't be undone isn't pressed, however it's tried, until it's allowed
  const pages1 = String(await act("read"));
  const del = pages1.match(/"Delete"[^\n]*?\[ref=(\w+)\]/)![1]!;
  const spot = (await act("eval", ["(() => { const r = document.querySelector('button + button').getBoundingClientRect(); return [(r.x + r.width / 2) / 2, (r.y + r.height / 2) / 2] })()"])) as number[];
  for (const tryIt of [() => act("press", ["text=Delete"]), () => act("press", [del]), () => act("press", spot), () => act("send", ["DELETE", "/api/expenses/1"])]) await expect(tryIt()).rejects.toBeInstanceOf(pages.AskFirst);
  await act("eval", ["document.querySelector('button + button').focus()"]);
  await expect(act("press", ["Enter"])).rejects.toBeInstanceOf(pages.AskFirst);
  await expect(act("eval", ["document.querySelector('button + button').click()"])).rejects.toThrow('"Delete" can\'t be pressed from eval');
  expect(await act("texts", ["#o"])).not.toEqual(["gone"]);
  expect(asked).toContain("Delete");
  // with that part of the page as it looks
  expect(await act("press", ["text=Delete"]).catch((e: pages.AskFirst) => e.picture)).toStartWith("data:image/jpeg;base64,");
  // what the page says there, with what's filled in, to know it by later: never the password
  const said = await act("press", ["text=Delete"]).then(() => [], (e: pages.AskFirst) => e.facts);
  expect(said.some((l) => l.startsWith("Type"))).toBe(true);
  expect(said.join()).not.toMatch(/hunter2222|Password: /);
  yes = true;
  // OK is pressed only when told to
  let since = Date.now();
  await act("press", ["text=Delete"]);
  await Bun.sleep(300);
  // it only opened a box; Save sends
  expect(pages.onlyHere("t", since)).toBe(true);
  since = Date.now();
  await act("press", ["text=Save"]);
  await Bun.sleep(300);
  expect(pages.onlyHere("t", since)).toBe(false);
  expect((await pages.seen("t"))!.text).toContain("Cancel was pressed");
  await act("dialogs", ["accept"]);
  await act("click", ['role=button[name="Delete"]']);
  expect(await act("texts", ["#o"])).toEqual(["gone"]);
  await act("upload", ["#f", "/work/bill.txt"]);
  expect(await act("eval", ["o.textContent"])).toBe("bill.txt");
  expect(await act("links")).toEqual([{ text: "Far link", url: `http://127.0.0.1:${site.port}/far` }]);
  await act("picture");
  expect(pictures.length).toBe(1);
  // kept as a file, with where a thing is in it
  const shot = (await act("picture", ["/work/tmp/a.png"], { full: true, places: ['role=button[name="Delete"]'] })) as { path: string; width: number; places: { x: number; width: number }[] };
  expect(shot.path).toBe("/work/tmp/a.png");
  expect(shot.places[0]!.width).toBeGreaterThan(10);
  expect(shot.places[0]!.x + shot.places[0]!.width).toBeLessThanOrEqual(shot.width);
  expect(((await act("picture", ["/work/tmp/b.png"], { of: 'role=button[name="Delete"]' })) as { width: number }).width).toBe(shot.places[0]!.width);
  expect(pictures.length).toBe(1);
  // a tracker that never ends holds nothing up; the page's own data is waited for; a wait ends when the page is still
  await act("open", [`http://127.0.0.1:${site.port}/busy`]);
  let t0 = Date.now();
  expect(await act("read")).toContain("none");
  await pages.seen("t");
  expect(Date.now() - t0).toBeLessThan(1300);
  await act("press", ["text=News"]);
  expect(await act("read")).toContain("late news");
  // leaving right after a press that plays something first, then saves
  await act("press", ["text=Add"]);
  await act("open", [`http://127.0.0.1:${site.port}/busy`]);
  expect(await act("eval", ["document.cookie"])).toContain("kept=yes");
  t0 = Date.now();
  await act("wait", [5]);
  expect(Date.now() - t0).toBeLessThan(1500);
  await expect(act("press", ["e999"])).rejects.toThrow("isn't on this page");
  await expect(act("dance")).rejects.toThrow("there's no emplio.browser.dance");
  // a frame that hasn't loaded can't be read: the rest is, without waiting for it
  await act("open", [`http://127.0.0.1:${site.port}/lazy`]);
  t0 = Date.now();
  expect(await act("read")).toContain("Words in a frame");
  expect(Date.now() - t0).toBeLessThan(5000);
  // a site's own data can be marked as a file (Google, LinkedIn): nothing is downloaded, so nothing is waited for
  await act("open", [`http://127.0.0.1:${site.port}/`]);
  const before = pages.downloadsOf("t");
  expect(await act("eval", ["fetch('/api/guarded').then((r) => r.text())"])).toContain("ok");
  await Bun.sleep(200);
  expect(pages.downloadsOf("t")).toBe(before);
  // what it downloads stays in the browser's own folder, and is noticed
  // (on a site without https: Chrome holds those until someone taps Keep, unless it's told where they go)
  await act("open", [`http://plain-site.test:${site.port}/files`]);
  // (Chrome's bare shell takes no downloads)
  for (const [name, saved] of CHROME!.includes("headless-shell") ? [] : [["Excel", "2b.xlsx"], ["Made here", "made.txt"]] as const) {
    const had = pages.downloadsOf("t");
    await act("press", [`text=${name}`]);
    for (let i = 0; i < 40 && !(pages.downloadsOf("t") > had && existsSync(join(dir, "got", saved))); i++) await Bun.sleep(100);
    for (let i = 0; i < 20 && pages.filesOf("t").at(-1)?.state !== "here"; i++) await Bun.sleep(100);
    // once, though Chrome tells of it and the site's answer is seen too
    expect([name, pages.downloadsOf("t") - had, pages.filesOf("t").at(-1)?.state, existsSync(join(dir, "got", saved))]).toEqual([name, 1, "here", true]);
  }
  // someone watching sees the mouse get there before it presses; nobody watching, nobody waits
  await act("open", [`http://127.0.0.1:${site.port}/`]);
  const took = async () => {
    await act("hover", ["#a"]);
    await Bun.sleep(1900);
    const t = Date.now();
    await act("press", ["text=Save"]);
    return Date.now() - t;
  };
  const alone = await took();
  const looking = new AbortController();
  const watching = (async () => {
    for (let after = 1; !looking.signal.aborted; ) after = (await pages.went("t", after, looking.signal))?.path.at(-1)?.n ?? after;
  })();
  const watched = await took();
  looking.abort();
  await watching;
  expect(watched - alone).toBeGreaterThan(250);
  expect(watched).toBeLessThan(2500);
}, 60_000);

test.skipIf(!CHROME)("a wrong choice in a list is said at once, one that fills up later is waited for, and a box goes by its label", async () => {
  const act = (what: string, args: unknown[] = []) => pages.act("t", what, args, {}, { may: async () => false, picture: async () => {}, save: async (_: Buffer, p: string) => p, file: async () => ({ name: "", mimeType: "", buffer: Buffer.from("") }) } as never);
  await act("open", [`http://127.0.0.1:${site.port}/`]);
  const type = String(await act("read")).match(/"Type"[^\n]*?\[ref=(\w+)\]/)![1]!;
  // a choice that isn't in a list is said at once, with those that are; a box goes by its label too
  const asked1 = Date.now();
  await expect(act("fill", [type, "Trave"])).rejects.toThrow(/no "Trave" in \w+, which has: Food \| Travel/);
  await act("fill", [{ Type: "Food" }]);
  await act("fill", [{ Type: "Travel" }]);
  expect(Date.now() - asked1).toBeLessThan(4000);
  // one that fills up later is waited for
  await act("eval", ["(() => { const s = document.createElement('select'); s.id = 'late'; document.body.append(s); setTimeout(() => (s.innerHTML = '<option>Pune<option>Delhi'), 1500) })()"]);
  await act("fill", ["#late", "Delhi"]);
  expect(await act("eval", ["late.value"])).toBe("Delhi");
  // a page that stops answering is said to, and can be left
  await act("open", [`http://127.0.0.1:${site.port}/stuck`]);
  await act("press", ["text=Go"]);
  await Bun.sleep(400);
  await expect(act("read")).rejects.toThrow("stopped answering");
  await act("open", [`http://127.0.0.1:${site.port}/busy`]);
  expect(await act("read")).toContain("Busy");
}, 90_000);

test.skipIf(!CHROME)("one yes for a return: allowed where its figures are, the press that only sends the code asks nothing, on that page alone", async () => {
  const act = (what: string, args: unknown[] = []) => pages.act("t", what, args, {}, { may: async () => true, picture: async () => {}, save: async (_: Buffer, p: string) => p, file: async () => ({ name: "", mimeType: "", buffer: Buffer.from("") }) } as never);
  const here = `127.0.0.1:${site.port}`;
  const evc = (button = "FILE GSTR-1 WITH EVC", on = here) => pages.ledHere("t", button, on);
  const lead = async (query = "", facts = ["Total 8,94,050.00"]) => {
    await act("open", [`http://${here}/sum${query}`]);
    await act("press", ["text=FILE STATEMENT"]);
    await pages.leadsOn("t", { button: "FILE STATEMENT", site: here, page: `${here}/sum`, facts });
  };
  await act("open", [`http://${here}/evc`]);
  expect(evc()).toBe(false);
  await lead();
  expect([evc(), evc()]).toEqual([true, true]);
  // the signing key files at once, with no code after it; another site is another yes
  expect([evc("FILE GSTR-1 WITH DSC"), evc("File GSTR-3B"), evc("Pay"), evc(undefined, "other.example")]).toEqual([false, false, false, false]);
  // loaded again, or left and come back to
  await act("reload");
  expect(evc()).toBe(false);
  await lead();
  await act("open", [`http://${here}/sum`]);
  await act("open", [`http://${here}/evc`]);
  expect(evc()).toBe(false);
  // the card showed no figures: it wasn't a yes to them
  await lead("?bare", ["Period: December"]);
  expect(evc()).toBe(false);
  await lead("?nil", ["Nil return: no sales in this period."]);
  expect(evc()).toBe(true);
}, 60_000);

test("on a person's computer one chat's browser doesn't hold another chat's new page", () => {
  const params = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
  expect(pages.holdingNone({ id: 1, method: "Target.setAutoAttach", params })).toEqual({ id: 1, method: "Target.setAutoAttach", params: { ...params, waitForDebuggerOnStart: false } });
  // a page's own workers and frames are ours, and let go by us
  const own = { id: 2, method: "Target.setAutoAttach", params, sessionId: "S" };
  expect(pages.holdingNone(own)).toBe(own);
});

test("a tab the app told of too late is asked for again, and only then said to be open", () => {
  const [sent, given]: [object[], object[]] = [[], []];
  const tabs = pages.ownTabs((m) => sent.push(m), (m) => given.push(m));
  const there = { method: "Target.attachedToTarget", params: { targetInfo: { targetId: "T" } } };
  const open = { id: 7, result: { targetId: "T" } };
  tabs.asked({ id: 7, method: "Target.createTarget" });
  expect(tabs.took(open)).toBe(true);
  expect(given).toEqual([]);
  expect(sent).toEqual([{ id: 1_000_000_007, method: "Target.attachToTarget", params: { targetId: "T", flatten: true } }]);
  expect(tabs.took(there)).toBe(true);
  expect(given).toEqual([there, open]);
  expect([tabs.took({ id: 1_000_000_007, result: {} }), tabs.took(there), given.length]).toEqual([true, true, 2]);
  // told in time: nothing to do
  tabs.took({ method: "Target.attachedToTarget", params: { targetInfo: { targetId: "U" } } });
  tabs.asked({ id: 8, method: "Target.createTarget" });
  expect([tabs.took({ id: 8, result: { targetId: "U" } }), sent.length]).toEqual([false, 1]);
});
