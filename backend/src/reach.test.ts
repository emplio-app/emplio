// Who a run made for someone else may see, and that nothing reaches the team unless its person said so. On Dec 11, 2026 a
// daily summary for a staff member ran as the owner and carried a private amount to them.
import { afterAll, expect, spyOn, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";
import { MESSAGE_TEAM, messagesTeam, parseAutomation, personFor, syncAutomations } from "./automations";
import { db } from "./db";
import { automations, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import * as gitea from "./gitea";
import { messageTeam, type Session } from "./sandbox";
import { listTasks } from "./tasks";

const session = (more: object) =>
  ({ workspaceId: crypto.randomUUID(), conversationId: "c", user: { id: crypto.randomUUID(), name: "Asha", email: "asha@northwind.example" }, role: "owner", settings: { approvals: "auto" }, ...more }) as unknown as Session;

test("an unwatched run can't message a teammate until its person allowed it", async () => {
  const sent: string[][] = [];
  const send = async (a: string[]) => (sent.push(a), "Sent");
  const run = { automation: true, allowedActions: [], listedActions: [MESSAGE_TEAM] };
  const msg = ["send", "sam@northwind.example", "Today: 3 tasks"];
  expect(await messageTeam(session(run), msg, send)).toContain("nobody is watching");
  // the channel first changes nothing
  expect(await messageTeam(session(run), ["--via", "telegram", ...msg], send)).toContain("nobody is watching");
  expect(await messageTeam(session({ ...run, testRun: true }), msg, send)).toContain("Test run");
  expect(sent).toEqual([]);
  // allowed for this automation; to the person themselves; or said by someone in their own chat
  expect(await messageTeam(session({ ...run, allowedActions: [MESSAGE_TEAM] }), msg, send)).toBe("Sent");
  expect(await messageTeam(session(run), ["send", "Asha@northwind.example", "hi"], send)).toBe("Sent");
  expect(await messageTeam(session({}), msg, send)).toBe("Sent");
  expect(await messageTeam(session(run), ["list"], send)).toBe("Sent");
  expect(sent.length).toBe(4);
});

test("a prompt that messages the team is asked about when it's saved", () => {
  expect(messagesTeam('emplio channels send sam@northwind.example "x"')).toBe(true);
  expect(messagesTeam('emplio.channels.send("sam@northwind.example", text)')).toBe(true);
  expect(messagesTeam("Say which channels to send it on")).toBe(false);
});

test("for: names who the run is for, only for a run in a chat", () => {
  const f = (more: string) => parseAutomation(`---\nwhen: schedule\nschedule: "0 9 * * *"\n${more}\n---\nSum up the day.`);
  expect(f("for: Sam@Northwind.example")).toMatchObject({ for: "sam@northwind.example" });
  expect(f("enabled: true")).toMatchObject({ for: null });
  expect(f("for: sam@northwind.example\nwho: Sam")).toHaveProperty("error");
  expect(f("for: [a, b]")).toHaveProperty("error");
});

// against the local database: a throwaway business with an owner and one member of staff; its files are here, not in git
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `reach-test-${tag}` }).returning();
const [asha, sam] = await db.insert(users).values(["asha", "sam"].map((n) => ({ name: n, email: `${n}-${tag}@example.com` }))).returning();
await db.insert(workspaceMembers).values([
  { workspaceId: ws!.id, userId: asha!.id, role: "owner" as const },
  { workspaceId: ws!.id, userId: sam!.id, role: "member" as const },
]);
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(inArray(users.id, [asha!.id, sam!.id]));
});

test("an automation for: a teammate runs as them and never sees the owner's matters", async () => {
  await db.insert(tasks).values([
    { workspaceId: ws!.id, title: "Reply about the quote for 123456", requesterId: asha!.id, status: "waiting" },
    { workspaceId: ws!.id, title: "File the return", requesterId: asha!.id, assigneeId: sam!.id },
  ]);
  const file = (more: string, prompt = "Sum up the open tasks.") => `---\nwhen: schedule\nschedule: "0 9 * * *"\n${more}\n---\n${prompt}`;
  const files: Record<string, string> = {
    "for-sam": file(`for: ${sam!.email}`),
    "own": file("enabled: true", `Sum up, then emplio channels send ${sam!.email} "<it>"`),
    "for-sam-sends": file(`for: ${sam!.email}`, "emplio channels send someone@example.com hi"),
    "for-nobody": file("for: nobody@example.com"),
  };
  const spies = [
    spyOn(gitea, "listFolder").mockImplementation((async () => Object.keys(files).map((n) => ({ name: `${n}.md`, sha: n }))) as never),
    spyOn(gitea, "readFile").mockImplementation((async (_w: string, _r: string, p: string) => files[p.split("/").pop()!.slice(0, -3)] ?? null) as never),
    spyOn(gitea, "lastAuthor").mockImplementation((async () => ({ name: "asha", email: asha!.email })) as never),
  ];
  try {
    await syncAutomations(ws!.id);
  } finally {
    spies.forEach((s) => s.mockRestore());
  }
  const rows = Object.fromEntries((await db.select().from(automations).where(eq(automations.workspaceId, ws!.id))).map((a) => [a.name, a]));

  expect(rows["for-sam"]).toMatchObject({ userId: sam!.id, error: null, allowed: [] });
  expect(rows["for-sam"]!.nextRunAt).not.toBeNull();
  const as = (await personFor(ws!.id, rows["for-sam"]!.userId!))!;
  expect(as.role).toBe("member");
  expect((await listTasks(as, {})).map((t) => t.title)).toEqual(["File the return"]);

  // the owner's own run still can message the team, but it's listed, and not allowed until they say so
  expect(rows["own"]).toMatchObject({ userId: asha!.id, actions: [MESSAGE_TEAM], allowed: [], error: null });
  expect(rows["for-sam-sends"]!.error).toContain("only reads and tells them");
  expect(rows["for-nobody"]).toMatchObject({ userId: null });
  expect(rows["for-nobody"]!.error).toContain("isn't on the team");
});
