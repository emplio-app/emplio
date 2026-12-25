import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { fromLines, fromSheets, phoneIn, really } from "./client-read";
import { addClient, addClients, listClients } from "./clients";
import { listContacts } from "./contacts";
import { db } from "./db";
import { users, workspaces } from "./db/schema";

const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `client-read-test-${tag}` }).returning();
const [user] = await db.insert(users).values({ email: `client-read-test-${tag}@example.com` }).returning();
const who = { workspaceId: ws!.id, userId: user!.id, role: "owner" as const };
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
});

test("a list, a line each: names, numbers and emails apart, once each", () => {
  expect(fromLines("1. Harbor Hardware 98765 43210\n- Metro Tiles, hi@Metro.com\n\nmetro tiles\n---")).toEqual([
    { name: "Harbor Hardware", contact: null, phone: "98765 43210", email: null, details: {} },
    { name: "Metro Tiles", contact: null, phone: null, email: "hi@metro.com", details: {} },
  ]);
  expect(phoneIn("n/a")).toBeNull();
  expect(phoneIn("12345 / +44 20 7946 0958")).toBe("+44 20 7946 0958");
});

test("one column of names needs no model; what they didn't write is dropped", async () => {
  expect((await fromSheets([[["Harbor"], [""], ["Metro"]]], who)).map((c) => c.name)).toEqual(["Harbor", "Metro"]);
  expect(really("Harbor and Metro, call Ann on 98765 43210", [{ name: "Harbor", contact: "Ann", phone: "9876543210" }, { name: "Metro", phone: "1111111111", contact: "Bob" }, { name: "Acme" }])).toEqual([
    { name: "Harbor", contact: "Ann", phone: "9876543210", email: null, details: {} },
    { name: "Metro", contact: null, phone: null, email: null, details: {} },
  ]);
});

test("several added at once, with who's there; one already there only gains what it's missing", async () => {
  await addClient(who, { name: "Harbor", stage: "prospect", details: { City: "Leeds" } });
  const row = (name: string, more = {}) => ({ name, contact: null, phone: null, email: null, details: {}, ...more });
  const list = [row("harbor", { contact: "Ann Lee", phone: "98765 43210", details: { City: "York", "VAT number": "GB1" } }), row("Metro", { phone: "9876543210", details: { Status: "late" } }), row("Metro Tiles")];
  expect(await addClients(who, list)).toEqual({ added: 2, problems: [] });
  const all = await listClients(who);
  expect(all.map((c) => c.name).sort()).toEqual(["Harbor", "Metro", "Metro Tiles"]);
  expect(Object.fromEntries(all.find((c) => c.name === "Harbor")!.details.map((d) => [d.name, d.value]))).toEqual({ City: "Leeds", "VAT number": "GB1" });
  // the same number is the same person, at both
  const people = await listContacts(who);
  expect(people.map((p) => [p.name, p.clients.map((c) => c.name).sort()])).toEqual([["Ann Lee", ["Harbor", "Metro"]]]);
  // again: nothing twice
  expect(await addClients(who, list)).toEqual({ added: 0, problems: [] });
  expect((await listContacts(who)).length).toBe(1);
});
