// Integrations we write ourselves, as a provider like Composio. Each app is connected with a key the person
// pastes (kept encrypted in our database) and its actions are plain functions. Add one: write it next to
// indiamart.ts, list it in APPS, and add it to catalog.ts with provider "own".
import { actionTitle, type ActionDetail, type KeyField } from "@emplio/shared";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../db";
import { connections } from "../../db/schema";
import { decrypt, encrypt } from "../../secrets";
import { AppsError, type Provider } from "../types";
import { anthropic, google, openai, openrouter } from "./ai";
import { airtable } from "./airtable";
import { bing_webmaster } from "./bing_webmaster";
import { notion } from "./notion";
import { onepassword } from "./onepassword";
import { asana } from "./asana";
import { calendly } from "./calendly";
import { cashfree } from "./cashfree";
import { brevo } from "./brevo";
import { clickup } from "./clickup";
import { exa } from "./exa";
import { fireflies } from "./fireflies";
import { fly } from "./fly";
import { github } from "./github";
import { gitlab } from "./gitlab";
import { googlebusiness } from "./googlebusiness";
import { googlecalendar } from "./googlecalendar";
import { googledocs } from "./googledocs";
import { googleanalytics } from "./googleanalytics";
import { googlemeet } from "./googlemeet";
import { googlesearchconsole } from "./googlesearchconsole";
import { googlesheets } from "./googlesheets";
import { hostinger } from "./hostinger";
import { hubspot } from "./hubspot";
import { indiamart } from "./indiamart";
import { livekit } from "./livekit";
import { mailchimp } from "./mailchimp";
import { msg91 } from "./msg91";
import { neon } from "./neon";
import { plivo } from "./plivo";
import { payu } from "./payu";
import { razorpay } from "./razorpay";
import { sarvam } from "./sarvam";
import { shopify } from "./shopify";
import { slack } from "./slack";
import { stripe } from "./stripe";
import { swipe } from "./swipe";
import { todoist } from "./todoist";
import { vercel } from "./vercel";
import { zoom } from "./zoom";
import { cloudflare } from "./cloudflare";
import { godaddy } from "./godaddy";
import { namecheap } from "./namecheap";
import { wix } from "./wix";
import { wordpress } from "./wordpress";
import { zoho } from "./zoho";
import { zoho_billing } from "./zoho_billing";
import { zoho_books } from "./zoho_books";
import { zoho_campaigns } from "./zoho_campaigns";
import { zoho_desk } from "./zoho_desk";
import { zoho_invoice } from "./zoho_invoice";
import { zoho_inventory } from "./zoho_inventory";
import { zoho_mail } from "./zoho_mail";
import { postgresql } from "./postgresql";
import { mysql } from "./mysql";
import { whatsapp_linked } from "./whatsapp_linked";
import { harvest } from "./harvest";
import { toggl } from "./toggl";
import { clockify } from "./clockify";
import { jira } from "./jira";
import { linear } from "./linear";
import { monday } from "./monday";
import { pandadoc } from "./pandadoc";
import { shiprocket } from "./shiprocket";
import { gohighlevel } from "./gohighlevel";
import { productive } from "./productive";
import { pipedrive } from "./pipedrive";
import { zendesk } from "./zendesk";
import { freshdesk } from "./freshdesk";
import { dropbox_sign } from "./dropbox_sign";
import { trello } from "./trello";
import { klaviyo } from "./klaviyo";
import { activecampaign } from "./activecampaign";
import { webflow } from "./webflow";
import { figma } from "./figma";
import { typeform } from "./typeform";
import { close } from "./close";
import { apollo } from "./apollo";
import { wrike } from "./wrike";
import { smartsheet } from "./smartsheet";
import { teamwork } from "./teamwork";
import { everhour } from "./everhour";
import { chargebee } from "./chargebee";
import { calcom } from "./calcom";
import { karbon } from "./karbon";
import { lemlist } from "./lemlist";
import { plaud } from "./plaud";
import { neosapien } from "./neosapien";
import { fathom } from "./fathom";
import { readai } from "./readai";
import { otter } from "./otter";
import { tldv } from "./tldv";
import { granola } from "./granola";
import { avoma } from "./avoma";
import { fellow } from "./fellow";
import { meetgeek } from "./meetgeek";
import { circleback } from "./circleback";
import { jamie } from "./jamie";
import { leexi } from "./leexi";
import { gong } from "./gong";
import { grain } from "./grain";
import { sybill } from "./sybill";
import { supernormal } from "./supernormal";
import type { McpTool } from "./mcp-app";

export type OwnAction = {
  description: string;
  input: z.ZodObject;
  // input already checked against `input`; key is the decrypted login, connection the id its webhooks arrive under
  run(input: any, key: string, connection?: string): Promise<unknown>;
  // only looks things up: runs without asking the person first
  readOnly?: boolean;
  // asks first even if its name doesn't say so (spends credits), or doesn't though it does (@emplio/shared isRisky)
  risky?: boolean;
};
// a login that runs out, and how to get the next one (seconds it lasts, as the app says)
export type OAuthTokens = { token: string; refreshToken?: string; expiresIn?: number };
// One delivery to /webhooks/app/<app>/<connection>[/<rest>], with the body as sent.
export type Delivery = { body: string; headers: Record<string, string | string[] | undefined>; connection: string; rest: string };
export type WebhookEvent = {
  // the app's delivery id, so a retry doesn't run twice
  id?: string;
  // the triggers it starts, by short name
  triggers: string[];
  // what the automation sees, and what its settings are checked against
  data: unknown;
  // the id automations are stored under, on an app-wide webhook
  watch?: string;
};
export type OwnApp = {
  app: string;
  name: string;
  logo: string;
  // how it's connected by pasting a key; left out, it's sign-in only and offered only where its OAuth app is set up
  keyField?: KeyField;
  // throws an AppsError if the key doesn't work; may answer whose account it is, to label the connection
  check(key: string): Promise<string | void>;
  // its link can be ended elsewhere without us being told, and `check` is quick and free: asked when apps are listed too
  endsElsewhere?: boolean;
  // can also be signed in to on the app's own page (OAuth), where the server has our client id and secret
  oauth?: {
    ready(): boolean;
    authorizeUrl(redirect: string, state: string): string | Promise<string>;
    // the login a finished sign-in's code is worth; a plain string never runs out. `callback`: all the app's page sent back (Zoho's data centre)
    exchange(code: string, redirect: string, callback: Record<string, unknown>): Promise<string | OAuthTokens>;
    // the app can't be told to always show its consent screen, so a sign-in only finishes in the browser that started it
    noConsentScreen?: boolean;
    // for apps whose logins run out: the next one. Throws AppsError(…, true) when the person has to sign in again
    refresh?(refreshToken: string): Promise<OAuthTokens>;
    // tells the app the person took Emplio's access away (disconnecting), so the token stops working there too
    revoke?(token: string): Promise<void>;
  };
  actions: Record<string, OwnAction>;
  // the actions are a hosted MCP server's tools, read live (mcp-app.ts)
  mcp?: { tools(): Promise<McpTool[]>; call(tool: string, input: unknown, token: string): Promise<string> };
  // Which plans its triggers are for (Emplio Cloud; where nothing is sold, everyone gets everything). Left out, the
  // usual: every plan, told the moment it happens where the app can. `triggers`: plans that may set one up at all;
  // `instant`: plans told the moment it happens (push), the rest polled.
  plans?: { triggers: string[]; instant: string[] };
  // events the app tells us about the moment they happen
  push?: {
    // our trigger name → its event
    events: Record<string, string>;
    // the ones with no polled twin in polls/
    triggers: Record<string, { description: string; config?: ActionDetail["input"]; output: ActionDetail["input"] }>;
    // sets it up, and answers the id events arrive under
    start(key: string, connection: string, event: string, config: unknown): Promise<string>;
    // the last automation on that id is gone; apps that can't take a webhook back leave this out
    stop?(key: string, id: string): Promise<void>;
    // apps served by the shared webhook route. Null: not really from the app (401). `headers` and `reply` go on the
    // answer (a handshake); `events` runs after we've answered, so it may call the app.
    receive?(delivery: Delivery, key: string): Promise<{ headers?: Record<string, string>; reply?: unknown; events(): Promise<WebhookEvent[]> } | null>;
    // one address for the whole app, set in its developer settings (Slack, Zoom): /webhooks/app/<app>/events. No connection
    // is looked up, so key is "", and each event says which automations it's for in `watch`.
    appWide?: boolean;
    // whether this automation's settings want the event (default: yes)
    wanted?(config: unknown, data: unknown): boolean;
  };
};

export const APPS: Record<string, OwnApp> = { asana, clickup, indiamart, exa, fly, vercel, hostinger, fireflies, anthropic, openai, google, openrouter, sarvam, livekit, mailchimp, msg91, plivo, swipe, neon, razorpay, payu, cashfree, shopify, github, gitlab, stripe, todoist, hubspot, calendly, brevo, notion, airtable, googlebusiness, googlecalendar, googledocs, googlesheets, googlemeet, googlesearchconsole, googleanalytics, slack, bing_webmaster, zoho_billing, zoho_books, zoho_campaigns, zoho_desk, zoho_invoice, zoho_inventory, zoho_mail, zoho, zoom, onepassword, cloudflare, godaddy, namecheap, wix, wordpress, postgresql, mysql, whatsapp_linked, harvest, toggl, clockify, jira, linear, monday, pandadoc, shiprocket, gohighlevel, productive, pipedrive, zendesk, freshdesk, dropbox_sign, trello, klaviyo, activecampaign, webflow, figma, typeform, close, apollo, wrike, smartsheet, teamwork, everhour, chargebee, calcom, karbon, lemlist, plaud, neosapien, fathom, readai, otter, tldv, granola, avoma, fellow, meetgeek, circleback, jamie, leexi, gong, grain, sybill, supernormal };

// An OAuth sign-in on its way: the connection waits under this id, so a sign-in can finish only once
const PENDING = "oauth-pending:";
const callbackUrl = (app: string, back: string) => `${new URL(back).origin}/oauth/${app}/callback`;
// how long a sign-in on an app's own page has to finish
const SIGN_IN_MS = 15 * 60_000;
const stateSig = (payload: string) => createHmac("sha256", process.env.ENCRYPTION_KEY!).update(`oauth:${payload}`).digest("base64url");

// a login with less than this left is renewed before it's used
const MARGIN_MS = 60_000;
const untilExpiry = (t: OAuthTokens) => (t.expiresIn ? new Date(Date.now() + t.expiresIn * 1000) : null);

type Stored = { id: string; app: string; secret: string | null; refreshToken: string | null; expiresAt: Date | null };
type Renewed = Pick<Stored, "secret" | "refreshToken" | "expiresAt">;
// Where renewals happen: `fn` gets the connection as stored now and a way to save the new login. The database's runs
// it under a lock on the connection, so two servers (or two calls holding an older copy) never spend one refresh
// token twice: some apps cancel it the moment it's used, which logs the person out.
export type RenewalStore = { renew<T>(id: string, fn: (now: Stored | undefined, save: (v: Renewed) => Promise<void>) => Promise<T>): Promise<T> };
const inDatabase: RenewalStore = {
  renew: (id, fn) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`renew:${id}`}))`);
      const now = await tx.query.connections.findFirst({ where: eq(connections.id, id) });
      return fn(now, async (v) => void (await tx.update(connections).set({ ...v, updatedAt: new Date() }).where(eq(connections.id, id))));
    }),
};

const runningOut = (c: Stored) => Boolean(c.expiresAt && c.expiresAt.getTime() - Date.now() <= MARGIN_MS);

// One renewal per connection at a time in this process too, so calls at the same moment share it.
const renewing = new Map<string, Promise<string>>();

// A connection's login, decrypted, renewed first if it's about to run out. force: renew it anyway (the app just
// turned it down), unless it was renewed since `c` was read.
export function freshSecret(c: Stored, store = inDatabase, force = false): Promise<string | null> {
  const oauth = APPS[c.app]?.oauth;
  if (!c.secret) return Promise.resolve(null);
  if (!(force || runningOut(c)) || !c.refreshToken || !oauth?.refresh) return Promise.resolve(decrypt(c.secret));
  const ongoing = renewing.get(c.id);
  if (ongoing) return ongoing;
  const renew = store
    .renew(c.id, async (now, save) => {
      const cur = now ?? c;
      // someone renewed it while we waited for the lock
      if (cur.secret && (force ? cur.secret !== c.secret : !runningOut(cur))) return decrypt(cur.secret);
      const refreshToken = decrypt(cur.refreshToken ?? c.refreshToken!);
      const t = await oauth.refresh!(refreshToken);
      // apps that don't send a new refresh token mean the old one stays good
      await save({ secret: encrypt(t.token), refreshToken: encrypt(t.refreshToken ?? refreshToken), expiresAt: untilExpiry(t) });
      return t.token;
    })
    .finally(() => renewing.delete(c.id));
  renewing.set(c.id, renew);
  return renew;
}

const split = (action: string) => {
  const [app = "", name = ""] = action.split(".");
  return { def: APPS[app], action: APPS[app]?.actions[name] };
};

export const own: Provider = {
  name: "own",

  // sign-in-only apps need the server's OAuth app; without it they'd only be a dead button
  readyApps: async () => new Set(Object.values(APPS).filter((a) => a.keyField || a.oauth?.ready()).map((a) => a.app)),

  async getApp(app) {
    const a = APPS[app];
    return a ? { app, name: a.name, description: "", logo: a.logo, keyField: a.keyField, ...(a.oauth?.ready() && { signIn: true }) } : null;
  },

  mustStartHere: (app) => Boolean(APPS[app]?.oauth?.noConsentScreen),

  async listActions(app, words) {
    const terms = (words ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const mcp = APPS[app]?.mcp;
    if (mcp)
      return (await mcp.tools())
        .map((t) => ({ action: `${app}.${t.name}`, description: t.description }))
        .filter((a) => terms.every((t) => `${a.action} ${a.description}`.toLowerCase().includes(t)));
    return Object.entries(APPS[app]?.actions ?? {})
      .map(([name, a]) => ({ action: `${app}.${name}`, description: a.description }))
      .filter((a) => terms.every((t) => `${a.action} ${a.description}`.toLowerCase().includes(t)));
  },

  async getAction(name) {
    const { def, action } = split(name);
    if (def?.mcp) {
      const tool = (await def.mcp.tools()).find((t) => t.name === name.split(".")[1]);
      return tool ? { action: name, app: def.app, description: tool.description, title: actionTitle(name), readOnly: tool.readOnly, input: tool.input } : null;
    }
    if (!action) return null;
    const schema = z.toJSONSchema(action.input, { io: "input" }) as { properties?: Record<string, any>; required?: string[] };
    return {
      action: name,
      app: name.split(".")[0]!,
      description: action.description,
      title: actionTitle(name),
      readOnly: action.readOnly,
      ...(action.risky !== undefined && { risky: action.risky }),
      input: Object.entries(schema.properties ?? {}).map(([field, p]) => ({
        name: field,
        type: p.enum ? p.enum.join("|") : (p.type ?? "any"),
        required: schema.required?.includes(field) ?? false,
        description: p.description ?? "",
      })),
    };
  },

  async startSignIn(app, _owner, back) {
    const oauth = APPS[app]?.oauth;
    if (!oauth?.ready()) throw new AppsError(`${app} is connected with a key, in the app`);
    // when it can no longer finish, in the waiting connection's id too, so signInStatus can tell
    const e = Date.now() + SIGN_IN_MS;
    const nonce = `${crypto.randomUUID()}_${e}`;
    const payload = Buffer.from(JSON.stringify({ app, n: nonce, back, e })).toString("base64url");
    return { externalId: `${PENDING}${nonce}`, url: await oauth.authorizeUrl(callbackUrl(app, back), `${payload}.${stateSig(payload)}`) };
  },

  readSignIn(app, state) {
    const [payload = "", sig = ""] = state.split(".");
    const want = Buffer.from(stateSig(payload));
    if (Buffer.from(sig).length !== want.length || !timingSafeEqual(Buffer.from(sig), want)) return null;
    const s = JSON.parse(Buffer.from(payload, "base64url").toString()) as { app: string; n: string; back: string; e: number };
    return s.app === app && s.e > Date.now() ? { externalId: `${PENDING}${s.n}`, back: s.back } : null;
  },

  async finishSignIn(app, code, back, callback = {}) {
    const a = APPS[app]!;
    const got = await a.oauth!.exchange(code, callbackUrl(app, back), callback);
    const t = typeof got === "string" ? { token: got } : got;
    return { secret: t.token, label: (await a.check(t.token)) || null, refreshToken: t.refreshToken, expiresAt: untilExpiry(t) ?? undefined };
  },

  async connectWithKey(app, key) {
    const a = APPS[app];
    if (!a) throw new AppsError(`no app called ${app}`);
    if (!a.keyField) throw new AppsError(`${app} is connected by signing in, not with a key`);
    const trimmed = key.trim();
    if (!trimmed) throw new AppsError(`enter your ${a.keyField.label}`);
    const label = await a.check(trimmed);
    return { secret: trimmed, ...(label && { label }) };
  },

  // the key is in our database, so a connection is good until a call says otherwise; a sign-in not finished in time
  // can't be any more (its page's state has run out), so it's given up on, like Composio's after ten minutes
  signInStatus: async (externalId) => {
    if (!externalId.startsWith(PENDING)) return "active";
    const until = Number(/_(\d+)$/.exec(externalId)?.[1] ?? 0);
    return until > Date.now() ? "pending" : "expired";
  },
  removeSignIn: async () => {},

  async run(name, input, login) {
    const { def, action } = split(name);
    if (def?.mcp) {
      if (!login?.secret) throw new AppsError("not connected");
      return def.mcp.call(name.split(".")[1]!, input, login.secret);
    }
    // worded so a guessed name gets the closest real ones back (runAction)
    if (!action) throw new AppsError(`Tool ${name} not found`);
    if (!login?.secret) throw new AppsError("not connected");
    const parsed = action.input.safeParse(input ?? {});
    if (!parsed.success) throw new AppsError(parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
    return action.run(parsed.data, login.secret, login.externalId);
  },

  async listTriggers(app, words) {
    const terms = (words ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    return Object.entries(APPS[app]?.push?.triggers ?? {})
      .map(([name, t]) => ({ action: `${app}.${name}`, description: t.description }))
      .filter((t) => terms.every((w) => `${t.action} ${t.description}`.toLowerCase().includes(w)));
  },

  async getTrigger(trigger) {
    const [app = "", name = ""] = trigger.split(".");
    const t = APPS[app]?.push?.triggers[name];
    return t ? { action: trigger, app, description: t.description, input: t.config ?? [], output: t.output } : null;
  },

  async startPush(trigger, login, config) {
    const [app = "", name = ""] = trigger.split(".");
    const push = APPS[app]?.push;
    const event = push?.events[name];
    return push && event && login.secret ? push.start(login.secret, login.externalId, event, config) : null;
  },

  // ids are <app>:<connection>[:...]
  async stopTrigger(id) {
    const [app = "", connection = ""] = id.split(":");
    const stop = APPS[app]?.push?.stop;
    if (!stop) return;
    const row = await db.query.connections.findFirst({ where: and(eq(connections.app, app), eq(connections.externalId, connection)) });
    const key = row && (await freshSecret(row));
    if (key) await stop(key, id);
  },
};
