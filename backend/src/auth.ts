import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { and, asc, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type {
  AuthStartRequest,
  AuthPhoneVerifyResponse,
  AuthStartResponse,
  AuthVerifyRequest,
  InviteInfo,
  MeResponse,
  SetNameRequest,
} from "@emplio/shared";
import { BUSINESS_KINDS } from "@emplio/shared";
import { db } from "./db";
import { loginCodes, sessions, signInWith, users, workspaceMembers, workspaces } from "./db/schema";
import { cloud, type Visit } from "./cloud";
import { sendEmail } from "./mail";
import { clearLimit, tooMany } from "./rate";
import { claimPhone, invitedByPhone, normalPhone, userByConfirmedPhone, userByPhone } from "./channels";

// production on a plain http address (a self-hosted install on localhost) couldn't keep a secure cookie
const secure = () => process.env.NODE_ENV === "production" && !process.env.FRONTEND_URL?.startsWith("http:");
// __Host-: no other address under the same domain can set one in its place
const COOKIE = () => (secure() ? "__Host-session" : "session");
// ponytail: sessions from before the rename (until Dec 20, 2026, when the last 30-day one ends); then read COOKIE() only
// the browser a business was made in (cloud.ts Visit): the site's Meta cookies reach api.emplio.app, being the same site
const visitOf = (req: FastifyRequest): Visit => ({ fbp: req.cookies._fbp, fbc: req.cookies._fbc, ip: req.ip, agent: req.headers["user-agent"] });
const tokenOf = (req: FastifyRequest) => req.cookies[COOKIE()] ?? req.cookies.session;
const SESSION_DAYS = 30;
const CODE_MINUTES = 10;
const MAX_TRIES = 5;
// people reach for a code their phone suggests from an SMS: say where ours is
const WRONG_CODE = "That's not the code we emailed. Open the newest email from Emplio.";
const WRONG_TEXT_CODE = "That's not the code we texted. Use the newest text from Emplio.";
// On a laptop this is the code, unmailed, for anyone reaching it from this machine or the local network.
// Never on production, and never through the tunnel (cloudflared adds cf-connecting-ip; its socket is localhost).
const DEV_OTP = "123456";
// 123456 only where someone asked for it on purpose (dev.sh sets DEV_LOGIN=1), never just because a setting is missing
const devLogin = () => process.env.DEV_LOGIN === "1" && process.env.NODE_ENV !== "production";
const devCodes = () => devLogin() && !process.env.RESEND_API_KEY;
const localRequest = (req: FastifyRequest) =>
  devLogin() &&
  !req.headers["cf-connecting-ip"] &&
  /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd]|fe80:)/i.test(req.ip.replace(/^::ffff:/, ""));

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
export const normalizeEmail = (email: string) => email.trim().toLowerCase();
const findUser = (email: string) => db.query.users.findFirst({ where: eq(users.email, email) });

export const emailSchema = { type: "string", format: "email", maxLength: 254 } as const;

// Sign-in by phone: MSG91 makes, texts and checks the code (a DLT template with ##OTP##), so nothing is stored here.
// Off until both are set (self-hosted installs without SMS keep email only); on a laptop 123456 works without them.
const msg91 = () => (process.env.MSG91_AUTH_KEY && process.env.MSG91_OTP_TEMPLATE_ID ? { key: process.env.MSG91_AUTH_KEY, template: process.env.MSG91_OTP_TEMPLATE_ID } : null);
export const phoneLogin = () => !!msg91() || devLogin();
// MSG91 answers {"type": "success"} or {"type": "error"}, often with a 200
async function msg91Otp(path: "/otp" | "/otp/verify", params: Record<string, string>) {
  const m = msg91()!;
  const send = path === "/otp";
  const query = new URLSearchParams(send ? { ...params, template_id: m.template, otp_length: "6", otp_expiry: String(CODE_MINUTES) } : params);
  const res = await fetch(`https://control.msg91.com/api/v5${path}?${query}`, {
    method: send ? "POST" : "GET",
    headers: { authkey: m.key, "content-type": "application/json" },
    body: send ? "{}" : undefined,
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const body = (await res?.json().catch(() => null)) as { type?: string; message?: string } | null;
  if (body?.type !== "success") console.warn("msg91", path, res?.status, body?.message);
  return body?.type === "success";
}
// with the country code; ponytail: a bare 10-digit mobile number is Indian, other countries type their +code
export const loginPhone = (raw: string) => {
  const digits = raw.replace(/[\s()-]/g, "");
  return normalPhone(raw) ?? (/^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null);
};
export const BAD_PHONE = "Write your number with the country code, like +91 98765 43210.";
// A new number, checked: the account is made once they give their name and email (/me/name). Held here till then.
// ponytail: in this process's memory, fine while the API runs as one process (a restart means texting a code again);
// a table the day it runs as several
const PHONE_OK = "phone_ok";
// Wrong tries on a number's current code. MSG91 checks codes but doesn't stop guessing, so we do: the try counts
// before it's checked (so tries sent all at once count too), and after MAX_TRIES the code is dead until a new one
// is texted. With the hourly limits that's 5 guesses per text and 4 texts an hour per number: 1 in 50,000 an hour.
// ponytail: same one-process memory as verifiedPhones
const phoneTries = new Map<string, number>();
const verifiedPhones = new Map<string, { phone: string; until: number }>();
// The desktop app's Google sign-in: it happens in the person's own browser (Google refuses one inside an app), which
// hands the app a code through an emplio:// link. The code works once, for two minutes, and only with the secret whose
// hash the app sent when it started, so a link or code on its own signs no one in.
// ponytail: same one-process memory as verifiedPhones
const desktopCodes = new Map<string, { userId: string; challenge: string; to: string; until: number }>();
const verifiedPhone = (req: FastifyRequest) => {
  const v = verifiedPhones.get(hash(req.cookies[PHONE_OK] ?? ""));
  return v && v.until > Date.now() ? v.phone : null;
};
// Sign-in trusts only what was confirmed with a code. A number typed in (sign-up, Channels) is just a contact number:
// it never signs anyone in and never stops someone who confirms it from signing up.
// made by a phone sign-up, its email never confirmed: email and Google sign-in don't open it
const phoneMade = (u: { emailVerifiedAt: Date | null; phoneVerifiedAt: Date | null } | undefined) => !!u && !u.emailVerifiedAt && !!u.phoneVerifiedAt;
const EMAIL_HAS_ACCOUNT = "That email already has an Emplio account. Sign in with it to add this number.";
const PHONE_MADE = "This email is on an account made with a phone number. Sign in with that number.";
const emailConfirmed = { emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` };

export async function currentUser(req: FastifyRequest) {
  const token = tokenOf(req);
  if (!token) return null;
  const [row] = await db
    .select({ id: users.id, email: signInWith, name: users.name, phone: users.phone, phoneVerifiedAt: users.phoneVerifiedAt, workspaceId: sessions.workspaceId, tokenHash: sessions.tokenHash })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, new Date())));
  return row ?? null;
}

// Every business they're on, the one this sign-in has open first (else the first they joined).
async function workspacesOf(user: { id: string; workspaceId: string | null }) {
  const ws = await db
    .select({ id: workspaces.id, name: workspaces.name, role: workspaceMembers.role, currency: workspaces.currency, kind: workspaces.kind })
    .from(workspaceMembers)
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(eq(workspaceMembers.userId, user.id))
    .orderBy(asc(workspaceMembers.createdAt));
  const open = ws.findIndex((w) => w.id === user.workspaceId);
  return open > 0 ? [ws[open]!, ...ws.filter((_, i) => i !== open)] : ws;
}

// A number just confirmed by its code whose email turned out to be on an account already (phone sign-up → "sign in
// with that email"): it joins the account they then sign in to by email code or Google, unless another account has it
// confirmed. Both proven by a code, so it's the same person. True when it joined.
async function joinVerifiedPhone(req: FastifyRequest, reply: FastifyReply, userId: string) {
  const phone = verifiedPhone(req);
  if (!phone) return false;
  verifiedPhones.delete(hash(req.cookies[PHONE_OK]!));
  reply.clearCookie(PHONE_OK, { path: "/", secure: secure() });
  const holder = await userByConfirmedPhone(phone);
  if (holder && holder.id !== userId) return false;
  await claimPhone(userId, phone);
  return true;
}

async function startSession(reply: FastifyReply, userId: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  // back in the business they were last working in (one they've since left falls back to their first: workspacesOf)
  const last = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { lastWorkspaceId: true } });
  await db.insert(sessions).values({ tokenHash: hash(token), userId, expiresAt, workspaceId: last?.lastWorkspaceId ?? null });
  reply.setCookie(COOKIE(), token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: secure(),
    expires: expiresAt,
  });
}

export type Ctx = {
  userId: string;
  userName: string;
  userEmail: string;
  workspaceId: string;
  workspaceName: string;
  role: "owner" | "admin" | "member";
};

export async function context(req: FastifyRequest, reply: FastifyReply): Promise<Ctx | null> {
  const ctx = await contextOf(req);
  if (typeof ctx === "string") {
    reply.code(ctx === "No workspace" ? 403 : 401).send({ error: ctx });
    return null;
  }
  return ctx;
}

// The same, as of now, for a socket that stays open across a switch of business (chat.ts): the reason when there's none
export async function contextOf(req: FastifyRequest): Promise<Ctx | "Not logged in" | "No workspace"> {
  const user = await currentUser(req);
  if (!user?.name) return "Not logged in";
  const [ws] = await workspacesOf(user);
  if (!ws) return "No workspace";
  return {
    userId: user.id,
    userName: user.name,
    userEmail: user.email,
    workspaceId: ws.id,
    workspaceName: ws.name,
    role: ws.role,
  };
}


// A new person's name, once, which also makes their first business, unless someone already added them to one.
// The cloud then gives that business its free trial.
// A team invite's link: opening it proves they got that email, so signing in with a number (texted code) joins them
// to the invited account with no emailed code too. Signed, 7 days, and only until that account is first signed in to.
// shared: the link an admin copies to send themselves (team.ts), so it says nothing about who owns the email.
const INVITE_DAYS = 7;
const inviteSig = (p: string) => createHmac("sha256", process.env.ENCRYPTION_KEY!).update(`invite:${p}`).digest("base64url");
export const inviteToken = (userId: string, workspaceId: string, by: string, shared = false) => {
  const p = Buffer.from(JSON.stringify({ u: userId, w: workspaceId, by, ...(shared && { s: 1 }), exp: Date.now() + INVITE_DAYS * 86_400_000 })).toString("base64url");
  return `${p}.${inviteSig(p)}`;
};
async function readInvite(token: string | undefined) {
  const [p = "", sig = ""] = (token ?? "").split(".");
  const want = Buffer.from(inviteSig(p));
  if (!p || want.length !== Buffer.from(sig).length || !timingSafeEqual(want, Buffer.from(sig))) return null;
  const { u, w, by, exp, s } = JSON.parse(Buffer.from(p, "base64url").toString()) as { u: string; w: string; by: string; exp: number; s?: 1 };
  if (exp < Date.now()) return null;
  const user = await db.query.users.findFirst({ where: eq(users.id, u) });
  // used: they've signed in since, with a confirmed email or number
  if (!user || user.emailVerifiedAt || user.phoneVerifiedAt) return null;
  const member = await db.query.workspaceMembers.findFirst({ where: and(eq(workspaceMembers.workspaceId, w), eq(workspaceMembers.userId, u)), columns: { userId: true } });
  if (!member) return null;
  const [business, inviter] = await Promise.all([
    db.query.workspaces.findFirst({ where: eq(workspaces.id, w), columns: { name: true } }),
    db.query.users.findFirst({ where: eq(users.id, by), columns: { name: true } }),
  ]);
  return { user, shared: !!s, info: { email: user.email, phone: user.email ? null : user.phone, business: business?.name ?? "their team", inviter: inviter?.name ?? null } satisfies InviteInfo };
}

// Signed in with Google or an emailed code, not set up yet (no name), and now proving a number another account has: that
// account is theirs. When its own email was never confirmed, it takes the one they just proved and the empty sign-in goes,
// so Google opens it from now on instead of asking for the number again.
async function takeEmailOf(half: { id: string; name: string | null } | null, to: string) {
  if (!half || half.id === to || half.name) return;
  const [from, into] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, half.id), columns: { email: true, emailVerifiedAt: true } }),
    db.query.users.findFirst({ where: eq(users.id, to), columns: { emailVerifiedAt: true } }),
  ]);
  if (!from?.email || !from.emailVerifiedAt || !into || into.emailVerifiedAt) return;
  await db.transaction(async (tx) => {
    if ((await tx.select({ id: workspaceMembers.userId }).from(workspaceMembers).where(eq(workspaceMembers.userId, half.id)).limit(1)).length) return;
    await tx.delete(sessions).where(eq(sessions.userId, half.id));
    await tx.delete(users).where(eq(users.id, half.id));
    await tx.update(users).set({ email: from.email, emailVerifiedAt: new Date() }).where(eq(users.id, to));
  });
}

async function nameAndFirstBusiness(userId: string, name: string, visit: Visit) {
  const made = await db.transaction(async (tx) => {
    await tx.update(users).set({ name }).where(eq(users.id, userId));
    const existing = await tx.select().from(workspaceMembers).where(eq(workspaceMembers.userId, userId)).limit(1);
    if (existing.length) return null;
    const [w] = await tx.insert(workspaces).values({ name: `${name}'s workspace` }).returning();
    await tx.insert(workspaceMembers).values({ workspaceId: w!.id, userId, role: "owner" });
    return w!.id;
  });
  if (made) await cloud.onBusinessCreated(made, userId, visit).catch((error) => console.error("free trial failed", made, error));
}

// Signing in with Google: the same Google app as the Calendar, Sheets and Docs connections (integrations/own/google-login.ts),
// asking only for the name and email. Off until both are set; the login page asks /auth/options.
// its own switch: the same keys serve Google apps, and the button must wait for the sign-in redirect URI to be registered
const googleSignIn = () => (process.env.GOOGLE_SIGN_IN === "1" && process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET } : null);
// live has only WEBHOOK_URL as its public address (same rule as made.ts)
const googleCallback = () => `${process.env.PUBLIC_API_URL ?? process.env.WEBHOOK_URL ?? `http://localhost:${process.env.PORT ?? 4000}`}/auth/google/callback`;
const GOOGLE_STATE = "google_state";
// where to go after: only a page of this app (no "//", "/\\" or tabs and spaces a browser would turn into another site)
export const safeNext = (next: string | undefined) => (next && /^\/(?![/\\])[^\\\s]*$/.test(next) ? next : "/chat");

// Sign-in limits, on top of the tries each code gets. By address, so one machine can't work through many people;
// by email, so many machines can't work through one person, and asking for a new code doesn't buy more guesses.
const HOUR = 3_600_000;
export const SLOW_DOWN = "Too many tries. Wait a while and try again.";
// The code emailed to this address: null when it's right (and used up), else what to tell them
async function emailCodeProblem(req: FastifyRequest, email: string, code: string) {
  if (code === DEV_OTP && localRequest(req)) return null;
  if (devCodes()) return code === DEV_OTP ? null : (loginEvent("login_code_wrong", email, "email"), WRONG_CODE);
  // count the try before checking it, in one step, so guessing runs out either way, even all at once
  const [row] = await db
    .update(loginCodes)
    .set({ tries: sql`${loginCodes.tries} + 1` })
    .where(and(eq(loginCodes.email, email), gt(loginCodes.expiresAt, new Date()), lt(loginCodes.tries, MAX_TRIES)))
    .returning();
  if (!row) return 'That code has run out. Tap "Send a new code".';
  if (row.tries >= MAX_TRIES) await db.delete(loginCodes).where(eq(loginCodes.email, email));
  if (!timingSafeEqual(Buffer.from(hash(code)), Buffer.from(row.codeHash))) return (loginEvent("login_code_wrong", email, "email"), WRONG_CODE);
  await db.delete(loginCodes).where(eq(loginCodes.email, email));
  return null;
}

// Text a code to a number (or, on a laptop, log 123456): what went wrong, or null
async function textCode(req: FastifyRequest, phone: string) {
  if (!msg91() || localRequest(req)) {
    req.log.warn(`Not texted: the code for +${phone} is ${DEV_OTP}`);
    phoneTries.delete(phone);
    return null;
  }
  if (!(await msg91Otp("/otp", { mobile: phone }))) return "We couldn't text that number. Check it, or try again in a minute.";
  phoneTries.delete(phone);
  return null;
}
// The code texted to this number: null when it's right, else what to tell them. Counts the try first (phoneTries).
async function textedCodeProblem(req: FastifyRequest, phone: string, code: string) {
  const tries = (phoneTries.get(phone) ?? 0) + 1;
  if (tries > MAX_TRIES) return 'Too many wrong codes. Tap "Send a new code".';
  phoneTries.set(phone, tries);
  const ok = !msg91() || localRequest(req) ? code === DEV_OTP : /^\d{4,9}$/.test(code) && (await msg91Otp("/otp/verify", { mobile: phone, otp: code }));
  if (!ok) return WRONG_TEXT_CODE;
  phoneTries.delete(phone);
  return null;
}

// Each step of signing in, to see where people drop off. The key is the same for one person's tries and is never
// their email or number. ponytail: an unsalted hash of a phone number can be guessed back; salt it if the analytics
// ever leave our own accounts
type LoginEvent = "login_started" | "login_code_wrong" | "login_done";
const loginEvent = (event: LoginEvent, who: string, method: "google" | "email" | "phone") => {
  try {
    cloud.onLogin(event, `login_${hash(`emplio-login:${who}`).slice(0, 16)}`, method);
  } catch (error) {
    console.error("login event failed", event, error);
  }
};
export const limited = (req: FastifyRequest, what: string, email: string, perAddress: number, perEmail: number) =>
  !localRequest(req) && (tooMany(`${what}:ip:${req.ip}`, perAddress, HOUR) || tooMany(`${what}:email:${email}`, perEmail, HOUR));

export async function authRoutes(app: FastifyInstance) {
  app.post<{ Body: AuthStartRequest }>(
    "/auth/start",
    {
      schema: {
        body: {
          type: "object",
          required: ["email"],
          properties: { email: emailSchema },
        },
      },
      attachValidation: true,
    },
    async (req, reply) => {
      // phones accept "name@gmail" as an email; plain words beat "Bad Request"
      if (req.validationError) return reply.code(400).send({ error: "That email looks incomplete. Check it, like name@gmail.com." });
      const email = normalizeEmail(req.body.email);
      if (limited(req, "start", email, 30, 6)) return reply.code(429).send({ error: SLOW_DOWN });
      const user = await findUser(email);
      if (phoneMade(user)) return reply.code(403).send({ error: PHONE_MADE });
      // Closed: the first person to sign up owns this install, everyone after that is added from the team page.
      if (!user && process.env.SIGNUPS_CLOSED === "1" && (await db.query.users.findFirst({ columns: { id: true } })))
        return reply.code(403).send({ error: "This Emplio is invite-only. Ask its owner to add you to the team." });
      const res: AuthStartResponse = { isNewUser: !user };
      loginEvent("login_started", email, "email");
      // on a laptop's own network nothing is mailed: the code is 123456
      if (devCodes() || localRequest(req)) {
        req.log.warn(`Not emailed: the sign-in code for ${email} is ${DEV_OTP}`);
        return res;
      }

      // a code asked for under a minute ago is still on its way; don't send a second
      const open = await db.query.loginCodes.findFirst({ where: eq(loginCodes.email, email) });
      if (open && open.expiresAt.getTime() - Date.now() > (CODE_MINUTES - 1) * 60_000)
        return { ...res, notEmailed: !process.env.RESEND_API_KEY || undefined };

      const fixed = cloud.fixedCode(email);
      const code = fixed ?? String(randomInt(0, 1_000_000)).padStart(6, "0");
      const row = { codeHash: hash(code), expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000), tries: 0 };
      await db.insert(loginCodes).values({ email, ...row }).onConflictDoUpdate({ target: loginCodes.email, set: row });
      // a fixed code isn't mailed
      if (fixed) return res;
      // no email service set up: whoever runs this server reads the code from its log
      if (!process.env.RESEND_API_KEY) {
        req.log.warn(`Not emailed (no RESEND_API_KEY): the sign-in code for ${email} is ${code}`);
        return { ...res, notEmailed: true };
      }
      const sent = await sendEmail(
        email,
        `${code} is your Emplio code`,
        `Your sign-in code is ${code}. It works for ${CODE_MINUTES} minutes.\n\nIf you didn't ask to sign in, ignore this.`,
      );
      if (!sent) {
        // a code nobody received would block the next ask for a minute
        await db.delete(loginCodes).where(eq(loginCodes.email, email));
        return reply.code(400).send({ error: "We couldn't email that address. Check it, or try again in a minute." });
      }
      return res;
    },
  );

  app.post<{ Body: AuthVerifyRequest }>(
    "/auth/verify",
    {
      schema: {
        body: {
          type: "object",
          required: ["email", "code"],
          properties: {
            email: emailSchema,
            code: { type: "string", maxLength: 12 },
          },
        },
      },
    },
    async (req, reply) => {
      const email = normalizeEmail(req.body.email);
      const code = req.body.code.trim();
      if (limited(req, "verify", email, 60, 15)) return reply.code(429).send({ error: SLOW_DOWN });
      const problem = await emailCodeProblem(req, email, code);
      if (problem) return reply.code(401).send({ error: problem });
      clearLimit(`verify:email:${email}`);
      loginEvent("login_done", email, "email");

      if (phoneMade(await findUser(email))) return reply.code(403).send({ error: PHONE_MADE });
      // the conflict update guards two verifies racing for the same new email
      await db.insert(users).values({ email, emailVerifiedAt: new Date() }).onConflictDoUpdate({ target: users.email, set: emailConfirmed });
      const user = (await findUser(email))!;
      await joinVerifiedPhone(req, reply, user.id);

      await startSession(reply, user.id);
      return reply.send({ ok: true });
    },
  );

  app.post<{ Body: { phone: string } }>(
    "/auth/phone/start",
    { schema: { body: { type: "object", required: ["phone"], properties: { phone: { type: "string", maxLength: 30 } } } }, attachValidation: true },
    async (req, reply) => {
      if (req.validationError) return reply.code(400).send({ error: BAD_PHONE });
      if (!phoneLogin()) return reply.code(404).send({ error: "Sign in with your email." });
      const phone = loginPhone(req.body.phone);
      if (!phone) return reply.code(400).send({ error: BAD_PHONE });
      // each text costs money: fewer than emails
      if (limited(req, "text", phone, 10, 4)) return reply.code(429).send({ error: SLOW_DOWN });
      // only a confirmed number is anyone's account: a typed one says nothing
      const user = (await userByConfirmedPhone(phone)) ?? (await invitedByPhone(phone));
      if (!user && process.env.SIGNUPS_CLOSED === "1" && (await db.query.users.findFirst({ columns: { id: true } })))
        return reply.code(403).send({ error: "This Emplio is invite-only. Ask its owner to add you to the team." });
      const res: AuthStartResponse = { isNewUser: !user };
      loginEvent("login_started", phone, "phone");
      const problem = await textCode(req, phone);
      return problem ? reply.code(400).send({ error: problem }) : res;
    },
  );

  // the sign-up chat's greeting for someone opening a team invite's link
  app.get<{ Querystring: { token?: string } }>("/auth/invite", async (req, reply) => {
    const invite = await readInvite(req.query.token).catch(() => null);
    return invite ? invite.info : reply.code(404).send({ error: "That invite link has run out or was already used." });
  });

  app.post<{ Body: { phone: string; code: string; invite?: string } }>(
    "/auth/phone/verify",
    { schema: { body: { type: "object", required: ["phone", "code"], properties: { phone: { type: "string", maxLength: 30 }, code: { type: "string", maxLength: 12 }, invite: { type: "string", maxLength: 1000 } } } }, attachValidation: true },
    async (req, reply) => {
      if (req.validationError) return reply.code(400).send({ error: "Type the 6-digit code from the text." });
      if (!phoneLogin()) return reply.code(404).send({ error: "Sign in with your email." });
      const phone = loginPhone(req.body.phone);
      const code = req.body.code.trim();
      if (!phone) return reply.code(400).send({ error: BAD_PHONE });
      if (limited(req, "verify", phone, 60, 15)) return reply.code(429).send({ error: SLOW_DOWN });
      const problem = await textedCodeProblem(req, phone, code);
      if (problem) return (problem === WRONG_TEXT_CODE && loginEvent("login_code_wrong", phone, "phone"), reply.code(401).send({ error: problem }));
      clearLimit(`verify:email:${phone}`);
      loginEvent("login_done", phone, "phone");
      // someone a team added by this number is in as soon as it's proven, with the link or without
      const added = await invitedByPhone(phone);
      if (added) await claimPhone(added.id, phone);
      const user = await userByConfirmedPhone(phone);
      if (user) {
        await takeEmailOf(await currentUser(req), user.id).catch((error) => console.error("moving a sign-in's email failed", user.id, error));
        await startSession(reply, user.id);
        return { ok: true } satisfies AuthPhoneVerifyResponse;
      }
      // a new number from a team invite's link: it's the invited account's now, and the link proved its email
      const invite = await readInvite(req.body.invite).catch(() => null);
      if (invite && !invite.user.email)
        return reply.code(400).send({ error: `This invite is for +${invite.user.phone}. Sign in with that number, or ask ${invite.info.inviter ?? "your team"} to add this one.` });
      if (invite) {
        await claimPhone(invite.user.id, phone);
        // a link sent some other way than to their email didn't prove it: then only the number signs them in
        if (!invite.shared) await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, invite.user.id));
        await startSession(reply, invite.user.id);
        return { ok: true } satisfies AuthPhoneVerifyResponse;
      }
      // new: name and email next, then the account
      const token = randomBytes(24).toString("base64url");
      for (const [k, v] of verifiedPhones) if (v.until < Date.now()) verifiedPhones.delete(k);
      verifiedPhones.set(hash(token), { phone, until: Date.now() + 30 * 60_000 });
      reply.setCookie(PHONE_OK, token, { path: "/", httpOnly: true, sameSite: "lax", secure: secure(), maxAge: 30 * 60 });
      return { ok: true, needsEmail: true } satisfies AuthPhoneVerifyResponse;
    },
  );

  // Channels → Confirm: text a code to the number they saved, so WhatsApp and Telegram know them by it
  // phone: a number typed here that another account only typed in too (Channels can't save it until it's proven)
  app.post<{ Body: { phone?: string } }>("/me/phone/start", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    const me = await db.query.users.findFirst({ where: eq(users.id, ctx.userId), columns: { phone: true, phoneVerifiedAt: true } });
    const phone = req.body?.phone ? normalPhone(req.body.phone) : me?.phone;
    if (!phone) return reply.code(400).send({ error: req.body?.phone ? "Write it with the country code, like +91 98765 43210." : "Save your number first." });
    if (phone === me?.phone && me.phoneVerifiedAt) return { ok: true, confirmed: true };
    const other = await userByConfirmedPhone(phone);
    if (other && other.id !== ctx.userId) return reply.code(409).send({ error: "That number is confirmed on another account." });
    if (!phoneLogin()) return reply.code(404).send({ error: "Texting codes isn't set up on this server." });
    if (limited(req, "text", phone, 10, 4)) return reply.code(429).send({ error: SLOW_DOWN });
    const problem = await textCode(req, phone);
    return problem ? reply.code(400).send({ error: problem }) : { ok: true };
  });

  app.post<{ Body: { code: string; phone?: string } }>(
    "/me/phone/verify",
    { schema: { body: { type: "object", required: ["code"], properties: { code: { type: "string", maxLength: 12 }, phone: { type: "string", maxLength: 30 } } } }, attachValidation: true },
    async (req, reply) => {
      if (req.validationError) return reply.code(400).send({ error: "Type the 6-digit code from the text." });
      const ctx = await context(req, reply);
      if (!ctx) return;
      const me = await db.query.users.findFirst({ where: eq(users.id, ctx.userId), columns: { phone: true } });
      const phone = req.body.phone ? normalPhone(req.body.phone) : me?.phone;
      if (!phone) return reply.code(400).send({ error: "Save your number first." });
      if (limited(req, "verify", phone, 60, 15)) return reply.code(429).send({ error: SLOW_DOWN });
      const problem = await textedCodeProblem(req, phone, req.body.code.trim());
      if (problem) return reply.code(401).send({ error: problem });
      const other = await userByConfirmedPhone(phone);
      if (other && other.id !== ctx.userId) return reply.code(409).send({ error: "That number is confirmed on another account." });
      await claimPhone(ctx.userId, phone);
      return { ok: true };
    },
  );

  // A new self-hosted install: the link its setup printed signs in its first person, with no code. Once anyone
  // exists it does nothing. Never set on Emplio Cloud, so there it does nothing either.
  app.get<{ Querystring: { t?: string } }>("/auth/setup", async (req, reply) => {
    const frontend = process.env.FRONTEND_URL ?? "http://localhost:3000";
    const want = Buffer.from(process.env.SETUP_TOKEN ?? "");
    const given = Buffer.from(req.query.t ?? "");
    const email = process.env.SETUP_EMAIL;
    const valid = email && want.length >= 32 && given.length === want.length && timingSafeEqual(given, want);
    if (!valid || (await db.query.users.findFirst({ columns: { id: true } }))) return reply.redirect(`${frontend}/login`);
    const [user] = await db.insert(users).values({ email: normalizeEmail(email) }).returning();
    await startSession(reply, user!.id);
    return reply.redirect(frontend);
  });

  // what the login page can offer besides the emailed code
  app.get("/auth/options", async () => ({ google: !!googleSignIn(), phone: phoneLogin() }));

  app.get<{ Querystring: { next?: string; desktop?: string } }>("/auth/google", async (req, reply) => {
    const g = googleSignIn();
    const frontend = process.env.FRONTEND_URL ?? "http://localhost:3000";
    if (!g) return reply.redirect(`${frontend}/login`);
    const state = randomBytes(24).toString("base64url");
    loginEvent("login_started", state, "google");
    // ten minutes to pick an account; lax so it comes back on Google's redirect
    const desktop = /^[0-9a-f]{64}$/.test(req.query.desktop ?? "") ? req.query.desktop : undefined;
    reply.setCookie(GOOGLE_STATE, JSON.stringify({ state, next: safeNext(req.query.next), desktop }), {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production" && !process.env.FRONTEND_URL?.startsWith("http:"),
      maxAge: 600,
    });
    const params = new URLSearchParams({ client_id: g.id, redirect_uri: googleCallback(), response_type: "code", scope: "openid email profile", state, prompt: "select_account" });
    return reply.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/auth/google/callback", async (req, reply) => {
    const frontend = process.env.FRONTEND_URL ?? "http://localhost:3000";
    const g = googleSignIn();
    let saved: { state?: string; next?: string; desktop?: string } = {};
    try {
      saved = JSON.parse(req.cookies[GOOGLE_STATE] ?? "{}");
    } catch {}
    reply.clearCookie(GOOGLE_STATE, { path: "/" });
    // a code the login page turns into words; next kept, so a job typed on the homepage still goes after an email sign-in
    const fail = (error: "cancelled" | "failed" | "no-email" | "invite-only" | "phone-account") =>
      reply.redirect(`${frontend}/chat?${new URLSearchParams({ error, next: safeNext(saved.next) })}`);
    if (req.query.error) return fail("cancelled");
    if (!g || !req.query.code || !saved.state || saved.state !== req.query.state) return fail("failed");

    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code: req.query.code, client_id: g.id, client_secret: g.secret, redirect_uri: googleCallback(), grant_type: "authorization_code" }),
      signal: AbortSignal.timeout(15_000),
    })
      .then((r) => (r.ok ? (r.json() as Promise<{ access_token?: string }>) : null))
      .catch(() => null);
    const info = token?.access_token
      ? await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(15_000) })
          .then((r) => (r.ok ? (r.json() as Promise<{ email?: string; email_verified?: boolean; name?: string }>) : null))
          .catch(() => null)
      : null;
    if (!info?.email || !info.email_verified) return fail("no-email");

    const email = normalizeEmail(info.email);
    let user = await findUser(email);
    if (phoneMade(user)) return fail("phone-account");
    if (!user && process.env.SIGNUPS_CLOSED === "1" && (await db.query.users.findFirst({ columns: { id: true } })))
      return fail("invite-only");
    // Google confirmed this email
    await db.insert(users).values({ email, emailVerifiedAt: new Date() }).onConflictDoUpdate({ target: users.email, set: emailConfirmed });
    user = (await findUser(email))!;
    // a new person, or one the owner added without a name: Google's name, else the start of the email
    const joined = !user.name;
    const googleName = (info.name?.trim() || email.split("@")[0]!).slice(0, 100);
    loginEvent("login_done", saved.state, "google");
    const next = safeNext(saved.next);
    // a new person gives their name (Google's filled in) and number in the sign-up chat, which makes their business
    const to = `${frontend}/chat?${new URLSearchParams({ next, ...(joined ? { name: googleName } : {}) })}`;
    // started by the desktop app: this browser isn't signed in; the app is, when it brings the code to /auth/desktop
    if (saved.desktop) {
      const code = randomBytes(32).toString("base64url");
      for (const [key, v] of desktopCodes) if (v.until < Date.now()) desktopCodes.delete(key);
      desktopCodes.set(hash(code), { userId: user.id, challenge: saved.desktop, to, until: Date.now() + 120_000 });
      const link = `emplio://auth?code=${code}`;
      return reply
        .type("text/html; charset=utf-8")
        .header("cache-control", "no-store")
        .send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="0;url=${link}"><title>Signed in · Emplio</title><link rel="icon" href="${frontend}/icon.svg">
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:16px;box-sizing:border-box;font:15px/1.5 system-ui,sans-serif;background:light-dark(oklch(.985 .003 85),oklch(.17 .004 85));color:light-dark(oklch(.21 .006 85),oklch(.94 .004 85))}
main{max-width:360px;width:100%;box-sizing:border-box;padding:40px 32px;text-align:center;border-radius:24px;border:1px solid light-dark(oklch(.91 .006 85),oklch(1 0 0/10%));background:light-dark(#fff,oklch(.205 .005 85))}
h1{font-size:22px;margin:20px 0 8px}
p{margin:0 0 28px;color:light-dark(oklch(.52 .008 85),oklch(.69 .008 85))}
a{display:block;padding:12px;border-radius:999px;font-weight:600;text-decoration:none;background:light-dark(oklch(.44 .09 158),oklch(.64 .11 158));color:light-dark(#fff,oklch(.17 .004 85))}
</style>
<main><img src="${frontend}/icon.svg" alt="" width="56" height="56"><h1>You're signed in</h1><p>Go back to the Emplio app. You can close this tab.</p><a href="${link}">Open Emplio</a></main>`);
    }
    // with phone sign-in on, a new account needs a number too: the login page asks, Google's name filled in
    await joinVerifiedPhone(req, reply, user.id);
    await startSession(reply, user.id);
    return reply.redirect(to);
  });

  // the desktop app's own window, after Google in the browser: the code from the emplio:// link and the app's secret
  app.get<{ Querystring: { code?: string; secret?: string } }>("/auth/desktop", async (req, reply) => {
    const frontend = process.env.FRONTEND_URL ?? "http://localhost:3000";
    const key = hash(req.query.code ?? "");
    const held = desktopCodes.get(key);
    desktopCodes.delete(key);
    if (!held || held.until < Date.now() || hash(req.query.secret ?? "") !== held.challenge) return reply.redirect(`${frontend}/chat?error=failed`);
    // the number confirmed before "sign in with that email" is in this window's cookies, not the browser's
    await joinVerifiedPhone(req, reply, held.userId);
    await startSession(reply, held.userId);
    return reply.redirect(held.to);
  });

  app.get("/auth/me", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ error: "Not logged in" });
    return { user: { id: user.id, email: user.email, name: user.name, phone: user.phone ? `+${user.phone}` : null, phoneConfirmed: !!user.phoneVerifiedAt }, workspaces: await workspacesOf(user) } satisfies MeResponse;
  });

  // Onboarding: new users set their name once, which also creates their first workspace.
  app.post<{ Body: SetNameRequest }>(
    "/me/name",
    {
      schema: {
        body: {
          type: "object",
          required: ["name"],
          properties: { name: { type: "string", minLength: 1, maxLength: 100 }, email: emailSchema, phone: { type: "string", maxLength: 30 } },
        },
      },
      attachValidation: true,
    },
    async (req, reply) => {
      if (req.validationError)
        return reply.code(400).send({ error: /email/.test(req.validationError.message) ? "That email looks incomplete. Check it, like name@gmail.com." : /phone/.test(req.validationError.message) ? BAD_PHONE : "Type your name." });
      const user = await currentUser(req);
      const name = req.body.name.trim();
      if (!name) return reply.code(400).send({ error: "Type your name." });
      if (!user) {
        // signed up by phone: the account is made now with the email they typed, not confirmed (no code is sent).
        // Until it's confirmed it opens nothing: email and Google sign-in refuse it (phoneMade).
        const phone = verifiedPhone(req);
        if (!phone) return reply.code(401).send({ error: "That took too long. Start again." });
        const email = normalizeEmail(req.body.email ?? "");
        if (!email) return reply.code(400).send({ error: "Your email is needed too." });
        if (await userByConfirmedPhone(phone)) return reply.code(409).send({ error: "That number already has an account. Sign in with it instead." });
        // someone else's (or an invite to a team): never joined to this number without its own sign-in
        // An email already on an account: they're probably its owner (an older account, or one their team made).
        // Never joined on a typed email: the login page sends that email a code, and signing in with it adds the number.
        if (await findUser(email)) return reply.code(409).send({ error: EMAIL_HAS_ACCOUNT });
        const [made] = await db.insert(users).values({ email }).onConflictDoNothing().returning();
        if (!made) return reply.code(409).send({ error: "That email is already on another account. Use a different email." });
        await claimPhone(made.id, phone);
        verifiedPhones.delete(hash(req.cookies[PHONE_OK]!));
        reply.clearCookie(PHONE_OK, { path: "/", secure: secure() });
        await nameAndFirstBusiness(made.id, name, visitOf(req));
        await startSession(reply, made.id);
        return { ok: true, joined: true };
      }
      // signed up by email or Google: their number too (typed, not texted a code)
      const had = await db.query.users.findFirst({ where: eq(users.id, user.id), columns: { phone: true } });
      if (phoneLogin() && !had?.phone) {
        const phone = loginPhone(req.body.phone ?? "");
        if (!phone) return reply.code(400).send({ error: BAD_PHONE });
        const holder = await userByPhone(phone);
        // (or a team added them by it: signing in with it joins them, and brings this email along)
        if (holder?.phoneVerifiedAt || (holder && (await invitedByPhone(phone)))) return reply.code(409).send({ error: "That number already has an account. Sign in with it instead." });
        // ponytail: kept as their contact number only when no one else typed it first (never taken off them: it may be
        // how Channels knows them); otherwise none is saved and they can add it under Channels
        if (!holder) await db.update(users).set({ phone, phoneVerifiedAt: null }).where(eq(users.id, user.id)).catch(() => {});
      }
      await nameAndFirstBusiness(user.id, name, visitOf(req));
      return { ok: true };
    },
  );

  // Another business: a new one they own, or one they're already on. Only this sign-in moves; their phone
  // has its own (/switch).
  app.post<{ Body: { name: string } }>(
    "/workspaces",
    { schema: { body: { type: "object", required: ["name"], properties: { name: { type: "string", minLength: 1, maxLength: 100 } } } } },
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user?.name) return reply.code(401).send({ error: "Not logged in" });
      const name = req.body.name.trim();
      if (!name) return reply.code(400).send({ error: "Name is required" });
      const w = await db.transaction(async (tx) => {
        const [w] = await tx.insert(workspaces).values({ name }).returning();
        await tx.insert(workspaceMembers).values({ workspaceId: w!.id, userId: user.id, role: "owner" });
        await tx.update(sessions).set({ workspaceId: w!.id }).where(eq(sessions.tokenHash, user.tokenHash));
        await tx.update(users).set({ lastWorkspaceId: w!.id }).where(eq(users.id, user.id));
        return w!;
      });
      await cloud.onBusinessCreated(w.id, user.id, visitOf(req)).catch((error) => console.error("free trial failed", w.id, error));
      return { id: w.id };
    },
  );

  // renaming a business or setting its kind (the welcome page), or setting the currency its prices and fees are in: its owner
  // or an admin. Amounts already kept stay in the currency they were written in.
  app.patch<{ Params: { id: string }; Body: { name?: string; currency?: string; kind?: string } }>(
    "/workspaces/:id",
    { schema: { body: { type: "object", minProperties: 1, additionalProperties: false, properties: { name: { type: "string", minLength: 1, maxLength: 100 }, currency: { type: "string", pattern: "^[A-Z]{3}$" }, kind: { type: "string", enum: BUSINESS_KINDS.map((k) => k.id) } } } } },
    async (req, reply) => {
      const user = await currentUser(req);
      if (!user) return reply.code(401).send({ error: "Not logged in" });
      const w = (await workspacesOf(user)).find((w) => w.id === req.params.id);
      if (!w) return reply.code(404).send({ error: "Not found" });
      if (w.role === "member") return reply.code(403).send({ error: "Only the owner or an admin can change the business" });
      const name = req.body.name?.trim();
      if (req.body.name !== undefined && !name) return reply.code(400).send({ error: "Name is required" });
      const { currency, kind } = req.body;
      if (currency && !Intl.supportedValuesOf("currency").includes(currency)) return reply.code(400).send({ error: `${currency} isn't a currency` });
      await db.update(workspaces).set({ ...(name && { name }), ...(currency && { currency }), ...(kind && { kind }) }).where(eq(workspaces.id, w.id));
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>("/workspaces/:id/open", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return reply.code(401).send({ error: "Not logged in" });
    if (!(await workspacesOf(user)).some((w) => w.id === req.params.id)) return reply.code(404).send({ error: "Not found" });
    await db.update(sessions).set({ workspaceId: req.params.id }).where(eq(sessions.tokenHash, user.tokenHash));
    await db.update(users).set({ lastWorkspaceId: req.params.id }).where(eq(users.id, user.id));
    return { ok: true };
  });

  app.post("/auth/logout", async (req, reply) => {
    const token = tokenOf(req);
    if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
    return reply.clearCookie(COOKIE(), { path: "/", secure: secure() }).clearCookie("session", { path: "/" }).send({ ok: true });
  });
}
