import { chromium, type Browser, type BrowserContext, type CDPSession, type ConnectOverCDPTransport, type ElementHandle, type Page, type Request } from "playwright-core";
import sharp from "sharp";
import { siteOf } from "./site-calls";
import { isRestoring, socketUrl } from "./browser";
import { isDeviceBrowser } from "./device-browser";

// A chat's browser, worked from here: the page's own words and boxes come to this server and presses go from it, with
// nothing in between (it used to be a tool on the person's computer, a trip more for every step). Which browser that is,
// its sign-ins, its connection and its live view stay browser.ts's; this only holds the line to it.
// The AI works a page by the refs in its outline (button "Save" [ref=e12]) and sees the page after each program.

export type Point = { x: number; y: number };
// where Emplio's mouse went, for the app to draw over the live view. n: when, never the same twice
export type Went = Point & { n: number; words: string; press: boolean };
type Size = { width: number; height: number };
type Window = {
  id: string;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  // every page that's open, in the order they came. An id is never used again
  tabs: { id: number; page: Page }[];
  tabbed: number;
  used: number;
  // typed as a password: never shown to the AI
  secrets: Set<string>;
  // what happened by itself (a message box), told with the next page
  notes: string[];
  loading: Set<Request>;
  // what its pages asked for and printed, the latest of each
  net: Request[];
  said: string[];
  // a site's requests already told, and the ones we sent ourselves
  told: Set<string>;
  sent: Set<Request>;
  // what was done since the page was last waited for: what's there may be about to go
  stale: false | "opened" | "acted";
  // when its pages last asked a server for anything, sent it something or went to another address
  asked: number;
  // how many times its pages went to another address, or loaded again
  moves: number;
  // its site's requests that never answer: not waited for twice
  slow: Set<string>;
  at: Point | null;
  trail: Went[];
  // when someone last had it in front of them, and when the mouse they see gets to where it was last sent (arrive)
  watched: number;
  there: number;
  // the page's size when it was last asked
  size: Size | null;
  // Emplio's mouse is drawn in the page itself, where the app can't draw it over the live view
  inPage: boolean;
  files: Download[];
  // the page that had nothing to read when it was last waited for
  bare: string;
  yes: boolean;
};
// A file the browser is getting. id: Chrome's own; none when only the site's answer was seen (it opened in a tab of its own)
// both: Chrome told of it and its answer was seen
export type Download = { url: string; id?: string; name: string; at: number; state: "coming" | "here" | "gone" | "unseen"; both?: boolean };

const SIZE = { width: 1280, height: 900 };
// how much of a page's outline the AI gets at once: by itself after a program, and when it reads
const SCREEN_CHARS = 6_000;
const PAGE_CHARS = 14_000;
const windows = new Map<string, Window>();
const latest = <T>(list: T[], item: T) => void (list.push(item) > 300 && list.shift());

// On a person's computer every chat's browser is in one Chrome, and Playwright has Chrome hold each new page until it says go.
// Another chat's page is hidden from us (desktop cdp-filter.js), so nobody would: that chat's browser never opened. None is held there
type Sent = Parameters<ConnectOverCDPTransport["send"]>[0];
export const holdingNone = (m: Sent): Sent => {
  const { method, params, sessionId } = m as { method?: string; params?: object; sessionId?: string };
  return method === "Target.setAutoAttach" && !sessionId ? ({ ...(m as object), params: { ...params, waitForDebuggerOnStart: false } } as Sent) : m;
};
// Chrome tells of a new tab before the app knows it's this chat's, so the app keeps that back (cdp-filter.js) and Playwright,
// told the tab is open, doesn't know it: opening one failed every time. So it's asked for again by its id, and the answer
// waits until it's there. took: not for Playwright, or not yet
type Told = { id?: number; method?: string; params?: { targetInfo?: { targetId: string } }; sessionId?: string; result?: { targetId?: string } };
type Got = Parameters<NonNullable<ConnectOverCDPTransport["onmessage"]>>[0];
export function ownTabs(send: (m: object) => void, give: (m: Told) => void) {
  const OURS = 1_000_000_000;
  const asked = new Set<number>();
  const there = new Set<string>();
  const held = new Map<string, Told>();
  const answer = (targetId: string) => {
    const m = held.get(targetId);
    if (held.delete(targetId)) give(m!);
  };
  return {
    asked: (m: Told) => void (m.method === "Target.createTarget" && asked.add(m.id!)),
    took(m: Told) {
      if (m.id !== undefined && m.id >= OURS) return true;
      const opened = m.id !== undefined && asked.delete(m.id) ? m.result?.targetId : undefined;
      if (opened && !there.has(opened)) {
        held.set(opened, m);
        send({ id: OURS + m.id!, method: "Target.attachToTarget", params: { targetId: opened, flatten: true } });
        // Playwright says what's wrong then
        setTimeout(() => answer(opened), 10_000).unref();
        return true;
      }
      const targetId = m.method === "Target.attachedToTarget" && !m.sessionId ? m.params?.targetInfo?.targetId : undefined;
      if (!targetId) return false;
      // told twice after all: Playwright takes a tab once
      if (there.has(targetId)) return true;
      there.add(targetId);
      give(m);
      answer(targetId);
      return true;
    },
  };
}
// The line to a browser, on Bun's own socket: Playwright's hangs in Bun on a plain ws:// address
async function lineTo(url: string, shared: boolean) {
  const ws = new WebSocket(/^wss?:/.test(url) ? url : await socketUrl(url.replace(/\/$/, "")));
  const tabs = shared ? ownTabs((m) => ws.send(JSON.stringify(m)), (m) => line.onmessage?.(m as Got)) : null;
  const line: ConnectOverCDPTransport = { send: (m) => (tabs?.asked(m as Told), ws.send(JSON.stringify(shared ? holdingNone(m) : m))), close: () => ws.close() };
  await new Promise<void>((done, no) => {
    ws.onopen = () => done();
    ws.onerror = () => no(new Error("the browser can't be reached"));
    setTimeout(() => no(new Error("the browser can't be reached")), 30_000).unref();
  });
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (!tabs?.took(m)) line.onmessage?.(m);
  };
  ws.onclose = (e) => line.onclose?.(e.reason);
  return line;
}

// This chat's browser, connected to once and kept. pointer: the script that draws Emplio's mouse in the page; null when the
// app draws it over the live view (went)
// Emplio and someone watching may both come for it at once: one line for them
const coming = new Map<string, Promise<void>>();
export function attach(chat: string, id: string, cdpUrl: string, pointer: string | null, downloads?: string) {
  const mine = (coming.get(chat) ?? Promise.resolve()).catch(() => {}).then(() => connect(chat, id, cdpUrl, pointer, downloads));
  coming.set(chat, mine);
  void mine.catch(() => {}).finally(() => coming.get(chat) === mine && coming.delete(chat));
  return mine;
}
async function connect(chat: string, id: string, cdpUrl: string, pointer: string | null, downloads?: string) {
  const now = windows.get(chat);
  if (now?.id === id && now.browser.isConnected()) return void (now.used = Date.now());
  if (now) await detach(chat);
  // noDefaults: a download stays where the browser keeps its own (browser.ts newDownloads), not in a folder of Playwright's
  const browser = await chromium.connectOverCDP(await lineTo(cdpUrl, isDeviceBrowser(id)), { timeout: 30_000, noDefaults: true });
  // Chrome holds a file from a site without https until someone taps Keep, and nobody sees that here. Told where files go it
  // asks nothing, for as long as this line is open
  if (downloads) await browser.newBrowserCDPSession().then((cdp) => cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads })).catch((error) => console.error("downloads not allowed:", error));
  const context = browser.contexts()[0] ?? (await browser.newContext());
  context.setDefaultTimeout(10_000);
  const w: Window = { id, browser, context, page: null as never, tabs: [], tabbed: 0, used: Date.now(), secrets: new Set(), notes: [], loading: new Set(), net: [], said: [], told: new Set(), sent: new Set(), stale: false, asked: Date.now(), moves: 0, slow: new Set(), at: null, trail: [], watched: 0, there: 0, size: null, inPage: !!pointer, files: [], bare: "", yes: false };
  context.on("request", (r) => {
    if (needed(r) && !w.slow.has(keyOf(r))) w.loading.add(r);
    if (/^https?:/.test(r.url()) && ["xhr", "fetch", "document"].includes(r.resourceType())) latest(w.net, r);
    if (!/^(image|font|stylesheet|script|media)$/.test(r.resourceType()) && !(NOISE.test(r.url()) && siteOf(new URL(r.url()).host) !== siteOf(new URL(w.page?.url() || r.url()).host))) w.asked = Date.now();
  });
  context.on("requestfinished", (r) => void w.loading.delete(r));
  // only a page or a frame turns into a file. Google, LinkedIn and Stripe mark the data, pictures and scripts their pages
  // fetch as files too: nothing lands, and every step waited 30 seconds for it
  context.on("response", (r) => void (r.request().resourceType() === "document" && /^\s*attachment/i.test(r.headers()["content-disposition"] ?? "") && begun(w, r.url())));
  context.on("requestfailed", (r) => void w.loading.delete(r));
  context.on("console", (m) => latest(w.said, `${m.type()}: ${m.text().slice(0, 500)}`));
  context.on("weberror", (e) => latest(w.said, `uncaught: ${e.error().message.slice(0, 500)}`));
  // the newest tab is the one in use; when it closes, the one before it
  const use = (page: Page) => {
    // browser.ts's own, gone in a moment
    if (isRestoring(page.url())) return;
    w.page = page;
    w.tabs.push({ id: ++w.tabbed, page });
    page.on("close", () => drop(w, page));
    page.on("websocket", (s) => s.on("framesent", () => (w.asked = Date.now())));
    page.on("framenavigated", (f) => ((w.asked = Date.now()), f.parentFrame() || w.moves++));
    page.on("dialog", async (d) => {
      const ok = d.type() === "alert" || d.type() === "beforeunload" || w.yes;
      if (d.type() !== "beforeunload") w.notes.push(`The site said: "${d.message().slice(0, 300)}"${ok ? "" : ' and asked OK or Cancel; Cancel was pressed. If OK is right, call emplio.browser.dialogs("accept") and do the step again'}.`);
      await (ok ? d.accept() : d.dismiss()).catch(() => {});
    });
    // one the page makes itself; one a site sends is seen in its answer (below), whichever tab it opened in
    void context.newCDPSession(page).then(async (cdp) => {
      cdp.on("Page.downloadWillBegin", (d) => begun(w, d.url, d.guid, d.suggestedFilename));
      cdp.on("Page.downloadProgress", (d) => {
        const file = w.files.find((f) => f.id === d.guid);
        if (file && d.state !== "inProgress") file.state = d.state === "completed" ? "here" : "gone";
      });
      await cdp.send("Page.enable");
    }).catch(() => {});
  };
  context.on("page", use);
  const there = context.pages().filter((p) => !/^(chrome|devtools|edge)/.test(p.url()) && !isRestoring(p.url()));
  there.forEach(use);
  if (pointer) await Promise.all([context.addInitScript(pointer).catch(() => {}), ...there.map((p) => p.evaluate(pointer).catch(() => {}))]);
  if (!w.tabs.length) await context.newPage();
  browser.on("disconnected", () => void (windows.get(chat) === w && windows.delete(chat)));
  windows.set(chat, w);
}
// Counted once: Chrome tells of a file by its id, and the site's answer that turned into it is seen as well
function begun(w: Window, url: string, id?: string, name = "") {
  if (id && w.files.some((f) => f.id === id)) return;
  const same = w.files.find((f) => !f.both && f.url === url && !f.id !== !id && Date.now() - f.at < 5000);
  if (!same) w.files.push({ url, id, name, at: Date.now(), state: id ? "coming" : "unseen" });
  else Object.assign(same, { both: true, ...(id && { id, name, state: "coming" }) });
}
export async function detach(chat: string) {
  const w = windows.get(chat);
  windows.delete(chat);
  // only lets go of the line: the browser itself is browser.ts's to stop
  await w?.browser.close().catch(() => {});
}
// lets go of one nobody uses; its browser stops by itself (browser.ts)
setInterval(() => {
  for (const [chat, w] of windows) if (Date.now() - w.used > 15 * 60_000) void detach(chat);
}, 60_000).unref();

const opened = (chat: string) => {
  const w = windows.get(chat);
  if (!w) throw new Error("no page is open: emplio.browser.open(url) first");
  w.used = Date.now();
  return w;
};

// --- tabs ---------------------------------------------------------------------------------------------------

// The tab in use, in front. On a person's computer the app draws one tab at a time, and one it doesn't draw gives no picture
// (each look then took 8 seconds): it's asked for by the tab's id, which the app listens to
async function front(w: Window, page: Page) {
  await page.bringToFront();
  if (!isDeviceBrowser(w.id)) return;
  const [tab, all] = await Promise.all([w.context.newCDPSession(page), w.browser.newBrowserCDPSession()]);
  await all.send("Target.activateTarget", { targetId: (await tab.send("Target.getTargetInfo")).targetInfo.targetId }).finally(() => (void tab.detach().catch(() => {}), void all.detach().catch(() => {})));
}
function drop(w: Window, page: Page) {
  w.tabs = w.tabs.filter((t) => t.page !== page);
  if (w.page === page) w.page = w.tabs.at(-1)?.page ?? page;
}
async function tabsOf(w: Window) {
  return Promise.all(w.tabs.map(async ({ id, page }) => ({ id, title: hide(w, (await Promise.race([page.title().catch(() => ""), Bun.sleep(1000).then(() => "")])).slice(0, 80)), url: hide(w, page.url()).slice(0, 200), on: page === w.page })));
}

// --- the page as the AI reads it ----------------------------------------------------------------------------

// What a page can't be read without: the page itself, and its own site's data. Not what else it loads: trackers, ads and
// files for later go on for long, some without end
const NOISE = /collect|beacon|telemetry|metrics|analytics|monorail|pixel|track|\/(events?|logs?|rum|stats)\b/i;
const mainPage = (r: Request) => {
  if (!r.isNavigationRequest()) return false;
  try {
    return !r.frame().parentFrame();
  } catch {
    // a tab so new it has no frame yet
    return true;
  }
};
const needed = (r: Request) => mainPage(r) || (["xhr", "fetch"].includes(r.resourceType()) && sameSite(r) && !NOISE.test(new URL(r.url()).pathname));
const moving = (w: Window) =>
  [...w.loading].some((r) => {
    try {
      return r.isNavigationRequest() && r.frame() === w.page.mainFrame();
    } catch {
      return true;
    }
  });
// Run in the page: answers once nothing in it has come, gone or moved for a moment (a shop flies the item to the basket
// before it sends it). One trip, however long it takes
const STILL = ([quiet, most]: [number, number]) =>
  new Promise<void>((done) => {
    let t = setTimeout(end, quiet);
    const eye = new MutationObserver(() => (clearTimeout(t), (t = setTimeout(end, quiet))));
    const last = setTimeout(end, most);
    function end() {
      eye.disconnect();
      clearTimeout(t);
      clearTimeout(last);
      done();
    }
    eye.observe(document.body ?? document, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "disabled"] });
  });
// Until the page is there to read, and no longer: at once when nothing was done since the last look. Moving to another page
// is waited for; anything else gets a moment, and whoever reads it is told and can wait for what they need. True: still loading
async function settle(w: Window, most = 1500, quiet = 150) {
  const own = Math.max(most, 4000);
  if (!w.stale && !w.loading.size) return false;
  const start = Date.now();
  // what a press sets off takes a moment to start
  if (w.stale) await Bun.sleep(100);
  const left = () => (moving(w) ? 10_000 : w.loading.size ? own : most) - (Date.now() - start);
  while (left() > 0) {
    if (w.loading.size) {
      await Bun.sleep(30);
      continue;
    }
    await w.page.waitForLoadState("domcontentloaded", { timeout: 8000 }).catch(() => {});
    const at = Math.max(quiet, left());
    // thrown when the page went meanwhile: then the next one is waited for
    const still = await Promise.race([w.page.evaluate(STILL, [quiet, at] as [number, number]).then(() => true, () => false), Bun.sleep(at + 1500).then(() => true)]);
    if (still && !w.loading.size) break;
    if (!still) await Bun.sleep(30);
  }
  w.stale = false;
  const more = w.loading.size > 0;
  for (const r of w.loading) if (!mainPage(r)) w.slow.add(keyOf(r));
  w.loading.clear();
  return more;
}

// Only what's on the screen, from an outline with boxes: what popped up first, since it's in front. A frame's boxes are
// counted from its own corner
const CHOICES = 15;
export function onScreen(raw: string, size: Size = SIZE) {
  let choices = 0;
  const above: { depth: number; x: number; y: number; shows: boolean; popup: boolean }[] = [];
  const [popups, rest]: [string[], string[]] = [[], []];
  for (const line of raw.split("\n")) {
    const depth = line.search(/\S/);
    while (above.length && above.at(-1)!.depth >= depth) above.pop();
    const up = above.at(-1) ?? { x: 0, y: 0, shows: true, popup: false };
    const box = line.match(/ \[box=(-?[\d.]+),(-?[\d.]+),([\d.]+),([\d.]+)\]/)?.slice(1).map(Number) as [number, number, number, number] | undefined;
    const [x, y] = box ? [up.x + box[0], up.y + box[1]] : [0, 0];
    const shows = box ? box[2] > 1 && box[3] > 1 && x < size.width && y < size.height && x + box[2] > 0 && y + box[3] > 0 : up.shows;
    const popup = up.popup || /^\s*- (dialog|alertdialog)\b/.test(line);
    // a closed list's choices have no place on the screen, but have to be known to choose. Of a long one, the first
    const choice = /^\s*- option\b/.test(line) && !(box && box[2] > 1);
    choices = choice ? choices + 1 : 0;
    if (choice) {
      if (up.shows && choices <= CHOICES) (popup ? popups : rest).push(line);
      if (up.shows && choices === CHOICES + 1) (popup ? popups : rest).push(`${" ".repeat(depth)}- text: (more choices: emplio.browser.texts(this list's ref))`);
      continue;
    }
    if (shows) (popup ? popups : rest).push(line);
    above.push({ depth, shows, popup, ...(box && /^\s*- iframe\b/.test(line) ? { x, y } : { x: up.x, y: up.y }) });
  }
  return [...popups, ...rest].join("\n");
}

// The outline, without what only costs reading: wrappers, link addresses, icon letters, the footer. Typed secrets blanked
export function tidyOutline(raw: string, secrets: Set<string>) {
  let footer = -1;
  const out: string[] = [];
  for (const boxed of raw.split("\n")) {
    const line = boxed.replace(/ \[box=[^\]]*\]/, "");
    const depth = line.search(/\S/);
    if (footer >= 0 && depth > footer) continue;
    footer = /^\s*- contentinfo\b/.test(line) ? depth : -1;
    if (footer >= 0) continue;
    const l = line.replace(/[\uE000-\uF8FF]/g, "").replace(/(\[ref=\w+\]) \[cursor=pointer\]/, (m, ref) => (/- (button|link|checkbox|radio|tab|menuitem|textbox|combobox)/.test(line) ? ref : `${ref} (can be pressed)`)).trimEnd();
    if (/^\s*- \/(url|placeholder|baseURI):/.test(l) || /^\s*- (generic|list|listitem|paragraph|separator|text|main|rowgroup)( \[[^\]]*\])*:?\s*$/.test(l)) continue;
    // what's in a box comes after its ref, or on a line of its own below it
    const typed = l.match(/^(.*?(?:\]|- text)): (.*)$/);
    out.push(" ".repeat(depth / 2) + (typed && secrets.has(unquoted(typed[2]!)) ? `${typed[1]}: (filled)` : l).trimStart().replace(/^- /, ""));
  }
  // and wherever else a site repeats it
  return [...secrets].filter((s) => s.length > 7).reduce((text, s) => text.replaceAll(s, "(hidden)"), out.join("\n"));
}
const unquoted = (s: string) => {
  try {
    return s.startsWith('"') ? String(JSON.parse(s)) : s;
  } catch {
    return s;
  }
};
// What's in the password boxes now: a person may have typed it. All at once: each is a trip to the browser and back
// Told back: whether a frame stayed silent, and how long the others need to be read (each frame in a frame takes trips of its own)
const noteSecrets = async (w: Window) => {
  const start = Date.now();
  let [silent, trip, deep] = [false, 0, 1];
  await Promise.all(
    w.page.frames().map(async (f) => {
      // nothing has loaded in it yet, so it can't answer
      if (!f.url()) return void (silent = true);
      const answer = f.evaluate(() => [...document.querySelectorAll<HTMLInputElement>("input[type=password]")].map((e) => e.value)).then(
        // also when it answers late: before anything else is read there
        (typed) => (typed.forEach((v) => v && w.secrets.add(v)), true),
        () => true,
      );
      if (!(await Promise.race([answer, Bun.sleep(3000).then(() => false)]))) return void (silent = true);
      trip = Math.max(trip, Date.now() - start);
      let depth = 1;
      for (let up = f.parentFrame(); up; up = up.parentFrame()) depth++;
      deep = Math.max(deep, depth);
    }),
  );
  return { silent, needs: 300 + trip * 6 * deep };
};

// Playwright waits for a frame that can't answer (one below the screen that loads when it's scrolled to, a chat box whose
// server is down) for all the time it's given, so every look at such a page took 15 seconds. When there is one, the
// rest is read again with only the time it needs, and whichever comes first is it
const outline = async (w: Window, screen = false) => {
  const read = (timeout: number) => w.page.ariaSnapshot({ mode: "ai", timeout, boxes: screen });
  const whole = read(15_000);
  whole.catch(() => {});
  const { silent, needs } = await noteSecrets(w);
  const raw = await (silent ? Promise.any([whole, read(needs)]).catch(() => whole) : whole);
  return tidyOutline(screen ? onScreen(raw, await sizeOf(w)) : raw, w.secrets);
};

// A page whose own script never ends answers nothing, and Playwright waits for it for good: a chat sat there for 15 minutes
const STUCK = "the page has stopped answering. Open it again, or another page, and go on from there";
const answers = (w: Window, ms: number) => Promise.race([w.page.evaluate("1").then(() => true, () => true), Bun.sleep(ms).then(() => false)]);
async function orStuck<T>(w: Window, work: Promise<T>): Promise<T> {
  let done = false;
  const stuck = async () => {
    for (await Bun.sleep(5000); !done; await Bun.sleep(5000)) if (!(await answers(w, 10_000)) && !done) throw new Error(STUCK);
    return new Promise<never>(() => {});
  };
  return Promise.race([work, stuck()]).finally(() => (done = true));
}
const SMALL = 0.5;
const placeOf = (url: string) => (URL.canParse(url) ? new URL(url).host + new URL(url).pathname : url);
export type Seen = { text: string; jpeg: Buffer | null };
// What the AI sees by itself after a program that used the browser: a small picture (half size: a quarter of the price,
// read and pointed at as well), and what's in it with its refs
export async function seen(chat: string, since = 0): Promise<Seen | null> {
  const w = windows.get(chat);
  if (!w || w.used < since || w.page.url() === "about:blank") return null;
  return orStuck(w, look(w)).catch(() => ({ text: `[The page now (${placeOf(w.page.url())}): ${STUCK}.]`, jpeg: null }));
}
async function look(w: Window): Promise<Seen> {
  const still = await settle(w);
  const read = () => Promise.all([outline(w, true).catch(() => ""), w.page.title().catch(() => ""), glance(w, SMALL)]);
  let [text, title, jpeg] = await read();
  // nothing drawn yet, or a stop on the way to the real page. Waited for once: a picture or a PDF never has more
  for (const end = Date.now() + 8000; text.length < 40 && w.bare !== w.page.url() && Date.now() < end; [text, title, jpeg] = await read()) await Bun.sleep(500);
  w.bare = text.length < 40 ? w.page.url() : "";
  const tabs = w.tabs.length > 1 ? ` Tabs: ${(await tabsOf(w)).map((t) => `${t.id} "${t.title}"${t.on ? " (this one)" : ""}`).join(", ")}.` : "";
  return {
    text: `${w.notes.splice(0).map((n) => `${n}\n`).join("")}[The page now: "${hide(w, title)}" (${placeOf(w.page.url())}).${tabs}${still ? " Still loading." : ""} On the screen${jpeg ? ", as in the picture" : ""}:\n${text.slice(0, SCREEN_CHARS) || "(nothing that can be read: go by the picture)"}${text.length > SCREEN_CHARS ? "\n(more on the screen than this: emplio.browser.read({ find: ... }))" : ""}]`,
    jpeg,
  };
}
// --- a code only the person can read ---
// The box it goes in, and its picture (a CAPTCHA). Often that's drawn with no name, so the page's list doesn't have it and
// the AI picks what's next to it, like its refresh button: one that doesn't look like a code gives way to the nearest that
// does. put: types it there, past the AI. False: the page has moved on
export async function codeBox(chat: string, ref: string, picture?: string) {
  const w = opened(chat);
  const box = await handle(w, ref);
  if (!(await box.evaluate((e) => e.matches("input, textarea")))) throw new Error("that isn't a box to type in: give the code box's ref");
  const put = async (value: string) => {
    w.used = Date.now();
    w.secrets.add(value);
    const ok = await box.evaluate(PUT, value).then((p) => p.in || box.fill(value, { timeout: 4000 }).then(() => true), () => false).catch(() => false);
    w.stale = "acted";
    return ok;
  };
  if (!picture) return { put, picture: undefined };
  const said = await handle(w, picture).catch(() => null);
  const near = await box.evaluateHandle((box, said) => {
    const b = box.getBoundingClientRect();
    const drawn = (e: Element) => e.matches("img, canvas, svg, object, embed") || getComputedStyle(e).backgroundImage.includes("url(");
    const fits = (e: Element) => {
      const r = e.getBoundingClientRect();
      return e !== box && r.width >= 50 && r.width <= 500 && r.height >= 18 && r.height <= 200 && r.width > r.height * 1.2 && !e.matches("input, select, textarea") && drawn(e) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    };
    const inside = said && [said, ...said.querySelectorAll("*")].find(fits);
    if (inside) return inside;
    const far = (e: Element) => {
      const r = e.getBoundingClientRect();
      return Math.hypot(Math.max(0, r.left - b.right, b.left - r.right), Math.max(0, r.top - b.bottom, b.top - r.bottom));
    };
    return [...(box.getRootNode() as Document | ShadowRoot).querySelectorAll("*")].filter((e) => fits(e) && far(e) < 300).sort((x, y) => far(x) - far(y))[0] ?? null;
  }, said).catch(() => null);
  const shot = (await near?.asElement()?.screenshot({ type: "png", timeout: 5000 }).catch(() => null)) ?? null;
  // none found: that part of the page
  if (!shot) {
    await box.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    const b = await box.boundingBox().catch(() => null);
    return { put, picture: b ? await cutOut(w, { x: b.x - 250, y: b.y - 150, width: b.width + 500, height: b.height + 250 }) : undefined };
  }
  return { put, picture: shot.length < 700_000 ? `data:image/png;base64,${shot.toString("base64")}` : undefined };
}

// told with the next page
export const tell = (chat: string, note: string) => void windows.get(chat)?.notes.push(note);
export const filesOf = (chat: string): Download[] => windows.get(chat)?.files ?? [];
export const downloadsOf = (chat: string) => filesOf(chat).length;
export const urlOf = (chat: string) => windows.get(chat)?.page.url() ?? "";
// something else worked the page (a sign-in typed by the server, logins.ts)
export const touched = (chat: string) => void (windows.has(chat) && Object.assign(windows.get(chat)!, { stale: "acted", used: Date.now() }));
// Nothing went to any server, and no page was left, since then: what was pressed only opened something here
export const onlyHere = (chat: string, since: number) => windows.has(chat) && windows.get(chat)!.asked < since;
export const evaluate = async (chat: string, js: string): Promise<unknown> => (windows.has(chat) ? Promise.race([windows.get(chat)!.page.evaluate(js), Bun.sleep(5000).then(() => null)]) : null);

// Nothing typed as a secret, and no key to someone's account, goes to the model
function hide(w: Window, text: string) {
  for (const s of w.secrets) if (s.length > 3) for (const form of new Set([s, JSON.stringify(s).slice(1, -1), encodeURIComponent(s), encodeURIComponent(s).replaceAll("%20", "+"), Buffer.from(s).toString("base64")])) text = text.replaceAll(form, "(hidden)");
  return text
    .replace(/("[^"]*(?:token|passw|secret|session|api_?key|otp|jwt|csrf)[^"]*"\s*:\s*)("(?:[^"\\]|\\.)*"?|\d+)/gi, '$1"(hidden)"')
    .replace(/([?&;\s]|^)([\w.-]*(?:token|passw|secret|session|api_?key|otp|jwt|csrf|signature)[\w.-]*=)[^&;\s"]+/gi, "$1$2(hidden)")
    .replace(/\beyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g, "(hidden)");
}
const plain = (e: unknown) => {
  const m = (e as Error).message.split("\n")[0]!.replace(/^\w+\.\w+: /, "");
  return /ERR_SOCKS|ERR_NAME|ERR_CONN|ERR_PROXY|ERR_BLOCKED/.test(m) ? "that address can't be reached." : /^\d+ things fit|^no "/.test(m) ? m.slice(0, 500) : /strict mode/.test(m) ? "more than one thing fits that: use its ref, or add >> nth=0." : /^gone$|aria-ref/.test(m) ? "that ref isn't on this page any more: pages that load again get new ones. Say it in words, like text=Next, or look again." : /Timeout/.test(m) ? "that isn't there to use right now. Look at the page again: something may be covering it." : m.slice(0, 200);
};
// a ref from the outline, or Playwright's own way of saying which: role=button[name="Next"], text=Next, #next
const isRef = (ref: string) => /^(f\d+)?e\d+$/.test(ref);
// What looks like a button is often a link, and the other way round: either will do
export const eitherWay = (ref: string) => {
  const [, role, name] = ref.match(/^(?:role=)?(button|link|tab|menuitem)(?:\[name=|=|\s+)["']?(.+?)["']?\]?$/i) ?? [];
  return role && name ? ["button", "link", "tab", "menuitem"].map((r) => `role=${r}[name="${name.replace(/"/g, '\\"')}"]`) : null;
};
// copied whole from the outline, like textbox "Enter code" [ref=e12]
const bareRef = (ref: string) => ref.match(/\[ref=((?:f\d+)?e\d+)\]/)?.[1] ?? ref.replace(/^(textbox|combobox|checkbox|radio) "(.+)"$/, 'role=$1[name="$2"]');
const el = (w: Window, given: string) => {
  const ref = bareRef(given);
  if (isRef(ref)) return w.page.locator(`aria-ref=${ref}`);
  // a box by its label, as a person reads it: Financial Year. An element's own name (input, select) is never capitalized
  if (/^[A-Z][^=#>[\]:"]*$/.test(ref)) return (["textbox", "combobox", "checkbox"] as const).reduce((l, r) => l.or(w.page.getByRole(r, { name: ref, exact: true })), w.page.getByLabel(ref, { exact: true }));
  const ways = eitherWay(ref);
  return ways ? ways.slice(1).reduce((l, r) => l.or(w.page.locator(r)), w.page.locator(ways[0]!)) : w.page.locator(ref);
};
// what a person would call the thing at an element: its button's words. Run inside the page
const NAME = (e: Element | null) => {
  const b = e?.closest("button, a, [role=button], input[type=submit], input[type=button], input[type=image]") ?? e;
  if (!b || b.matches("input[type=checkbox], input[type=radio], label, select, textarea, input[type=text], body, html")) return "";
  return [(b as HTMLElement).innerText, (b as HTMLInputElement).value, b.getAttribute("aria-label"), b.getAttribute("title")].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 80);
};
const POINT = ([x, y, words, press]: [number, number, string, boolean]) => (window as unknown as { __ezPointerTo?: (x: number, y: number, words: string, press: boolean) => void }).__ezPointerTo?.(x, y, words, press);
// where the eye should go: the middle of what's about to be used. Waited for only before a press (arrive)
const aim = (w: Window, at: Point | null, words = "", press = true) => {
  if (!at) return;
  // as long as the app's own takes to glide there (browser-pointer.tsx Cursor), which at first is simply there
  const far = w.at && w.trail.length ? Math.hypot(at.x - w.at.x, at.y - w.at.y) : 0;
  if (far >= 1) w.there = Math.min(Date.now() + 1800, Math.max(Date.now(), w.there) + Math.min(300 + 0.4 * far, 750));
  w.at = at;
  w.trail = [...w.trail.slice(-49), { ...at, n: Math.max(Date.now(), (w.trail.at(-1)?.n ?? 0) + 1), words: hide(w, words), press }];
  if (w.inPage) void w.page.evaluate(POINT, [at.x, at.y, words, press] as [number, number, string, boolean]).catch(() => {});
};

// Someone is watching: nothing is pressed before the mouse they see is on it. Nobody is: no waiting. True: it waited, so
// the page may have moved meanwhile
const arrive = async (w: Window) => {
  // the app hears of it a moment after
  const ms = w.there + 120 - Date.now();
  if (w.inPage || Date.now() - w.watched > 1000 || w.there <= Date.now()) return false;
  await Bun.sleep(ms);
  return true;
};
// the same for what Playwright presses its own careful way
const aimAt = (w: Window, e: { boundingBox: () => Promise<(Point & Size) | null> }, words = "", press = true) => e.boundingBox().then((b) => b && aim(w, { x: b.x + b.width / 2, y: b.y + b.height / 2 }, words, press), () => {});

// For who's watching: everywhere it went since they last asked, as soon as there's something new. Null: no browser is worked
// here. left: they've gone, or looked away
export async function went(chat: string, after: number, left?: AbortSignal) {
  for (const end = Date.now() + 20_000; ; await Bun.sleep(60)) {
    const w = windows.get(chat);
    if (!w || w.inPage || left?.aborted) return null;
    w.watched = Date.now();
    const last = w.trail.at(-1);
    if ((!last || last.n <= after) && Date.now() < end) continue;
    const size = w.size ?? (await sizeOf(w));
    // a panel made wider can change it: known for the next time
    void sizeOf(w);
    return { size, path: after ? w.trail.filter((p) => p.n > after) : w.trail.slice(-1) };
  }
}

// The page's picture for someone on a phone, once it's different from the one they have. Null: no browser is worked here
type Shot = { n: number; hash: string; jpeg: Buffer; size: Size; site: string };
const shots = new WeakMap<Window, { at: number; shot?: Shot }>();
export async function screen(chat: string, after: number): Promise<Shot | null> {
  for (const end = Date.now() + 15_000; ; await Bun.sleep(120)) {
    const w = windows.get(chat);
    if (!w) return null;
    const s = shots.get(w) ?? { at: 0 };
    shots.set(w, s);
    // one picture for everyone watching
    if (Date.now() - s.at > 400) {
      s.at = Infinity;
      const [jpeg, size] = await Promise.all([glance(w), sizeOf(w)]);
      s.at = Date.now();
      const site = siteOf(new URL(w.page.url()).host);
      const hash = jpeg && `${Bun.hash(jpeg)} ${site}`;
      if (jpeg && hash && hash !== s.shot?.hash) s.shot = { n: Math.max(Date.now(), (s.shot?.n ?? 0) + 1), hash, jpeg, size, site };
    }
    if (s.shot && (s.shot.n > after || Date.now() > end)) return s.shot;
  }
}

// A person on a phone using the page through its picture, which has no keyboard or lists of its own: what a tap landed
// on is told, so the phone brings up its own. Null: the browser has closed
export type Touch = { x?: number; y?: number; scroll?: number; text?: string; choose?: number; back?: boolean };
export type Landed = { box: { label: string; value: string; secret: boolean; number: boolean } | null; choices: string[] | null };
const picks = new WeakMap<Window, ElementHandle<HTMLSelectElement>>();
const TYPING = `(() => { const e = document.activeElement; if (!document.hasFocus() || !e?.matches("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]), textarea, [contenteditable=true]")) return null;
  const secret = e.type === "password"; return { label: (e.labels?.[0]?.innerText || e.getAttribute("aria-label") || e.placeholder || e.name || "").replace(/\\s+/g, " ").trim().slice(0, 60), value: secret ? "" : (e.value ?? e.innerText ?? ""), secret, number: e.type === "number" || e.type === "tel" || e.inputMode === "numeric" }; })()`;
export async function touch(chat: string, t: Touch): Promise<Landed | null> {
  const w = windows.get(chat);
  if (!w) return null;
  Object.assign(w, { used: Date.now(), stale: "acted" });
  const { page } = w;
  const typing = async () => {
    for (const f of page.frames()) {
      const box = (await f.evaluate(TYPING).catch(() => null)) as Landed["box"];
      if (box) return box;
    }
    return null;
  };
  if (t.scroll !== undefined) {
    const { width, height } = w.size ?? SIZE;
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, Math.max(-2000, Math.min(2000, t.scroll)));
  } else if (t.text !== undefined) {
    if (t.text && (await typing())?.secret) w.secrets.add(t.text);
    await page.keyboard.press("ControlOrMeta+A");
    if (t.text) await page.keyboard.insertText(t.text);
    else await page.keyboard.press("Delete");
  } else if (t.choose !== undefined) await picks.get(w)?.selectOption({ index: t.choose });
  else if (t.back) await page.goBack({ timeout: 8000 }).catch(() => {});
  else if (t.x !== undefined && t.y !== undefined) {
    // a drop-down's own list isn't part of the page's picture
    const under = (await page.evaluateHandle(([x, y]) => document.elementFromPoint(x!, y!), [t.x, t.y])).asElement() as ElementHandle<HTMLSelectElement> | null;
    if (await under?.evaluate((e) => e.matches("select")).catch(() => false)) {
      picks.set(w, under!);
      return { box: null, choices: await under!.evaluate((e) => [...e.options].map((o) => o.text)) };
    }
    await page.mouse.click(t.x, t.y);
    await Bun.sleep(120);
    return { box: await typing(), choices: null };
  }
  return { box: null, choices: null };
}

// Everything to know before using it, in one trip: its name and kind, and where to press it. No spot when it's covered,
// moving or in a frame: Playwright's own careful way then, which takes many trips
const SPOT = async (e: Element) => {
  let r = e.getBoundingClientRect();
  if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) e.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  r = e.getBoundingClientRect();
  await new Promise((done) => setTimeout(done, 40));
  const now = e.getBoundingClientRect();
  const [x, y] = [now.x + now.width / 2, now.y + now.height / 2];
  const hit = (e.getRootNode() as Document | ShadowRoot).elementFromPoint(x, y);
  const free = window === window.top && now.width > 0 && now.x === r.x && now.y === r.y && !!hit && e.contains(hit) && !e.matches(":disabled");
  return { spot: free ? { x, y } : null };
};
// Several things fit the words: "REFRESH" is a button, and in a sentence beside it. The one that can be used, if there's only
// one; otherwise what they are, so the right one can be named
const wordsOf = (ref: string) => ref.match(/^text=["']?(.*?)["']?$/i)?.[1] ?? ref.match(/name=["'](.*?)["']/)?.[1] ?? "";
const PICK = (all: Element[], words: string) => {
  const use = "button, a, input, select, textarea, label, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [onclick]";
  const say = (e: Element) => ((e as HTMLElement).innerText || (e as HTMLInputElement).value || e.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
  const seen = new Set<Element>();
  const usable = all.map((e, i) => ({ i, e, on: e.closest(use) })).filter(({ e, on }) => on && e.checkVisibility({ visibilityProperty: true }) && !on.matches(":disabled") && !seen.has(on) && seen.add(on));
  const same = usable.filter(({ on }) => say(on!) === words);
  const exact = same.length ? same : usable.filter(({ on }) => say(on!).toLowerCase() === words.toLowerCase());
  const left = exact.length ? exact : usable;
  return { pick: left.length === 1 ? left[0]!.i : null, list: (left.length ? left.map(({ on }) => on!) : all).slice(0, 5).map((e) => `${e.tagName.toLowerCase()} "${say(e).slice(0, 50)}"`) };
};
// For words, find it and do something to it there and then, in one go: a far browser takes five trips to only hand it over.
// Null: not there yet, more than one, or the page went. handle() waits, or says what's wrong
async function atOnce<T>(w: Window, given: string, work: (e: Element, arg: never) => T | Promise<T>, arg?: unknown): Promise<T | null> {
  const ref = bareRef(given);
  if (isRef(ref)) return null;
  if (moving(w) || w.stale) await settle(w);
  // made here from its parts: a function sent to the page can't reach the ones beside it
  const there = new Function("all", "given", `const i = all.length === 1 ? 0 : (${PICK})(all, given[0]).pick; return i === null ? null : (${work})(all[i], given[1]);`) as (all: Element[], given: unknown[]) => T | null;
  return el(w, ref).evaluateAll(there, [wordsOf(ref), arg]).catch(() => null) as Promise<T | null>;
}
async function oneOf(w: Window, ref: string) {
  const { pick, list } = await el(w, ref).evaluateAll(PICK, wordsOf(ref));
  if (pick === null) throw new Error(`${list.length} things fit that: ${list.join(", ")}. Use a ref, or add >> nth=0 for the first.`);
  return el(w, ref).nth(pick).elementHandle({ timeout: 3000 });
}
// By a ref: half the trips of a locator, and no waiting, since it's there or it isn't. By words: it may be about to appear
async function handle(w: Window, given: string) {
  const ref = bareRef(given);
  if (moving(w) || (w.stale && !isRef(ref))) await settle(w);
  const h = await (isRef(ref) ? w.page.$(`aria-ref=${ref}`) : el(w, ref).elementHandle({ timeout: 6000 }).catch((e: Error) => (/strict mode/.test(e.message) ? oneOf(w, ref) : Promise.reject(e))));
  if (!h) throw new Error("gone");
  return h as ElementHandle<HTMLElement>;
}

// Fill a box the way typing in it would, in one trip, and see that it took. in: false when it didn't
const PUT = (e: Element, value: string) => {
  const box = e as HTMLInputElement;
  const kind = e.matches("select") ? "list" : e.matches("input[type=checkbox], input[type=radio], [role=checkbox], [role=radio], [role=switch]") ? "tick" : e.matches("input[type=password]") ? "password" : "text";
  const r = e.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight) e.scrollIntoView({ block: "center", behavior: "instant" });
  const now = e.getBoundingClientRect();
  const at = window === window.top ? { x: now.x + now.width / 2, y: now.y + now.height / 2 } : null;
  const told = () => ["input", "change"].forEach((t) => e.dispatchEvent(new Event(t, { bubbles: true })));
  const done = (ok: boolean) => ({ kind, at, in: ok });
  if (e.matches(":disabled, [readonly], [aria-disabled=true]") || !now.width) return done(false);
  if (kind === "list") {
    const list = e as HTMLSelectElement;
    const same = (s: string) => s.replace(/\s+/g, " ").trim() === value.replace(/\s+/g, " ").trim();
    const o = [...list.options].find((o) => same(o.label) || same(o.text)) ?? [...list.options].find((o) => o.value === value);
    if (!o || o.disabled || list.multiple) return done(false);
    if (!o.selected) (list.value = o.value), (o.selected = true), told();
    return done(o.selected);
  }
  if (kind === "tick") {
    const ticked = () => (box.matches("input") ? box.checked : e.getAttribute("aria-checked") === "true");
    const want = !/^(no|off|false|untick)/i.test(value);
    if (ticked() !== want) box.click();
    return done(ticked() === want);
  }
  box.focus();
  if (box.matches("input:is([type=date], [type=time], [type=month], [type=week], [type=datetime-local], [type=range], [type=color])")) {
    // past a framework's own idea of what's in it
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, value);
    told();
    return done(box.value === value);
  }
  if (!box.matches("input, textarea")) return done(false);
  box.select();
  document.execCommand(value ? "insertText" : "delete", false, value);
  return done(box.value === value);
};
// Something read from all that fits. Playwright finds nothing for a ref like e12 when asked for all, so that's asked for as one
const fromAll = <T>(w: Window, given: string, read: (got: Element | Element[]) => T) => {
  const l = el(w, given);
  return (isRef(bareRef(given)) ? l.evaluate(read, undefined, { timeout: 5000 }) : l.evaluateAll(read)).catch((e) => Promise.reject(new Error(plain(e))));
};
// The page's own size. What was asked for isn't always what one elsewhere gives: another width and height in each browser
const sizeOf = (w: Window): Promise<Size> => Promise.race([w.page.evaluate(() => ({ width: innerWidth, height: innerHeight })).then((s) => (w.size = s), () => w.size ?? SIZE), Bun.sleep(1000).then(() => w.size ?? SIZE)]);
// The same for someone watching, many times over: one trip instead of several, so it doesn't hold up the work
const eyes = new WeakMap<Page, Promise<CDPSession>>();
// One picture at a time
const turns = new WeakMap<Page, Promise<Buffer | null>>();
function glance(w: Window, scale?: number) {
  const { page } = w;
  const mine = (turns.get(page) ?? Promise.resolve()).then(() => shoot(w, page, scale));
  turns.set(page, mine);
  return mine;
}
async function shoot(w: Window, page: Page, scale?: number) {
  if (!eyes.has(page)) eyes.set(page, w.context.newCDPSession(page));
  const shot = eyes.get(page)!.then(async (c) => {
    // how many of the screen's dots make one of the page's own: the AI names places in the picture by its size
    const [{ data }, dots] = await Promise.all([c.send("Page.captureScreenshot", { format: "jpeg", quality: scale ? 80 : 60, optimizeForSpeed: true }), scale ? page.evaluate(() => devicePixelRatio).catch(() => 1) : 1]);
    const whole = Buffer.from(data, "base64");
    if (!scale) return whole;
    // Made small here, never by Chrome: it shrinks the page itself to do it, in front of whoever is watching
    const { width, height } = await sharp(whole).metadata();
    const to = (n: number) => Math.round((n / dots) * scale);
    return sharp(whole).resize(to(width), to(height)).extract({ left: 0, top: 0, width: to(width), height: Math.min(to(height), SIZE.height * scale) }).jpeg({ quality: 70 }).toBuffer();
  });
  return Promise.race([shot, Bun.sleep(8000).then(() => Promise.reject(new Error("too slow")))]).catch(() => {
    void eyes.get(page)?.then((c) => c.detach()).catch(() => {});
    eyes.delete(page);
    // someone picked another tab there: the next picture comes
    if (page === w.page && isDeviceBrowser(w.id)) void front(w, page).catch(() => {});
    return null;
  });
}

// --- what a program can do ----------------------------------------------------------------------------------

type Flags = Record<string, unknown>;
const KEY = /^(Enter|Escape|Tab|Space|Backspace|Delete|Home|End|Insert|F\d+|Arrow\w+|Page(Up|Down)|((Control|ControlOrMeta|Meta|Shift|Alt)\+)+\w+)$/;
const ABOUT = new Function("e", `return (async () => ({ name: (${NAME})(e), ...(await (${SPOT})(e)) }))()`) as (e: Element) => Promise<{ name: string; spot: Point | null }>;
const isXY = (a: unknown[]) => typeof a[0] === "number" && typeof a[1] === "number";
const str = (v: unknown, what: string) => {
  if (typeof v !== "string" || !v.trim()) throw new Error(what);
  return v;
};

// --- what can't be undone ---
// A button that pays, files, sends or deletes is pressed only once the person allowed it: whoever runs the program asks
// them on a card (sandbox.ts) and presses it then. This holds whatever the AI decides.
// ponytail: goes by the button's English name; one in another language, or a vague "Proceed", relies on the AI asking
const MONEY = /(\b|_)(pay|payment|transfer|withdraw|place order|buy|renew|purchase|delete|remove account|close account)(\b|_)/i;
const FINAL: [RegExp, unless: RegExp][] = [
  // a menu's "File Returns" only leads there; "Submit Annual Return" does it. Taking a thing out of a basket isn't losing it
  [/\b(pay|payment|post credit|e-?sign|e-?verify|transfer|delete|withdraw|place order|buy now|purchase|renew|(remove|close) account)\b/i, /\b(proceed to|view|history|details|status|methods?|settings|options|terms)\b/i],
  [/\b(file|submit|confirm|send|publish|cancel \w+)\b|^(post|reply|tweet|comment)$/i, /\b(choose|browse|upload|download|attach|view|preview|summary|search|filter|otp|code|back)\b|^(e-?)?file (income tax )?returns?$|^files?$/i],
];
export const isFinal = (name: string) => FINAL.some(([is, unless]) => is.test(name) && !unless.test(name));
// money going out and things gone for good: asked every time
export const isGrave = (name: string) => MONEY.test(name);
// a return or form filed with the government: a person allows each one, never "Always allow". What an automation was set up
// to do still runs (sandbox.ts may)
const FILING = /\bfile\b.*\b(gstr|itr|return|statement|form|evc|dsc)\b|\bwith (evc|dsc)\b|\be-?(verify|sign)\b/i;
export const isFiling = (name: string) => FILING.test(name.replace(/[-‑_]/g, "-"));
// A return takes two presses: one on the page with its figures, and then one that only sends a code to the signatory's phone,
// without which nothing is filed. Allowed on the first, the second asks nothing, for as long as the page that came is still the
// one there. Loaded again, another page or other figures: asked again
const LEADS = /^(file statement|proceed to file)$/i;
const SENDS_CODE = /^file\b.*\bwith evc$/i;
const led = new WeakMap<Window, { site: string; at: string }>();
const placeIn = (w: Window) => `${w.tabs.find((t) => t.page === w.page)?.id} ${w.moves} ${w.page.url()}`;
// pressed, and allowed: was. The card has to have shown figures, or that there's nothing to pay
export async function leadsOn(chat: string, was: { button: string; site: string; page: string; facts: string[] }) {
  const w = windows.get(chat);
  if (!w || !LEADS.test(was.button.trim()) || !was.facts.some((f) => /\d[\d,]*\.\d\d\b|\bnil return\b/i.test(f))) return;
  // a slow site is still on its way there
  for (let i = 0; i < 50 && placeOf(w.page.url()) === was.page; i++) await Bun.sleep(200);
  if (placeOf(w.page.url()) === was.page) return;
  await w.page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  led.set(w, { site: was.site, at: placeIn(w) });
}
export function ledHere(chat: string, button: string, site: string) {
  const w = windows.get(chat);
  const l = w && led.get(w);
  return !!l && SENDS_CODE.test(button.trim().replace(/[-‑_]/g, "-")) && l.site === site && l.at === placeIn(w);
}
// Thrown before such a press. about: the words around the button, so the person sees the figures the page itself shows;
// picture: the same, as it looks
export class AskFirst extends Error {
  constructor(readonly button: string, readonly site: string, readonly page: string, readonly about: string, readonly picture?: string, readonly facts: string[] = []) {
    super(`"${button}" wasn't pressed: it can't be undone, so the person is asked first`);
  }
}
const AROUND = (e: Element) => {
  let near = e.closest("form, dialog, [role=dialog], [role=alertdialog]") ?? e.parentElement;
  while (near?.parentElement && near !== document.body && ((near as HTMLElement).innerText ?? "").trim().length < 60) near = near.parentElement;
  return near ?? e;
};
const WORDS = (near: Element) => {
  const tidy = (t: string) => t.replace(/\s+/g, " ").trim();
  // not the lines that are only its buttons and links ("BACK FILE STATEMENT"): the card's own button says what's pressed
  const names = [...(near.querySelectorAll("a, button, [role=button], input[type=submit], input[type=button]"))].map((b) => tidy((b as HTMLElement).innerText || (b as HTMLInputElement).value || "")).filter(Boolean).sort((a, b) => b.length - a.length);
  const words = (line: string) => names.reduce((t, n) => t.split(n).join(" "), line).trim();
  // a list's other choices are in its text too: only what's picked counts
  const options = [...near.querySelectorAll("option")];
  const picked = new Set(options.filter((o) => o.selected).map((o) => tidy(o.text)));
  const others = new Set(options.map((o) => tidy(o.text)).filter((x) => !picked.has(x)));
  return ((near as HTMLElement).innerText ?? "").split("\n").map(tidy).filter((l) => l && !others.has(l) && words(l)).join("\n").slice(0, 600);
};
// What's filled in there, each box by its label, to know later that it's the same: never a password, a code or a whole card number
const FILLED = (near: Element) =>
  [...near.querySelectorAll("input, select, textarea")].flatMap((e) => {
    const box = e as HTMLInputElement;
    const name = (box.labels?.[0]?.innerText || box.getAttribute("aria-label") || box.placeholder || box.name || box.id || "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (!box.getClientRects().length || /^(password|hidden|submit|button|image|file|reset)$/.test(box.type) || /captcha|otp|passw|\bpin\b|cvv|cvc|security|one.?time|verification/i.test(`${name} ${box.name} ${box.id} ${box.autocomplete}`)) return [];
    const value = /^(checkbox|radio)$/.test(box.type) ? (box.checked ? "yes" : "no") : e.matches("select") ? [...(e as unknown as HTMLSelectElement).selectedOptions].map((o) => o.text).join(", ") : box.value;
    const said = value.replace(/\s+/g, " ").trim();
    return [`${name}: ${said.replace(/[\s-]/g, "").match(/^\d{12,}$/) ? `…${said.slice(-4)}` : said.slice(0, 200)}`];
  });
// Part of the page, as a data address. Cut out here, never by Chrome (shoot). ring: drawn around what's to be pressed
type Box = { x: number; y: number; width: number; height: number };
async function cutOut(w: Window, box: Box, ring?: Box) {
  const [whole, size] = await Promise.all([glance(w), sizeOf(w)]);
  if (!whole) return;
  const by = ((await sharp(whole).metadata()).width || size.width) / size.width;
  const [left, top] = [Math.min(Math.max(0, box.x), size.width - 1), Math.min(Math.max(0, box.y), size.height - 1)];
  const cut = { left: Math.floor(left * by), top: Math.floor(top * by), width: Math.max(1, Math.floor(Math.min(size.width - left, box.width) * by)), height: Math.max(1, Math.floor(Math.min(size.height - top, box.height) * by)) };
  const drawn = ring && `<svg width="${cut.width}" height="${cut.height}"><rect x="${(ring.x - left - 5) * by}" y="${(ring.y - top - 5) * by}" width="${(ring.width + 10) * by}" height="${(ring.height + 10) * by}" rx="${8 * by}" fill="none" stroke="#e5484d" stroke-width="${3 * by}"/></svg>`;
  const shot = await sharp(whole).extract(cut).composite(drawn ? [{ input: Buffer.from(drawn) }] : []).jpeg({ quality: 80 }).toBuffer().catch(() => null);
  return shot && shot.length < 700_000 ? `data:image/jpeg;base64,${shot.toString("base64")}` : undefined;
}
// What's around a button about to be pressed, with the button in it: a piece small enough to read on a phone
const PIECE = 600;
async function pictureAround(w: Window, e: ElementHandle, near: ElementHandle | null) {
  await e.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
  const [b, n, size] = [await e.boundingBox(), await near?.boundingBox(), await sizeOf(w)];
  if (!b) return;
  const x = Math.max(0, Math.min(n?.x ?? b.x, b.x) - 16, b.x + b.width + 16 - PIECE);
  const end = Math.min(size.height, b.y + b.height + 24);
  const y = Math.max(0, (n?.y ?? 0) - 16, end - PIECE);
  return cutOut(w, { x, y, width: PIECE, height: end - y }, b);
}
async function askFirst(w: Window, button: string, may: Pictures["may"], e: ElementHandle | null) {
  if (!isFinal(button)) return;
  // taking something out of a cart isn't deleting anything: it can be put back
  if (/^(delete|remove)( item)?$/i.test(button) && /\/(cart|basket|bag)\b/i.test(new URL(w.page.url()).pathname)) return;
  // a sign-in page's own button may say Submit
  if (/^(submit|continue|next|verify|confirm)$/i.test(button) && (await w.page.locator("input[type=password]:visible").count())) return;
  const site = siteOf(new URL(w.page.url()).host);
  const near = (await e?.evaluateHandle(AROUND).catch(() => null))?.asElement() ?? null;
  const about = hide(w, (await near?.evaluate(WORDS).catch(() => "")) ?? "");
  const facts = [...about.split("\n").filter(Boolean), ...((await near?.evaluate(FILLED).catch(() => [])) ?? []).map((l) => hide(w, l))];
  if (await may?.(hide(w, button), site, placeOf(w.page.url()), facts)) return;
  throw new AskFirst(hide(w, button), site, placeOf(w.page.url()), about, e ? await pictureAround(w, e, near).catch(() => undefined) : undefined, facts);
}
// What's at a spot, inside frames too: a pay button is often in one
async function whatsAt(w: Window, x: number, y: number) {
  for (let frame = w.page.mainFrame(); ; ) {
    const spot = await frame.evaluateHandle(
      ([x, y]) => {
        let e = document.elementFromPoint(x!, y!);
        for (let inner = e?.shadowRoot?.elementFromPoint(x!, y!); inner && inner !== e; inner = e?.shadowRoot?.elementFromPoint(x!, y!)) e = inner;
        return e;
      },
      [x, y],
    );
    const e = spot.asElement();
    const corner = await e?.evaluate((e) => (e.matches("iframe, frame") ? [e.getBoundingClientRect().x + e.clientLeft, e.getBoundingClientRect().y + e.clientTop] : null));
    const inside = corner && (await e!.contentFrame());
    if (!corner || !inside) return e;
    [x, y, frame] = [x - corner[0]!, y - corner[1]!, inside];
  }
}
// What Enter presses: the button it's on, or the one that sends the form its box is in. Inside frames too
async function entered(w: Window) {
  for (let frame = w.page.mainFrame(); ; ) {
    const at = await frame.evaluateHandle(() => {
      let e = document.activeElement;
      while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement;
      if (!e?.matches("input:not([type=submit], [type=button], [type=image]), select")) return e?.matches("textarea, [contenteditable]") ? null : e;
      return [...((e as HTMLInputElement).form?.elements ?? [])].find((b) => b.matches("button:not([type=button], [type=reset]), input[type=submit]")) ?? null;
    });
    const e = at.asElement();
    const inside = e && (await e.contentFrame());
    if (!inside) return e;
    frame = inside;
  }
}
const checkEnter = async (w: Window, may: Pictures["may"]) => {
  const e = await entered(w);
  if (e) await askFirst(w, await e.evaluate(NAME), may, e);
};
// The page's own JavaScript can press buttons too: those presses are caught in the page before they land
const HOLD = ({ final }: { final: [string, string][] }) => {
  const own = window as unknown as { __ezHeld?: { words: string; stop: (ev: Event) => void } };
  const name = NAME;
  const stop = (ev: Event) => {
    const t = ev.type === "submit" ? ((ev as SubmitEvent).submitter ?? (ev.target as HTMLFormElement).querySelector("button:not([type=button]), input[type=submit]")) : (ev.target as Element);
    const words = t ? name(t) : "";
    if (!final.some(([is, unless]) => new RegExp(is, "i").test(words) && !new RegExp(unless, "i").test(words))) return;
    own.__ezHeld!.words = words;
    ev.preventDefault();
    ev.stopImmediatePropagation();
  };
  own.__ezHeld = { words: "", stop };
  ["click", "submit"].forEach((t) => window.addEventListener(t, stop, true));
};
const LET_GO = () => {
  const own = window as unknown as { __ezHeld?: { words: string; stop: (ev: Event) => void } };
  if (own.__ezHeld) ["click", "submit"].forEach((t) => window.removeEventListener(t, own.__ezHeld!.stop, true));
  const { words = "" } = own.__ezHeld ?? {};
  delete own.__ezHeld;
  return words;
};
// made here from its parts: a function sent to the page can't reach the ones beside it
const HELD = new Function("given", `const NAME = ${NAME}; return (${HOLD})(given)`) as typeof HOLD;
const PRESSES = /\.click\s*\(|submit\s*\(|dispatchEvent/i;

async function press(w: Window, args: unknown[], o: Flags, may?: Pictures["may"]) {
  const how = { button: (o.right ? "right" : "left") as "right" | "left", clickCount: o.double ? 2 : 1 };
  if (isXY(args)) {
    const at = { x: (args[0] as number) / SMALL, y: (args[1] as number) / SMALL };
    aim(w, at);
    await arrive(w);
    const e = await whatsAt(w, at.x, at.y);
    if (e) await askFirst(w, await e.evaluate(NAME), may, e);
    return w.page.mouse.click(at.x, at.y, how);
  }
  const ref = str(args[0], 'say what to press: a ref like "e12", words like text=Next, or x, y in the picture');
  const modifiers = o.newTab ? (["ControlOrMeta"] as "ControlOrMeta"[]) : undefined;
  const show = (name: string, spot: Point) => (aim(w, spot, name ? `Pressing ${name.slice(0, 40)}` : ""), arrive(w));
  let quick = modifiers ? null : await atOnce(w, ref, ABOUT);
  if (quick?.spot && !isFinal(quick.name)) {
    const { name } = quick;
    if (await show(name, quick.spot)) quick = await atOnce(w, ref, ABOUT);
    if (quick?.spot && quick.name === name) return w.page.mouse.click(quick.spot.x, quick.spot.y, how);
  }
  const h = await handle(w, ref);
  const [name, about] = await Promise.all([h.evaluate(NAME), h.evaluate(SPOT)]);
  await askFirst(w, name, may, h);
  let { spot } = about;
  if (spot && !modifiers) {
    if (await show(name, spot)) ({ spot } = await h.evaluate(SPOT));
    if (spot) return w.page.mouse.click(spot.x, spot.y, how);
  }
  await aimAt(w, h, name ? `Pressing ${name.slice(0, 40)}` : "");
  await arrive(w);
  return h.click({ timeout: 6000, ...how, modifiers });
}
// A list without that choice yet: it may fill up after the one before it (state, then city), so it's waited for while it's
// empty or the page is loading. Otherwise the choice isn't there, and what is gets said at once: a tool gave 2026 for
// "2026-27" and waited 20 seconds to hear something may be covering the list
async function choose(w: Window, ref: string, value: string) {
  for (const start = Date.now(); ; await Bun.sleep(100)) {
    const l = await handle(w, ref);
    if ((await l.evaluate(PUT, value)).in) return;
    const { has, off } = await l.evaluate((e) => ({ has: [...(e as HTMLSelectElement).options].map((o) => o.text.replace(/\s+/g, " ").trim()).filter(Boolean), off: e.matches(":disabled") }));
    const filling = off || has.length < 2 || w.loading.size > 0;
    if (Date.now() - start < (filling ? 10_000 : 1000)) continue;
    // several at once, or one Playwright can still reach
    if (has.includes(value.replace(/\s+/g, " ").trim())) return void (await l.selectOption({ label: value }, { timeout: 4000 }));
    throw new Error(`no "${value.slice(0, 60)}" in ${ref}, which has: ${has.slice(0, 15).join(" | ") || "nothing yet"}${has.length > 15 ? " | ..." : ""}`);
  }
}
async function fill(w: Window, args: unknown[]) {
  const [a, b] = args;
  const boxes = Array.isArray(a) ? (a as { ref: string; value: unknown }[]) : a && typeof a === "object" ? Object.entries(a).map(([ref, value]) => ({ ref, value })) : [{ ref: str(a, 'fill takes a ref and what to put in it: fill("e4", "Acme"), or many at once: fill({ e4: "Acme", e5: "yes" })'), value: b }];
  const all = await Promise.all(boxes.map(async (x) => ({ value: x.value === true ? "yes" : x.value === false ? "no" : String(x.value ?? ""), ref: str(x.ref, "each box needs a ref") })));
  const put = await Promise.all(all.map(async ({ ref, value }) => (await atOnce(w, ref, PUT, value)) ?? (await handle(w, ref)).evaluate(PUT, value)));
  for (const [i, { ref, value }] of all.entries()) {
    const { kind, at } = put[i]!;
    aim(w, at, "Filling in the form", false);
    if (kind === "password" && value) w.secrets.add(value);
    if (put[i]!.in) continue;
    if (kind === "list") {
      await choose(w, ref, value);
      continue;
    }
    const l = await handle(w, ref);
    // what didn't take: Playwright's careful way
    if (kind === "tick") await l.setChecked(!/^(no|off|false|untick)/i.test(value), { timeout: 4000 });
    else await l.fill(value);
  }
}
export type File = { name: string; mimeType: string; buffer: Buffer };
async function upload(w: Window, ref: string, files: File[]) {
  const l = await handle(w, ref);
  if (await l.evaluate((e) => e.matches("input[type=file]"))) return l.setInputFiles(files);
  // the button that opens a file box
  const [chooser] = await Promise.all([w.page.waitForEvent("filechooser", { timeout: 6000 }), l.click()]);
  await chooser.setFiles(files);
}
async function read(w: Window, args: unknown[], o: Flags) {
  await settle(w);
  if (args[0]) return hide(w, ((await fromAll(w, str(args[0], "a ref"), (got) => [got].flat().map((e) => (e as HTMLElement).innerText ?? "").join("\n"))) as string).slice(0, 100_000));
  const text = await outline(w);
  const words = typeof o.find === "string" ? o.find : "";
  const from = Number(o.from) || 0;
  if (!words) return `"${hide(w, await w.page.title())}" (${placeOf(w.page.url())})\n${text.slice(from, from + PAGE_CHARS)}${text.length > from + PAGE_CHARS ? `\n(${text.length - from - PAGE_CHARS} more characters: read({ from: ${from + PAGE_CHARS} }))` : ""}`;
  const any = words.toLowerCase().split("|").map((s) => s.trim()).filter(Boolean);
  const all = text.split("\n");
  const hit = all.map((l) => any.some((s) => l.toLowerCase().includes(s)));
  // a cell says little without the rest of its row: the status beside a file's name
  const cell = (l?: string) => l?.match(/^(\s*)'?"?cell\b/)?.[1];
  for (let i = 0, end; i < all.length; i = end) {
    for (end = i + 1; cell(all[i]) !== undefined && cell(all[end]) === cell(all[i]); end++);
    if (hit.slice(i, end).some(Boolean)) hit.fill(true, i, end);
  }
  return all.filter((_, i) => hit[i]).join("\n").slice(0, PAGE_CHARS) || `nothing on the page has "${words}"`;
}

const DONE = "Done.";
const SAME: Record<string, string> = { click: "press", goto: "open", navigate: "open", snapshot: "read", type: "write", select: "fill", check: "fill", uncheck: "fill", keyboard: "write", screenshot: "picture", tabs: "tab", dialog: "dialogs", viewport: "size", errors: "console", waitFor: "wait", dblclick: "press", text: "texts", evaluate: "eval" };
export const HERE = new Set(["open", "press", "fill", "write", "key", "back", "forward", "reload", "hover", "drag", "scroll", "wait", "read", "texts", "links", "html", "eval", "picture", "pdf", "tab", "upload", "calls", "send", "console", "size", "dialogs"]);
export const nameOf = (what: string) => SAME[what] ?? what;
// may: whether a press that can't be undone was allowed (the button's words, the site, the page, what the page says around it)
export type Pictures = { may?: (button: string, site: string, page: string, facts: string[]) => Promise<boolean>; picture: (jpeg: Buffer) => Promise<unknown>; save: (bytes: Buffer, path: string) => Promise<unknown>; file: (path: string) => Promise<File> };

// One step: emplio.browser.<what>(...args, { ...flags }). What goes wrong is thrown, and ends the program unless it's caught
// The page, or one part of it (of), as a file for a document, sharp enough to print. places: where things are in it, in
// its own width x height, to mark or point at them
async function keepShot(w: Window, path: string, o: Flags, out: Pictures) {
  if (!/\.(png|jpe?g)$/i.test(path)) throw new Error("name it .png or .jpg");
  const type = /\.png$/i.test(path) ? ("png" as const) : ("jpeg" as const);
  const how = { type, timeout: 20_000, ...(type === "jpeg" && { quality: 90 }) };
  const part = typeof o.of === "string" ? await handle(w, o.of) : null;
  if (part) await part.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  const bytes = part ? await part.screenshot(how) : await w.page.screenshot({ ...how, fullPage: !!o.full });
  const page = await w.page.evaluate(() => ({ x: scrollX, y: scrollY, width: innerWidth, height: innerHeight, all: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight } }));
  const box = part ? await part.boundingBox() : null;
  const from = box ?? (o.full ? { x: -page.x, y: -page.y, ...page.all } : { x: 0, y: 0, width: page.width, height: page.height });
  const places = await Promise.all(
    (Array.isArray(o.places) ? o.places : []).map(async (ref) => {
      const b = await (await handle(w, str(ref, "places takes refs"))).boundingBox();
      return b ? { ref, x: Math.round(b.x - from.x), y: Math.round(b.y - from.y), width: Math.round(b.width), height: Math.round(b.height) } : { ref, hidden: true };
    }),
  );
  return { path: await out.save(bytes, path), width: Math.round(from.width), height: Math.round(from.height), ...(places.length && { places }) };
}

export async function act(chat: string, asked: string, args: unknown[], o: Flags, out: Pictures): Promise<unknown> {
  const w = opened(chat);
  const step = one(w, chat, asked, args, o, out);
  // these load a page anew, and have a limit of their own
  return ["open", "reload"].includes(nameOf(asked)) ? step : orStuck(w, step);
}
async function one(w: Window, chat: string, asked: string, args: unknown[], o: Flags, out: Pictures): Promise<unknown> {
  const what = nameOf(asked);
  if (asked === "check" || asked === "uncheck") args = [args[0], asked === "check" ? "yes" : "no"];
  if (asked === "dblclick") o = { ...o, double: true };
  try {
    switch (what) {
      case "open": {
        const url = str(args[0], "open takes an address");
        const address = /^[a-z]+:\/\//i.test(url) ? url : `https://${url}`;
        if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) throw new Error("that isn't a web address");
        // what was just pressed finishes first: leaving would cut it off
        if (w.stale === "acted") await settle(w);
        if (o.newTab && w.page.url() !== "about:blank") await w.context.newPage();
        // a page that has stopped answering can't be left either: a tab of its own for the next one
        else if (w.page.url() !== "about:blank" && !(await answers(w, 8000))) {
          const old = w.page;
          await w.context.newPage();
          drop(w, old);
          void old.close().catch(() => {});
        }
        const got = await w.page.goto(address, { timeout: 45_000, waitUntil: "domcontentloaded" }).catch((e: Error) => {
          // an address that gives a file leaves the page where it was
          if (/Timeout/.test(e.message)) throw new Error("the site didn't answer within 45 seconds: it's slow or down. Try it once more; then another page of it, or another way");
          if (!/Download is starting|ERR_ABORTED/.test(e.message)) throw e;
          return null;
        });
        w.stale = "opened";
        return got && got.status() >= 400 ? `opened, but the site answered ${got.status()}` : DONE;
      }
      case "press":
        if (typeof args[0] === "string" && KEY.test(args[0])) {
          if (args[0] === "Enter") await checkEnter(w, out.may);
          await w.page.keyboard.press(args[0]);
        } else await press(w, args, o, out.may);
        break;
      case "fill":
        await fill(w, args);
        break;
      case "write": {
        // type("e4", "more") adds to a box; type("text") goes where the cursor is
        if (args.length > 1 && !["type", "inserttext"].includes(String(args[0]))) await (await handle(w, str(args[0], "a ref"))).focus();
        if (String(args.at(-1)).includes("\n")) await checkEnter(w, out.may);
        await w.page.keyboard.type(String(args.at(-1) ?? ""));
        break;
      }
      case "key":
        if (args[0] === "Enter") await checkEnter(w, out.may);
        await w.page.keyboard.press(str(args[0], 'a key, like "Enter"'));
        break;
      case "back":
      case "forward":
        // not Playwright's goBack: it waits for a load that never comes when the browser still had the page
        await w.page.evaluate(`history.${what}()`).catch(() => {});
        await Bun.sleep(400);
        break;
      case "reload":
        await w.page.reload({ timeout: 30_000, waitUntil: "domcontentloaded" });
        break;
      case "hover": {
        const h = await handle(w, str(args[0], "a ref"));
        void aimAt(w, h, "", false);
        await h.hover({ timeout: 6000 });
        break;
      }
      case "drag": {
        const [from, to] = [el(w, str(args[0], "from a ref")), el(w, str(args[1], "to a ref"))];
        await aimAt(w, from);
        await arrive(w);
        await from.dragTo(to, { timeout: 20_000 });
        void aimAt(w, to, "", false);
        break;
      }
      case "scroll": {
        const [to, by] = args;
        if (typeof to === "string" && !/^(up|down|left|right)$/.test(to)) {
          await (await handle(w, to)).evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
          break;
        }
        const size = await sizeOf(w);
        const px = typeof to === "number" ? to * size.height * 0.85 : (Number(by) || size.height * 0.85) * (to === "up" || to === "left" ? -1 : 1);
        // where the mouse is, so a list of its own scrolls too
        const at = w.at ?? { x: size.width / 2, y: size.height / 2 };
        aim(w, at, "Scrolling", false);
        await w.page.mouse.move(at.x, at.y);
        await (to === "left" || to === "right" ? w.page.mouse.wheel(px, 0) : w.page.mouse.wheel(0, px));
        break;
      }
      case "wait": {
        const timeout = Math.min(Number(o.seconds ?? o.timeout) || 15, 60) * 1000;
        // so many seconds at most: over as soon as the page is still (sleep(3) is the plain one)
        if (typeof args[0] === "number") (w.stale ||= "opened"), await settle(w, Math.min(args[0] > 60 ? args[0] / 1000 : args[0], 60) * 1000, 400);
        else if (typeof o.url === "string") await w.page.waitForURL(o.url, { timeout, waitUntil: "domcontentloaded" });
        else {
          const ref = args[0] ? str(args[0], "") : o.text ? `text=${o.text as string}` : null;
          if (ref) await el(w, ref).first().waitFor({ state: o.gone ? "hidden" : "visible", timeout });
        }
        return DONE;
      }
      case "read":
        if (typeof args[0] === "string" && /^https?:/.test(args[0])) return act(chat, "open", args, {}, out).then(() => read(w, [], o));
        return read(w, asked === "snapshot" ? [] : args, o);
      case "texts": {
        if (w.stale) await settle(w);
        const [texts] = await Promise.all([fromAll(w, str(args[0], "texts takes a ref, or a CSS selector for many"), (got) => [got].flat().map((e) => (e as HTMLElement).innerText ?? "")), noteSecrets(w)]);
        return texts.slice(0, 2000).map((t) => hide(w, t.replace(/[ \t]+/g, " ").trim()).slice(0, 2000));
      }
      case "links": {
        if (w.stale) await settle(w);
        const links = await fromAll(w, args[0] ? str(args[0], "a ref") : "css=body", (got) =>
          [...new Set([got].flat().flatMap((e) => (e.closest("a[href]") ? [e.closest("a[href]")!] : [...e.querySelectorAll("a[href]")])))].slice(0, 500).map((a) => ({ text: ((a as HTMLElement).innerText || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 200), url: (a as HTMLAnchorElement).href })));
        return links.map((l) => ({ text: hide(w, l.text), url: hide(w, l.url).slice(0, 2000) }));
      }
      case "html":
        return hide(w, (await (await handle(w, args[0] ? str(args[0], "a ref") : "css=html")).evaluate((e) => e.outerHTML)).slice(0, 500_000));
      case "eval": {
        const js = str(args[0], "eval takes the page's JavaScript as text");
        let got: unknown;
        let stopped = "";
        if (PRESSES.test(js)) {
          const may = (words: string) => out.may?.(words, siteOf(new URL(w.page.url()).host), placeOf(w.page.url()), []);
          const [grave, other] = await Promise.all([may("Pay"), may("Submit")]);
          await w.page.evaluate(HELD, { final: FINAL.filter((_, i) => !(i ? other : grave)).map(([a, b]) => [a.source, b.source] as [string, string]) });
          const held = await (async () => (got = await w.page.evaluate(js)))().finally(async () => (stopped = await w.page.evaluate(LET_GO).catch(() => ""))).then(() => stopped);
          if (held) throw new Error(`the button "${hide(w, held)}" can't be pressed from eval: use emplio.browser.press`);
        } else got = await w.page.evaluate(js);
        w.stale = "acted";
        await noteSecrets(w);
        return got === undefined ? null : JSON.parse(hide(w, JSON.stringify(got)));
      }
      case "picture": {
        await settle(w);
        if (typeof args[0] === "string") return keepShot(w, args[0], o, out);
        const jpeg = o.full ? await w.page.screenshot({ type: "jpeg", quality: 60, fullPage: true, timeout: 20_000 }) : await glance(w);
        if (!jpeg) throw new Error("the picture didn't come: try again");
        return out.picture(jpeg);
      }
      case "pdf":
        return out.save(await w.page.pdf({ printBackground: true }), typeof args[0] === "string" ? args[0] : "/work/out/page.pdf");
      case "tab": {
        const id = args.find((a) => typeof a === "number" || /^\d+$/.test(String(a)));
        const close = args.includes("close") || !!o.close;
        if (args[0] === "new") return act(chat, "open", [args[1]], { newTab: true }, out);
        if (id === undefined && !close) return tabsOf(w);
        const page = id === undefined ? w.page : w.tabs.find((t) => t.id === Number(id))?.page;
        if (!page) throw new Error(`there's no tab ${String(id)}`);
        if (close) {
          if (w.tabs.length < 2) throw new Error("it's the only tab, so it stays open");
          drop(w, page);
          await page.close();
        } else w.page = page;
        w.at = null;
        await front(w, w.page);
        break;
      }
      case "upload":
        await upload(w, str(args[0], "upload takes the file box or its button, then the files"), await Promise.all(args.slice(1).flat().map((p) => out.file(str(p, "a file's path")))));
        break;
      case "calls":
        return calls(w, args);
      case "send":
        await checkSend(w, args, out.may);
        return await send(w, args);
      case "console":
        return hide(w, w.said.filter((l) => l.toLowerCase().includes(String(args[0] ?? "").toLowerCase())).slice(-40).join("\n")) || "nothing";
      case "size":
        await w.page.setViewportSize({ width: Math.max(320, Math.min(3840, Number(args[0]) || 0)), height: Math.max(240, Math.min(2160, Number(args[1]) || 0)) });
        break;
      case "dialogs":
        w.yes = args[0] === "accept";
        return w.yes ? "message boxes on this page will be answered OK" : "message boxes will be answered Cancel";
      default:
        throw new Error(`there's no emplio.browser.${asked}: ${[...HERE].join(", ")}, close, local, forget`);
    }
  } catch (e) {
    if (e instanceof AskFirst) throw e;
    throw new Error(`browser ${asked}${typeof args[0] === "string" ? ` ${args[0].slice(0, 80)}` : ""}: ${plain(e)}`);
  }
  w.stale = "acted";
  return DONE;
}

// --- the site's own requests: faster than its pages ---------------------------------------------------------
// What its pages ask their server is kept in view, so a form filled in once can be sent again without the page (send), and
// remembered for the business by address and field names, never values (site-calls.ts)

const PLAIN = /^[A-Za-z_][\w.-]{0,40}$/;
const DROP = /^(cookie|user-agent|referer|origin|host|content-length|accept-encoding|connection|sec-.*|:.*)$/i;
const LOGIN = /auth|token|csrf|xsrf|session|api-?key/i;
const parse = (text: string | null | undefined): Record<string, unknown> | unknown[] | null => {
  if (!text) return null;
  try {
    const v = JSON.parse(text);
    return typeof v === "object" ? v : null;
  } catch {}
  const form = Object.fromEntries(new URLSearchParams(text));
  return /=/.test(text) && Object.keys(form).length ? form : null;
};
const cleaned = (path: string) => path.split("/").map((p) => (/^\d+$|^[0-9a-fA-F-]{16,}$|^[^/]*@[^/]*$|^(?=[^/]*\d)[\w-]{16,}$/.test(p) ? "*" : p)).join("/");
const op = (r: Request) => {
  const b = parse(r.postData());
  return b && !Array.isArray(b) && typeof b.operationName === "string" ? b.operationName : "";
};
const keyOf = (r: Request) => [r.method(), new URL(r.url()).host + cleaned(new URL(r.url()).pathname), op(r)].filter(Boolean).join(" ");
const queryOf = (u: URL) => [...u.searchParams.keys()].map((k) => `${k}=`).join("&");
const sameSite = (r: Request) => {
  const page = r.headers().referer;
  return !page || !URL.canParse(page) || siteOf(new URL(page).host) === siteOf(new URL(r.url()).host);
};
const nameOfCall = (r: Request) => {
  const u = new URL(r.url());
  const q = queryOf(u);
  const near = URL.canParse(r.headers().referer ?? "") && new URL(r.headers().referer!).host !== u.host ? u.origin : "";
  return `${r.method()} ${near}${cleaned(u.pathname)}${q ? `?${q}` : ""}${op(r) ? ` (${op(r)})` : ""}`;
};
const formPost = (r: Request) => r.resourceType() === "document" && r.method() === "POST";
const statusOf = (r: Request) => r.existingResponse()?.status() ?? (r.redirectedTo() ? 302 : null);
function worth(r: Request) {
  const status = statusOf(r);
  if (status === null || r.url().includes("/cdn-cgi/")) return false;
  // a sign-in form is never one to repeat: Emplio doesn't have the password
  if (formPost(r)) return sameSite(r) && status < 400 && !/(^|&)[^=&]*(pass|pwd)/i.test(r.postData() ?? "");
  if (r.resourceType() === "document") return false;
  if ((r.existingResponse()?.headers()["content-type"] ?? "").includes("json")) return true;
  return r.method() !== "GET" && sameSite(r) && status >= 200 && status < 300;
}
function shape(v: unknown, depth = 0): string {
  if (Array.isArray(v)) return `${v.length} rows${v[0] && typeof v[0] === "object" && depth < 2 ? ` of ${shape(v[0], depth + 1)}` : ""}`;
  if (!v || typeof v !== "object") return "text";
  const all = Object.entries(v);
  return `{${all.slice(0, 8).map(([k, x]) => (PLAIN.test(k) ? k : "*") + (x && typeof x === "object" && depth < 2 && Object.keys(x).length ? ` ${shape(x, depth + 1)}` : "")).join(", ")}${all.length > 8 ? ", ..." : ""}}`;
}
const answerOf = async (r: Request) => ((await Promise.race([r.existingResponse()?.text(), Bun.sleep(3000)]).catch(() => null)) as string | null | undefined) ?? "";
const json = (t: string) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
const top = (v: unknown) => {
  const one = Array.isArray(v) ? v[0] : v;
  return one && typeof one === "object" ? Object.keys(one).filter((k) => PLAIN.test(k)).sort().slice(0, 30) : null;
};
const rowOf = (method: string, url: string, body: string | null, name: string, got: unknown, page = false) => {
  const u = new URL(url);
  const sent = parse(body);
  return { host: u.host, method, path: cleaned(u.pathname).slice(0, 500), op: name.slice(0, 200), query: queryOf(u).slice(0, 300), sends: sent ? shape(sent).slice(0, 500) : "", returns: page ? "page" : got ? shape(got).slice(0, 500) : "", keys: top(got) };
};
export type SiteReport = { page?: string; rows?: ReturnType<typeof rowOf>[]; sent?: ReturnType<typeof rowOf> & { notJson: boolean } };
const reports = new Map<string, SiteReport[]>();
const reported = (w: Window, r: SiteReport) => reports.set(w.id, [...(reports.get(w.id) ?? []), r]);

// The requests its pages made that weren't told yet, for the AI and for the business's memory of the site
export async function newCalls(chat: string): Promise<{ text: string; reports: SiteReport[] } | null> {
  const w = windows.get(chat);
  if (!w) return null;
  const fresh = new Map<string, Request>();
  for (const r of w.net) if (!w.sent.has(r) && worth(r) && !w.told.has(keyOf(r))) fresh.set(keyOf(r), r);
  for (const k of fresh.keys()) w.told.add(k);
  const rows = [...fresh.values()].slice(-5).sort((a, b) => Number(!sameSite(a)) - Number(!sameSite(b)) || Number(a.method() === "GET") - Number(b.method() === "GET"));
  const seen = await Promise.all(rows.map(async (r) => ({ r, got: json(await answerOf(r)) })));
  const lines = seen.map(({ r, got }) => {
    const sent = parse(r.postData());
    return `${nameOfCall(r)} ${statusOf(r)}${sent ? ` sends ${shape(sent)}` : ""}${formPost(r) ? " returns page" : got ? ` returns ${shape(got)}` : ""}`.slice(0, 160);
  });
  const mine = reports.get(w.id) ?? [];
  reports.delete(w.id);
  const page = URL.canParse(w.page.url()) ? new URL(w.page.url()).host : "";
  return {
    text: lines.length ? `[New calls this page made to its server:\n${lines.join("\n")}\n${fresh.size > 5 ? `...and ${fresh.size - 5} more: emplio.browser.calls()\n` : ""}To save time, use these directly with emplio.browser.send instead of repeating the steps on the page.]` : "",
    reports: [...mine, { page, rows: seen.filter(({ r }) => sameSite(r) && (statusOf(r) ?? 0) < 400).map(({ r, got }) => rowOf(r.method(), r.url(), r.postData(), op(r), got, formPost(r))) }],
  };
}
const findCall = (w: Window, method: string, target: string) => {
  const t = new URL(target, w.page.url());
  const named = /^https?:/.test(target);
  return w.net.filter((r) => r.method() === method && cleaned(new URL(r.url()).pathname) === cleaned(t.pathname) && (!named || new URL(r.url()).host === t.host)).at(-1);
};
async function calls(w: Window, args: unknown[]) {
  if (!args.length) return [...new Map(w.net.filter(worth).map((r) => [keyOf(r), `${nameOfCall(r)} ${statusOf(r)}`])).values()].join("\n") || "no calls to its server on this browser yet";
  const method = str(args[0], "calls(method, path)").toUpperCase();
  const r = findCall(w, method, str(args[1], "calls(method, path)"));
  if (!r) throw new Error(`no ${method} ${String(args[1])} yet: do it on the page first, or see calls()`);
  return hide(w, [`${r.method()} ${r.url()} ${statusOf(r)}`, `Headers sent (values hidden): ${Object.keys(r.headers()).filter((k) => !DROP.test(k)).join(", ")}`, `Sent: ${(r.postData() ?? "").slice(0, 4000)}`, `Reply: ${(await answerOf(r)).slice(0, 8000)}`].join("\n"));
}
// Runs in the signed-in page. Posting to a form that's on the open page sends the whole form as it stands, with what was
// given in place of its visible fields: hidden one-time codes are always the page's own, fresh. Only that form's exact
// address counts, so a form for another record is never mixed in. A page in reply comes back as its text.
const SEND = async ({ url, opts, most }: { url: string; most: number; opts: { method: string; headers: Record<string, string>; credentials: "include"; body?: string } }) => {
  let form: HTMLFormElement | null = null;
  if (opts.method === "POST" && typeof opts.body === "string" && !/^\s*[[{]/.test(opts.body)) {
    const at = (u: string) => { const x = new URL(u, location.href); return x.origin + x.pathname + x.search; };
    form = [...document.forms].find((f) => f.method === "post" && at(f.action) === at(url)) ?? null;
  }
  if (form) {
    if (form.enctype.includes("multipart")) return { multipart: true, status: 0, body: "", page: false, form: true, at: "" };
    const mine = new URLSearchParams(opts.body), body = new URLSearchParams();
    const hidden = new Set([...form.querySelectorAll<HTMLInputElement>("input[type=hidden][name]")].map((i) => i.name));
    for (const [k, v] of new FormData(form)) if (typeof v === "string" && (hidden.has(k) || !mine.has(k))) body.append(k, v);
    for (const [k, v] of mine) if (!hidden.has(k)) body.append(k, v);
    opts.body = body.toString();
    opts.headers["Content-Type"] = "application/x-www-form-urlencoded";
  }
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(most) });
  let text = await r.text();
  const page = (r.headers.get("content-type") || "").includes("html");
  if (page) {
    const d = new DOMParser().parseFromString(text, "text/html");
    d.querySelectorAll("script,style,noscript,template").forEach((e) => e.remove());
    d.querySelectorAll("br,p,div,li,tr,h1,h2,h3,h4,h5,h6,table,form,section,article,header,footer").forEach((e) => e.append("\n"));
    d.querySelectorAll("td,th").forEach((e) => e.append(" "));
    text = ((d.title ? d.title + "\n" : "") + (d.body ? d.body.textContent : "")).replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 3000);
  }
  return { multipart: false, status: r.status, body: text, page, form: !!form, at: r.redirected ? r.url : "" };
};
// A request can pay, send or delete as well as a button: known by its address
async function checkSend(w: Window, args: unknown[], may: Pictures["may"]) {
  const [method, target] = [String(args[0]).toUpperCase(), String(args[1]).split("?")[0]!];
  if (method === "GET" || !isFinal(`${method} ${target}`.replace(/[^a-z]+/gi, " "))) return;
  const [site, page] = [siteOf(new URL(w.page.url()).host), placeOf(w.page.url())];
  const [button, sent] = [hide(w, `${method} ${target}`), hide(w, typeof args[2] === "string" ? args[2] : JSON.stringify(args[2] ?? ""))];
  if (!(await may?.(button, site, page, [sent]))) throw new AskFirst(button, site, page, sent.slice(0, 600), undefined, [sent]);
}
// how long one request may take: a site that never answered one held the whole program for 5 minutes, on a page that was fine
export const limits = { send: 45_000 };
async function send(w: Window, args: unknown[]) {
  const method = str(args[0], "send(method, path, body)").toUpperCase();
  const target = str(args[1], "send(method, path, body)");
  const given = args[2];
  const like = findCall(w, method, target);
  const url = new URL(target, like ? new URL(like.url()).origin : w.page.url()).href;
  const there = w.net.filter((r) => new URL(r.url()).host === new URL(url).host);
  const from = like ?? there.filter((r) => Object.keys(r.headers()).some((k) => LOGIN.test(k))).at(-1) ?? there.at(-1);
  const headers = Object.fromEntries(Object.entries(from?.headers() ?? {}).filter(([k]) => !DROP.test(k)));
  // an object goes as the page itself sends it: a form where it's a form, else JSON
  const asForm = like && (formPost(like) || /urlencoded/.test(like.headers()["content-type"] ?? ""));
  const body = given === undefined || given === null ? undefined : typeof given === "string" ? given : asForm ? new URLSearchParams(Object.entries(given as object).map(([k, v]) => [k, String(v)])).toString() : JSON.stringify(given);
  if (body !== undefined && /^\s*[[{]/.test(body) && !Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
  const before = new Set(w.net);
  const most = limits.send;
  const late = `it didn't answer within ${most / 1000} seconds`;
  // the page gives up by itself; a little later so do we, for an answer lost on its way here
  const asked = w.page.evaluate(SEND, { url, most, opts: { method, headers, credentials: "include" as const, ...(body !== undefined && { body }) } });
  const got = await Promise.race([asked, Bun.sleep(most + 3000).then(() => Promise.reject(new Error(late)))]).catch((e: Error) => {
    if (/TimeoutError|timed out/i.test(e.message)) e = new Error(late);
    if (method === "GET" && e.message === late) throw new Error(`GET ${target}: ${late}. Reading changes nothing: try it once more`);
    throw new Error(`${method} ${target}: no reply, so it may or may not have gone through (check the site before trying again; this tab must be on that site): ${e.message.split("\n")[0]!.slice(0, 200)}`);
  });
  // its own request isn't one the page made: never saved as what the site does
  for (const r of w.net) if (!before.has(r) && r.url().split("#")[0] === url.split("#")[0]) w.sent.add(r);
  if (got.multipart) throw new Error(`${method} ${target}: this form uploads files, so do it on the page`);
  const data = json(got.body);
  if (got.status >= 400) throw new Error(`${method} ${target}: ${got.status} ${hide(w, got.body).slice(0, 300)}${like && formPost(like) && !got.form ? " (a form: open the page that has it, then send again)" : ""}`);
  reported(w, { sent: { ...rowOf(method, url, body ?? null, "", data), notJson: !!got.body.trim() && data === null } });
  const shown = hide(w, got.body);
  return data !== null ? (json(shown) ?? shown) : `${got.status}${got.at ? ` -> ${got.at}` : ""}\n${shown}`;
}
