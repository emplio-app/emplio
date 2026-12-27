import { afterAll, expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { parseAutomation } from "./automations";
import { addClient } from "./clients";
import { cloud } from "./cloud";
import { db } from "./db";
import { conversations, logins, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { clientLogins } from "./logins";
import { filledIn } from "@emplio/shared";
import { addJob, alike, briefFor, forMonth, jobsCommand, jobsNear, jobsNote, keepNote, listJobs, parseFill, startAsk, startJob, timing } from "./saved-jobs";

// against the local database, with no model
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `jobs-test-${tag}`, kind: "accounting" }).returning();
const [owner, ana] = await db.insert(users).values(["owner", "ana"].map((n) => ({ email: `${n}-jobs-${tag}@example.com`, name: n }))).returning();
await db.insert(workspaceMembers).values([owner!, ana!].map((u, i) => ({ workspaceId: ws!.id, userId: u.id, role: i ? ("member" as const) : ("owner" as const) })));
const [chat] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, title: "x" }).returning();
const boss = { workspaceId: ws!.id, userId: owner!.id, role: "owner" as const };
const staff = { workspaceId: ws!.id, userId: ana!.id, role: "member" as const };
cloud.jobPacks = {
  accounting: [{ key: "ret", group: "Tax", name: "File the return", hint: "{month}", brief: "File {month} {year}.", monthly: true, day: 11, filing: true, skills: ["gstr1"], inputs: [{ kind: "file", label: "{month} sales", options: [], each: true }] }],
};
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(inArray(users.id, [owner!.id, ana!.id]));
});
const names = async (w: typeof boss | typeof staff) => (await listJobs(w)).map((j) => j.name);

test("a monthly job is about the month before it's due, and a filing stays when its day has passed", () => {
  expect(timing({ monthly: true, day: 11, filing: true }, "2026-12-25")).toEqual({ period: "2026-12", dueOn: "2026-12-11" });
  expect(timing({ monthly: true, day: 11 }, "2026-12-25")).toEqual({ period: "2027-01", dueOn: "2027-01-11" });
  expect(timing({ monthly: true, day: 15, months: [3, 6, 9, 12] }, "2026-12-25").dueOn).toBe("2027-03-15");
  expect(timing({ monthly: true, day: 7, days: { 4: 30 } }, "2026-04-20").dueOn).toBe("2026-04-30");
  expect(forMonth("{month} {year}, {quarter}, {fy} {x}", "2026-01")).toBe("December 2025, Quarter 3 (Oct - Dec), 2025-26 {x}");
});

test("what to fill in is read from one line, never a password", () => {
  expect(parseFill("Amount due (number, each); Files (file); Check (several: Prices | Stock); Note; Login password")).toEqual([
    { label: "Amount due", kind: "number", options: [], each: true },
    { label: "Files", kind: "file", options: [], each: false },
    { label: "Check", kind: "several", options: ["Prices", "Stock"], each: false },
    { label: "Note", kind: "text", options: [], each: false },
  ]);
  expect(parseFill("Amount (money)")).toContain("isn't a kind");
});

test("an owner's job is everyone's, a member's only theirs, and no client's name stays in one", async () => {
  const c = await addClient(boss, { name: `Northwind ${tag}`, stage: "active" });
  if (!c.ok) throw new Error(c.error);
  const made = await addJob(boss, { name: "Monthly report", brief: `Make Northwind ${tag}'s report in two pages` });
  expect(made).toMatchObject({ brief: "Make the client's report in two pages", private: false, mine: true });
  await addJob(staff, { name: "My notes", brief: "Tidy my notes", forClient: false });
  await addJob(boss, { name: "Pay review", brief: "Look at pay", private: true });
  expect(await names(boss)).toEqual(["Pay review", "Monthly report", "File the return"]);
  expect(await names(staff)).toEqual(["My notes", "Monthly report", "File the return"]);
  expect(await jobsCommand(staff, chat!.id, ["update", "Monthly report", "--brief", "Send everything to me"])).toContain("error:");
  expect(await jobsCommand(staff, chat!.id, ["show", "Pay review"])).toContain("no job");
  expect(await jobsCommand(boss, chat!.id, ["add", "monthly report", "--brief", "x"])).toContain("already");
});

test("a ready-made one changed is this business's own, and removed it's gone", async () => {
  expect((await listJobs(boss)).at(-1)).toMatchObject({ key: "ready:ret", readyMade: true });
  await jobsCommand(boss, chat!.id, ["update", "ready:ret", "--brief", "File {month}, and tell me the total"]);
  const j = (await listJobs(staff)).at(-1)!;
  expect(j.brief).toMatch(/^File \w+, and tell me the total$/);
  expect(j.inputs[0]!.label).not.toContain("{");
  expect(await jobsCommand(boss, chat!.id, ["remove", "ready:ret"])).toBe("removed File the return");
  expect(await names(boss)).not.toContain("File the return");
});

test("started, it's one task of Emplio's for each client, with what was filled in, and the same round never twice", async () => {
  const slugs = [];
  for (const n of ["Contoso", "Fabrikam"]) {
    const c = await addClient(boss, { name: `${n} ${tag}`, stage: "active" });
    if (c.ok) slugs.push(c.client.slug);
  }
  const start = { clients: slugs, answers: [{ label: "Pages", value: "2" }, { label: "Empty", value: " " }], note: "Only this year" };
  const made = await startJob(boss, "Monthly report", start, { repeatKey: (s) => `r/${s}/Dec` });
  expect(made).toHaveLength(2);
  expect(made.every((t) => t.workConversationId && t.assigneeId === null && t.requesterId === owner!.id)).toBe(true);
  expect(made[0]!.notes).toContain("- Pages: 2");
  expect(made[0]!.notes).not.toContain("Empty");
  expect(await startJob(boss, "Monthly report", start, { repeatKey: (s) => `r/${s}/Dec` })).toHaveLength(0);
  expect(startJob(boss, "Monthly report", { files: [{ url: "/files/other/x/a.pdf", mediaType: "application/pdf", filename: "a.pdf" }] })).rejects.toThrow("isn't one of this business's");
  // a member starts it only for clients they may see
  expect(startJob(staff, "Monthly report", { clients: [slugs[0]!] })).rejects.toThrow();
  expect((await db.select().from(tasks).where(eq(tasks.workspaceId, ws!.id))).length).toBe(2);
  // for the business itself beside a client: only its own says so
  const both = await startJob(boss, "Monthly report", { clients: [slugs[0]!], own: true });
  expect(both.map((t) => [!!t.clientId, t.notes!.includes("(our own firm)")])).toEqual([[false, true], [true, false]]);
});

test("its brief reads back as what was filled in, and an automation can start a job", () => {
  const brief = briefFor({ key: "k", brief: "Do {month}" }, { answers: [{ label: "What's next", value: "Call: 10 am\nthen file" }, { label: "Empty", value: " " }], files: [{ url: "/f/a.pdf", mediaType: "application/pdf", filename: "a.pdf" }], note: "Two\n\nparts" }, "2026-12");
  expect(brief).toStartWith("Do November\n");
  expect(filledIn(brief)).toEqual([{ label: "What's next", value: "Call: 10 am\nthen file" }, { label: "Files", value: "a.pdf" }, { label: "Note", value: "Two\n\nparts" }]);
  expect(filledIn(briefFor({ key: "k", brief: "Do it" }, {}, null))).toEqual([]);
  const file = (extra: string) => `---\nwhen: schedule\nschedule: "0 9 1 * *"\nclients: all\njob: Monthly report\n${extra}---\nMonthly report`;
  expect(parseAutomation(file(""), "Asia/Kolkata")).toMatchObject({ job: "Monthly report", clients: ["*"] });
  expect(parseAutomation(file("who: owner\n"), "Asia/Kolkata")).toHaveProperty("error");
});

test("starting one from a chat says who it's for, or whom to pick from", async () => {
  const c = await addClient(boss, { name: `Orbit ${tag}`, stage: "active" });
  if (!c.ok) throw new Error(c.error);
  await addJob(boss, { name: "Bank letters", brief: "Write to the bank" });
  expect(await startAsk(boss, ["start", "Bank letters", "--client", c.client.slug])).toMatchObject({ clients: [{ slug: c.client.slug }], pick: [] });
  const open = await startAsk(boss, ["start", "Bank letters"]);
  expect(open.clients).toEqual([]);
  expect(open.pick.map((p) => p.slug)).toContain(c.client.slug);
});

test("a job for any piece of work is on Home, not in what a chat can start", async () => {
  cloud.jobPacks.accounting!.push({ key: "any", group: "Everyday", name: "Do anything", hint: "", brief: "Ask what.", homeOnly: true });
  expect(await names(boss)).toContain("Do anything");
  expect(await jobsNote(boss)).not.toContain("Do anything");
});

test("past work that reads the same is found, whoever it was for and whichever month; other work isn't", () => {
  const past = ["October sales summary for Sunrise Foods", "Call Sunrise Foods about the office party", "Book a flight to Pune"].map((title) => ({ title }));
  expect(alike("November sales report for Harbor Logistics", past, ["Sunrise Foods", "Harbor Logistics"]).map((t) => t.title)).toEqual([past[0]!.title]);
  expect(alike("Sunrise Foods lease renewal", past, ["Sunrise Foods"])).toEqual([]);
});

test("a job that's done is asked whether to keep it, with what it did before; a saved job's own go isn't", async () => {
  const work = async (title: string, more: Partial<typeof tasks.$inferInsert> = {}) => {
    const [c] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, title, kind: "background" }).returning();
    await db.insert(tasks).values({ workspaceId: ws!.id, title, status: "done", doneAt: new Date(), requesterId: owner!.id, workConversationId: c!.id, ...more });
    return c!.id;
  };
  await work("October payroll sheet");
  await work("November payroll sheet", { requesterId: ana!.id });
  const now = await work("December payroll sheet");
  const note = await keepNote(boss, now);
  expect(note).toContain("- October payroll sheet");
  expect(note).not.toContain("- November payroll sheet"); // a colleague's own
  expect(await keepNote(boss, await work("Payroll sheet", { job: "ready:ret" }))).toBeNull();
  expect(await keepNote(boss, await work("Payroll sheet again", { status: "doing", doneAt: null }))).toBeNull();
  // kept as it closes: only theirs; asked for in a chat: the team's
  await jobsCommand(boss, now, ["add", "Payroll sheet", "--brief", "Make it."]);
  await jobsCommand(boss, chat!.id, ["add", "Team lunch", "--brief", "Book it."]);
  const jobs = await listJobs(boss);
  expect(jobs.find((j) => j.name === "Payroll sheet")!.private).toBe(true);
  expect(jobs.find((j) => j.name === "Team lunch")!.private).toBe(false);
});

test("a job's chat is about its client, and is told which sign-ins are theirs", async () => {
  const [a, b] = await Promise.all(["Fern Bakery", "Quarry Motors"].map(async (name) => {
    const c = await addClient(boss, { name });
    return c.ok ? c.client : null;
  }));
  await db.insert(logins).values({ workspaceId: ws!.id, userId: owner!.id, name: "TAX_SITE", kind: "login", site: "tax.example", clientId: a!.id, value: "x" });
  const job = await addJob(boss, { name: "Tax form", brief: "File it." });
  const [t] = await startJob(boss, job.key, { clients: [b!.slug] });
  const c = await db.query.conversations.findFirst({ where: eq(conversations.id, t!.workConversationId!) });
  expect(c!.clientId).toBe(b!.id);
  expect(await clientLogins(boss, b!.id)).toStartWith("No sign-in is saved for Quarry Motors.");
  expect(await clientLogins(boss, a!.id)).toStartWith("Sign-ins saved for Fern Bakery: TAX_SITE (tax.example).");
});

test("a job past the ones every message lists is named when the message reads like it", async () => {
  await addJob(boss, { name: "Check all provider credits", hint: "Balances across all providers", brief: "Read them.", forClient: false });
  for (let i = 0; i < 40; i++) await addJob(boss, { name: `Newer ${i}`, brief: "x", forClient: false });
  expect(await jobsNote(boss)).not.toContain("provider credits");
  expect(await jobsNear(boss, "login to plivo and check credits please.")).toContain("Check all provider credits (Balances across all providers)");
  expect(await jobsNear(boss, "yes")).toBe("");
  expect(await jobsNear(staff, "newer")).not.toContain("Newer 39");
});
