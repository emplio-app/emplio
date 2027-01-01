// The facts on a client or contact, by name: a client's Tax number, a contact's Birthday. A name is kept once for the
// business (client_fields), so "Tax number" means the same on every client; the values are in the record's own details,
// by its key, as text. Anyone fills them in where they can change the record. Some from before have a type.
import { and, asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { type ClientDetail, type ClientField, type FieldKind, type RecordChange } from "@emplio/shared";
import { context } from "./auth";
import { db } from "./db";
import { clientFields, clients, contacts, projects, services } from "./db/schema";
import { clean, count, diff, isAdmin, logChange, parseArgs, type Tx, type Who } from "./records";

const MAX = 200;

// "Contact email" → contact-email: a field's key, and how a process input of the same name finds it (processes.ts)
export const detailKey = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export async function listFields(workspaceId: string, kind: FieldKind = "client"): Promise<ClientField[]> {
  const rows = await db
    .select()
    .from(clientFields)
    .where(and(eq(clientFields.workspaceId, workspaceId), eq(clientFields.kind, kind)))
    .orderBy(asc(clientFields.position), asc(clientFields.name));
  return rows.map(({ id, key, name, type, options, position }) => ({ id, key, name, type, options, position }));
}

// A value as the field keeps it, or what's wrong with it
export function fieldValue(f: Pick<ClientField, "name" | "type" | "options">, raw: string): string | { error: string } {
  const v = clean(raw);
  if (v.length > 500) return { error: `${f.name} is at most 500 characters` };
  if (f.type === "number") {
    const n = v.replace(/,/g, "");
    return /^-?\d+(\.\d+)?$/.test(n) ? n : { error: `${f.name} is a number; "${raw}" isn't one` };
  }
  if (f.type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : { error: `${f.name} is a date: YYYY-MM-DD` };
  if (f.type === "choice") return f.options.find((o) => o.toLowerCase() === v.toLowerCase()) ?? { error: `${f.name} is one of ${f.options.join(", ")}` };
  return v;
}

// Why a name can't be one of these facts, if it can't
export function notFact(raw: string, kind: FieldKind): string | null {
  const key = detailKey(raw);
  if (!key) return `"${raw}" isn't a fact's name`;
  // the record's own facts have their own options (--amount, --email, --lead): never a field of the same name
  const own = /^(name|amount|price|fee|period|email|e-mail|phone|mobile|title|role|org|lead|status|stage|handler|handlers|client|service|project|start|due|date|private|people|note)$/.exec(key);
  if (own) return `"${clean(raw)}" isn't a fact: use --${own[1] === "price" || own[1] === "fee" ? "amount" : own[1] === "e-mail" ? "email" : own[1] === "mobile" ? "phone" : own[1] === "handlers" ? "handler" : own[1]} (emplio ${kind}s help)`;
  // words aren't a field: what was said, decided or noted goes in the notes file
  if (/^(notes?|comments?|remarks?|summary|history|updates?|log|status-notes?|description|meeting-notes?)$/.test(key))
    return `"${clean(raw)}" isn't a fact: notes are words, in the ${kind}'s notes file (its show gives the path)`;
  return null;
}

// What belongs to one month or one filing isn't what a client is: kept as a fact, every month would add another to the list.
// Only Emplio is held to it; a person names theirs as they like
const ONE_MONTH = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)[\s,'’-]*(20)?\d\d\b|\backnowledge?ment\b|\b(gstr|itr)\b.*\barn\b/i;
export const ofOneMonth = (raw: string) => (ONE_MONTH.test(raw) ? `"${clean(raw)}" is about one month or one filing, not the client: it stays in this job's result and files, where it's found again. Keep it nowhere else` : null);

// The details after the changes given (by a fact's name or key; "" or null empties one). A name not there yet is added.
export async function nextDetails(tx: Tx, w: Who, kind: FieldKind, fields: ClientField[], old: Record<string, string>, given: Record<string, string | null>) {
  const out = { ...old };
  const added: string[] = [];
  for (const [raw, v] of Object.entries(given)) {
    const key = detailKey(raw);
    if (!key) return { error: `"${raw}" isn't a fact's name` };
    let f = fields.find((x) => x.key === key || detailKey(x.name) === key);
    if (!f) {
      if (!clean(v)) continue;
      const no = notFact(raw, kind) ?? (w.via === "emplio" ? ofOneMonth(raw) : null);
      if (no) return { error: no };
      if (fields.length >= MAX) return { error: `a business has at most ${MAX} kinds of fact about a ${kind}: use one there is` };
      const [row] = await tx
        .insert(clientFields)
        .values({ workspaceId: w.workspaceId, kind, key, name: clean(raw).slice(0, 60), position: fields.length })
        // several records added at once, each with the same new fact: the first one's is everyone's
        .onConflictDoUpdate({ target: [clientFields.workspaceId, clientFields.kind, clientFields.key], set: { key } })
        .returning();
      f = row!;
      fields.push(f);
      added.push(f.name);
    }
    if (!clean(v)) delete out[f.key];
    else if (f.type === "text" && clean(v).length > 200) return { error: `${f.name} holds a short fact; longer words go in the ${kind}'s notes file` };
    else {
      const value = fieldValue(f, v!);
      if (typeof value === "object") return value;
      out[f.key] = value;
    }
  }
  return { details: out, added };
}

// The filled-in ones, in the fields' order
export const detailsOf = (fields: ClientField[], values: Record<string, string>): ClientDetail[] =>
  fields.flatMap((f) => (values[f.key] ? [{ key: f.key, name: f.name, value: values[f.key]! }] : []));

// Each detail that changed, by the field's name
export function detailChanges(fields: ClientField[], old: Record<string, string> | null, next: Record<string, string>): RecordChange[] {
  const keys = new Set([...Object.keys(old ?? {}), ...Object.keys(next)]);
  return diff(old, Object.fromEntries([...keys].map((k) => [k, next[k] ?? null])), Object.fromEntries(fields.map((f) => [f.key, f.name])));
}

if (import.meta.main) {
  console.assert(detailKey(" Contact email ") === "contact-email");
  console.assert(fieldValue({ name: "Fee", type: "number", options: [] }, "18,000") === "18000");
  console.assert(typeof fieldValue({ name: "Fee", type: "number", options: [] }, "lots") === "object");
  console.assert(fieldValue({ name: "Files", type: "choice", options: ["Monthly", "Quarterly"] }, "monthly") === "Monthly");
  console.assert(typeof fieldValue({ name: "Due", type: "date", options: [] }, "next week") === "object");
  const fs = [{ id: "1", key: "po", name: "PO number", type: "text" as const, options: [], position: 0 }];
  const ch = detailChanges(fs, { po: "1" }, { po: "2" });
  console.assert(ch.length === 1 && ch[0]!.field === "PO number" && ch[0]!.from === "1" && ch[0]!.to === "2", "named change");
  console.assert(detailChanges(fs, { po: "1" }, {})[0]?.to === null, "emptied");
  console.log("ok");
}
