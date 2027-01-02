// Sign-in trusts only what was confirmed with a code. Runs on the local database, as a laptop request (code 123456).
import { afterAll, expect, test } from "bun:test";
import cookie from "@fastify/cookie";
import { eq, inArray } from "drizzle-orm";
import Fastify from "fastify";
import { authRoutes } from "./auth";
import { claimPhone } from "./channels";
import { addMember, inviteMessage, listTeam } from "./team";
import { db } from "./db";
import { tasks, users, workspaceMembers, workspaces } from "./db/schema";

process.env.DEV_LOGIN = "1";
const app = Fastify();
await app.register(cookie);
await app.register(authRoutes);

const made: string[] = [];
const uid = () => crypto.randomUUID().slice(0, 8);
const number = () => `9199${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
async function person(values: Partial<typeof users.$inferInsert> = {}) {
  const [u] = await db.insert(users).values({ email: `phone-test-${uid()}@example.com`, name: "Someone", ...values }).returning();
  made.push(u!.id);
  return { ...u!, email: u!.email! };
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

test("the desktop app's Google sign-in: the browser stays signed out, and only the app's secret turns the code into a session, once", async () => {
  const them = await person({ emailVerifiedAt: new Date() });
  Object.assign(process.env, { GOOGLE_SIGN_IN: "1", GOOGLE_CLIENT_ID: "test", GOOGLE_CLIENT_SECRET: "test" });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string) =>
    Response.json(String(url).includes("token") ? { access_token: "t" } : { email: them.email, email_verified: true, name: "Someone" })) as typeof fetch;
  const signedIn = (res: { cookies: { name: string; value: string }[] }) => res.cookies.some((c) => c.name.includes("session") && c.value);
  const secret = "the app's secret";
  const desktop = new Bun.CryptoHasher("sha256").update(secret).digest("hex");
  const code = async () => {
    const res = await app.inject({ method: "GET", url: "/auth/google/callback?code=c&state=s", cookies: { google_state: JSON.stringify({ state: "s", next: "/home", desktop }) } });
    expect(signedIn(res)).toBe(false);
    return res.body.match(/emplio:\/\/auth\?code=([\w-]+)/)![1]!;
  };
  const swap = async (c: string, s: string) => signedIn(await app.inject({ method: "GET", url: `/auth/desktop?${new URLSearchParams({ code: c, secret: s })}` }));
  try {
    expect(await swap(await code(), "someone else's")).toBe(false);
    const good = await code();
    expect(await swap(good, secret)).toBe(true);
    expect(await swap(good, secret)).toBe(false);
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
  // a new number must be allowed to ask for a code, whatever the local .env says
  delete process.env.SIGNUPS_CLOSED;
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

// a business and its owner, and a hand to add people with
async function business(name = "invite-test") {
  const boss = await person({ emailVerifiedAt: new Date() });
  const [w] = await db.insert(workspaces).values({ name }).returning();
  await db.insert(workspaceMembers).values({ workspaceId: w!.id, userId: boss.id, role: "owner" });
  const ctx = { workspaceId: w!.id, workspaceName: name, userId: boss.id, userName: "Boss", role: "owner" as const };
  return { ctx, team: () => listTeam(w!.id), add: async (input: Parameters<typeof addMember>[1]) => {
    const r = await addMember(ctx, input);
    if (!r.ok) throw new Error(r.error);
    made.push(r.member.id);
    return r.member;
  } };
}
const linkIn = (text: string) => new URL(text.match(/https?:\S+/)![0]).searchParams.get("invite")!;
const messageFor = async (ctx: Parameters<typeof inviteMessage>[0], id: string) => {
  const m = await inviteMessage(ctx, id);
  if (!m.ok) throw new Error(m.error);
  return m;
};

test("someone added by number joins by proving that number, with or without the link, and only that number", async () => {
  const { ctx, add, team } = await business();
  const phone = number();
  expect((await addMember(ctx, { phone: `+${phone}` })).ok).toBe(false); // no name
  const ravi = await add({ phone: `+${phone}`, name: "Ravi Kumar", role: "admin" });
  expect(ravi).toMatchObject({ email: `+${phone}`, joined: false, role: "admin" });
  expect((await addMember(ctx, { phone: `+${phone}`, name: "Ravi" })).ok).toBe(false); // already on it

  const message = await messageFor(ctx, ravi.id);
  expect(message.phone).toBe(`+${phone}`);
  // someone else opening the link gets nowhere
  const other = number();
  const wrong = await browser()("/auth/phone/verify", { phone: `+${other}`, code: "123456", invite: linkIn(message.text) });
  expect(wrong.status).toBe(400);
  expect(wrong.signedIn).toBe(false);

  const right = await browser()("/auth/phone/verify", { phone: `+${phone}`, code: "123456" });
  expect(right.body).toEqual({ ok: true });
  expect(right.signedIn).toBe(true);
  expect((await team()).find((m) => m.id === ravi.id)!.joined).toBe(true);
  expect((await inviteMessage(ctx, ravi.id)).ok).toBe(false); // nothing left to invite to
});

test("a link the admin copies joins someone added by email, without confirming that email", async () => {
  const { ctx, add } = await business();
  const email = `phone-test-${uid()}@example.com`;
  const them = await add({ email, name: "Meera" });
  const { text, phone } = await messageFor(ctx, them.id);
  expect(phone).toBeNull();
  const mine = number();
  expect((await browser()("/auth/phone/verify", { phone: `+${mine}`, code: "123456", invite: linkIn(text) })).signedIn).toBe(true);
  const after = (await db.query.users.findFirst({ where: eq(users.id, them.id) }))!;
  expect(after.phoneVerifiedAt).not.toBeNull();
  expect(after.emailVerifiedAt).toBeNull();
});

test("an existing account that proves a number a team added gets that place, and its work", async () => {
  const { ctx, add, team } = await business();
  const phone = number();
  const invited = await add({ phone: `+${phone}`, name: "Ravi" });
  const [task] = await db.insert(tasks).values({ workspaceId: ctx.workspaceId, title: "t", assigneeId: invited.id }).returning();
  const real = await person({ emailVerifiedAt: new Date() });
  await claimPhone(real.id, phone);
  expect((await team()).map((m) => m.id).sort()).toEqual([ctx.userId, real.id].sort());
  expect((await db.query.tasks.findFirst({ where: eq(tasks.id, task!.id) }))!.assigneeId).toBe(real.id);
  expect(await db.query.users.findFirst({ where: eq(users.id, invited.id) })).toBeUndefined();
});

test("a number someone else typed in isn't taken off them by adding it to a team", async () => {
  const { ctx } = await business();
  const phone = number();
  const holder = await person({ phone });
  expect((await addMember(ctx, { phone: `+${phone}`, name: "Ravi" })).ok).toBe(false);
  expect((await db.query.users.findFirst({ where: eq(users.id, holder.id) }))!.phone).toBe(phone);
});
