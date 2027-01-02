import { afterAll, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { linkToken } from ".";
import { db } from "../db";
import { channelLinks, users, workspaceMembers, workspaces } from "../db/schema";
import { cloud } from "../cloud";
import { catchUp, command, pieces, priceOf, signatureOk, templateText, toWhatsApp, tokenIn, whatsapp, whatsappRoutes, windowOpen } from "./whatsapp";

process.env.ENCRYPTION_KEY ??= "test";
Object.assign(process.env, { WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "111", WHATSAPP_APP_SECRET: "secret", WHATSAPP_VERIFY_TOKEN: "verify", WHATSAPP_NUMBER: "+1 555 0100" });

// Meta's side: every Graph call is kept here instead of sent
const sent: { path: string; body: any }[] = [];
const unapproved = new Set<string>();
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (!u.startsWith("https://graph.facebook.com/")) return realFetch(url, init);
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  if (body?.template && unapproved.has(body.template.name)) return new Response(JSON.stringify({ error: { message: "template not approved", code: 132001 } }), { status: 404 });
  sent.push({ path: u.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, ""), body });
  return new Response(JSON.stringify({ messages: [{ id: "wamid.out" }] }), { headers: { "content-type": "application/json" } });
}) as typeof fetch;

// against the local database: a throwaway business and person
const tag = crypto.randomUUID().slice(0, 8);
const address = `1555${Math.floor(Math.random() * 1e7)}`;
const [ws] = await db.insert(workspaces).values({ name: `whatsapp-test-${tag}` }).returning();
const [user] = await db.insert(users).values({ email: `whatsapp-test-${tag}@example.com` }).returning();
await db.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: user!.id, role: "owner" });
const app = Fastify();
await app.register(whatsappRoutes);
afterAll(async () => {
  globalThis.fetch = realFetch;
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
  await app.close();
});

const deliver = (msg: object, secret = "secret") => {
  const body = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { messages: [{ from: address, id: `wamid.${crypto.randomUUID()}`, ...msg }] } }] }] });
  const sig = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  return app.inject({ method: "POST", url: "/webhooks/whatsapp", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, payload: body });
};
const until = async (ok: () => boolean | Promise<boolean>) => {
  for (let i = 0; i < 100 && !(await ok()); i++) await Bun.sleep(30);
  expect(await ok()).toBe(true);
};
const theLink = () => db.query.channelLinks.findFirst({ where: and(eq(channelLinks.channel, "whatsapp"), eq(channelLinks.address, address)) });
const texts = () => sent.filter((s) => s.body?.type === "text").map((s) => s.body.text.body as string);

test("WhatsApp's marks, pieces, commands and the window", () => {
  expect(toWhatsApp("## Title\n- **one** [site](https://x.com/a)")).toBe("*Title*\n• *one* site: https://x.com/a");
  expect(toWhatsApp("```py\na**b**\n```")).toBe("```\na**b**\n```");
  expect(pieces("a".repeat(9000)).every((p) => p.length <= 4000)).toBe(true);
  expect(command("/switch")).toBe("switch");
  expect(command("Stop")).toBe("stop");
  expect(command("stop the job")).toBeUndefined();
  expect(tokenIn(`Connect ${"f".repeat(56)}`)).toBe("f".repeat(56));
  expect(templateText("**Report**\n\nready", 50)).toBe("Report ready");
  expect(windowOpen({ lastInboundAt: new Date(Date.now() - 3600_000) })).toBe(true);
  expect(windowOpen({ lastInboundAt: new Date(Date.now() - 24 * 3600_000) })).toBe(false);
  expect(signatureOk("{}", "sha256=00", "secret")).toBe(false);
});

test("Meta's address check, and unsigned deliveries refused", async () => {
  const ok = await app.inject({ url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=42" });
  expect(ok.body).toBe("42");
  expect((await app.inject({ url: "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42" })).statusCode).toBe(403);
  expect((await deliver({ type: "text", text: { body: "hi" } }, "wrong")).statusCode).toBe(401);
});

test("someone new is told how to connect; the web app's message links them and proves their number", async () => {
  sent.length = 0;
  await deliver({ type: "text", text: { body: "hello" } });
  await until(() => texts().some((t) => t.includes("Connect WhatsApp")));
  // and where to sign up, if they're new
  expect(texts().some((t) => t.includes("/chat"))).toBe(true);
  expect(await theLink()).toBeUndefined();

  expect(whatsapp.url(linkToken(user!.id))).toBe(`https://wa.me/15550100?text=Connect%20${linkToken(user!.id)}`);
  await deliver({ type: "text", text: { body: `Connect ${linkToken(user!.id)}` } });
  await until(async () => !!(await theLink()));
  await until(() => texts().some((t) => t.includes("You're connected")));
  const me = await db.query.users.findFirst({ where: eq(users.id, user!.id) });
  expect(me?.phone).toBe(address);
  // WhatsApp proved it, so it's confirmed: no code asked later
  expect(me?.phoneVerifiedAt).not.toBeNull();
});

test("in the window it's sent; after it, held behind one template until they tap Show details", async () => {
  sent.length = 0;
  await whatsapp.send(address, "Report is ready");
  expect(texts()).toEqual(["Report is ready"]);

  await db.update(channelLinks).set({ lastInboundAt: new Date(Date.now() - 2 * 24 * 3600_000) }).where(and(eq(channelLinks.channel, "whatsapp"), eq(channelLinks.address, address)));
  sent.length = 0;
  // two at once, as a job and a reminder might
  await Promise.all([whatsapp.send(address, "First **note**"), whatsapp.send(address, "Second note")]);
  expect(texts()).toEqual([]);
  const templates = sent.filter((s) => s.body?.type === "template");
  expect(templates.length).toBe(1);
  expect(templates[0]!.body.template.components[0].parameters[1].text).toBe("First note");
  expect((await theLink())?.held?.texts).toEqual(["First **note**", "Second note"]);

  await deliver({ type: "button", button: { text: "Show details", payload: "Show details" } });
  await until(() => texts().length > 0);
  await Bun.sleep(100);
  // one message, however many waited
  expect(texts().length).toBe(1);
  expect(texts()[0]).toStartWith("*While you were away:*\n\nFirst *note*\n\nSecond note\n\nOpen Emplio: ");
  const l = await theLink();
  expect(l?.held).toBeNull();
  expect(windowOpen(l!)).toBe(true);
});

test("a long backlog comes as one message: a count, the latest few and a link", async () => {
  const held = Array.from({ length: 49 }, (_, i) => `Note ${i + 1}\n\n[More in Emplio](https://x.com/chat/1)`);
  expect(catchUp(held, "https://x.com/c")).toBe("**49 updates while you were away.** A few of them:\n\nNote 47\n\nNote 48\n\nNote 49\n\n[See the other 46 in Emplio](https://x.com/c)");
  // the notice they tapped was about the first
  expect(catchUp(held, "https://x.com/c", true)).toContain("Note 1\n\nNote 48\n\nNote 49");
  expect(catchUp(["Only one"], "https://x.com/c")).toBe("Only one");
  expect(catchUp(["[SILENT]\n\n[SILENT]"], "https://x.com/c")).toBeNull();

  await db.update(channelLinks).set({ lastInboundAt: new Date(Date.now() - 6 * 24 * 3600_000), held: { texts: held, approvals: [] } }).where(and(eq(channelLinks.channel, "whatsapp"), eq(channelLinks.address, address)));
  sent.length = 0;
  await deliver({ type: "button", button: { text: "Show details", payload: "Show details" } });
  await until(() => texts().length > 0);
  await Bun.sleep(100);
  expect(texts().length).toBe(1);
  expect((await theLink())?.held).toBeNull();
});

test("a note of a known kind gets its own notice; one Meta hasn't approved falls back to the general one", async () => {
  const away = () => db.update(channelLinks).set({ lastInboundAt: new Date(Date.now() - 2 * 24 * 3600_000), held: null }).where(and(eq(channelLinks.channel, "whatsapp"), eq(channelLinks.address, address)));
  const notices = () => sent.filter((s) => s.body?.type === "template").map((s) => [s.body.template.name, s.body.template.components[0].parameters.map((p: any) => p.text)]);
  await away();
  sent.length = 0;
  await whatsapp.send(address, "The **report** is done", { kind: "done", about: "Weekly sales report" });
  expect(notices()).toEqual([["emplio_task_finished", ["Weekly sales report", "The report is done"]]]);

  await away();
  sent.length = 0;
  unapproved.add("emplio_task_finished");
  await whatsapp.send(address, "The report is done", { kind: "done", about: "Weekly sales report" });
  unapproved.clear();
  expect(notices()).toEqual([["emplio_account_message", [ws!.name, "The report is done"]]]);

  await away();
  sent.length = 0;
  await whatsapp.approval(address, { id: "a1", action: "gmail.send_email", app: "gmail", appName: "Gmail", title: "Send the invoice", input: {} });
  expect(notices()).toEqual([["emplio_input_needed", ["Send the invoice", "allow it to use Gmail for this step?"]]]);
});

test("a message Meta bills us for comes off the business's usage, once", async () => {
  expect(priceOf("919876543210", "utility")).toBe(0.0014);
  expect(priceOf("15550100", "marketing")).toBe(0.025);
  const charged: unknown[][] = [];
  const real = cloud.credit.chargeQuietly;
  cloud.credit.chargeQuietly = (...a: unknown[]) => void charged.push(a);
  const status = (status: string, billable: boolean) => {
    const body = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { statuses: [{ id: "wamid.bill", status, recipient_id: address, pricing: { billable, category: "utility" } }] } }] }] });
    const sig = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
    return app.inject({ method: "POST", url: "/webhooks/whatsapp", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, payload: body });
  };
  await status("sent", false);
  await status("delivered", true);
  await until(() => charged.length === 1);
  cloud.credit.chargeQuietly = real;
  expect(charged[0]!.slice(0, 3)).toEqual([{ workspaceId: ws!.id, userId: user!.id }, "messages", priceOf(address, "utility")]);
  expect((charged[0]![4] as { ref: string }).ref).toBe("whatsapp:wamid.bill");
});

test("stop disconnects", async () => {
  await deliver({ type: "text", text: { body: "stop" } });
  await until(async () => !(await theLink()));
});

test("messaging from a number confirmed on one account links it; stop doesn't", async () => {
  // the token link above saved this number as theirs, confirmed, and stop unlinked them
  // (a typed, unconfirmed one reaches no one: unconfirmed.test.ts)
  sent.length = 0;
  await deliver({ type: "text", text: { body: "stop" } });
  await until(() => texts().some((t) => t.includes("Connect WhatsApp")));
  expect(await theLink()).toBeUndefined();

  sent.length = 0;
  await deliver({ type: "text", text: { body: "Hi!" } });
  await until(async () => (await theLink())?.userId === user!.id);
  await until(() => texts().some((t) => t.includes("You're connected")));
  await deliver({ type: "text", text: { body: "stop" } });
  await until(async () => !(await theLink()));
});
