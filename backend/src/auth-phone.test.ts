// Sign-in trusts only what was confirmed with a code. Runs on the local database, as a laptop request (code 123456).
import { afterAll, expect, test } from "bun:test";
import cookie from "@fastify/cookie";
import { eq, inArray } from "drizzle-orm";
import Fastify from "fastify";
import { authRoutes } from "./auth";
import { addMember } from "./team";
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

// a phone sign-up, all the way: the number confirmed by its code, the email typed
async function phoneSignUp(email: string) {
  const phone = number();
  const go = browser();
  await go("/auth/phone/start", { phone: `+${phone}` });
  const verified = await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  return { phone, go, verified, done: await go("/me/name", { name: "Owner", email }) };
}
const PHONE_MADE = "This email is on an account made with a phone number. Sign in with that number.";

test("a typed, never-texted number signs no one in, and doesn't stop its owner signing up", async () => {
  const phone = number();
  const squatter = await person({ phone });
  const go = browser();
  const verified = await go("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  expect(verified.body).toEqual({ ok: true, needsEmail: true });
  expect(verified.signedIn).toBe(false);
  const email = `phone-test-${uid()}@example.com`;
  expect((await go("/me/name", { name: "Owner", email })).body).toEqual({ ok: true, joined: true });
  const owner = (await db.query.users.findFirst({ where: eq(users.email, email) }))!;
  made.push(owner.id);
  expect(owner.phone).toBe(phone);
  expect(owner.phoneVerifiedAt).not.toBeNull();
  expect((await db.query.users.findFirst({ where: eq(users.id, squatter.id) }))!.phone).toBeNull();
});

test("a phone sign-up's email is saved unconfirmed, without a code", async () => {
  const email = `phone-test-${uid()}@example.com`;
  const { done } = await phoneSignUp(email);
  expect(done.body).toEqual({ ok: true, joined: true });
  expect(done.signedIn).toBe(true);
  const u = (await db.query.users.findFirst({ where: eq(users.email, email) }))!;
  made.push(u.id);
  expect(u.emailVerifiedAt).toBeNull();
});

test("an emailed code doesn't open an account a phone sign-up made", async () => {
  const email = `phone-test-${uid()}@example.com`;
  await phoneSignUp(email);
  made.push((await db.query.users.findFirst({ where: eq(users.email, email) }))!.id);
  const go = browser();
  const start = await go("/auth/start", { email });
  expect(start.status).toBe(403);
  expect(start.body.error).toBe(PHONE_MADE);
  const verify = await go("/auth/verify", { email, code: "123456" });
  expect(verify.status).toBe(403);
  expect(verify.body.error).toBe(PHONE_MADE);
  expect(verify.signedIn).toBe(false);
});

test("Google doesn't open an account a phone sign-up made", async () => {
  const email = `phone-test-${uid()}@example.com`;
  await phoneSignUp(email);
  made.push((await db.query.users.findFirst({ where: eq(users.email, email) }))!.id);
  Object.assign(process.env, { GOOGLE_SIGN_IN: "1", GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test" });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) =>
    Response.json(String(url).includes("token") ? { access_token: "t" } : { email, email_verified: true, name: "Someone" })) as typeof fetch;
  try {
    const res = await app.inject({ method: "GET", url: "/auth/google/callback?code=c&state=s", cookies: { google_state: JSON.stringify({ state: "s", next: "/home" }) } });
    expect(res.headers.location).toContain("error=phone-account");
    expect(res.cookies.some((c) => c.name.includes("session") && c.value)).toBe(false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a phone sign-up giving an email already on an account signs in to it with that email, and the number joins it", async () => {
  // their older account, with the same number only typed in (as before numbers were confirmed)
  const taken = await person({ emailVerifiedAt: new Date() });
  const { done, go, phone } = await phoneSignUp(taken.email);
  expect(done.status).toBe(409);
  expect(done.body.error).toBe("That email already has an Emplio account. Sign in with it to add this number.");
  expect(done.signedIn).toBe(false);
  // no second account
  expect((await db.select().from(users).where(eq(users.email, taken.email))).length).toBe(1);
  // the login page emails that address a code; signing in with it adds the confirmed number
  await go("/auth/start", { email: taken.email });
  const signed = await go("/auth/verify", { email: taken.email, code: "123456" });
  expect(signed.signedIn).toBe(true);
  const after = (await db.query.users.findFirst({ where: eq(users.id, taken.id) }))!;
  expect(after.phone).toBe(phone);
  expect(after.phoneVerifiedAt).not.toBeNull();
  // and the number now signs in to it
  const again = browser();
  expect((await again("/auth/phone/verify", { phone: `+${phone}`, code: "123456" })).body).toEqual({ ok: true });
});

test("a typed email never joins a number: without its own sign-in the old account keeps no number", async () => {
  const taken = await person({ emailVerifiedAt: new Date() });
  const { go } = await phoneSignUp(taken.email);
  // another email goes through instead
  const email = `phone-test-${uid()}@example.com`;
  expect((await go("/me/name", { name: "Owner", email })).body).toEqual({ ok: true, joined: true });
  made.push((await db.query.users.findFirst({ where: eq(users.email, email) }))!.id);
  expect((await db.query.users.findFirst({ where: eq(users.id, taken.id) }))!.phone).toBeNull();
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

test("Confirm under Channels proves a number another account only typed in, and takes it off them", async () => {
  const phone = number();
  const squatter = await person({ phone });
  const go = browser();
  const email = `phone-test-${uid()}@example.com`;
  await go("/auth/verify", { email, code: "123456" });
  made.push((await db.query.users.findFirst({ where: eq(users.email, email) }))!.id);
  await go("/me/name", { name: "Owner", phone: `+${number()}` });
  expect((await go("/me/phone/start", { phone: `+${phone}` })).body).toEqual({ ok: true });
  expect((await go("/me/phone/verify", { phone: `+${phone}`, code: "123456" })).body).toEqual({ ok: true });
  const me = (await db.query.users.findFirst({ where: eq(users.email, email) }))!;
  expect(me.phone).toBe(phone);
  expect(me.phoneVerifiedAt).not.toBeNull();
  expect((await db.query.users.findFirst({ where: eq(users.id, squatter.id) }))!.phone).toBeNull();
  // a number confirmed elsewhere can't be taken
  const owned = number();
  await person({ phone: owned, phoneVerifiedAt: new Date() });
  expect((await go("/me/phone/start", { phone: `+${owned}` })).status).toBe(409);
});

test("an invite never goes to an account whose email was only typed in at a phone sign-up", async () => {
  const typedEmail = `phone-test-${uid()}@example.com`;
  const { done } = await phoneSignUp(typedEmail);
  expect(done.body).toEqual({ ok: true, joined: true });
  const holder = (await db.query.users.findFirst({ where: eq(users.email, typedEmail) }))!;
  made.push(holder.id);
  const boss = await person({ emailVerifiedAt: new Date() });
  const [w] = await db.insert(workspaces).values({ name: "invite-test" }).returning();
  await db.insert(workspaceMembers).values({ workspaceId: w!.id, userId: boss.id, role: "owner" });
  const r = await addMember({ workspaceId: w!.id, workspaceName: "invite-test", userId: boss.id, userName: "Boss", role: "owner" }, { email: typedEmail });
  expect(r.ok).toBe(false);
  expect((await db.select().from(workspaceMembers).where(eq(workspaceMembers.workspaceId, w!.id))).length).toBe(1);
});

test("signing in again on a device opens the business last opened there, else the first they joined", async () => {
  const me = await person({ emailVerifiedAt: new Date() });
  const [first, second] = await db.insert(workspaces).values([{ name: "first-test" }, { name: "second-test" }]).returning();
  await db.insert(workspaceMembers).values([
    { workspaceId: first!.id, userId: me.id, role: "owner", createdAt: new Date(Date.now() - 60_000) },
    { workspaceId: second!.id, userId: me.id, role: "member" },
  ]);
  // one device: keeps every cookie the server sets, and drops the ones it clears
  const device = () => {
    const jar: Record<string, string> = {};
    const send = async (method: "GET" | "POST", url: string, payload?: object) => {
      const res = await app.inject({ method, url, payload, cookies: jar });
      for (const c of res.cookies) c.value ? (jar[c.name] = c.value) : delete jar[c.name];
      return res;
    };
    return {
      send,
      signIn: async () => {
        await send("POST", "/auth/start", { email: me.email });
        expect((await send("POST", "/auth/verify", { email: me.email, code: "123456" })).statusCode).toBe(200);
      },
      opened: async () => (await send("GET", "/auth/me")).json().workspaces[0].id,
    };
  };

  const laptop = device();
  await laptop.signIn();
  expect(await laptop.opened()).toBe(first!.id);
  expect((await laptop.send("POST", `/workspaces/${second!.id}/open`, {})).statusCode).toBe(200);
  expect(await laptop.opened()).toBe(second!.id);
  await laptop.send("POST", "/auth/logout", {});
  await laptop.signIn();
  expect(await laptop.opened()).toBe(second!.id);

  // another device keeps its own: a new one opens the first they joined
  const phone = device();
  await phone.signIn();
  expect(await phone.opened()).toBe(first!.id);

  // no longer on it: back to the first they joined
  await db.delete(workspaceMembers).where(eq(workspaceMembers.workspaceId, second!.id));
  await laptop.send("POST", "/auth/logout", {});
  await laptop.signIn();
  expect(await laptop.opened()).toBe(first!.id);
  await db.delete(workspaces).where(eq(workspaces.id, second!.id));
});
