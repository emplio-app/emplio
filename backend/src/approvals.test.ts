import { type Approval, isRisky } from "@emplio/shared";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { alwaysAllowedNamed, approve, decide, moveOn, outcome, TEST_NOT_DONE, waitingIn } from "./approvals";
import { withoutCards } from "./chat";
import { db } from "./db";
import { approvals, conversations, jobs, users, workspaceMembers, workspaces } from "./db/schema";
import type { Session } from "./sandbox";

test("only risky app actions ask: sending, deleting for good, money, sharing, catch-alls; uploads and trash just run", () => {
  for (const a of ["gmail.send_email", "slack.chat_post_message", "googledrive.delete_file", "razorpay.create_refund", "stripe.create_payment_intent", "googledrive.share_file", "googledrive.update_permissions", "linear.graphql_mutation", "sql.execute_sql", "mcp.sendEmail", "gmail.reply_to_thread", "team.invite_user"])
    expect([a, isRisky(a, { readOnly: false })]).toEqual([a, true]);
  for (const a of ["googledrive.upload_file", "googledrive.create_folder", "googledrive.trash_file", "googledrive.upload_update_file", "todoist.create_task", "gmail.create_draft", "gmail.move_to_trash", "notion.update_page", "sheets.append_row", "hubspot.update_contact"])
    expect([a, isRisky(a, { readOnly: false })]).toEqual([a, false]);
  // read-only never asks; the app's own mark wins over the name
  expect(isRisky("gmail.send_email", { readOnly: true })).toBe(false);
  expect(isRisky("apollo.people_enrichment", { readOnly: false, risky: true })).toBe(true);
  expect(isRisky("x.send_test", { readOnly: false, risky: false })).toBe(false);
});

test("an action that can't be looked up is refused, not run without an OK", async () => {
  let carded = false;
  const s = {
    workspaceId: crypto.randomUUID(),
    user: { id: crypto.randomUUID(), name: "Asha" },
    settings: { approvals: "ask" },
    notify: () => (carded = true),
  } as unknown as Session;
  expect(await approve(s, "no_such_app.send_email", {})).toContain("wasn't run");
  expect(carded).toBe(false);
});

test("an ask is kept on the server from the moment it's shown to how the action went, also for a job's card", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com` }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    const [main, jobChat] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(conversations).values([{ id: main, ...who, title: "main", kind: "main" }, { id: jobChat, ...who, title: "job", kind: "job" }]);
    await db.insert(jobs).values({ ...who, conversationId: main, chatId: jobChat, depth: 1, name: "send it" });
    const shown: Approval[] = [];
    const s = { conversationId: jobChat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    const own = { title: "Send the invoice", readOnly: false, appName: "Mail", alwaysAsk: true, run: async () => {} };
    const row = (id: string) => db.query.approvals.findFirst({ where: eq(approvals.id, id) });

    // asked from a job: waiting, and shown in the chat the person is in
    const asked = approve(s, "mail.send", { to: "priya@acme.com" }, { own });
    while (!shown.length) await new Promise((r) => setTimeout(r, 10));
    const id = shown[0]!.id;
    expect(await row(id)).toMatchObject({ conversationId: jobChat, showIn: main, decision: null, result: null });
    expect(await waitingIn(main)).toBe(true);

    // allowed: the command goes on, and how it went lands on the card
    expect(await decide(id, ws!.id, user!.id, "once")).toBe(true);
    expect(await asked).toBeNull();
    expect(await waitingIn(main)).toBe(false);
    await outcome(shown, user!.id, { exitCode: 0, output: "error: the mailbox is full\nmore" });
    expect(await row(id)).toMatchObject({ decision: "once", result: { ok: false, text: "the mailbox is full", output: "error: the mailbox is full\nmore" } });
    // run fine: what it gave back is kept for the card's Output, cut when it's long
    await outcome(shown, user!.id, { exitCode: 0, output: `{"id":"msg_1"}${"x".repeat(5000)}` });
    const kept = (await row(id))!.result!;
    expect(kept.ok).toBe(true);
    expect(kept.output).toStartWith('{"id":"msg_1"}');
    expect(kept.output).toEndWith("1014 more characters not kept");

    // denied: said so to Emplio, and nothing recorded as done
    const second = approve(s, "mail.send", {}, { own });
    while (shown.length < 3) await new Promise((r) => setTimeout(r, 10));
    const no = shown.at(-1)!.id;
    await decide(no, ws!.id, user!.id, "deny");
    expect(await second).toContain("said no");
    await outcome(shown, user!.id, { exitCode: 0, output: "fine" });
    expect(await row(no)).toMatchObject({ decision: "deny", result: null });
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("an ask that doesn't wait isn't held in code mode: the card goes up, and an Allow later runs it", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com` }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    const chat = crypto.randomUUID();
    await db.insert(conversations).values({ id: chat, ...who, title: "main", kind: "main" });
    const shown: Approval[] = [];
    let ran = 0;
    const s = { conversationId: chat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, live: true, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    const own = { title: "Let the reminder send WhatsApp messages", readOnly: false, appName: "WhatsApp", alwaysAsk: true, run: async () => void ran++ };
    // held, it would be redone whole after the command (Deferred), redoing what came before it
    expect(await approve(s, "automation.allow", {}, { own, wait: false })).toContain("waiting for their OK");
    expect(shown).toHaveLength(1);
    expect(ran).toBe(0);
    expect(await decide(shown[0]!.id, ws!.id, user!.id, "once")).toContain("Done");
    expect(ran).toBe(1);
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("Always allow on one card also allows the other open cards for the same action", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com` }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    const chat = crypto.randomUUID();
    await db.insert(conversations).values({ id: chat, ...who, title: "main", kind: "main" });
    const shown: Approval[] = [];
    let ran = 0;
    const s = { conversationId: chat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, live: true, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    const own = { title: "Send the invoice", readOnly: false, appName: "Mail", run: async () => void ran++ };
    const other = { ...own, title: "Delete the file" };
    for (const [a, o] of [["mail.send", own], ["mail.send", own], ["mail.delete", other]] as const) await approve(s, a, {}, { own: o, wait: false });
    expect(shown).toHaveLength(3);
    await decide(shown[0]!.id, ws!.id, user!.id, "always");
    while (ran < 2) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 50));
    expect(ran).toBe(2); // both sends, not the delete
    expect(await db.query.approvals.findFirst({ where: eq(approvals.id, shown[1]!.id) })).toMatchObject({ decision: "once" });
    expect(await db.query.approvals.findFirst({ where: eq(approvals.id, shown[2]!.id) })).toMatchObject({ decision: null });
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("Settings names an always-allowed action as its card did, or from its code name once the card is gone", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com` }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    await db.insert(workspaceMembers).values({ ...who, alwaysAllowed: ["mcp.zz-test-server.run_report"] });
    const chat = crypto.randomUUID();
    await db.insert(conversations).values({ id: chat, ...who, title: "main", kind: "main" });
    const shown: Approval[] = [];
    const s = { conversationId: chat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, live: true, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    await approve(s, "mail.send", {}, { own: { title: "Send the invoice", readOnly: false, appName: "Mail", run: async () => "sent" }, wait: false });
    await decide(shown[0]!.id, ws!.id, user!.id, "always");
    expect(await alwaysAllowedNamed(ws!.id, user!.id)).toEqual([
      { action: "mcp.zz-test-server.run_report", title: "Run report", appName: "zz-test-server" },
      { action: "mail.send", title: "Send the invoice", appName: "Mail" },
    ]);
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("an agent that stopped waiting on its card carries on once the person answers it", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com`, name: "Asha" }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    const [main, jobChat] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(conversations).values([{ id: main, ...who, title: "main", kind: "main" }, { id: jobChat, ...who, title: "job", kind: "job" }]);
    const [job] = await db.insert(jobs).values({ ...who, conversationId: main, chatId: jobChat, depth: 1, name: "send it", status: "done", report: "Waiting for Asha's OK" }).returning();
    const shown: Approval[] = [];
    const s = { conversationId: jobChat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, live: true, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    const own = { title: "Send the invoice", readOnly: false, appName: "Mail", run: async () => "sent to priya@acme.com" };
    await approve(s, "mail.send", {}, { own, wait: false });
    expect(await decide(shown[0]!.id, ws!.id, user!.id, "once")).toContain("Done");
    // the job is sent what came of it and runs again (here nobody can run it, so it ends at once)
    const waitingReport = (r?: { report: string | null }) => r?.report === "Waiting for Asha's OK";
    let row = await db.query.jobs.findFirst({ where: eq(jobs.id, job!.id) });
    for (let i = 0; i < 100 && waitingReport(row); i++) await new Promise((r) => setTimeout(r, 20)), (row = await db.query.jobs.findFirst({ where: eq(jobs.id, job!.id) }));
    expect(row?.report).toBe("It couldn't start: nobody to run it as");
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("Emplio reads a command's result without its Allow cards", () => {
  expect(withoutCards({ exitCode: 0, output: "sent", approvals: [{ id: "1", decision: "once" }] })).toEqual({ exitCode: 0, output: "sent" });
  expect(withoutCards({ exitCode: 0, output: "sent" })).toEqual({ exitCode: 0, output: "sent" });
  expect(withoutCards("text")).toBe("text");
});

test("in an automation's run, a saved tool it doesn't list (made later) runs; one it lists runs once allowed", async () => {
  const s = {
    workspaceId: crypto.randomUUID(),
    user: { id: crypto.randomUUID(), name: "Asha" },
    settings: { approvals: "ask" },
    automation: true,
    allowedActions: [],
    listedActions: ["tools.leads.send_invite"],
  } as unknown as Session;
  const own = { title: "Saved tool", readOnly: false, appName: "Tools", run: async () => {} };
  expect(await approve(s, "tools.leads.log_result", {}, { own })).toBeNull();
  expect(await approve(s, "tools.leads.send_invite", {}, { own })).toContain("nobody is watching");
  expect(await approve({ ...s, allowedActions: ["tools.leads.send_invite"] } as Session, "tools.leads.send_invite", {}, { own })).toBeNull();
  // an app action it doesn't list is still refused
  expect(await approve(s, "gmail.send_email", {}, { own: { ...own, appName: "Gmail" } })).toContain("nobody is watching");
  // a run no automation started (a check-in) asks as before
  expect(await approve({ ...s, listedActions: undefined } as Session, "tools.leads.log_result", {}, { own })).toContain("nobody is watching");
});

test("an automation's test run does no risky step, even an allowed one, and says what it would have done (#391)", async () => {
  const s = { workspaceId: crypto.randomUUID(), user: { id: crypto.randomUUID(), name: "Asha" }, settings: { approvals: "ask" }, automation: true, testRun: true, allowedActions: ["tools.leads.send_invite"], listedActions: ["tools.leads.send_invite"] } as unknown as Session;
  const own = { title: "Saved tool", readOnly: false, appName: "Tools", run: async () => {} };
  expect(await approve(s, "tools.leads.send_invite", { to: "a@b.co" }, { own })).toBe(TEST_NOT_DONE("tools.leads.send_invite", { to: "a@b.co" }));
  // reading still runs
  expect(await approve(s, "tools.leads.find", {}, { own: { ...own, readOnly: true } })).toBeNull();
});

test("a message in the chat a job's card is shown in skips that card too, not only one in the job's own chat", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com` }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    const [main, jobChat] = [crypto.randomUUID(), crypto.randomUUID()];
    await db.insert(conversations).values([{ id: main, ...who, title: "main", kind: "main" }, { id: jobChat, ...who, title: "job", kind: "job" }]);
    await db.insert(jobs).values({ ...who, conversationId: main, chatId: jobChat, depth: 1, name: "send it" });
    const shown: Approval[] = [];
    const s = { conversationId: jobChat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    const own = { title: "Send the invoice", readOnly: false, appName: "Mail", alwaysAsk: true, run: async () => {} };
    const asked = approve(s, "mail.send", { to: "priya@acme.com" }, { own });
    while (!shown.length) await new Promise((r) => setTimeout(r, 10));
    expect(moveOn(crypto.randomUUID()).ids).toEqual([]); // another chat leaves it alone
    expect(moveOn(main)).toEqual({ ids: [shown[0]!.id], waited: true });
    expect(await asked).toContain("sent a message instead");
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});

test("anything on an editable card, nested too, can be changed before allowing, and the action runs what was allowed", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: `approvals-test-${tag}` }).returning();
  const [user] = await db.insert(users).values({ email: `approvals-test-${tag}@example.com` }).returning();
  const who = { workspaceId: ws!.id, userId: user!.id };
  try {
    const chat = crypto.randomUUID();
    await db.insert(conversations).values({ id: chat, ...who, title: "main", kind: "main" });
    const shown: Approval[] = [];
    const s = { conversationId: chat, workspaceId: ws!.id, user: { id: user!.id, name: "Asha" }, settings: { approvals: "ask" }, notify: (a: Approval) => shown.push(a) } as unknown as Session;
    const own = { title: "Send the email", readOnly: false, appName: "Mail", run: async () => {} };
    const input: Record<string, unknown> = { to: "sarah@northwind.com", body: "Hi Sarah", items: [{ skuId: "A1", quantity: 1 }], urgent: false };
    const notes: string[] = [];
    const asked = approve(s, "mail.send", input, { own, editable: (n) => notes.push(n) });
    while (!shown.length) await new Promise((r) => setTimeout(r, 10));
    expect(shown[0]!.editable).toBe(true);
    // anything can change, nested values and lists too; the same object the action runs with
    const edited = { to: "sarah@northwind.com", body: "Hi Sarah, see you Monday", items: [{ skuId: "A1", quantity: 3 }, { skuId: "B2", quantity: 1 }], urgent: true };
    await decide(shown[0]!.id, ws!.id, user!.id, "once", edited);
    expect(await asked).toBeNull();
    expect(input).toEqual(edited);
    // Emplio is told what they changed, and only that
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("body: Hi Sarah, see you Monday");
    expect(notes[0]).toContain("items.0.quantity: 3");
    expect(notes[0]).toContain('items.1: {"skuId":"B2","quantity":1}');
    expect(notes[0]).toContain("urgent: true");
    expect(notes[0]).not.toContain("to:");
    const row = await db.query.approvals.findFirst({ where: eq(approvals.id, shown[0]!.id) });
    expect((row!.card as Approval).input).toEqual(input);
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});
