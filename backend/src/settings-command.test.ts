import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { users, workspaces } from "./db/schema";
import { settingsCommand, settingsFor } from "./settings";

test("emplio settings: every change waits for Allow; a no changes nothing; locked ones and staff are refused", async () => {
  const tag = crypto.randomUUID().slice(0, 8);
  const [ws] = await db.insert(workspaces).values({ name: "Asha Rao's workspace" }).returning();
  const [user] = await db.insert(users).values({ email: `settings-test-${tag}@example.com`, name: "Asha Rao" }).returning();
  const owner = { workspaceId: ws!.id, userId: user!.id, role: "owner" };
  const member = { ...owner, role: "member" };
  const asked: string[] = [];
  let answer: string | null = "error: Asha said no";
  const allow = async (title: string) => (asked.push(title), answer);
  const business = async () => (await db.query.workspaces.findFirst({ where: eq(workspaces.id, ws!.id) }))!;
  try {
    expect(await settingsCommand(owner, [], allow)).toContain("name: Asha Rao's workspace");

    // a no: nothing changes, whatever it was
    expect(await settingsCommand(owner, ["set", "name", '"Lumen Coffee"'], allow)).toBe("error: Asha said no");
    expect(await settingsCommand(owner, ["set", "briefHour", "8"], allow)).toBe("error: Asha said no");
    expect((await business()).name).toBe("Asha Rao's workspace");
    expect((await business()).settings).toEqual({});

    answer = null;
    expect(await settingsCommand(owner, ["set", "name", '"Lumen Coffee"'], allow)).toContain("Lumen Coffee");
    expect(await settingsCommand(owner, ["set", "reportHour", "18"], allow)).toContain("End-of-day report is now 18");
    expect((await business()).name).toBe("Lumen Coffee");
    expect((await business()).settings).toEqual({ reportHour: "18" });
    expect(asked).toEqual(["Rename the business to Lumen Coffee", "Change Morning brief to 8", "Rename the business to Lumen Coffee", "Change End-of-day report to 18"]);

    // staff: their own name only
    expect(await settingsCommand(member, ["set", "my-name", "Asha R."], allow)).toContain("Asha R.");
    expect((await db.query.users.findFirst({ where: eq(users.id, user!.id) }))!.name).toBe("Asha R.");
    expect(await settingsCommand(member, ["set", "briefHour", "7"], allow)).toContain("only the owner or an admin");

    asked.length = 0;
    for (const [key, value] of [["maxSteps", "50"], ["modelSet", "best"], ["approvals", "auto"], ["openrouterKey", "sk-or-x"]])
      expect(await settingsCommand(owner, ["set", key!, value!], allow)).toContain("can't be changed");
    expect(asked).toEqual([]);
    expect(await settingsCommand(owner, [], allow)).not.toContain("approvals:");

    // picked while it could be: it still counts, is listed, and can go back to the default
    await db.update(workspaces).set({ settings: { approvals: "auto" } }).where(eq(workspaces.id, ws!.id));
    expect((await settingsFor(ws!.id)).approvals).toBe("auto");
    expect(await settingsCommand(owner, [], allow)).toContain("approvals: auto");
    expect(await settingsCommand(owner, ["set", "approvals", "default"], allow)).toContain("is now default (ask)");
    expect((await business()).settings).toEqual({});
  } finally {
    await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
    await db.delete(users).where(eq(users.id, user!.id));
  }
});
