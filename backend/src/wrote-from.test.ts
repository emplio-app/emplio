import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { mainChat, post, reachHere, wroteFromPhone } from "./channels";
import { db } from "./db";
import { channelLinks, conversations, messages, users, workspaceMembers, workspaces } from "./db/schema";

// against the local database: a throwaway business
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `wrote-from-test-${tag}` }).returning();
const [user] = await db.insert(users).values({ email: `wrote-from-test-${tag}@example.com` }).returning();
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
});

test("what finishes later goes to the phone only if they last wrote from there", async () => {
  const id = crypto.randomUUID();
  await db.insert(conversations).values({ id, workspaceId: ws!.id, userId: user!.id, title: "main", kind: "main" });
  expect(await wroteFromPhone(id)).toBe(false);
  await db.update(conversations).set({ wroteFrom: "telegram" }).where(eq(conversations.id, id));
  expect(await wroteFromPhone(id)).toBe(true);
  await db.update(conversations).set({ wroteFrom: "web" }).where(eq(conversations.id, id));
  expect(await wroteFromPhone(id)).toBe(false);
  expect(await wroteFromPhone(crypto.randomUUID())).toBe(false);
});

test("with no phone chat, what Home already shows isn't written in a chat; a teammate's note still is", async () => {
  const [w] = await db.insert(workspaces).values({ name: `no-phone-test-${tag}` }).returning();
  try {
    await db.insert(workspaceMembers).values({ workspaceId: w!.id, userId: user!.id, role: "owner" });
    const main = await mainChat(w!.id, user!.id);
    const job = crypto.randomUUID();
    await db.insert(conversations).values({ id: job, workspaceId: w!.id, userId: user!.id, title: "job", kind: "background" });
    const said = () => db.$count(messages, eq(messages.conversationId, main));
    await post(w!.id, user!.id, "Filed GSTR-1.", { from: job, buttons: false });
    await post(w!.id, user!.id, "Due today. Done?", { onHome: true, buttons: false });
    expect(await said()).toBe(0);
    // its own chat is marked instead: that's its line on Home
    expect((await db.query.conversations.findFirst({ where: eq(conversations.id, job) }))?.unread).toBe(true);
    await post(w!.id, user!.id, "Priya asks: is the invoice out?", { buttons: false });
    expect(await said()).toBe(1);
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, w!.id));
  }
});

test("someone on both Telegram and WhatsApp gets a note once, on the channel they last wrote from", async () => {
  const [w, u] = [ws!.id, user!.id];
  await db.insert(workspaceMembers).values({ workspaceId: w, userId: u, role: "owner" });
  const reach = async (channel?: "telegram" | "whatsapp") => (await reachHere(w, u, channel)).map((l) => l.channel);
  expect(await reach()).toEqual([]);
  await db.insert(channelLinks).values({ channel: "telegram", address: `t-${tag}`, userId: u, workspaceId: w, createdAt: new Date(Date.now() - 60_000) });
  expect(await reach()).toEqual(["telegram"]);
  await db.insert(channelLinks).values({ channel: "whatsapp", address: `w-${tag}`, userId: u, workspaceId: w });
  const main = await mainChat(w, u);
  const wrote = (via: "web" | "telegram" | "whatsapp") => db.update(conversations).set({ wroteFrom: via }).where(eq(conversations.id, main));
  await wrote("telegram");
  expect(await reach()).toEqual(["telegram"]);
  await wrote("whatsapp");
  expect(await reach()).toEqual(["whatsapp"]);
  // last wrote in the web app: the newest connected
  await wrote("web");
  expect(await reach()).toEqual(["whatsapp"]);
  // asked for one (emplio channels send --via)
  expect(await reach("telegram")).toEqual(["telegram"]);
});
