// Clients are seen by the people on them (clients.ts). Ones from before that were everyone's: those with people on them
// become theirs, their notes moving to restricted/ with them; those with nobody on them stay the whole team's until
// someone is put on. Safe to run again.
//   bun scripts/assigned-clients.ts            how many, per business (changes nothing)
//   bun scripts/assigned-clients.ts --apply    do it
//   --workspace <id>                           one business only
import { and, eq, exists, isNull } from "drizzle-orm";
import { db } from "../src/db";
import { clientHandlers, clients, workspaceMembers } from "../src/db/schema";
import { setPrivate } from "../src/private";

const args = process.argv.slice(2);
const only = args.includes("--workspace") ? args[args.indexOf("--workspace") + 1] : null;
if (args.includes("--workspace") && !only) throw new Error("--workspace needs an id");
const rows = await db
  .select({ id: clients.id, ws: clients.workspaceId })
  .from(clients)
  .where(and(eq(clients.private, false), isNull(clients.archivedAt), only ? eq(clients.workspaceId, only) : undefined, exists(db.select().from(clientHandlers).where(eq(clientHandlers.clientId, clients.id)))));
let failed = 0;
for (const ws of new Set(rows.map((r) => r.ws))) {
  const mine = rows.filter((r) => r.ws === ws);
  console.log(`${ws}: ${mine.length}`);
  if (!args.includes("--apply")) continue;
  const [owner] = await db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.role, "owner")));
  if (!owner) continue;
  for (const c of mine) {
    const e = await setPrivate({ workspaceId: ws, userId: owner.userId, role: "owner", via: "system" }, "client", c.id, true);
    if (e) failed++, console.error(`  ${c.id}: ${e}`);
  }
}
process.exit(failed ? 1 : 0);
