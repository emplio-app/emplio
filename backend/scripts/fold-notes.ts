// What's written about each client in its notes file, as notes on the client (notes.ts), one line each, where the client's
// page shows them and only its people see them. The files stay as they are. Safe to run again: a line already there isn't
// added twice. Lines over 500 characters and anything that looks like a password are left in the file, and counted.
//   bun scripts/fold-notes.ts            how many, per business (changes nothing)
//   bun scripts/fold-notes.ts --apply    do it
//   --workspace <id>                     one business only
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../src/db";
import { clients, notes, workspaceMembers } from "../src/db/schema";
import { readFile } from "../src/gitea";
import { keepable } from "../src/notes";
import { linesOf } from "../src/notes-file";

const args = process.argv.slice(2);
const only = args.includes("--workspace") ? args[args.indexOf("--workspace") + 1] : null;
if (args.includes("--workspace") && !only) throw new Error("--workspace needs an id");
const rows = await db.select().from(clients).where(only ? eq(clients.workspaceId, only) : undefined);
let failed = 0;
for (const ws of new Set(rows.map((r) => r.workspaceId))) {
  const [owner] = await db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.role, "owner")));
  let [found, added, left] = [0, 0, 0];
  for (const c of rows.filter((r) => r.workspaceId === ws)) {
    try {
      const text = await readFile(ws, c.private ? "restricted" : "company", `clients/${c.slug}/index.md`);
      if (!text) continue;
      const all = linesOf(text);
      const lines = all.filter(keepable);
      found += lines.length;
      left += all.length - lines.length;
      if (!args.includes("--apply") || !lines.length) continue;
      const there = new Set((await db.select({ text: notes.text }).from(notes).where(and(eq(notes.clientId, c.id)))).map((n) => n.text));
      const fresh = [...new Set(lines)].filter((l) => !there.has(l));
      if (fresh.length) await db.insert(notes).values(fresh.map((text) => ({ workspaceId: ws, clientId: c.id, text, byId: owner?.userId ?? null })));
      added += fresh.length;
    } catch (e) {
      failed++;
      console.error(`  ${c.id}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (found || left) console.log(`${ws}: ${found} lines${args.includes("--apply") ? `, ${added} added` : ""}${left ? `, ${left} left in the file` : ""}`);
}
process.exit(failed ? 1 : 0);
