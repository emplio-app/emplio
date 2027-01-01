import { afterAll, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { addClient, clientsCommand, findClient, listClients, updateClient } from "./clients";
import { addContact, listContacts, updateContact } from "./contacts";
import { db } from "./db";
import { clientHandlers, clientFields, clients, contacts, meetings, projects, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { notesAt, sharedWith, targets, writableRegex } from "./private";
import { historyOf, seesPrivate } from "./records";
import { listTasks, updateTask } from "./tasks";

// against the local database: a throwaway business with a client, a contact there, a project and a task for it
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `records-test-${tag}` }).returning();
const [user] = await db.insert(users).values({ email: `records-test-${tag}@example.com` }).returning();
const who = { workspaceId: ws!.id, userId: user!.id, role: "owner" as const };
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
});

// projects and meetings aren't kept any more; the rows and notes from before stay as private as they were
const oldProject = async (clientId: string, name: string, o: { leadId?: string; private?: boolean } = {}) =>
  (await db.insert(projects).values({ workspaceId: ws!.id, clientId, name, slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + crypto.randomUUID().slice(0, 4), ...o }).returning())[0]!;

async function fill() {
  // a prospect: no new-client automations run
  const c = await addClient(who, { name: `Northwind ${tag}`, stage: "prospect" });
  if (!c.ok) throw new Error(c.error);
  const p = await addContact(who, { name: "Sarah Lee", email: `sarah-${tag}@example.com`, clients: [{ client: c.client.slug, role: "Finance" }] });
  if (!p.ok) throw new Error(p.error);
  const j = await oldProject(c.client.id, "Website rebuild");
  await db.insert(tasks).values({ workspaceId: ws!.id, title: "Draft the sitemap", clientId: c.client.id, projectId: j.id });
  return c.client;
}

test("a client that still has work can't be deleted underneath it", async () => {
  const c = await fill();
  await expect(db.delete(clients).where(eq(clients.id, c.id)).execute()).rejects.toThrow();
});

test("clients added at once with the same new fact all get in", async () => {
  const all = await Promise.all(["Alpha", "Beta", "Gamma"].map((n) => addClient(who, { name: `${n} ${tag}`, stage: "prospect", details: { "Return due": "29 Nov" } })));
  expect(all.map((r) => r.ok)).toEqual([true, true, true]);
});

test("Emplio keeps what a client is as a fact, never what one month's filing was; a person names theirs as they like", async () => {
  const c = await addClient(who, { name: `Delta ${tag}`, stage: "prospect" });
  if (!c.ok) throw new Error(c.error);
  const run = (...args: string[]) => clientsCommand(who, null as never, args);
  for (const f of ["GSTR-1 Dec 2026 ARN", "December 2026 sales", "GSTR-3B ARN", "Acknowledgement number"]) expect(await run("update", c.client.slug, `${f}=x1`)).toContain("one month or one filing");
  for (const f of ["GST number", "Return due", "Market 2026", "Fee 2026-27", "May contact owner"]) expect([f, await run("update", c.client.slug, `${f}=x1`)]).toEqual([f, expect.not.stringContaining("error")]);
  expect(await updateClient(who, c.client.slug, { details: { "Dec 2026 fee": "500" } })).toMatchObject({ ok: true });
});

test("the business itself keeps its own facts, and adding it as a client only warns", async () => {
  const run = (...args: string[]) => clientsCommand(who, null as never, args);
  const name = `records-test-${tag}`;
  expect(await run("add", name)).toContain("is this business itself");
  expect(await run("update", "own", "GST number=27AAKCK7965P1ZF")).toContain("GST number: 27AAKCK7965P1ZF");
  // found by its name too, and not in the list of clients
  expect(await run("show", name)).toContain("27AAKCK7965P1ZF");
  expect((await listClients(ws!.id)).some((c) => c.name === name)).toBe(false);
  expect(await run("update", "own", "GST number=")).toContain("no facts yet");
  // a prospect: no new-client automations run
  expect(await run("add", name, "--stage", "prospect", "--force")).toStartWith("added");
});

test("a whole business with clients, contacts, projects and tasks deletes in one go", async () => {
  const [other] = await db.insert(workspaces).values({ name: `records-test-gone-${tag}` }).returning();
  const c = await addClient({ ...who, workspaceId: other!.id }, { name: "Globex", stage: "prospect" });
  if (!c.ok) throw new Error(c.error);
  const [p] = await db.insert(projects).values({ workspaceId: other!.id, clientId: c.client.id, name: "Audit", slug: "audit" }).returning();
  await addContact({ ...who, workspaceId: other!.id }, { name: "Ivy Chen", clients: [{ client: c.client.slug }] });
  await db.insert(tasks).values({ workspaceId: other!.id, title: "Send the letter", clientId: c.client.id, projectId: p!.id });
  await db.delete(workspaces).where(eq(workspaces.id, other!.id));
  expect(await db.select().from(clients).where(eq(clients.workspaceId, other!.id))).toEqual([]);
});

test("a contact's facts: named in history, one from before keeps its type, anyone who can change them adds one", async () => {
  await db.insert(clientFields).values({ workspaceId: ws!.id, kind: "contact", key: "birthday", name: "Birthday", type: "date", position: 0 });
  const c = await addContact(who, { name: `Ivy Chen ${tag}`, details: { Birthday: "1984-03-02" } });
  if (!c.ok) throw new Error(c.error);
  expect(c.contact.details).toEqual([{ key: "birthday", name: "Birthday", value: "1984-03-02" }]);
  const bad = await updateContact(who, c.contact.slug, { details: { Birthday: "soon" } }, true);
  expect(bad.ok).toBe(false);
  const u = await updateContact(who, c.contact.slug, { details: { Birthday: "1984-03-03" } }, true);
  if (!u.ok) throw new Error(u.error);
  const [last] = await historyOf(ws!.id, { kind: "contact", id: c.contact.id });
  expect(last!.changes).toEqual([{ field: "Birthday", from: "1984-03-02", to: "1984-03-03" }]);
  const more = await updateContact({ ...who, role: "member" }, c.contact.slug, { details: { Birthday: "", "Best time": "mornings" } }, true);
  expect(more.ok && more.contact.details).toEqual([{ key: "best-time", name: "Best time", value: "mornings" }]);
});

test("a private client and its only contacts are left out for staff", async () => {
  const staff = { ...who, role: "member" as const };
  const c = await addClient(who, { name: `Initech ${tag}`, stage: "prospect", private: false });
  const open = await addClient(who, { name: `Hooli ${tag}`, stage: "prospect", private: false });
  if (!c.ok || !open.ok) throw new Error("clients");
  const only = await addContact(who, { name: `Bill Lumbergh ${tag}`, clients: [{ client: c.client.slug }] });
  const both = await addContact(who, { name: `Peter Gibbons ${tag}`, clients: [{ client: c.client.slug }, { client: open.client.slug }] });
  if (!only.ok || !both.ok) throw new Error("contacts");
  // what switching the client takes with it: its project and the contact at no other client (not the one at Hooli too)
  await oldProject(c.client.id, "Audit");
  const moving = await targets(ws!.id, "client", c.client.id, true);
  expect(moving.map((t) => t.kind + ":" + t.name).sort()).toEqual([`client:Initech ${tag}`, `contact:Bill Lumbergh ${tag}`, "project:Audit"]);
  // as setPrivate leaves them (its notes move needs git, not here)
  await db.update(clients).set({ private: true }).where(eq(clients.id, c.client.id));
  await db.update(contacts).set({ private: true }).where(eq(contacts.id, only.contact.id));
  expect((await listClients(staff)).some((x) => x.id === c.client.id)).toBe(false);
  expect(typeof (await findClient(staff, c.client.slug, true))).toBe("string");
  expect((await listClients(who)).some((x) => x.id === c.client.id)).toBe(true);
  const seen = await listContacts(staff);
  expect(seen.some((x) => x.id === only.contact.id)).toBe(false);
  expect(seen.find((x) => x.id === both.contact.id)!.clients.map((k) => k.id)).toEqual([open.client.id]);
  // a manager sees a report's tasks, but not one for a private client; the report sees their own
  const [report] = await db.insert(users).values({ email: `report-${tag}@example.com` }).returning();
  await db.insert(workspaceMembers).values([
    { workspaceId: ws!.id, userId: user!.id, role: "member" },
    { workspaceId: ws!.id, userId: report!.id, role: "member", reportsTo: user!.id },
  ]);
  await db.insert(tasks).values([
    { workspaceId: ws!.id, title: "Secret", assigneeId: report!.id, clientId: c.client.id },
    { workspaceId: ws!.id, title: "Open", assigneeId: report!.id, clientId: open.client.id },
  ]);
  expect((await listTasks(staff)).map((t) => t.title).sort()).toEqual(["Open"]);
  expect((await listTasks({ ...staff, userId: report!.id })).map((t) => t.title).sort()).toEqual(["Open", "Secret"]);
  await db.delete(users).where(eq(users.id, report!.id));
});

test("sharing a client again shares only what went private with it", async () => {
  expect(seesPrivate({ workspaceId: ws!.id })).toBe(false);
  const c = await addClient(who, { name: `Globex ${tag}`, stage: "prospect", private: false });
  if (!c.ok) throw new Error(c.error);
  await oldProject(c.client.id, "Merger", { private: true });
  await oldProject(c.client.id, "Audit");
  // notes moving needs git: only which rows each switch takes
  expect((await targets(ws!.id, "client", c.client.id, true)).map((t) => t.name).sort()).toEqual(["Audit", `Globex ${tag}`]);
  await db.update(clients).set({ private: true }).where(eq(clients.id, c.client.id));
  // the one private on its own stays private
  expect((await targets(ws!.id, "client", c.client.id, false)).map((t) => t.name).sort()).toEqual(["Audit", `Globex ${tag}`]);
});

test("a new client is seen by the people on it and the owner; whoever on the team adds one is on it", async () => {
  const [ana] = await db.insert(users).values({ email: `ana-${tag}@example.com`, name: `Ana ${tag}` }).returning();
  const [tom] = await db.insert(users).values({ email: `tom-${tag}@example.com`, name: `Tom ${tag}` }).returning();
  await db.insert(workspaceMembers).values([ana!, tom!].map((u) => ({ workspaceId: ws!.id, userId: u.id, role: "member" as const })));
  const as = (u: { id: string }) => ({ workspaceId: ws!.id, userId: u.id, role: "member" as const });
  const given = await addClient(who, { name: `Umbrella ${tag}`, stage: "prospect", handlers: [ana!.email!] });
  const own = await addClient(as(tom!), { name: `Wonka ${tag}`, stage: "prospect" });
  const nobody = await addClient(who, { name: `Tyrell ${tag}`, stage: "prospect" });
  if (!given.ok || !own.ok || !nobody.ok) throw new Error("clients");
  const names = async (v: Parameters<typeof listClients>[0]) => (await listClients(v)).map((c) => c.id).filter((id) => [given, own, nobody].some((r) => r.client.id === id)).sort();
  expect(await names(as(ana!))).toEqual([given.client.id]);
  expect(await names(as(tom!))).toEqual([own.client.id]);
  expect((await names(who)).length).toBe(3);
  // only the owner or an admin shares one with the whole team
  expect((await addClient(as(tom!), { name: `Cyberdyne ${tag}`, stage: "prospect", private: false })).ok).toBe(false);
  await db.delete(users).where(inArray(users.id, [ana!.id, tom!.id]));
});

test("a team member who handles a private client sees it, its contacts and tasks; others don't", async () => {
  const [mate] = await db.insert(users).values({ email: `handler-${tag}@example.com` }).returning();
  await db.insert(workspaceMembers).values({ workspaceId: ws!.id, userId: mate!.id, role: "member" });
  const handler = { workspaceId: ws!.id, userId: mate!.id, role: "member" as const };
  const other = { ...who, role: "member" as const };
  const c = await addClient(who, { name: `Soylent ${tag}`, stage: "prospect" });
  if (!c.ok) throw new Error("client");
  await db.insert(clientHandlers).values({ clientId: c.client.id, userId: mate!.id });
  const k = await addContact(who, { name: `Thorn ${tag}`, clients: [{ client: c.client.slug }] });
  if (!k.ok) throw new Error("records");
  await db.insert(tasks).values({ workspaceId: ws!.id, title: "Taste", assigneeId: user!.id, requesterId: user!.id, clientId: c.client.id });
  await db.update(clients).set({ private: true }).where(eq(clients.id, c.client.id));
  for (const [v, sees] of [[handler, true], [other, false]] as const) {
    expect((await listClients(v)).some((x) => x.id === c.client.id)).toBe(sees);
    expect((await listContacts(v)).some((x) => x.id === k.contact.id)).toBe(sees);
  }
  // their Emplio has them in its shared/ folder, not the owners' folder it doesn't have
  expect(notesAt(handler, "client", { slug: "soylent", private: true })).toBe("/work/shared/clients/soylent/index.md");
  expect(notesAt(who, "client", { slug: "soylent", private: true })).toBe("/work/restricted/clients/soylent/index.md");
  await db.delete(users).where(eq(users.id, mate!.id));
});

test("who gets which private files: handlers their client's, a project's lead just that project, meetings by their records", async () => {
  const [sarah] = await db.insert(users).values({ email: `sarah-${tag}@example.com`, name: `Sarah ${tag}` }).returning();
  const [raj] = await db.insert(users).values({ email: `raj-${tag}@example.com`, name: `Raj ${tag}` }).returning();
  await db.insert(workspaceMembers).values([sarah!, raj!].map((u) => ({ workspaceId: ws!.id, userId: u.id, role: "member" as const })));
  const asSarah = { workspaceId: ws!.id, userId: sarah!.id, role: "member" as const };
  const asRaj = { workspaceId: ws!.id, userId: raj!.id, role: "member" as const };
  const c = await addClient(who, { name: `Hooli ${tag}`, stage: "prospect", force: true });
  if (!c.ok) throw new Error(c.error);
  await db.insert(clientHandlers).values({ clientId: c.client.id, userId: sarah!.id });
  const led = await oldProject(c.client.id, `Tps ${tag}`, { leadId: raj!.id });
  const other = await oldProject(c.client.id, `Printer ${tag}`);
  await db.update(clients).set({ private: true }).where(eq(clients.id, c.client.id));
  // Raj led one project: its notes stay his, not the client's or its other project's
  expect((await listClients(asRaj)).some((x) => x.id === c.client.id)).toBe(false);
  const sarahs = await sharedWith(ws!.id, sarah!.id);
  expect(sarahs.folders.sort()).toEqual([`clients/${c.client.slug}`, `projects/${led.slug}`, `projects/${other.slug}`].sort());
  const rajs = await sharedWith(ws!.id, raj!.id);
  expect(rajs.folders).toEqual([`projects/${led.slug}`]);
  expect(rajs.test(`projects/${led.slug}/index.md`)).toBe(true);
  expect(rajs.test(`clients/${c.client.slug}/index.md`)).toBe(false);
  // a private task: who asked and who does it; not another team member, even one handling a shared client
  const [t] = await db.insert(tasks).values({ workspaceId: ws!.id, title: "Salary letter", assigneeId: sarah!.id, requesterId: user!.id, private: true }).returning();
  expect((await listTasks(asSarah)).some((x) => x.id === t!.id)).toBe(true);
  expect((await listTasks(asRaj)).some((x) => x.id === t!.id)).toBe(false);
  expect((await listTasks(who)).some((x) => x.id === t!.id && x.private)).toBe(true);
  // only who asked (or an admin) can unset it
  expect((await updateTask(asSarah, t!.id, { private: false })).ok).toBe(false);
  // meetings: a private client's goes to its handlers and the teammates in it; one private on its own, only to those in it
  const met = async (title: string, teamIds: string[], o: Partial<typeof meetings.$inferInsert> = {}) =>
    (await db.insert(meetings).values({ workspaceId: ws!.id, title, slug: `${title.toLowerCase().replace(/ /g, "-")}-${tag}`, on: "2026-11-20", teamIds, ...o }).returning())[0]!;
  const about = await met("Pricing call", [raj!.id], { clientId: c.client.id });
  const own = await met("Salary talk", [sarah!.id], { private: true });
  const open = await met("Team lunch", [raj!.id]);
  const file = (m: { slug: string }) => `meetings/${m.slug}.md`;
  const [s2, r2] = [await sharedWith(ws!.id, sarah!.id), await sharedWith(ws!.id, raj!.id)];
  expect([s2.test(file(about)), s2.test(file(own)), s2.test(file(open))]).toEqual([true, true, false]);
  expect([r2.test(file(about)), r2.test(file(own))]).toEqual([true, false]);
  // what Sarah may change in company/: proposals, her own clients', projects' and meetings' notes
  const may = writableRegex(["northwind"], ["northwind-audit"], ["2026-11-22-team-lunch"]);
  expect(["inbox/x.md", "clients/northwind/index.md", "projects/northwind-audit/a.md", "meetings/2026-11-22-team-lunch.md"].every((p) => may.test(p))).toBe(true);
  expect(["clients/acme/index.md", "clients/northwind-2/index.md", "skillset/x/SKILL.md", "AGENT.md", "meetings/2026-11-22-team-lunchx.md", "meetings/other.md"].some((p) => may.test(p))).toBe(false);
  await db.delete(meetings).where(inArray(meetings.id, [about.id, own.id, open.id]));
  await db.delete(tasks).where(eq(tasks.id, t!.id));
  await db.delete(users).where(eq(users.id, sarah!.id));
  await db.delete(users).where(eq(users.id, raj!.id));
});
