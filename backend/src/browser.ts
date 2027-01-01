// One browser per chat, from whoever runs them (browser-host.ts). The agent drives it from the sandbox with
// agent-browser (`emplio browser`); this server only starts and stops it, so no account key ever enters the box:
// the box gets this one browser's CDP link.
// Sign in to a site once and that person's later chats, tasks and automations are signed in too.
// ponytail: one person's two chats browsing at once each save on stop, last one wins; a lock per profile if
// that loses logins in practice.
import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "./db";
import { conversations, paidSites, workspaceMembers } from "./db/schema";
import { cloud } from "./cloud";
import { deviceBrowserFor, isDeviceBrowser, deviceBrowser } from "./device-browser";
import { onGone } from "./devices";
import { decrypt, encrypt } from "./secrets";
import { siteOf } from "./site-calls";
import { z } from "zod";

// stopped after this long without a browser command (billed while open); long enough for the
// user to solve a CAPTCHA or enter a code in the live view after the agent asks
const IDLE_MS = 10 * 60_000;
// how long after that the chat's Live browser button can still start it again
export const REOPEN_MS = 24 * 60 * 60_000;

export const canReopen = (usedAt: Date | null, now = Date.now()) => !!usedAt && now - usedAt.getTime() < REOPEN_MS;

// owner: whose sign-ins it carries (unknown for one picked up after a restart until a command uses it)
// keeper/print: a computer's browser saves its sign-ins as they change (keepSignIns)
// saved/restored: the person's kept sign-ins as this browser started, and the sites whose saved data it has been given back
// restoring/switching: their cookies going back in, and the move to the paid connection, while either is still under way
export type LiveBrowser = { id: string; liveUrl: string; cdpUrl: string; ends: number; downloads?: string; timer?: Timer; keeper?: Timer; print?: string; owner?: Owner; paid?: boolean; signedIn?: Set<string>; saved?: BrowserState | null; restored?: Set<string>; restoring?: Promise<void>; switching?: Promise<boolean> };
const open = new Map<string, Promise<LiveBrowser>>();

// Whose browser: the person's own Chrome while their computer is connected (device-browser.ts), else the cloud's.
const hostOf = (browserId: string) => (isDeviceBrowser(browserId) ? deviceBrowser : cloud.browser);
// a computer that drops off takes its browsers with it: the next command starts one again (in the cloud, if it's still gone)
onGone((deviceId) => {
  for (const [chat, pending] of open) {
    void pending.then(
      (live) => {
        if (live?.id.startsWith(`dev_${deviceId}_`)) void forget(chat, live);
      },
      () => {},
    );
  }
});

// The chat's browser is gone: the next command starts one again
// (a code they were to type on its page is asked for anew)
const closed = (conversationId: string) => void import("./approvals").then((a) => a.pageClosed(conversationId)).catch((error) => console.error("a code's card not put right:", error));
export async function forget(conversationId: string, live: LiveBrowser) {
  const pending = open.get(conversationId);
  if ((await pending?.catch(() => null)) !== live || open.get(conversationId) !== pending) return;
  clearTimeout(live.timer);
  clearInterval(live.keeper);
  open.delete(conversationId);
  closed(conversationId);
}

// A browser that closed (the person quit the Chrome their computer started) while their computer stayed online
export class BrowserGone extends Error {
  constructor() {
    super("the browser is gone");
  }
}

// The browser's own DevTools address
export async function socketUrl(cdpUrl: string) {
  const r = await fetch(`${cdpUrl}/json/version`);
  const url = r.ok ? ((await r.json().catch(() => ({}))) as { webSocketDebuggerUrl?: string }).webSocketDebuggerUrl : undefined;
  if (!url) throw new BrowserGone();
  return url;
}

// One DevTools session on a tab: send a command, wait for its answer.
export async function devtools(cdpUrl: string) {
  const sock = new WebSocket(await socketUrl(cdpUrl));
  await new Promise((resolve, reject) => {
    sock.onopen = resolve;
    sock.onerror = () => reject(new Error("couldn't reach the browser"));
  });
  let next = 0;
  const waiting = new Map<number, (m: { result?: any; error?: { message: string } }) => void>();
  let listener: ((method: string, params: any, sessionId?: string) => void) | undefined;
  sock.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.method) return listener?.(m.method, m.params, m.sessionId);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<any>((resolve, reject) => {
      const id = ++next;
      waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      sock.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return { send, on: (fn: NonNullable<typeof listener>) => void (listener = fn), close: () => sock.close() };
}

// --- a copy of the sign-ins in our own database ---------------------------------------------------------
// So that sign-ins don't depend on who runs the browser, each stop also keeps the browser's cookies and the local storage and Indexed DB of the sites open in it, encrypted
// on the person's membership (`browser_state`). restoreState puts them into any Chromium-type browser.
// Not session storage: a browser drops that with the tab anyway.
type Cookie = Record<string, unknown> & { name: string; value: string; domain: string };
export type BrowserState = { cookies: Cookie[]; storage: Record<string, Record<string, string>>; indexedDb?: Record<string, unknown[]>; savedAt: string };

const INDEXED_DB = readFileSync(new URL("./browser-indexeddb.js", import.meta.url), "utf8");
const indexedDbJob = (job: { limit: number } | { dbs: unknown[] }) => `(${INDEXED_DB})(${JSON.stringify(job)})`;
// ponytail: small on purpose, the membership row this sits on is loaded by everyday queries. Sign-in tokens fit; a site's
// whole offline copy doesn't and is skipped. Give it its own table if sites that need more show up.
const INDEXED_DB_SITE_LIMIT = 300_000;
const INDEXED_DB_SITES = 5;

// A page that hangs mustn't cost the sign-ins already read, or hold up the browser starting.
const within5s = <T>(work: Promise<T>) => Promise.race([work, Bun.sleep(5000).then(() => undefined)]).catch(() => undefined);

// The sites read just now replace what was kept for them, emptied ones included; the newest few stay.
export const keepIndexedDb = (before: Record<string, unknown[]> = {}, now: Record<string, unknown[]> = {}) =>
  Object.fromEntries(
    [...Object.entries(before).filter(([origin]) => !now[origin]), ...Object.entries(now)].filter(([, dbs]) => dbs.length).slice(-INDEXED_DB_SITES),
  );

export async function readState(cdpUrl: string) {
  const cdp = await devtools(cdpUrl);
  try {
    const { cookies } = await cdp.send("Storage.getCookies");
    const storage: BrowserState["storage"] = {};
    // the tab in front, for the Live browser button to come back to
    let page: string | undefined;
    const sites = new Map<string, string>();
    const { targetInfos } = await cdp.send("Target.getTargets");
    for (const t of (targetInfos as { targetId: string; type: string; url: string }[]).filter((t) => t.type === "page" && /^https?:/.test(t.url))) {
      const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
      const r = await cdp.send("Runtime.evaluate", { expression: "JSON.stringify([location.origin, {...localStorage}, document.visibilityState])", returnByValue: true }, sessionId);
      const [origin, items, visibility] = JSON.parse(r.result.value) as [string, Record<string, string>, string];
      if (Object.keys(items).length) storage[origin] = items;
      sites.set(origin, sessionId);
      if (visibility === "visible" || !page) page = t.url;
    }
    const indexedDb: Record<string, unknown[]> = {};
    await Promise.all(
      [...sites].map(async ([origin, sessionId]) => {
        const r = await within5s(cdp.send("Runtime.evaluate", { expression: indexedDbJob({ limit: INDEXED_DB_SITE_LIMIT }), awaitPromise: true, returnByValue: true }, sessionId));
        if (r?.result?.value) indexedDb[origin] = JSON.parse(r.result.value);
      }),
    );
    return { cookies: cookies as Cookie[], storage, indexedDb, page };
  } finally {
    cdp.close();
  }
}

const memberWhere = ({ workspaceId, userId }: Owner) => and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId));

export async function savedState(owner: Owner): Promise<BrowserState | null> {
  const m = await db.query.workspaceMembers.findFirst({ where: memberWhere(owner), columns: { browserState: true } });
  return m?.browserState ? JSON.parse(decrypt(m.browserState)) : null;
}

// Cookies are the whole jar (the profile loads them all); local storage and Indexed DB add to what was kept for other sites.
async function saveState(owner: Owner, cdpUrl: string) {
  const now = await readState(cdpUrl);
  const before = await savedState(owner);
  const state: BrowserState = { cookies: now.cookies, storage: { ...before?.storage, ...now.storage }, indexedDb: keepIndexedDb(before?.indexedDb, now.indexedDb), savedAt: new Date().toISOString() };
  await db.update(workspaceMembers).set({ browserState: encrypt(JSON.stringify(state)) }).where(memberWhere(owner));
  return now.page;
}

const markUsed = (conversationId: string, page?: string) =>
  db
    .update(conversations)
    .set({ browserUsedAt: new Date(), ...(page && { browserPage: encrypt(page) }) })
    .where(eq(conversations.id, conversationId))
    .catch((e) => console.error("browser use not noted:", e));

// Robot checks' own cookies (Akamai, Cloudflare, DataDome, PerimeterX): a verdict on one browser session, minutes long.
// Put back into the next browser they mark it a robot again (GoDaddy: "Your browser is a bit unusual", every sign-in
// refused), so they're never put back; the site hands out fresh ones.
const ROBOT_CHECK = /^(_abck|bm_[a-z]+|ak_bmsc|akm_.*|__cf_bm|cf_clearance|datadome|_px.*)$/;
export const keptCookies = <T extends { name: string }>(cookies: T[]) => cookies.filter((c) => !ROBOT_CHECK.test(c.name));

// Put a kept state into a fresh browser: cookies, then each site's local storage and Indexed DB.
// Cookies only, all at once: one call however many sites. Each site's own saved data (local storage, Indexed DB) needs a
// page of that site, so it goes back only when a step names the site (restoreSites); putting back every saved site at
// the start took minutes for someone with 61.
export async function restoreState(cdpUrl: string, state: BrowserState) {
  const cdp = await devtools(cdpUrl);
  try {
    await cdp.send("Storage.setCookies", { cookies: keptCookies(state.cookies) });
  } finally {
    cdp.close();
  }
}

// The saved sites whose host's site appears in the step's words (its code or command), not yet put back in this browser.
export const namedOrigins = (state: BrowserState, text: string, done: Set<string> = new Set()) => {
  const words = text.toLowerCase();
  return [...new Set([...Object.keys(state.storage), ...Object.keys(state.indexedDb ?? {})])].filter((origin) => {
    const site = URL.canParse(origin) ? siteOf(new URL(origin).host) : "";
    return !done.has(origin) && site.includes(".") && words.includes(site);
  });
};

// Those sites' saved data, written from a tab of its own on each, closed after, so the page in use stays put. The site isn't
// asked for anything: the tab gets an empty page from us at its address. pages.ts leaves this tab alone, by these two addresses
const RESTORING = "/emplio-restoring";
export const isRestoring = (url: string) => url === `about:blank#${RESTORING}` || (URL.canParse(url) && new URL(url).pathname === RESTORING);
async function restoreSites(cdpUrl: string, state: BrowserState, origins: string[]) {
  const cdp = await devtools(cdpUrl);
  let targetId: string | undefined;
  try {
    targetId = (await cdp.send("Target.createTarget", { url: `about:blank#${RESTORING}`, background: true })).targetId as string;
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const run = async (expression: string) => (await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId)).result?.value;
    cdp.on((method, p, on) => {
      if (method === "Fetch.requestPaused") void cdp.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: "text/html" }], body: "" }, on).catch(() => {});
    });
    // a site's own worker would answer before us
    await Promise.all([cdp.send("Fetch.enable", {}, sessionId), cdp.send("Network.enable", {}, sessionId), cdp.send("Network.setBypassServiceWorker", { bypass: true }, sessionId)]);
    for (const origin of origins) {
      await cdp.send("Page.navigate", { url: origin + RESTORING }, sessionId);
      const put = `location.origin === ${JSON.stringify(origin)} && (() => { for (const [k, v] of Object.entries(${JSON.stringify(state.storage[origin] ?? {})})) try { localStorage.setItem(k, v); } catch {} return true; })()`;
      for (let i = 0; i < 20 && !(await run(put).catch(() => false)); i++) await Bun.sleep(250);
      const dbs = state.indexedDb?.[origin];
      if (dbs) await within5s(run(indexedDbJob({ dbs })));
    }
  } finally {
    // nobody waits for it to be gone
    void (targetId ? cdp.send("Target.closeTarget", { targetId }).catch(() => {}) : Promise.resolve()).finally(cdp.close);
  }
}

// Before a step that names a site: that site's saved data, once per browser
export async function restoreNamed(live: LiveBrowser, text: string) {
  if (!live.saved) return;
  const origins = namedOrigins(live.saved, text, live.restored);
  if (!origins.length) return;
  for (const o of origins) (live.restored ??= new Set()).add(o);
  await restoreSites(live.cdpUrl, live.saved, origins);
}

export async function stopBrowser(conversationId: string) {
  const pending = open.get(conversationId);
  if (!pending) return;
  open.delete(conversationId);
  closed(conversationId);
  const live = await pending.catch(() => null);
  if (!live) return;
  clearTimeout(live.timer);
  clearInterval(live.keeper);
  stopping.add(live.id);
  stayInCloud.delete(live.id);
  // saved before its cookies were back, it would lose them all
  await live.restoring;
  // a browser that has already ended doesn't answer: don't hold the stop up for it
  const page = live.owner
    ? await Promise.race([saveState(live.owner, live.cdpUrl), Bun.sleep(20_000).then(() => Promise.reject(new Error("timed out")))]).catch((e) => {
        console.error("browser state not kept:", e);
        return undefined;
      })
    : undefined;
  await hostOf(live.id).stopHosted(live.id).catch(() => {});
  await markUsed(conversationId, page);
  return page;
}

// Every browser ends at its timeout; a minute early here so we never hand out a dead one.
// (its timestamps carry microseconds, which Date doesn't parse everywhere)
const toLive = (s: { id: string; liveUrl: string; cdpUrl: string; timeoutAt: string; downloads?: string }): LiveBrowser => ({
  id: s.id,
  liveUrl: s.liveUrl,
  cdpUrl: s.cdpUrl,
  downloads: s.downloads,
  ends: new Date(s.timeoutAt.replace(/(\.\d{3})\d+/, "$1")).getTime() - 60_000,
});

// The chat's browser still running, if any: this server forgets them when it restarts,
// so look before starting another. Strays from earlier restarts are stopped.
// Being stopped ones are left out: a stop takes seconds (sign-ins are saved first), and the chat screen asking for
// the live view meanwhile would pick the dying browser up again, leaving every later command on a dead one.
// ponytail: ids are never taken out again; a few bytes per browser until the server restarts
const stopping = new Set<string>();
export const stillRunning = <T extends { id: string; cdpUrl?: string | null; liveUrl?: string | null; startedAt?: string }>(listed: T[], leaving: Set<string> = stopping) =>
  listed.filter((b) => b.cdpUrl && b.liveUrl && !leaving.has(b.id)).sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""));

async function find(conversationId: string) {
  const [newest, ...strays] = stillRunning([...(await cloud.browser.listHosted(conversationId)), ...(await deviceBrowser.listHosted(conversationId).catch(() => []))]);
  for (const b of strays) void hostOf(b.id).stopHosted(b.id).catch(() => {});
  return newest ? toLive(newest) : null;
}

export type Owner = { workspaceId: string; userId: string };

export type Size = { width: number; height: number };

// The person's own computer first, if it's connected and its Chrome starts; otherwise the cloud's browser.
async function startOn(conversationId: string, owner: Owner, size?: Size) {
  const mine = deviceBrowserFor(owner.userId);
  if (mine) {
    try {
      const started = await mine.startHosted(conversationId, owner);
      // one browser per chat on the computer: an older one left running (its listing timed out, as when the server had
      // just restarted) would be the one the app draws, while the commands go to this one
      void mine
        .listHosted(conversationId)
        .then((all) => all.filter((b) => b.id !== started.id).forEach((b) => void mine.stopHosted(b.id).catch(() => {})))
        .catch(() => {});
      return started;
    } catch (error) {
      console.error("the computer's browser didn't start; using the cloud's:", error);
    }
  }
  return cloud.browser.startHosted(conversationId, owner, size);
}

// a cloud browser started because the computer's Chrome wouldn't: not moved to the computer, so a broken Chrome isn't retried every command
const stayInCloud = new Set<string>();

const start = async (conversationId: string, owner: Owner, size?: Size) => {
  const live = toLive(await startOn(conversationId, owner, size));
  if (!isDeviceBrowser(live.id) && deviceBrowserFor(owner.userId)) stayInCloud.add(live.id);
  const saved = await savedState(owner).catch(() => null);
  live.saved = saved;
  // Always put back, even where a browser service's own profile keeps sign-ins: the latest ones may have been made in the
  // person's own Chrome (or the cloud's, for that Chrome), and saved here only. Only Indexed DB databases the browser doesn't already have get written.
  if (saved && (saved.cookies.length || Object.keys(saved.storage).length || Object.keys(saved.indexedDb ?? {}).length))
    live.restoring = restoreState(live.cdpUrl, saved).catch((e) => console.error("browser state not restored:", e));
  return live;
};

const remember = (conversationId: string, pending: Promise<LiveBrowser | null>) => {
  open.set(conversationId, pending as Promise<LiveBrowser>);
  pending.then((live) => live ?? open.delete(conversationId)).catch(() => open.delete(conversationId));
};

// A computer's browser can't be saved at its stop: a shut lid ends it at once (desktop/src/main.js) and the server only
// hears it's gone. So while it runs, its sign-ins are saved within a minute of changing, and the cloud's browser carries on with them.
const KEEP_MS = 60_000;
// Script-hidden cookies are the sign-ins; the ones a page's scripts write (analytics) change on every page and don't count.
// ponytail: a site that keeps its sign-in only in local storage is saved at the stop alone; read that too if one matters
export const signInPrint = (cookies: Cookie[]) =>
  cookies
    .filter((c) => c.httpOnly)
    .map((c) => `${c.domain}\t${c.name}\t${c.value}`)
    .sort()
    .join("\n");

async function keepSignIns(live: LiveBrowser) {
  // a hand-back after the stop can start the keeper again (holdOpen): it ends here
  if (stopping.has(live.id)) return clearInterval(live.keeper);
  if (!live.owner) return;
  await live.restoring;
  const cdp = await devtools(live.cdpUrl);
  const print = await cdp.send("Storage.getCookies").then((r) => signInPrint(r.cookies), () => undefined).finally(() => cdp.close());
  if (print === undefined || print === live.print) return;
  await saveState(live.owner, live.cdpUrl);
  live.print = print;
}

const idle = (conversationId: string, live: LiveBrowser) => {
  if (isDeviceBrowser(live.id) && !live.keeper) {
    let busy = false;
    live.keeper = setInterval(() => {
      if (busy) return;
      busy = true;
      void keepSignIns(live)
        .catch((e) => (e instanceof BrowserGone ? void forget(conversationId, live) : console.error("browser sign-ins not kept:", e)))
        .finally(() => (busy = false));
    }, KEEP_MS);
  }
  clearTimeout(live.timer);
  live.timer = setTimeout(() => void stopBrowser(conversationId), IDLE_MS);
};

// No idle stop while a person is using it with no commands coming (browser-show.ts); it counts again from the release.
export function holdOpen(conversationId: string, live: LiveBrowser) {
  clearTimeout(live.timer);
  return () => idle(conversationId, live);
}

// whether this chat's browser is up now, without starting one
export const browserOpen = (conversationId: string) => open.has(conversationId);

// The chat's browser, found or started on first use; each call pushes the idle stop back.
export async function browserFor(conversationId: string, owner: Owner): Promise<LiveBrowser> {
  const live = await startedFor(conversationId, owner);
  await live.restoring;
  return live;
}
// a chat that never had a browser has none running to look for
const hadOne = (id: string) => db.query.conversations.findFirst({ where: eq(conversations.id, id), columns: { browserUsedAt: true } }).then((c) => !!c?.browserUsedAt);
// The same, as soon as it's there: its saved cookies may still be on their way in (live.restoring)
export async function startedFor(conversationId: string, owner: Owner): Promise<LiveBrowser> {
  if (moving.has(conversationId)) return moving.get(conversationId)!;
  if (!open.has(conversationId)) {
    const had = hadOne(conversationId);
    remember(conversationId, had.then((had) => (had ? find(conversationId) : null)).then((found) => found ?? start(conversationId, owner)));
    await had.catch(() => {});
    await markUsed(conversationId);
  }
  const live = await open.get(conversationId)!;
  // a live-view check that found nothing may still be settling
  if (!live) {
    open.delete(conversationId);
    return startedFor(conversationId, owner);
  }
  if (Date.now() > live.ends) {
    await stopBrowser(conversationId);
    return startedFor(conversationId, owner);
  }
  live.owner = owner;
  // the computer came back while the chat used the cloud's browser: carry on there, signed in, on the same page
  if (!isDeviceBrowser(live.id) && !stayInCloud.has(live.id) && deviceBrowserFor(owner.userId)) return moveToComputer(conversationId, owner);
  idle(conversationId, live);
  return live;
}

const moving = new Map<string, Promise<LiveBrowser>>();
function moveToComputer(conversationId: string, owner: Owner) {
  const already = moving.get(conversationId);
  if (already) return already;
  const move = (async () => {
    const page = await stopBrowser(conversationId);
    const pending = start(conversationId, owner);
    remember(conversationId, pending);
    const live = await pending;
    await live.restoring;
    if (isDeviceBrowser(live.id) && page && /^https?:/.test(page)) await goTo(live.cdpUrl, page).catch((e) => console.error("browser page not carried over:", e));
    live.owner = owner;
    idle(conversationId, live);
    return live;
  })().finally(() => moving.delete(conversationId));
  moving.set(conversationId, move);
  return move;
}

// What the browser downloaded since we last looked (it saves them on its own computer, not the person's): each
// file's name and a short-lived link to its bytes. A file downloaded again under the same name counts as new. One still
// coming in isn't there yet, and one that couldn't be fetched (taken not called) comes again next time.
// ponytail: first 100 files only; the seen list lasts while this server runs (a restart hands them over again)
const seen = new Map<string, Set<string>>();
export async function newDownloads(browserId: string): Promise<{ name: string; url: string; size: number; taken: () => void }[]> {
  const files = await hostOf(browserId).hostedDownloads(browserId);
  const had = seen.get(browserId) ?? new Set();
  seen.set(browserId, had);
  const key = (f: (typeof files)[number]) => `${f.path}|${f.size}|${f.lastModified}`;
  return files
    .filter((f) => f.url && !had.has(key(f)) && !/(^|\/)\.[^/]*$|\.crdownload$/.test(f.path))
    .map((f) => ({ name: f.path.split("/").pop()!, url: f.url!, size: f.size, taken: () => void had.add(key(f)) }));
}

// The chat's browser while it's open, without starting one (logins.ts types into it).
export async function openBrowser(conversationId: string) {
  await liveView(conversationId);
  const live = await open.get(conversationId)?.catch(() => null);
  return live && Date.now() < live.ends ? live : null;
}

// The live view link while the chat has a browser open, for the chat screen. Never starts one.
export const liveView = async (conversationId: string) => (await liveNow(conversationId))?.liveUrl ?? null;
export async function liveNow(conversationId: string) {
  if (!open.has(conversationId)) {
    const found = find(conversationId);
    remember(conversationId, found);
    const live = await found.catch(() => null);
    // picked up after a restart: it still needs an idle stop
    if (live) idle(conversationId, live);
  }
  const live = await open.get(conversationId)?.catch(() => null);
  return live && Date.now() < live.ends ? live : null;
}

// The Live browser button: the chat's browser, started again if it stopped, on the page it was on. Sign-ins come
// back with it; other tabs and anything half typed don't.
export async function reopenBrowser(conversationId: string, owner: Owner, page: string | null) {
  const running = await liveView(conversationId);
  const live = await browserFor(conversationId, owner);
  if (!running && page) {
    await connectionFor(live, owner, decrypt(page)).catch((e) => console.error("browser connection not chosen:", e));
    await goTo(live.cdpUrl, decrypt(page)).catch((e) => console.error("browser page not restored:", e));
  }
  return live.liveUrl;
}

async function goTo(cdpUrl: string, url: string) {
  const cdp = await devtools(cdpUrl);
  try {
    const { targetInfos } = await cdp.send("Target.getTargets");
    const tab = (targetInfos as { targetId: string; type: string }[]).find((t) => t.type === "page");
    if (!tab) return;
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: tab.targetId, flatten: true });
    await cdp.send("Page.navigate", { url }, sessionId);
  } finally {
    cdp.close();
  }
}

// --- which connection the browser goes online on ---------------------------------------------------------
// It starts on the free one, which sites see as a data centre abroad. The paid one is a home connection in the
// person's country, billed by the GB, so it's used only when needed: a site turned the browser away, it takes a sign-in
// (so it always sees one kind of address), or Emplio asked. The switch keeps tabs and sign-ins, and that browser stays
// on it until it closes. A browser service with no proxies (the open app's Docker one) just stays as it is.
const REMEMBERED_MS = 30 * 86_400_000;
const LONG_LIVED_MS = 7 * 86_400_000;
const SIGN_IN_COOKIE = /auth|sess|token|login|jwt|sid$/i;
const ASKED = /\bbrowser["']?[\s,]+["']?local\b/;
const URLS = /(?:https?:\/\/|\bopen\s+["']?)([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi;

export const sitesIn = (text: string) => [...new Set([...text.matchAll(URLS)].map((m) => siteOf(m[1]!)))];

// ponytail: a guess from cookie names, wrong now and then on sites that keep a long anonymous session; that only costs some paid data
export const signedInSites = (cookies: Cookie[], now = Date.now()) =>
  new Set(cookies.filter((c) => c.httpOnly && SIGN_IN_COOKIE.test(c.name) && Number(c.expires) * 1000 > now + LONG_LIVED_MS).map((c) => siteOf(c.domain.replace(/^\./, ""))));

const rememberPaid = (workspaceId: string, site: string) =>
  db.insert(paidSites).values({ workspaceId, site }).onConflictDoUpdate({ target: [paidSites.workspaceId, paidSites.site], set: { seenAt: sql`now()` } });

// Any of these remembered and still fresh: using one keeps it fresh.
async function anyRemembered(workspaceId: string, sites: string[]) {
  const fresh = await db
    .update(paidSites)
    .set({ seenAt: sql`now()` })
    .where(and(eq(paidSites.workspaceId, workspaceId), inArray(paidSites.site, sites), gt(paidSites.seenAt, new Date(Date.now() - REMEMBERED_MS))))
    .returning({ site: paidSites.site });
  return fresh.length > 0;
}

// True only when this call moved it.
async function goPaid(live: LiveBrowser, owner: Owner) {
  if (live.paid || (live.switching && (await live.switching))) return false;
  live.switching = hostOf(live.id).useProxy(live.id, owner).catch((e) => (console.error("browser connection not switched:", e), false));
  live.paid = await live.switching;
  live.switching = undefined;
  return live.paid;
}

// Before a browser command: a site that's known to need it (named in the command) goes on the paid connection first.
export async function connectionFor(live: LiveBrowser, owner: Owner, text: string) {
  await live.switching;
  const sites = sitesIn(text);
  // asked for in this command: done first, so pages the same command opens use it
  if (ASKED.test(text)) {
    await Promise.all(sites.map((s) => rememberPaid(owner.workspaceId, s)));
    await goPaid(live, owner);
    return;
  }
  if (live.paid) return;
  if (!sites.length) return;
  live.signedIn ??= signedInSites((await savedState(owner).catch(() => null))?.cookies ?? []);
  if (sites.some((s) => live.signedIn!.has(s)) || (await anyRemembered(owner.workspaceId, sites))) await goPaid(live, owner);
}

const pageCheck = z.object({ page: z.string().min(1).max(200), blocked: z.boolean(), signIn: z.boolean() });

// What a browser command saw on the page (base64 JSON from inside the computer, so checked). Returns what to add to its output.
export async function pageChecked(conversationId: string, workspaceId: string, encoded: string) {
  const got = pageCheck.safeParse(JSON.parse(Buffer.from(encoded, "base64").toString()));
  if (!got.success || !(got.data.blocked || got.data.signIn)) return null;
  const live = await openBrowser(conversationId);
  if (!live?.owner) return null;
  await rememberPaid(workspaceId, siteOf(got.data.page));
  const moving = goPaid(live, live.owner);
  // a sign-in page: it moves while the AI reads it, and the next step waits for the rest (connectionFor)
  if (!got.data.blocked) return null;
  return (await moving)
    ? `[${got.data.page} turned this browser away, so it has moved to a local connection in the person's country. Open the page again. If it's still refused, the site refuses automated browsers: say so rather than keep trying.]`
    : null;
}

// `emplio browser forget <site>...`: those sites' cookies, local storage and Indexed DB gone, from the open browser and the
// kept copy, so the next sign-in there starts clean (Google's CookieMismatch after sign-ins carried over from another
// browser). Every other site stays signed in. A site covers its subdomains: google.com is accounts.google.com too.
const ofSites = (sites: string[]) => (host: string) => {
  const h = host.replace(/^\./, "").split(":")[0]!.toLowerCase();
  return sites.some((s) => h === s || h.endsWith(`.${s}`));
};
const hostOfOrigin = (origin: string) => URL.canParse(origin) ? new URL(origin).host : origin;

export const withoutSites = (state: BrowserState, sites: string[]): BrowserState => {
  const mine = ofSites(sites);
  const others = <T>(o: Record<string, T> = {}) => Object.fromEntries(Object.entries(o).filter(([origin]) => !mine(hostOfOrigin(origin))));
  return { ...state, cookies: state.cookies.filter((c) => !mine(c.domain)), storage: others(state.storage), indexedDb: others(state.indexedDb) };
};

export async function browserForget(conversationId: string, owner: Owner, words: string[]) {
  const urls = words.map((w) => (/^[a-z]+:\/\//i.test(w) ? w : `https://${w}`));
  const sites = [...new Set(urls.map((u) => (URL.canParse(u) ? siteOf(new URL(u).host) : "")))];
  if (!sites.length || sites.some((s) => !s.includes("."))) return "usage: emplio browser forget <site>... e.g. emplio browser forget google.com google.co.uk";
  const mine = ofSites(sites);
  const saved = await savedState(owner);
  let cookies = 0;
  const live = await openBrowser(conversationId);
  if (live) {
    const cdp = await devtools(live.cdpUrl);
    try {
      const all = (await cdp.send("Storage.getCookies")).cookies as Cookie[];
      const kept = all.filter((c) => !mine(c.domain));
      cookies = all.length - kept.length;
      // the browser-wide session has no "delete these": clear the jar, put the others back
      if (cookies) {
        await cdp.send("Storage.clearCookies");
        await cdp.send("Storage.setCookies", { cookies: kept });
      }
      const { targetInfos } = await cdp.send("Target.getTargets");
      const origins = new Set<string>();
      for (const s of sites) for (const h of [s, `www.${s}`]) origins.add(`https://${h}`);
      for (const c of all.filter((c) => mine(c.domain))) origins.add(`https://${c.domain.replace(/^\./, "")}`);
      for (const t of targetInfos as { url: string }[]) if (/^https?:/.test(t.url) && mine(new URL(t.url).host)) origins.add(new URL(t.url).origin);
      for (const o of Object.keys({ ...saved?.storage, ...saved?.indexedDb })) if (mine(hostOfOrigin(o))) origins.add(o);
      for (const origin of origins)
        await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "local_storage,indexeddb,cache_storage,service_workers" }).catch(() => {});
      live.print = signInPrint(kept);
      live.signedIn = undefined;
    } finally {
      cdp.close();
    }
  }
  if (saved) {
    const left = withoutSites(saved, sites);
    cookies = Math.max(cookies, saved.cookies.length - left.cookies.length);
    await db.update(workspaceMembers).set({ browserState: encrypt(JSON.stringify({ ...left, savedAt: new Date().toISOString() })) }).where(memberWhere(owner));
  }
  return `Forgot ${sites.join(", ")}: ${cookies} cookies and the sites' saved data, in this browser and the kept sign-ins. Other sites are still signed in. Open the page again and sign in fresh.`;
}

// `emplio browser local`: url is the page it's on, remembered for next time.
export async function browserLocal(conversationId: string, workspaceId: string, url?: string) {
  const live = await openBrowser(conversationId);
  if (!live?.owner) return "emplio browser local: no browser open";
  // usually moved already, before the command (connectionFor); not if the words were inside a script
  await goPaid(live, live.owner);
  if (!live.paid) return "This browser has no other connection to move to.";
  if (url && /^https?:/.test(url)) await rememberPaid(workspaceId, siteOf(new URL(url).host));
  return "On a local connection in the person's country. Pages already open need opening again to use it.";
}

// A page size the running browser wouldn't take (the script checks, see BROWSERSIZE in sandbox.ts): the chat's browser
// is stopped, which saves its sign-ins, and started again at that size on the page it was on.
// ponytail: the size lasts for that browser; after an idle stop the next one is the usual size and Emplio asks again
export async function browserSize(conversationId: string, width: number, height: number, url?: string) {
  if (!(width >= 320 && width <= 3840 && height >= 240 && height <= 2160)) return "emplio browser set viewport <width> <height>: width 320 to 3840, height 240 to 2160";
  const owner = (await openBrowser(conversationId))?.owner;
  if (!owner) return "emplio browser set viewport: no browser open";
  await stopBrowser(conversationId);
  remember(conversationId, start(conversationId, owner, { width, height }));
  const live = await browserFor(conversationId, owner);
  if (url && /^https?:/.test(url)) await goTo(live.cdpUrl, url).catch((e) => console.error("browser page not reopened:", e));
  return `The browser was started again at ${width}x${height}, still signed in and on the same page. Other tabs and anything half typed are gone. Carry on in your next command.`;
}

// A link on our own address for signing in from a phone (Telegram has no live view beside the chat): it
// opens the chat's live browser full screen, without showing the browser service's link. Good for an hour, and only
// while that browser is open. Null when this server has no public address.
// ponytail: anyone given the link within the hour can use that browser, like the live link itself
export const sig = (payload: string) => createHmac("sha256", process.env.ENCRYPTION_KEY!).update(`browser:${payload}`).digest("base64url");
export function signInLink(conversationId: string) {
  if (!process.env.WEBHOOK_URL) return null;
  const payload = `${conversationId}.${Date.now() + 3600_000}`;
  return `${process.env.WEBHOOK_URL}/browser/${conversationId}?t=${Date.now() + 3600_000}.${sig(payload)}`;
}

const page = (title: string, body: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>html,body{margin:0;height:100%;background:#111;color:#eee;font:15px system-ui}iframe{border:0;width:100%;height:100%;display:block}p{padding:24px}</style>${body}`;

export async function browserRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { t?: string } }>("/browser/:id", async (req, reply) => {
    const [expires = "", given = ""] = (req.query.t ?? "").split(".");
    const want = Buffer.from(sig(`${req.params.id}.${expires}`));
    const ok = Buffer.from(given).length === want.length && timingSafeEqual(Buffer.from(given), want) && Number(expires) > Date.now();
    if (!ok) return reply.type("text/html").send(page("Link expired", "<p>This link has expired. Ask for a new one.</p>"));
    const live = await liveView(req.params.id);
    if (!live) return reply.type("text/html").send(page("Browser closed", "<p>This browser has closed. Ask for a new link.</p>"));
    return reply
      .type("text/html")
      .header("Referrer-Policy", "no-referrer")
      .send(page("Sign in", `<iframe src="${live.replace(/"/g, "&quot;")}" allow="autoplay; clipboard-read; clipboard-write"></iframe>`));
  });
}
