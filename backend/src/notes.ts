// What Emplio remembers, one line each: about a client (whoever may see that client), the whole team's, or one person's
// own (Me). Saved straight away where it belongs, with Undo in the chat. The server decides what may leave Me, not the
// AI: only what the person themselves typed in this chat goes to a client or the team, never what was read in an
// email or a file, and never from a run nobody watches. Anything else stays theirs.
import { generateText } from "ai";
import { and, asc, desc, eq, gte, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { BRIEF_PREFIX, REPORT_PREFIX, type Note } from "@emplio/shared";
import { context } from "./auth";
import { findClient, listClients } from "./clients";
import { db } from "./db";
import { clients, conversations, messages, notes } from "./db/schema";
import { model, NAMING_MODEL } from "./models";
import { isAdmin, parseArgs, visibleClient, type Who } from "./records";

const MAX = 500;
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim();
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
// ponytail: says "password is x" in English only; a list of secret shapes if others turn up
const SECRET = /\b(password|passcode|passwd|pwd|otp|cvv|pin|api key|secret key)\b\s*(is|:|=|-)\s*\S+/i;

// Is a note the person's own words? `from` is copied from something they typed, and every number in the note is one they
// typed too, so an amount from an email can't ride along on words of theirs.
export function theirs(said: string[], from: string, note: string) {
  const all = said.map(plain);
  const f = plain(from);
  if (!f || !all.some((s) => s === f || (f.length >= 8 && s.includes(f)))) return false;
  const digits = said.join(" ").replace(/(?<=\d),(?=\d)/g, "");
  const typed = new Set(digits.match(/\d+/g) ?? []);
  return (note.replace(/(?<=\d),(?=\d)/g, "").match(/\d+/g) ?? []).every((n) => typed.has(n));
}

// What the person typed in this chat: not a brief's or report's instructions, nor what's in the files they attached
async function saidIn(conversationId: string, userId: string) {
  const rows = await db
    .select({ parts: messages.parts })
    .from(messages)
    .innerJoin(conversations, eq(conversations.id, messages.conversationId))
    .where(and(eq(messages.conversationId, conversationId), eq(messages.role, "user"), eq(conversations.userId, userId)))
    .orderBy(desc(messages.createdAt))
    .limit(200);
  return rows
    .flatMap((r) => (r.parts as { type: string; text?: string }[]).flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])))
    .filter((t) => !t.startsWith(BRIEF_PREFIX) && !t.startsWith(REPORT_PREFIX));
}

// the number a filed GST return gets: it's in the job's result and on the receipt
const FILED = /\bAA\d{12,13}[A-Z0-9]\b/;
// one line, and no password in it
export const keepable = (text: string) => text.length <= MAX && !SECRET.test(text);

type Saved = { ok: true; note: Note; why?: string } | { ok: false; error: string };
// `watched`: the person is in this chat now (sandbox.ts Session)
// `typed`: they wrote the note itself into a box of the app, so it goes where it's put
export async function saveNote(w: Who, i: { text: string; client?: string; company?: boolean; from?: string; watched?: boolean; typed?: boolean }): Promise<Saved> {
  const text = tidy(i.text);
  if (!text) return { ok: false, error: "a note needs words" };
  if (text.length > MAX) return { ok: false, error: `a note is one line, up to ${MAX} characters; longer belongs in a document` };
  if (SECRET.test(text)) return { ok: false, error: "never keep a password or code in a note; sign-ins are kept with emplio logins" };
  let client: { id: string; name: string } | null = null;
  if (i.client) {
    const c = await findClient(w, i.client);
    if (typeof c === "string") return { ok: false, error: c };
    client = c;
  }
  if (i.company && !client && !isAdmin(w)) return { ok: false, error: "the team's notes are the owner's and admins' to add to; put it in company/inbox/ as a proposal" };
  const wide = !!client || !!i.company;
  const may = wide && (!!i.typed || (!!i.watched && !!w.conversationId && theirs(await saidIn(w.conversationId, w.userId), i.from ?? "", text)));
  // a job's own note of it would go to Me, one for every client every month
  if (!i.typed && !may && (wide || !i.watched) && FILED.test(text)) return { ok: false, error: "a filing's number isn't a note: it's in this job's result and on its receipt, where it's found again. Keep it nowhere else" };
  const place = wide && may ? { clientId: client?.id ?? null, userId: null } : { clientId: null, userId: w.userId };
  const why = wide && !may ? "it isn't in what they typed here, so it stays theirs; to share it, ask them to say so" : undefined;
  const show = (n: typeof notes.$inferSelect): Note => ({ id: n.id, text: n.text, place: place.userId ? "Me" : (client?.name ?? "Company"), at: n.createdAt.toISOString() });
  const [same] = await db
    .select()
    .from(notes)
    .where(and(eq(notes.workspaceId, w.workspaceId), place.clientId ? eq(notes.clientId, place.clientId) : isNull(notes.clientId), place.userId ? eq(notes.userId, place.userId) : isNull(notes.userId), eq(notes.text, text), isNull(notes.removedAt)));
  if (same) return { ok: true, note: show(same), why };
  const [row] = await db.insert(notes).values({ workspaceId: w.workspaceId, ...place, text, byId: w.userId, conversationId: w.conversationId ?? null }).returning();
  return { ok: true, note: show(row!), why };
}

// client: that client's (the caller has found it, so they may see it); "company": the team's; "me": their own
export const listNotes = (w: Pick<Who, "workspaceId" | "userId">, of: { clientId: string } | "company" | "me") =>
  db
    .select()
    .from(notes)
    .where(
      and(
        eq(notes.workspaceId, w.workspaceId),
        isNull(notes.removedAt),
        isNull(notes.site),
        of === "me" ? eq(notes.userId, w.userId) : isNull(notes.userId),
        typeof of === "object" ? eq(notes.clientId, of.clientId) : isNull(notes.clientId),
      ),
    )
    .orderBy(asc(notes.createdAt));

// Undo, or taken out later: their own, one they said, or (the owner and admins) any but someone else's own
export async function removeNote(w: Who, id: string): Promise<boolean> {
  // a short id from the list, too
  const rows = await db
    .select({ n: notes })
    .from(notes)
    .leftJoin(clients, eq(clients.id, notes.clientId))
    .where(and(eq(notes.workspaceId, w.workspaceId), isNull(notes.removedAt), visibleOrNone(w)));
  const hit = rows.filter((r) => r.n.id === id || (id.length >= 8 && r.n.id.startsWith(id))).map((r) => r.n);
  const n = hit.length === 1 ? hit[0]! : null;
  if (!n || (n.userId ? n.userId !== w.userId : !isAdmin(w) && n.byId !== w.userId)) return false;
  await db.update(notes).set({ removedAt: new Date() }).where(eq(notes.id, n.id));
  return true;
}
const visibleOrNone = (w: Who) => {
  const seen = visibleClient(w, clients.id, clients.private);
  return seen && sql`(${notes.clientId} is null or ${seen})`;
};

// Where something typed into "Teach it something" belongs. Anything but a plain answer, and anything of a team member's
// that isn't about a client of theirs, stays with them.
async function placeOf(w: Who, text: string): Promise<{ client?: string; company?: boolean }> {
  const theirClients = await listClients(w);
  try {
    const { text: said } = await generateText({
      model: model({ openrouterKey: "" }, NAMING_MODEL, w),
      providerOptions: { openrouter: { reasoning: { effort: "low" } } },
      instructions: [
        "Someone at a business wrote something for their assistant to remember. Say who it's for, in one word.",
        "- a client's name from the list, copied exactly: it's about that client",
        "- company: how the business works, for everyone on the team (hours, prices, rules, how things are done)",
        "- me: their own habits and wishes, anything about a teammate, pay, money owed or health, and whenever you aren't sure",
        "Reply with that only.",
        "",
        "Clients:",
        ...theirClients.slice(0, 500).map((c) => c.name),
      ].join("\n"),
      prompt: text,
      abortSignal: AbortSignal.timeout(15_000),
    });
    const place = said.trim().toLowerCase();
    const client = theirClients.find((c) => c.name.toLowerCase() === place);
    return client ? { client: client.slug } : { company: place === "company" && isAdmin(w) };
  } catch {
    return {};
  }
}

export const NOTES_USAGE = `usage: emplio notes add "<one line>" [--client <name>|--company] --from "<their exact words>"   remember it; neither: only for them
       emplio notes list [--client <name>|--company]
       emplio notes remove <id>`;

export async function notesCommand(w: Who, args: string[], watched: boolean): Promise<string> {
  // --company says where, so what follows it is still the note; and a note may have an = in it
  const company = args.includes("--company");
  const { words: [sub, ...rest], opts, pairs } = parseArgs(args.filter((a) => a !== "--company"));
  const words = rest.join(" ") || pairs.map(([k, v]) => `${k} = ${v}`).join(" ");
  if (sub === "add" && words) {
    const r = await saveNote(w, { text: words, client: opts.client, company, from: opts.from, watched });
    return r.ok ? `saved to ${r.note.place} (${r.note.id.slice(0, 8)})${r.why ? `: ${r.why}` : ""}` : `error: ${r.error}`;
  }
  if (sub === "list") {
    const c = opts.client ? await findClient(w, opts.client) : null;
    if (typeof c === "string") return `error: ${c}`;
    const list = await listNotes(w, c ? { clientId: c.id } : company ? "company" : "me");
    return list.map((n) => `${n.id.slice(0, 8)} ${n.createdAt.toISOString().slice(0, 10)} ${n.text}`).join("\n") || "No notes yet.";
  }
  if (sub === "remove" && words) return (await removeNote(w, words)) ? "removed" : "error: no such note of theirs to remove (emplio notes list)";
  return NOTES_USAGE;
}

export async function noteRoutes(app: FastifyInstance) {
  // the team's and their own ("What Emplio knows"); a client's are on its page
  app.get("/notes", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    const [company, me] = await Promise.all([listNotes(ctx, "company"), listNotes(ctx, "me")]);
    const show = (place: string) => (n: (typeof company)[number]): Note => ({ id: n.id, text: n.text, place, at: n.createdAt.toISOString() });
    return { company: company.map(show("Company")), me: me.map(show("Me")) };
  });
  // typed into the app: about a client from its page, else wherever it belongs
  app.post<{ Body: { text: string; client?: string; company?: boolean } }>(
    "/notes",
    { schema: { body: { type: "object", required: ["text"], additionalProperties: false, properties: { text: { type: "string", minLength: 1, maxLength: 2000 }, client: { type: "string", maxLength: 100 }, company: { type: "boolean" } } } } },
    async (req, reply) => {
      const ctx = await context(req, reply);
      if (!ctx) return;
      const { text, client, company } = req.body;
      // refused before it's sent anywhere
      if (!keepable(tidy(text))) return reply.code(400).send({ error: SECRET.test(text) ? "Passwords aren't kept in notes. Save it under Website sign-ins." : "That's a bit long. One line at a time." });
      const r = await saveNote(ctx, { text, typed: true, ...(client ? { client } : company ? { company } : await placeOf(ctx, tidy(text))) });
      return r.ok ? r.note : reply.code(400).send({ error: r.error });
    },
  );
  // what this chat saved since the person's last message in it, for its "Saved to … · Undo" lines
  app.get<{ Params: { id: string } }>("/conversations/:id/notes", { schema: { params: { type: "object", properties: { id: { type: "string", format: "uuid" } } } } }, async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    const rows = await db
      .select({ n: notes, client: clients.name })
      .from(notes)
      .leftJoin(clients, eq(clients.id, notes.clientId))
      .where(and(eq(notes.workspaceId, ctx.workspaceId), eq(notes.conversationId, req.params.id), eq(notes.byId, ctx.userId), isNull(notes.removedAt), isNull(notes.site), gte(notes.createdAt, sql`(select max(${messages.createdAt}) from ${messages} where ${messages.conversationId} = ${req.params.id} and ${messages.role} = 'user')`)))
      .orderBy(asc(notes.createdAt));
    const { keptFrom } = await import("./saved-jobs");
    return [...rows.map(({ n, client }): Note => ({ id: n.id, text: n.text, place: n.userId ? "Me" : (client ?? "Company"), at: n.createdAt.toISOString() })), ...(await keptFrom(ctx, req.params.id))];
  });
  app.post<{ Params: { id: string } }>("/notes/:id/undo", { schema: { params: { type: "object", properties: { id: { type: "string", format: "uuid" } } } } }, async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    return (await removeNote(ctx, req.params.id)) ? { ok: true } : reply.code(404).send({ error: "Only who said it, or an owner or admin, can take that out." });
  });
}
