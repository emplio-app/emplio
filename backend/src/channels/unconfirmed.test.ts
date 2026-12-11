// WhatsApp and Telegram know people only by a number confirmed with a texted code. A typed one reaches no account.
import { afterAll, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import Fastify from "fastify";
import { findLink } from ".";
import { db } from "../db";
import { users, workspaceMembers, workspaces } from "../db/schema";

process.env.ENCRYPTION_KEY ??= "test";
Object.assign(process.env, { TELEGRAM_BOT_TOKEN: "t", WHATSAPP_ACCESS_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "111", WHATSAPP_APP_SECRET: "secret", WHATSAPP_VERIFY_TOKEN: "verify", WHATSAPP_NUMBER: "+1 555 0100" });
// imported after the keys are set (Telegram reads its token once)
const { whatsappRoutes } = await import("./whatsapp");
const telegram = await import("./telegram");

// WhatsApp's and Telegram's side: every call answered here, what Emplio said kept
const said: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const u = String(url);
  if (!/graph\.facebook\.com|api\.telegram\.org/.test(u)) return realFetch(url, init);
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  said.push(body.text?.body ?? body.text ?? "");
  return Response.json({ ok: true, result: { message_id: 1 }, messages: [{ id: "wamid.out" }] });
}) as typeof fetch;

const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `unconfirmed-test-${tag}` }).returning();
const people: string[] = [];
async function personWith(phone: string, confirmed: boolean) {
  const [u] = await db.insert(users).values({ email: `unconfirmed-${crypto.randomUUID().slice(0, 8)}@example.com`, name: "Typed", phone, phoneVerifiedAt: confirmed ? new Date() : null }).returning();
  await db.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: u!.id, role: "owner" });
  people.push(u!.id);
  return u!;
}
const number = () => `1555${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;

const app = Fastify();
await app.register(whatsappRoutes);
afterAll(async () => {
  globalThis.fetch = realFetch;
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  for (const id of people) await db.delete(users).where(eq(users.id, id));
  await app.close();
});

function whatsappFrom(address: string, text: string) {
  const body = JSON.stringify({ entry: [{ changes: [{ field: "messages", value: { messages: [{ from: address, id: `wamid.${crypto.randomUUID()}`, type: "text", text: { body: text } }] } }] }] });
  const sig = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
  return app.inject({ method: "POST", url: "/webhooks/whatsapp", headers: { "content-type": "application/json", "x-hub-signature-256": sig }, payload: body });
}
const until = async (ok: () => Promise<boolean>) => {
  for (let i = 0; i < 100 && !(await ok()); i++) await Bun.sleep(30);
  return ok();
};

test("a typed, unconfirmed number messaging WhatsApp reaches no account", async () => {
  const address = number();
  await personWith(address, false);
  said.length = 0;
  await whatsappFrom(address, "hi");
  expect(await until(async () => said.some((s) => s.includes("Connect WhatsApp")))).toBe(true);
  // someone new gets where to sign up
  expect(said.some((s) => s.includes("/login"))).toBe(true);
  expect(await findLink("whatsapp", address)).toBeUndefined();

  // the same number once confirmed is recognised
  const confirmed = number();
  const owner = await personWith(confirmed, true);
  await whatsappFrom(confirmed, "hi");
  expect(await until(async () => (await findLink("whatsapp", confirmed))?.userId === owner.id)).toBe(true);
});

test("a typed, unconfirmed number shared with Telegram reaches no account", async () => {
  const phone = number();
  await personWith(phone, false);
  const chat = String(Math.floor(Math.random() * 1e9));
  said.length = 0;
  await telegram.onMessage({ chat: { id: chat }, from: { id: 7 }, contact: { user_id: 7, phone_number: `+${phone}` } });
  expect(said.some((s) => s.includes("isn't confirmed"))).toBe(true);
  expect(await findLink("telegram", chat)).toBeUndefined();

  const confirmed = number();
  const owner = await personWith(confirmed, true);
  const chat2 = String(Math.floor(Math.random() * 1e9));
  await telegram.onMessage({ chat: { id: chat2 }, from: { id: 8 }, contact: { user_id: 8, phone_number: `+${confirmed}` } });
  expect((await findLink("telegram", chat2))?.userId).toBe(owner.id);
});
