// WhatsApp: the product's one number on Meta's Cloud API (WHATSAPP_* in .env), shared by every business like the
// Telegram bot. Someone links by sending the pre-filled "Connect <token>" message the web app opens (wa.me link),
// which also proves the number is theirs. /new starts a fresh thread, /switch changes business, stop disconnects.
//
// Meta's rules this file is shaped by:
// - 24-hour window: for 24 hours after their last message anything can be sent; after that only an approved
//   template. What Emplio says meanwhile is held on their link and one notice template goes out; its "Show details"
//   button (or any message from them) opens the window again and what was held follows as one catch-up message.
// - Sent messages can't be edited and buttons can't be taken off, so a checklist goes out at the start and
//   when it's done, and a tap on a decided OK just says so.
// ponytail: one number (WHATSAPP_PHONE_NUMBER_ID). A number per business (Meta's Embedded Signup) means a
// numbers table and the phone number id on each link; the rest of this file stays the same.
import { SILENT, type Approval } from "@emplio/shared";
import type { UIMessage } from "ai";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { decide, moveOn } from "../approvals";
import { personFor } from "../automations";
import { freshStart, steer } from "../chat";
import { cloud } from "../cloud";
import { db } from "../db";
import { approvals, channelLinks, users } from "../db/schema";
import { storeFile, transcribe } from "../files";
import { connectLink } from "../integrations";
import { askText, chatLink, claimPhone, converse, findLink, gather, inLine, link, mainChat, membershipsOf, setLink, tokenUser, userByConfirmedPhone, type Channel, type Link, type Notice, type Out } from ".";

type Json = Record<string, any>;
const env = () => ({
  token: process.env.WHATSAPP_ACCESS_TOKEN,
  phoneId: process.env.WHATSAPP_PHONE_NUMBER_ID,
  wabaId: process.env.WHATSAPP_WABA_ID,
  appSecret: process.env.WHATSAPP_APP_SECRET,
  verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
  // the number as digits with the country code, for wa.me links
  number: process.env.WHATSAPP_NUMBER?.replace(/\D/g, ""),
});
const GRAPH = "https://graph.facebook.com/v23.0";
const MAX_TEXT = 4000; // WhatsApp's limit is 4096
const MAX_FILE = 25 * 1024 * 1024;
const WINDOW_MS = 23.5 * 3600_000; // Meta's is 24 hours; a little less so a slow send doesn't land just after it
// Outside the window only templates can be sent. One per kind of note, each giving the news itself: Meta counts one
// that only asks them to reply or tap to see it as marketing (pricier, not delivered to US numbers), as it did our
// first ones, and "Alert about…" and "Status update on…" too. A note of no kind (a check-in's finding) or an
// "attention" one (a failure, an overdue task) gets the general one, worded as a message on their account. Meta
// approves each within a day; until it does, the general one is sent instead.
const TEMPLATES = {
  emplio_account_message: {
    text: "Your Emplio account for {{1}} has a new message: {{2}}. The full details are in your Emplio chat.",
    example: ["Northwind", "Your weekly sales report is ready"],
  },
  emplio_task_finished: {
    text: "Your task {{1}} is finished. Result: {{2}}. The full details are in your Emplio chat.",
    example: ["Weekly sales report", "Sales were $12,400 this week, up 8% on last week"],
  },
  emplio_input_needed: {
    text: "Your task {{1}} is paused and needs your input: {{2}}. The full details are in your Emplio chat.",
    example: ["Supplier invoice check", "Should I pay the $1,240 invoice from Acme Supplies?"],
  },
  emplio_item_ready: { text: "Your {{1}} is ready: {{2}}. The full details are in your Emplio chat.", example: ["Monday sales summary", "Sales were $12,400 last week, up 8%"] },
} as const;
const FOR_KIND = { done: "emplio_task_finished", question: "emplio_input_needed", ready: "emplio_item_ready" } as const;
const GENERAL = "emplio_account_message";
type TemplateName = keyof typeof TEMPLATES;

class MetaError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

async function api(path: string, body?: Json | FormData, method = body ? "POST" : "GET"): Promise<any> {
  const res = await fetch(`${GRAPH}/${path}`, {
    method,
    headers: { authorization: `Bearer ${env().token}`, ...(body && !(body instanceof FormData) && { "content-type": "application/json" }) },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = (await res.json().catch(() => ({}))) as Json;
  if (!res.ok || data.error) throw new MetaError(`WhatsApp ${path}: ${data.error?.message ?? `HTTP ${res.status}`}`, data.error?.code);
  return data;
}

const message = (to: string, m: Json) => api(`${env().phoneId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to, ...m });

// The agent's Markdown in WhatsApp's own marks: *bold*, _italic_, `code`, ```blocks```; links as plain text.
export function toWhatsApp(md: string) {
  return md
    .split(/(```[\s\S]*?```)/)
    .map((part, i) =>
      i % 2
        ? part.replace(/^```[^\n]*\n/, "```\n")
        : part
            .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
            .replace(/__([^_\n]+)__/g, "*$1*")
            .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
            .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, text: string, url: string) => (text === url ? url : `${text}: ${url}`))
            .replace(/^(\s*)[-*]\s+/gm, "$1• "),
    )
    .join("");
}

// Long text in pieces, split between paragraphs where it can.
export function pieces(md: string) {
  const out: string[] = [];
  let rest = md;
  while (rest.length > MAX_TEXT) {
    const cut = rest.lastIndexOf("\n\n", MAX_TEXT) > MAX_TEXT / 2 ? rest.lastIndexOf("\n\n", MAX_TEXT) : MAX_TEXT;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  return [...out, rest];
}

const say = async (to: string, md: string) => {
  for (const piece of pieces(toWhatsApp(md))) await message(to, { type: "text", text: { body: piece, preview_url: false } });
};

// What a button or list row may show.
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// An action's input as short "name: value" lines, for the OK message.
const readable = (input: unknown) =>
  Object.entries(input && typeof input === "object" ? input : { input })
    .map(([k, v]) => {
      const text = typeof v === "string" ? v : JSON.stringify(v);
      return `${k.replaceAll("_", " ")}: ${text.length > 200 ? `${text.slice(0, 200)}…` : text}`;
    })
    .join("\n");

const DECISIONS = { once: "Allowed", always: "Always allowed", deny: "Not allowed" } as const;

// An action's OK as a message with three buttons (WhatsApp's most); the tap goes to approvals.ts decide() (onButton).
const askOk = (to: string, a: Approval) =>
  message(to, {
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: cut(toWhatsApp(`**${a.appName}: ${a.title}**\n${readable(a.input)}\n\nOK to go ahead?`), 1024) },
      action: {
        buttons: [
          { type: "reply", reply: { id: `ap:${a.id}:once`, title: "Allow" } },
          { type: "reply", reply: { id: `ap:${a.id}:always`, title: "Always allow" } },
          { type: "reply", reply: { id: `ap:${a.id}:deny`, title: "Deny" } },
        ],
      },
    },
  });

// --- the 24-hour window ---

export const windowOpen = (l: Pick<Link, "lastInboundAt">, now = Date.now()) => !!l.lastInboundAt && now - l.lastInboundAt.getTime() < WINDOW_MS;

const linkOf = (address: string) => findLink("whatsapp", address);
const linkWhere = (address: string) => and(eq(channelLinks.channel, "whatsapp"), eq(channelLinks.address, address));

// What waits on a link is changed one at a time per person, so two notes at once can't both send the template
// or lose one another.
const holding = new Map<string, Promise<unknown>>();
function oneAtATime<T>(address: string, job: () => Promise<T>): Promise<T> {
  const next = (holding.get(address) ?? Promise.resolve()).catch(() => {}).then(job);
  holding.set(address, next);
  void next.catch(() => {}).finally(() => holding.get(address) === next && holding.delete(address));
  return next;
}

// Emplio writing first. In the window it goes straight out; outside it waits on the link, and the first thing
// waiting sends the template that asks them to look.
type Item = { text: string; notice?: Notice } | { approval: Approval };
const reach = (address: string, item: Item) => oneAtATime(address, () => reachNow(address, item));
async function reachNow(address: string, item: Item) {
  const l = await linkOf(address);
  if (!l) throw new Error("not connected on WhatsApp");
  if (windowOpen(l)) {
    try {
      return "text" in item ? await say(address, item.text) : await askOk(address, item.approval);
    } catch (error) {
      // 131047: the window closed after all (our clock or theirs); hold it like any other
      if (!(error instanceof MetaError && error.code === 131047)) throw error;
    }
  }
  const held = l.held ?? { texts: [], approvals: [] };
  const first = !held.texts.length && !held.approvals.length;
  if ("text" in item) held.texts.push(item.text);
  else held.approvals.push(item.approval);
  await db.update(channelLinks).set({ held }).where(linkWhere(address));
  if (first) {
    const ws = (await membershipsOf(l.userId)).find((m) => m.workspaceId === l.workspaceId);
    const business = ws?.name ?? "your team";
    const [name, params]: [TemplateName, string[]] =
      "approval" in item
        ? // an OK asked as its own notice Meta counted as marketing; as a paused task's question it's utility
          ["emplio_input_needed", [item.approval.title, `allow it to use ${item.approval.appName} for this step?`]]
        : item.notice && item.notice.kind !== "attention"
          ? [FOR_KIND[item.notice.kind], [item.notice.about, item.text]]
          : [GENERAL, [business, item.text]];
    if (name !== GENERAL) {
      try {
        return await sendTemplate(address, name, params);
      } catch (error) {
        // not approved yet, or paused: the general one still says to look
        console.error(`whatsapp: the ${name} template failed, sending the general one`, error);
      }
    }
    await sendTemplate(address, GENERAL, [business, params.at(-1)!]);
  }
}

// A template's text can't hold line breaks, tabs or long runs of spaces, nor any Markdown that would show as marks.
export const templateText = (s: string, n: number) =>
  cut(
    s
      .replace(/[*_`#>]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
    n,
  ) || "an update";

const sendTemplate = (to: string, name: TemplateName, params: string[]) =>
  message(to, {
    type: "template",
    template: { name, language: { code: "en" }, components: [{ type: "body", parameters: params.map((p) => ({ type: "text", text: templateText(p, p === params.at(-1) ? 120 : 60) })) }] },
  });

const CATCH_UP = 3; // how many held notes, and how many OKs, someone coming back is sent

// Everything that waited as one message: a few as they are, more as a count and the latest few. `first`: they tapped
// the notice, which told of the oldest, so that one is in it too. All of it is in their Emplio chat already.
export function catchUp(held: string[], link: string, first = false) {
  const texts = held.map((t) => t.replaceAll(SILENT, "").trim()).filter(Boolean);
  if (texts.length < 2) return texts[0] ?? null;
  // one link to the chat at the end, not one under each
  const short = (t: string) => {
    const s = t.replace(/\s*\[More in Emplio\]\([^)]*\)\s*$/, "");
    return s.length > 600 ? `${s.slice(0, 599)}…` : s;
  };
  const shown = texts.length <= CATCH_UP ? texts : first ? [texts[0]!, ...texts.slice(1 - CATCH_UP)] : texts.slice(-CATCH_UP);
  const more = texts.length - shown.length;
  return [
    more ? `**${texts.length} updates while you were away.** A few of them:` : "**While you were away:**",
    ...shown.map(short),
    more ? `[See the other ${more} in Emplio](${link})` : `[Open Emplio](${link})`,
  ].join("\n\n");
}

// They're back: what waited goes out as one message, then the latest OKs still waiting for an answer.
async function sendHeld(l: Link, tappedNotice: boolean) {
  const held = await oneAtATime(l.address, async () => {
    const now = (await linkOf(l.address))?.held;
    if (now) await db.update(channelLinks).set({ held: null }).where(linkWhere(l.address));
    return now;
  });
  if (!held || (!held.texts.length && !held.approvals.length)) return false;
  const ids = held.approvals.map((a) => a.id);
  const open = ids.length
    ? await db.select({ id: approvals.id }).from(approvals).where(and(inArray(approvals.id, ids), isNull(approvals.decision))).catch((error) => (console.error("whatsapp: reading held OKs failed", error), []))
    : [];
  const asks = held.approvals.filter((a) => open.some((o) => o.id === a.id)).slice(-CATCH_UP);
  const note = held.texts.length
    ? catchUp(held.texts, await mainChat(l.workspaceId, l.userId).then(chatLink, () => `${process.env.FRONTEND_URL ?? "https://emplio.app"}/home`), tappedNotice)
    : null;
  if (!note && !asks.length) return false;
  if (note) await say(l.address, note).catch((error) => console.error("whatsapp: sending the catch-up failed", error));
  for (const a of asks) await askOk(l.address, a).catch((error) => console.error("whatsapp: sending a held OK failed", error));
  return true;
}

// The templates, made in our WhatsApp account when they aren't there yet.
async function ensureTemplates() {
  const { wabaId } = env();
  if (!wabaId) return console.warn("WHATSAPP_WABA_ID not set; can't check the WhatsApp templates");
  const have = new Set(((await api(`${wabaId}/message_templates?fields=name&limit=100`)).data ?? []).map((t: Json) => t.name));
  for (const [name, t] of Object.entries(TEMPLATES)) {
    if (have.has(name)) continue;
    await api(`${wabaId}/message_templates`, {
      name,
      language: "en",
      category: "UTILITY",
      components: [
        { type: "BODY", text: t.text, example: { body_text: [t.example] } },
        { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Show details" }] },
      ],
    });
    console.log(`whatsapp: asked Meta to approve the ${name} template`);
  }
}

// --- replies ---

function out(to: string, l: Link): Out {
  return {
    // one WhatsApp message per paragraph, like texting (code blocks stay whole)
    async text(md) {
      for (const p of md.split(/(```[\s\S]*?```)/).flatMap((x, i) => (i % 2 ? [x] : x.split(/\n\s*\n/))).map((x) => x.trim()).filter(Boolean)) await say(to, p);
    },
    approval: (a) => askOk(to, a),
    // a button that opens the app's sign-in, or a box to paste its key into
    async connect(card) {
      const url = connectLink(l, card.app, card.connection, card.mcp ? card.path : undefined);
      if (!url) return say(to, `Connect **${card.name}** in the web app: your menu → Integrations.`);
      const ask = card.keyField ? `Add your ${card.keyField.label} for **${card.name}** so I can use it:` : `Sign in to **${card.name}** so I can use it:`;
      await message(to, {
        type: "interactive",
        interactive: { type: "cta_url", body: { text: toWhatsApp(ask) }, action: { name: "cta_url", parameters: { display_text: cut(`Connect ${card.name}`, 20), url } } },
      });
    },
    // up to 3 short answers as buttons, up to 10 as a list; the tapped one comes back as their message.
    // More, longer ones, or several to pick (multi): listed, to answer in words.
    async ask(card) {
      const body = cut(toWhatsApp(askText(card)), 1024);
      const o = card.options;
      if (!card.multi && o.length && o.length <= 3 && o.every((x) => x.length <= 20))
        return message(to, { type: "interactive", interactive: { type: "button", body: { text: body }, action: { buttons: o.map((x) => ({ type: "reply", reply: { id: `as:${cut(x, 200)}`, title: x } })) } } });
      if (!card.multi && o.length && o.length <= 10 && o.every((x) => x.length <= 72))
        return message(to, {
          type: "interactive",
          interactive: {
            type: "list",
            body: { text: body },
            action: { button: "Choose", sections: [{ rows: o.map((x) => ({ id: `as:${cut(x, 200)}`, title: cut(x, 24), ...(x.length > 24 && { description: x }) })) }] },
          },
        });
      return say(to, o.length ? `${askText(card)}\n${o.map((x) => `• ${x}`).join("\n")}\n\n${card.multi ? "Reply with all that apply." : "Reply with your answer."}` : askText(card));
    },
    // messages can't be edited: the checklist at the start (1), then once more when it's all done (2)
    async plan(steps, shown) {
      const done = steps.filter((x) => x.status === "done").length;
      const md = [`**${done === steps.length ? "All done" : "Working on it"}: ${done} of ${steps.length}**`, ...steps.map((x) => `${{ done: "✅", doing: "▶️", todo: "▫️" }[x.status]} ${x.text}`)].join("\n");
      if (!steps.length || shown === 2) return shown;
      if (!shown) return say(to, md).then(() => (done === steps.length ? 2 : 1));
      if (done < steps.length) return shown;
      await say(to, md);
      return 2;
    },
    async file(name, mediaType, bytes) {
      try {
        const form = new FormData();
        form.set("messaging_product", "whatsapp");
        form.set("type", mediaType);
        form.set("file", new Blob([new Uint8Array(bytes)], { type: mediaType }), name);
        const { id } = await api(`${env().phoneId}/media`, form);
        await message(to, { type: "document", document: { id, filename: name } });
      } catch (error) {
        console.error("whatsapp: sending a file failed", error);
        await say(to, `I made ${name} but couldn't send it here; it's in the web app.`);
      }
    },
  };
}

// --- incoming ---

async function download(mediaId: string) {
  const { url, file_size } = await api(mediaId);
  if (file_size > MAX_FILE) return null;
  const res = await fetch(url, { headers: { authorization: `Bearer ${env().token}` }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`WhatsApp media ${mediaId}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

// What they sent, as message parts: text (voice notes as their words), and photos and files stored like web uploads.
async function partsOf(msg: Json, workspaceId: string, userId: string): Promise<UIMessage["parts"] | string> {
  const parts: UIMessage["parts"] = [];
  const media = msg.image ?? msg.document ?? msg.video ?? msg.sticker;
  if (msg.audio) {
    const type = String(msg.audio.mime_type ?? "audio/ogg").split(";")[0]!.trim();
    const bytes = await download(msg.audio.id);
    if (!bytes) return "That recording is too long for me; send a shorter voice note or type it.";
    const heard = await transcribe(bytes, type, { workspaceId, userId }, 30).catch((error) => (console.error("whatsapp voice", error), ""));
    if (!heard) return "I couldn't make out that voice note; please try again or type it.";
    parts.push({ type: "text", text: `(voice note) ${heard}` });
  }
  if (media) {
    const bytes = await download(media.id);
    if (!bytes) return "That file is over 25 MB, too big for me to open here. Upload it in the web app instead.";
    const type = String(media.mime_type ?? "application/octet-stream").split(";")[0]!.trim();
    const name = msg.document?.filename ?? `${msg.type}-${String(msg.id).slice(-8)}.${type.split("/")[1] ?? "bin"}`;
    parts.push({ type: "file", ...(await storeFile(workspaceId, name, type, bytes)) });
  }
  const text = msg.text?.body ?? media?.caption ?? (msg.location && `(my location) ${msg.location.name ?? ""} ${msg.location.latitude},${msg.location.longitude}`.trim());
  if (text) parts.push({ type: "text", text });
  return parts.length ? parts : "I can only read text, voice notes, photos and files here for now.";
}

// "Connect <token>" from the web app's link; the token is linkToken's 56 hex characters.
export const tokenIn = (text: string) => /\b([0-9a-f]{56})\b/.exec(text)?.[1] ?? null;

// Typed commands; "/" is optional, as WhatsApp has no command menu.
export const command = (text: string) => /^\/?(new|switch|stop)\s*$/i.exec(text.trim())?.[1]?.toLowerCase() as "new" | "switch" | "stop" | undefined;

// someone new: where to sign up; someone on a team: how to connect
const unlinkedHelp = () =>
  `Hi! I'm Emplio, an AI employee for your whole team.\n\nNew here? Sign up free: ${process.env.FRONTEND_URL ?? "https://emplio.app"}/chat\n\nAlready on Emplio? Press Connect WhatsApp in your menu → Channels, or sign in with this number there and message me again.`;

// Their number confirmed (texted a code) on exactly one account: messaging us from it links them. A number only typed
// in reaches no one, or typing someone else's would let them into your chat.
// ponytail: numbers are unique when saved (/channels/phone), the limit 2 guards older duplicates
async function ownerOf(address: string) {
  const found = await db.query.users.findMany({ where: and(eq(users.phone, address), isNotNull(users.phoneVerifiedAt)), columns: { id: true }, limit: 2 });
  return found.length === 1 ? found[0]!.id : null;
}

async function welcome(address: string, linked: Link) {
  const ms = await membershipsOf(linked.userId);
  return say(
    address,
    `You're connected to **${ms.find((m) => m.workspaceId === linked.workspaceId)?.name}**. This is the same chat as in the web app. Send /new to clear the slate (I keep notes)${ms.length > 1 ? ", /switch to change business" : ""}, stop to disconnect.`,
  );
}

async function onMessage(msg: Json, address: string) {
  let l = await linkOf(address);
  const text: string = msg.text?.body ?? "";

  // linking: the web app's pre-filled message. Sending it from this number proves the number is theirs,
  // so it's saved as their mobile number when they had none (or someone else's unproven one).
  const token = tokenIn(text);
  if (token) {
    const userId = tokenUser(token);
    const linked = userId ? await link("whatsapp", address, userId) : null;
    if (!linked) return say(address, "That link didn't work. Open a fresh one from Emplio → your menu → Channels.");
    await db.update(channelLinks).set({ lastInboundAt: new Date() }).where(linkWhere(address));
    // WhatsApp proves the number, so it's confirmed too: unless they already have another confirmed one, or it's
    // confirmed on someone else's account
    const me = await db.query.users.findFirst({ where: eq(users.id, linked.userId), columns: { phone: true, phoneVerifiedAt: true } });
    const elsewhere = await userByConfirmedPhone(address);
    if ((!me?.phoneVerifiedAt || me.phone === address) && (!elsewhere || elsewhere.id === linked.userId)) await claimPhone(linked.userId, address).catch(() => {});
    return welcome(address, linked);
  }
  if (!l) {
    // "stop" from a number that isn't linked mustn't link it again
    const userId = command(text) === "stop" ? null : await ownerOf(address);
    l = (userId && (await link("whatsapp", address, userId))) || undefined;
    if (!l) return say(address, unlinkedHelp());
    await welcome(address, l);
    // a plain hello needs nothing more; anything else is answered as usual below
    if (/^\W*(hi|hii+|hello|hey|hlo|namaste)\W*$/i.test(text)) {
      await db.update(channelLinks).set({ lastInboundAt: new Date() }).where(linkWhere(address));
      return;
    }
  }
  await db.update(channelLinks).set({ lastInboundAt: new Date() }).where(linkWhere(address));
  const wasHeld = await sendHeld(l, msg.type === "button");
  l = { ...l, held: null };

  // a template's "Show details": the held messages were what they asked for
  if (msg.type === "button") return wasHeld || say(address, "You're all caught up. Everything is in your Emplio chat too.");
  // a tapped OK, or a picked business
  const tapped: string | undefined = msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id;
  if (tapped?.startsWith("ap:") || tapped?.startsWith("ws:")) return onButton(l, tapped);

  const cmd = command(text);
  if (cmd === "stop") {
    await db.delete(channelLinks).where(linkWhere(address));
    return say(address, "Disconnected. I won't message you here any more. Connect again any time from Emplio → your menu → Channels.");
  }
  // their main chat stays the same one; what was said so far is kept as notes
  if (cmd === "new") {
    if (!(await personFor(l.workspaceId, l.userId))) return say(address, "You're not on that team any more. Send /switch to pick another.");
    const kept = await freshStart(l.workspaceId, await mainChat(l.workspaceId, l.userId));
    return say(address, kept ? "Starting fresh. I've kept notes on what we discussed. What's next?" : "Couldn't start fresh just now. Try again in a minute.");
  }
  if (cmd === "switch") {
    const ms = await membershipsOf(l.userId);
    if (ms.length < 2) return say(address, `You're only on **${ms[0]?.name}**.`);
    return message(address, {
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: "Which business?" },
        action: { button: "Choose", sections: [{ rows: ms.slice(0, 10).map((m) => ({ id: `ws:${m.workspaceId}`, title: cut(m.name, 24), ...(m.workspaceId === l!.workspaceId && { description: "Talking to it now" }) })) }] },
      },
    });
  }

  // an answer tapped on a question (ask) comes back as what they'd have typed
  const parts = tapped?.startsWith("as:") ? [{ type: "text" as const, text: tapped.slice(3) }] : await partsOf(msg, l.workspaceId, l.userId);
  if (typeof parts === "string") return say(address, parts);
  gather(`whatsapp:${address}`, parts, (all) => reply(address, all, msg.id));
}

async function reply(address: string, parts: UIMessage["parts"], lastId: string) {
  const l = await linkOf(address);
  if (!l) return;
  // "typing…" lasts 25 seconds or until we reply; keep it up while the reply is worked on
  const typing = () => void api(`${env().phoneId}/messages`, { messaging_product: "whatsapp", status: "read", message_id: lastId, typing_indicator: { type: "text" } }).catch(() => {});
  typing();
  const timer = setInterval(typing, 20_000);
  try {
    await converse(l, parts, out(address, l), { error: (obj, m) => console.error(`whatsapp ${address}: ${m}`, obj) });
  } finally {
    clearInterval(timer);
  }
}

async function onButton(l: Link, id: string) {
  const [kind, value, decision] = id.split(":");
  if (kind === "ap") {
    const done = await decide(value!, l.workspaceId, l.userId, decision as keyof typeof DECISIONS);
    return say(l.address, typeof done === "string" ? done : done ? DECISIONS[decision as keyof typeof DECISIONS] : "That one already expired, so nothing was done.");
  }
  const ms = await membershipsOf(l.userId);
  const ws = ms.find((m) => m.workspaceId === value);
  if (!ws) return say(l.address, "You're not on that business any more.");
  await setLink(l, { workspaceId: ws.workspaceId });
  return say(l.address, `Now talking to **${ws.name}**.`);
}

// Meta signs each delivery with the app secret: HMAC-SHA256 of the raw body, as "sha256=<hex>".
export function signatureOk(body: string, header: string, secret: string) {
  const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(body).digest("hex")}`);
  const got = Buffer.from(header);
  return got.length === want.length && timingSafeEqual(got, want);
}

// What Meta charges us for one message to this number, in USD, from its rate card (what we use: not marketing).
// ponytail: India and North America, and a high guess for the rest; read the rate card again each quarter
// (prices change Jan, Apr, Jul and Oct 1) or take it from Meta's billing export once there are many countries
export function priceOf(address: string, category: string) {
  const marketing = category === "marketing";
  if (address.startsWith("91")) return marketing ? 0.0118 : 0.0014;
  if (address.startsWith("1")) return marketing ? 0.025 : 0.004;
  return marketing ? 0.06 : 0.01;
}

// A billed message comes off the business's usage like a model's cost. Meta reports the price on each status
// (sent, delivered, read): the message id as ref makes it count once.
async function charge(address: string, messageId: string, category: string) {
  const l = await linkOf(address);
  if (!l) return;
  cloud.credit.chargeQuietly({ workspaceId: l.workspaceId, userId: l.userId }, "messages", priceOf(address, category), `WhatsApp ${category} message`, {
    ref: `whatsapp:${messageId}`,
  });
}

// Meta sends a delivery again until it's answered, for up to a week: messages already taken are skipped.
// ponytail: in memory; a restart in the middle of a retry could answer one message twice
const seen = new Set<string>();

function onDelivery(body: Json) {
  for (const entry of body.entry ?? [])
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      if (change.field !== "messages") {
        console.log(`whatsapp: ${change.field}`, JSON.stringify(v).slice(0, 500));
        continue;
      }
      // a message that failed to reach them; sent, delivered and read aren't kept, except what Meta bills us for
      for (const s of v.statuses ?? []) {
        if (s.status === "failed") console.error(`whatsapp: a message to ${s.recipient_id} failed`, JSON.stringify(s.errors ?? []));
        if (s.pricing?.billable) void charge(String(s.recipient_id), String(s.id), String(s.pricing.category ?? "utility")).catch(() => {});
      }
      for (const msg of v.messages ?? []) {
        if (seen.has(msg.id)) continue;
        seen.add(msg.id);
        if (seen.size > 10_000) seen.delete(seen.values().next().value!);
        // their number; a username-only person may come with Meta's per-business id instead
        const address = String(msg.from ?? msg.from_user_id ?? "");
        if (!address) continue;
        // straight away, not in line: open OK cards in their chat are skipped, and a running reply wraps up
        // after its current command. Then the message waits in line and goes in as their own.
        void linkOf(address)
          .then(async (l) => {
            const tapped = String(msg.interactive?.button_reply?.id ?? msg.interactive?.list_reply?.id ?? "");
            if (!l || msg.type === "button" || /^(ap|ws):/.test(tapped)) return;
            const id = await mainChat(l.workspaceId, l.userId);
            if (!command(msg.text?.body ?? "")) steer(id);
            moveOn(id);
          })
          .catch(() => {})
          .then(() => inLine(`whatsapp:${address}`, () => onMessage(msg, address)));
      }
    }
}

export async function whatsappRoutes(app: FastifyInstance) {
  // signed, so the raw body is kept
  await app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) => done(null, body));
    // Meta checks the address once when it's saved in the app's settings
    hooks.get<{ Querystring: Record<string, string> }>("/webhooks/whatsapp", async (req, reply) => {
      const q = req.query;
      if (!env().verifyToken || q["hub.mode"] !== "subscribe" || q["hub.verify_token"] !== env().verifyToken) return reply.code(403).send("forbidden");
      return reply.type("text/plain").send(q["hub.challenge"] ?? "");
    });
    hooks.post<{ Body: string }>("/webhooks/whatsapp", async (req, reply) => {
      const secret = env().appSecret;
      if (!secret || !signatureOk(req.body, String(req.headers["x-hub-signature-256"] ?? ""), secret)) return reply.code(401).send({ error: "bad signature" });
      // answer at once; Meta waits only a few seconds
      try {
        onDelivery(JSON.parse(req.body));
      } catch (error) {
        req.log.error(error, "reading a WhatsApp delivery failed");
      }
      return { ok: true };
    });
  });
}

export const whatsapp: Channel & { url(userToken: string): string | null; start(): Promise<void> } = {
  async send(address, md, notice) {
    if (!env().token) throw new Error("WhatsApp isn't set up on this server");
    await reach(address, { text: md, notice });
  },
  approval: (address, card) => reach(address, { approval: card }),
  // buttons can't be taken off a sent message; a late tap is told it's already decided (onButton)
  closeApproval: () => {},
  // the "Connect WhatsApp" link: a chat with our number, the message carrying who they are already typed in
  url: (userToken) => (env().token && env().number ? `https://wa.me/${env().number}?text=${encodeURIComponent(`Connect ${userToken}`)}` : null),
  async start() {
    if (!env().token) return;
    if (!env().phoneId || !env().appSecret) console.warn("whatsapp: WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_APP_SECRET are needed too");
    await ensureTemplates().catch((error) => console.error("whatsapp: checking the templates failed", error));
  },
};

if (import.meta.main) {
  console.assert(toWhatsApp("**hi** and `x`") === "*hi* and `x`", toWhatsApp("**hi** and `x`"));
  console.assert(toWhatsApp("## Title\n- one") === "*Title*\n• one");
  console.assert(toWhatsApp("```py\na**b**\n```") === "```\na**b**\n```", toWhatsApp("```py\na**b**\n```"));
  console.assert(toWhatsApp("[site](https://x.com/a)") === "site: https://x.com/a");
  console.assert(pieces("a".repeat(9000)).every((p) => p.length <= MAX_TEXT));
  console.assert(signatureOk("{}", `sha256=${createHmac("sha256", "s").update("{}").digest("hex")}`, "s"));
  console.assert(!signatureOk("{}", "sha256=00", "s"));
  console.assert(windowOpen({ lastInboundAt: new Date(Date.now() - 3600_000) }) && !windowOpen({ lastInboundAt: new Date(Date.now() - 24 * 3600_000) }) && !windowOpen({ lastInboundAt: null }));
  console.assert(tokenIn(`Connect ${"a".repeat(56)}`) === "a".repeat(56) && tokenIn("Connect abc") === null);
  console.assert(command("/new") === "new" && command("Stop") === "stop" && command("stop that") === undefined);
  console.assert(templateText("**Report**\n\nis  ready", 50) === "Report is ready");
  console.log("whatsapp ok");
  process.exit(0);
}
