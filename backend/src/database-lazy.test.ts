import { afterAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, workspaces } from "./db/schema";
import { listTables, runSql, schemaOf, searchRows } from "./database";

// against the local database: looking makes no database, the first write does
const [ws] = await db.insert(workspaces).values({ name: `db-lazy-${crypto.randomUUID().slice(0, 8)}` }).returning();
const [user] = await db.insert(users).values({ email: `db-lazy-${ws!.id.slice(0, 8)}@example.com` }).returning();
const who = { workspaceId: ws!.id, userId: user!.id, role: "owner" as const };
const url = async () => (await db.query.workspaces.findFirst({ where: eq(workspaces.id, ws!.id) }))!.dataDb;
afterAll(async () => {
  const made = await url();
  // Windows keeps the open database file locked, so there it is left behind
  if (made?.startsWith("file:")) await rm(made.slice(5), { force: true }).catch((e) => { if (process.platform !== "win32") throw e; });
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
});

test("listing, searching, a schema look or a select never makes a business's database; a write does", async () => {
  expect(await listTables(who)).toEqual([]);
  expect(await searchRows(who, ["x"])).toBe("");
  await schemaOf(who);
  await runSql(who, "select 1 as one");
  expect(await url()).toBeNull();
  await runSql(who, "create table leads (id integer primary key)");
  expect(await url()).not.toBeNull();
  expect((await listTables(who)).map((t) => t.name)).toEqual(["leads"]);
});
