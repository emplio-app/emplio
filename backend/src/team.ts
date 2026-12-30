import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AddMemberRequest, InviteMessage, TeamMember, UpdateMemberRequest } from "@emplio/shared";
import { BAD_PHONE, context, inviteToken, loginPhone, normalizeEmail, phoneLogin, type Ctx } from "./auth";
import { userByPhone } from "./channels";
import { db } from "./db";
import { record } from "./activity";
import { signInWith, users, workspaceMembers } from "./db/schema";
import { esc } from "./integrations";
import { sendEmail } from "./mail";
import { freeSlug } from "./records";

const canManage = (ctx: Pick<Ctx, "role">) => ctx.role === "owner" || ctx.role === "admin";

// signed in at least once, with a confirmed email or number
const joined = sql<boolean>`(${users.emailVerifiedAt} is not null or ${users.phoneVerifiedAt} is not null)`;

export const listTeam = (workspaceId: string): Promise<TeamMember[]> =>
  db
    .select({ id: users.id, name: users.name, email: signInWith, role: workspaceMembers.role, reportsTo: workspaceMembers.reportsTo, slug: workspaceMembers.slug, title: workspaceMembers.title, joined })
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .where(eq(workspaceMembers.workspaceId, workspaceId))
    .orderBy(asc(workspaceMembers.createdAt));

// Add someone to the inviter's business by email, which they're sent, or by phone number, which the inviter tells
// them about (inviteMessage). Shared by the Team screen and the agent's `emplio team add`.
export async function addMember(
  ctx: Pick<Ctx, "workspaceId" | "workspaceName" | "userId" | "userName" | "role">,
  input: AddMemberRequest,
): Promise<{ ok: true; member: TeamMember; emailed: boolean } | { ok: false; error: string }> {
  if (!canManage(ctx)) return { ok: false, error: "Only the owner or an admin can add people." };
  const name = input.name?.trim() || null;
  const role = input.role ?? "member";
  const phone = input.phone ? loginPhone(input.phone) : null;
  if (input.phone && !phoneLogin()) return { ok: false, error: "Signing in by phone isn't set up on this server. Add them by email." };
  if (input.phone && !phone) return { ok: false, error: BAD_PHONE };
  if (phone && !name) return { ok: false, error: "Their name is needed too." };
  const given = normalizeEmail(input.email ?? "");
  if (!phone && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(given)) return { ok: false, error: `"${given}" isn't an email address.` };
  // how they're named below, and what they sign in with
  const email = phone ? `+${phone}` : given;

  await db.insert(users).values(phone ? { phone, name } : { email, name }).onConflictDoNothing();
  const user = (phone ? await userByPhone(phone) : await db.query.users.findFirst({ where: eq(users.email, email) }))!;
  // a number someone only typed in isn't proven theirs, and isn't ours to take off them
  if (phone && user.email && !user.phoneVerifiedAt) return { ok: false, error: `${email} is on another account that hasn't confirmed it. Add them by email.` };
  // an email only typed in at a phone sign-up isn't proven theirs: never handed someone else's invite
  if (!phone && !user.emailVerifiedAt && user.phoneVerifiedAt)
    return { ok: false, error: `${email} is on an account that hasn't confirmed it. Ask them which email to use, or to sign in with it first.` };
  const memberships = await db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, user.id));
  if (memberships.some((m) => m.workspaceId === ctx.workspaceId)) return { ok: false, error: `${email} is already on the team.` };
  // ponytail: one business per person until there's a workspace switcher
  if (memberships.length) return { ok: false, error: `${email} already belongs to another business.` };

  // their notes' folder, team/<slug>/, set once
  const taken = (await db.select({ slug: workspaceMembers.slug }).from(workspaceMembers).where(eq(workspaceMembers.workspaceId, ctx.workspaceId))).flatMap((m) => (m.slug ? [m.slug] : []));
  const slug = freeSlug(name ?? user.name ?? email.split("@")[0]!, taken, "teammate");
  const title = input.title?.trim().slice(0, 80) || null;
  await db.insert(workspaceMembers).values({ workspaceId: ctx.workspaceId, userId: user.id, role, slug, title });
  // an invited person without a name yet gets the one the inviter gave
  if (name && (!user.name || (!user.emailVerifiedAt && !user.phoneVerifiedAt))) await db.update(users).set({ name }).where(eq(users.id, user.id));

  // opens the sign-up chat, which greets them with the business and lets them in with their email or number
  const login = `${process.env.FRONTEND_URL ?? "http://localhost:3000"}/chat?${new URLSearchParams({ invite: inviteToken(user.id, ctx.workspaceId, ctx.userId) })}`;
  const hi = `Hi${name ? ` ${name.split(" ")[0]}` : ""},`;
  const said = `${ctx.userName} added you to ${ctx.workspaceName} on Emplio. Emplio works for the whole team: give it a job and it gets it done.`;
  const emailed = !phone && await sendEmail(email, `${ctx.userName} added you to ${ctx.workspaceName} on Emplio`, [hi, "", said, `Join them on Emplio: ${login}`, "", "The link works for 7 days."].join("\n"), {
    html: `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#262521;max-width:480px">
<p>${esc(hi)}</p><p>${esc(said)}</p>
<p style="margin:24px 0"><a href="${esc(login)}" style="background:#1f6b4e;color:#fff;text-decoration:none;padding:11px 20px;border-radius:10px;font-weight:600;display:inline-block">Join ${esc(ctx.workspaceName)}</a></p>
<p style="color:#77756f;font-size:13px">The link works for 7 days.</p></div>`,
  });

  record({ workspaceId: ctx.workspaceId, userId: ctx.userId, kind: "team", summary: `Added ${name ?? user.name ?? email} <${email}> as ${role}` });
  return { ok: true, member: { id: user.id, name: name ?? user.name, email, role, reportsTo: null, slug, title, joined: !!(user.emailVerifiedAt || user.phoneVerifiedAt) }, emailed };
}

// What to send someone who hasn't joined yet, on WhatsApp or anywhere: for the Team screen's Copy and the agent.
export async function inviteMessage(ctx: Pick<Ctx, "workspaceId" | "workspaceName" | "userId" | "role">, userId: string): Promise<({ ok: true } & InviteMessage) | { ok: false; error: string }> {
  if (!canManage(ctx)) return { ok: false, error: "Only the owner or an admin can invite people." };
  const them = (await listTeam(ctx.workspaceId)).find((m) => m.id === userId);
  if (!them) return { ok: false, error: "Not on the team." };
  if (them.joined) return { ok: false, error: `${them.name ?? them.email} has already joined.` };
  const link = `${process.env.FRONTEND_URL ?? "http://localhost:3000"}/chat?${new URLSearchParams({ invite: inviteToken(userId, ctx.workspaceId, ctx.userId, true) })}`;
  const phone = them.email.startsWith("+") ? them.email : null;
  return {
    ok: true,
    phone,
    text: `Hi${them.name ? ` ${them.name.split(" ")[0]}` : ""}, I've added you to ${ctx.workspaceName} on Emplio, our AI employee.\n\nJoin here: ${link}\n\n${phone ? `Sign in with this number: ${phone}` : "The link works for 7 days."}`,
  };
}

// Change someone's role (or remove them, role null). The owner can't be changed, and nobody changes themselves.
// Shared by the Team screen and `emplio team role|remove`.
export async function changeMember(
  ctx: Pick<Ctx, "workspaceId" | "userId" | "role">,
  userId: string,
  role: "admin" | "member" | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!canManage(ctx)) return { ok: false, error: "Only the owner or an admin can change the team." };
  if (userId === ctx.userId) return { ok: false, error: "You can't change your own role or remove yourself." };
  const where = and(
    eq(workspaceMembers.workspaceId, ctx.workspaceId),
    eq(workspaceMembers.userId, userId),
    ne(workspaceMembers.role, "owner"),
  );
  const [row] = role
    ? await db.update(workspaceMembers).set({ role }).where(where).returning()
    : await db.delete(workspaceMembers).where(where).returning();
  if (!row) return { ok: false, error: "Not on the team (or it's the owner, who can't be changed)." };
  const them = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { name: true, email: true } });
  const person = them ? `${them.name ?? them.email} <${them.email}>` : userId;
  record({ workspaceId: ctx.workspaceId, userId: ctx.userId, kind: "team", summary: role ? `Made ${person} ${role}` : `Removed ${person} from the team` });
  return { ok: true };
}

// Who someone reports to (managerId), or nobody (null). Not the owner, not themselves, and never in a circle.
// Shared by the Team screen and `emplio team manager`.
export async function setManager(
  ctx: Pick<Ctx, "workspaceId" | "userId" | "role">,
  userId: string,
  managerId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!canManage(ctx)) return { ok: false, error: "Only the owner or an admin can change who reports to whom." };
  const team = await listTeam(ctx.workspaceId);
  const them = team.find((m) => m.id === userId);
  if (!them) return { ok: false, error: "Not on the team." };
  if (them.role === "owner") return { ok: false, error: "The owner doesn't report to anyone." };
  if (managerId === userId) return { ok: false, error: "Nobody reports to themselves." };
  const manager = managerId ? team.find((m) => m.id === managerId) : null;
  if (managerId && !manager) return { ok: false, error: "The manager isn't on the team." };
  // walk up from the new manager: reaching this person would make a circle
  for (let at = manager; at; at = team.find((m) => m.id === at!.reportsTo)) {
    if (at.id === userId) return { ok: false, error: `${manager!.name ?? manager!.email} already reports to ${them.name ?? them.email}, directly or through someone.` };
  }
  await db.update(workspaceMembers).set({ reportsTo: managerId }).where(and(eq(workspaceMembers.workspaceId, ctx.workspaceId), eq(workspaceMembers.userId, userId)));
  const label = (m: TeamMember) => `${m.name ?? m.email} <${m.email}>`;
  record({ workspaceId: ctx.workspaceId, userId: ctx.userId, kind: "team", summary: manager ? `${label(them)} now reports to ${label(manager)}` : `${label(them)} no longer reports to anyone` });
  return { ok: true };
}

// What someone does here ("Design lead", "Article assistant"): an owner or admin sets anyone's, a person their own.
export async function setTitle(ctx: Pick<Ctx, "workspaceId" | "userId" | "role">, userId: string, title: string | null) {
  if (!canManage(ctx) && userId !== ctx.userId) return { ok: false as const, error: "Only the owner or an admin can change someone else's title." };
  const t = title?.trim().slice(0, 80) || null;
  const [row] = await db.update(workspaceMembers).set({ title: t }).where(and(eq(workspaceMembers.workspaceId, ctx.workspaceId), eq(workspaceMembers.userId, userId))).returning();
  if (!row) return { ok: false as const, error: "Not on the team." };
  record({ workspaceId: ctx.workspaceId, userId: ctx.userId, kind: "team", summary: t ? `Set a title: ${t}` : "Cleared a title" });
  return { ok: true as const };
}

export async function teamRoutes(app: FastifyInstance) {
  app.get("/team", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    return listTeam(ctx.workspaceId);
  });

  app.post<{ Body: AddMemberRequest }>(
    "/team",
    {
      schema: {
        body: {
          type: "object",
          properties: {
            email: { type: "string", maxLength: 254 },
            phone: { type: "string", maxLength: 30 },
            name: { type: "string", maxLength: 100 },
            role: { type: "string", enum: ["admin", "member"] },
            title: { type: "string", maxLength: 80 },
          },
        },
      },
    },
    async (req, reply) => {
      const ctx = await context(req, reply);
      if (!ctx) return;
      const added = await addMember(ctx, req.body);
      if (!added.ok) return reply.code(canManage(ctx) ? 400 : 403).send({ error: added.error });
      return added.member;
    },
  );

  app.get<{ Params: { userId: string } }>("/team/:userId/invite", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    const message = await inviteMessage(ctx, req.params.userId);
    return message.ok ? ({ text: message.text, phone: message.phone } satisfies InviteMessage) : reply.code(400).send({ error: message.error });
  });

  app.patch<{ Params: { userId: string }; Body: UpdateMemberRequest }>(
    "/team/:userId",
    {
      schema: {
        body: {
          type: "object",
          minProperties: 1,
          properties: { role: { type: "string", enum: ["admin", "member"] }, reportsTo: { type: ["string", "null"], format: "uuid" }, title: { type: ["string", "null"], maxLength: 80 } },
        },
      },
    },
    async (req, reply) => {
      const ctx = await context(req, reply);
      if (!ctx) return;
      const changed = req.body.role ? await changeMember(ctx, req.params.userId, req.body.role) : { ok: true as const };
      if (!changed.ok) return reply.code(400).send({ error: changed.error });
      const managed = req.body.reportsTo !== undefined ? await setManager(ctx, req.params.userId, req.body.reportsTo) : changed;
      if (!managed.ok) return reply.code(400).send({ error: managed.error });
      const titled = req.body.title !== undefined ? await setTitle(ctx, req.params.userId, req.body.title) : managed;
      return titled.ok ? titled : reply.code(400).send({ error: titled.error });
    },
  );

  app.delete<{ Params: { userId: string } }>("/team/:userId", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    const changed = await changeMember(ctx, req.params.userId, null);
    return changed.ok ? changed : reply.code(400).send({ error: changed.error });
  });
}
