import { afterAll, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { addClient } from "./clients";
import { db } from "./db";
import { conversations, messages, users, workspaceMembers, workspaces } from "./db/schema";
import { listNotes, notesCommand, removeNote, saveNote, theirs } from "./notes";
import { linesOf } from "./notes-file";
import { ensureRepo, writeFiles } from "./gitea";
import { pagePeopleOf, setPagePeople, sharedWith } from "./private";

const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `notes-test-${tag}` }).returning();
const [owner, ana, tom] = await db.insert(users).values(["owner", "ana", "tom"].map((n) => ({ email: `${n}-notes-${tag}@example.com`, name: n }))).returning();
await db.insert(workspaceMembers).values([owner!, ana!, tom!].map((u, i) => ({ workspaceId: ws!.id, userId: u.id, role: i ? ("member" as const) : ("owner" as const) })));
const [chat] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, title: "x" }).returning();
const say = (text: string) => db.insert(messages).values({ id: crypto.randomUUID(), conversationId: chat!.id, role: "user", parts: [{ type: "text", text }] });
const who = { workspaceId: ws!.id, userId: owner!.id, role: "owner" as const, conversationId: chat!.id };
const as = (u: { id: string }) => ({ ...who, userId: u.id, role: "member" as const });
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(inArray(users.id, [owner!.id, ana!.id, tom!.id]));
});

test("only their own words, with only numbers they typed, may leave Me", () => {
  const said = ["We bill everyone on the 1st, due in 15 days", "ok", "Northwind pays 1,200 a month"];
  expect(theirs(said, "we bill everyone on the 1st", "We bill on the 1st, due in 15 days")).toBe(true);
  expect(theirs(said, "ok", "They agreed")).toBe(true);
  expect(theirs(said, "Northwind pays 1,200", "Fee is 1200 a month")).toBe(true);
  // an amount read in an email, on the back of words of theirs
  expect(theirs(said, "Northwind pays", "Northwind's order is worth 48,20,000")).toBe(false);
  expect(theirs(said, "from the email", "They bill on the 1st")).toBe(false);
  expect(theirs(said, "", "x")).toBe(false);
});

test("said here goes to the client's people or the team; read elsewhere, or with nobody watching, stays theirs", async () => {
  await say("Northwind prefers email, never calls");
  await say("We bill on the 1st");
  const c = await addClient(who, { name: `Northwind ${tag}`, stage: "prospect", handlers: [ana!.email!] });
  if (!c.ok) throw new Error(c.error);
  const told = await saveNote(who, { text: "Prefers email, never calls", client: c.client.slug, from: "prefers email, never calls", watched: true });
  expect(told.ok && told.note.place).toBe(c.client.name);
  const read = await saveNote(who, { text: "Their order is worth 480000", client: c.client.slug, from: "Northwind prefers email", watched: true });
  expect(read.ok && read.note.place).toBe("Me");
  const alone = await saveNote(who, { text: "We bill on the 1st", company: true, from: "We bill on the 1st", watched: false });
  expect(alone.ok && alone.note.place).toBe("Me");
  const team = await saveNote(who, { text: "We bill on the 1st", company: true, from: "We bill on the 1st", watched: true });
  expect(team.ok && team.note.place).toBe("Company");
  expect((await listNotes(who, { clientId: c.client.id })).map((n) => n.text)).toEqual(["Prefers email, never calls"]);
  expect((await listNotes(as(ana!), "me")).length).toBe(0);
  // Tom isn't on it: not its notes, nor taking them out
  expect(await notesCommand(as(tom!), ["list", "--client", c.client.slug], true)).toStartWith("error:");
  if (!told.ok || !read.ok) throw new Error("notes");
  expect(await removeNote(as(tom!), told.note.id)).toBe(false);
  expect(await removeNote(as(ana!), read.note.id)).toBe(false);
  expect(await removeNote(who, told.note.id)).toBe(true);
  expect((await listNotes(who, { clientId: c.client.id })).length).toBe(0);
});

test("a filed return's number isn't noted by a job; told or typed by them, it is", async () => {
  const c = await addClient(who, { name: `Initech ${tag}`, stage: "prospect" });
  if (!c.ok) throw new Error(c.error);
  const text = "GSTR-1 for December filed, ARN AA2770797835230P";
  const mine = async () => (await listNotes(who, "me")).some((n) => n.text === text);
  for (const client of [c.client.slug, undefined]) expect(await saveNote(who, { text, client, watched: false })).toMatchObject({ ok: false });
  expect(await saveNote(who, { text, client: c.client.slug, watched: true, from: "not theirs" })).toMatchObject({ ok: false });
  expect(await mine()).toBe(false);
  expect(await saveNote(who, { text, client: c.client.slug, typed: true })).toMatchObject({ ok: true, note: { place: c.client.name } });
});

test("typed into the app, it goes where it's put; a team member can't write the team's", async () => {
  const c = await addClient(who, { name: `Globex ${tag}`, stage: "active" });
  if (!c.ok) throw new Error(c.error);
  const bare = { workspaceId: ws!.id, userId: owner!.id, role: "owner" as const };
  const about = await saveNote(bare, { text: "Pays on the 9th", client: c.client.slug, typed: true });
  expect(about.ok && about.note.place).toBe(c.client.name);
  expect((await saveNote(as(tom!), { text: "Office is shut on Mondays", company: true, typed: true })).ok).toBe(false);
  // a private client Tom isn't on
  expect((await saveNote(as(tom!), { text: "Pays late", client: c.client.slug, typed: true })).ok).toBe(false);
});

test("no passwords, and the command keeps an = in the note", async () => {
  expect((await saveNote(who, { text: "Portal password is hunter2" })).ok).toBe(false);
  expect(await notesCommand(who, ["add", "Q1 = April to June"], true)).toStartWith("saved to Me");
  expect(await notesCommand(who, ["list"], true)).toContain("Q1 = April to June");
});

test("a client's old notes file, as lines that stand by themselves", () => {
  const text = "---\nname: Northwind\n---\n# Northwind\nFamily firm, **careful** with money.\n\n## Billing\n- Pays on the 5th\n- [x] Told [[contacts/asha]]\nWe agreed:\n\n| a | b |\n\n## Notes\n1. Never calls\n---\n```\ncode\n```\n";
  expect(linesOf(text)).toEqual(["Family firm, careful with money.", "Billing: Pays on the 5th", "Billing: Told contacts/asha", "Never calls"]);
});

// needs the local git server
test.skipIf(!process.env.GITEA_TOKEN)("a page of the owners' folder is seen by the people put on it, and nobody else", async () => {
  await ensureRepo(ws!.id, "restricted", "test");
  await writeFiles(ws!.id, "restricted", [{ path: "pay/2026.md", content: "x" }, { path: "pay-old/x.md", content: "x" }, { path: "clients/acme/index.md", content: "x" }], "test", { name: "t", email: "t@example.com" });
  expect(await setPagePeople(as(ana!), "pay", [ana!.id])).toHaveProperty("error");
  expect(await setPagePeople(who, "clients/acme", [ana!.id])).toHaveProperty("error");
  expect(await setPagePeople(who, "nothing/there.md", [ana!.id])).toHaveProperty("error");
  expect(await setPagePeople(who, "pay/2026.md", [crypto.randomUUID()])).toHaveProperty("error");
  expect(await setPagePeople(who, "restricted/pay", [ana!.id])).toEqual({ people: [{ id: ana!.id, name: "ana" }] });
  const [hers, his] = await Promise.all([sharedWith(ws!.id, ana!.id), sharedWith(ws!.id, tom!.id)]);
  expect(["pay/2026.md", "pay-old/x.md", "clients/acme/index.md"].map(hers.test)).toEqual([true, false, false]);
  expect(his.test("pay/2026.md")).toBe(false);
  expect(await pagePeopleOf(as(ana!), "pay")).toBeNull();
  await setPagePeople(who, "pay", []);
  expect((await sharedWith(ws!.id, ana!.id)).test("pay/2026.md")).toBe(false);
});
