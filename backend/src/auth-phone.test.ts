// Sign-in trusts only what was confirmed with a code. Runs on the local database, as a laptop request (code 123456).
import { afterAll, expect, test } from "bun:test";
import cookie from "@fastify/cookie";
import { eq, inArray } from "drizzle-orm";
import Fastify from "fastify";
import { authRoutes } from "./auth";
import { db } from "./db";
import { users, workspaceMembers, workspaces } from "./db/schema";

process.env.DEV_LOGIN = "1";
const app = Fastify();
await app.register(cookie);
await app.register(authRoutes);

const made: string[] = [];
const uid = () => crypto.randomUUID().slice(0, 8);
const number = () => `9199${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
async function person(values: Partial<typeof users.$inferInsert>) {
  const [u] = await db.insert(users).values({ email: `phone-test-${uid()}@example.com`, name: "Someone", ...values }).returning();
  made.push(u!.id);
  return u!;
}

// one browser: keeps the cookies the server sets
function browser() {
  const jar: Record<string, string> = {};
  return async (url: string, payload: object) => {
    const res = await app.inject({ method: "POST", url, payload, cookies: jar });
    for (const c of res.cookies) jar[c.name] = c.value;
    return { status: res.statusCode, body: res.json(), signedIn: !!(jar.session || jar["__Host-session"]) };
  };
}

afterAll(async () => {
  const mine = made;
  const owned = await db.select({ w: workspaceMembers.workspaceId }).from(workspaceMembers).where(inArray(workspaceMembers.userId, mine));
  if (owned.length) await db.delete(workspaces).where(inArray(workspaces.id, owned.map((o) => o.w)));
  await db.delete(users).where(inArray(users.id, mine));
});

test("a typed, never-texted number signs no one in, and doesn't stop its owner signing up", async () => {
  const phone = number();
  const squatter = await person({ phone });
  const go = browser();
  await go("/auth/phone/start", { phone: `+${phone}` });
  const verified = await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  expect(verified.body).toEqual({ ok: true, needsEmail: true });
  expect(verified.signedIn).toBe(false);

  const email = `phone-test-${uid()}@example.com`;
  const done = await go("/me/name", { name: "Owner", email, code: "123456" });
  expect(done.body).toEqual({ ok: true, joined: true });
  const owner = (await db.query.users.findFirst({ where: eq(users.email, email) }))!;
  made.push(owner.id);
  expect(owner.phone).toBe(phone);
  expect(owner.phoneVerifiedAt).not.toBeNull();
  expect(owner.emailVerifiedAt).not.toBeNull();
  expect((await db.query.users.findFirst({ where: eq(users.id, squatter.id) }))!.phone).toBeNull();
});

test("a phone sign-up's email needs its own code, and an email's account takes the confirmed number", async () => {
  const existing = await person({ emailVerifiedAt: new Date() });
  const phone = number();
  const go = browser();
  await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  const wrong = await go("/me/name", { name: "Owner", email: existing.email, code: "000000" });
  expect(wrong.status).toBe(401);
  expect(wrong.signedIn).toBe(false);
  const right = await go("/me/name", { name: "Owner", email: existing.email, code: "123456" });
  expect(right.body).toEqual({ ok: true, joined: false });
  expect(right.signedIn).toBe(true);
  expect((await db.query.users.findFirst({ where: eq(users.id, existing.id) }))!.phone).toBe(phone);
});

test("five wrong codes kill the code, even the right one after, until a new one is sent", async () => {
  const phone = number();
  const go = browser();
  await go("/auth/phone/start", { phone: `+${phone}` });
  for (let i = 0; i < 5; i++) expect((await go("/auth/phone/verify", { phone: `+${phone}`, code: "111111" })).status).toBe(401);
  const right = await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  expect(right.status).toBe(401);
  expect(right.body.error).toContain("Too many wrong codes");
  await go("/auth/phone/start", { phone: `+${phone}` });
  expect((await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" })).body).toEqual({ ok: true, needsEmail: true });
});

test("a confirmed number signs in, and blocks a typed copy of it", async () => {
  const phone = number();
  await person({ phone, phoneVerifiedAt: new Date() });
  const go = browser();
  const verified = await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  expect(verified.body).toEqual({ ok: true });
  expect(verified.signedIn).toBe(true);

  // an email sign-up typing it is refused; typing an unconfirmed one isn't
  const other = browser();
  const email = `phone-test-${uid()}@example.com`;
  await other("/auth/verify", { email, code: "123456" });
  made.push((await db.query.users.findFirst({ where: eq(users.email, email) }))!.id);
  expect((await other("/me/name", { name: "New", phone: `+${phone}` })).status).toBe(409);
  const typed = number();
  await person({ phone: typed });
  expect((await other("/me/name", { name: "New", phone: `+${typed}` })).body).toEqual({ ok: true });
});
