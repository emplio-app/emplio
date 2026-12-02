import { afterAll, expect, test } from "bun:test";
import { inArray } from "drizzle-orm";
import { listAppCredentials, loadAppCredentials, removeAppCredential, setAppCredential } from "./app-credentials";
import { db } from "./db";
import { appCredentials } from "./db/schema";

const ID = "ZZTEST_CLIENT_ID";
const SECRET = "ZZTEST_CLIENT_SECRET";
afterAll(async () => {
  await db.delete(appCredentials).where(inArray(appCredentials.name, [ID, SECRET]));
  delete process.env[ID];
  delete process.env[SECRET];
});

test("a saved id and secret are used at once, over the settings file, and removing one goes back to it", async () => {
  process.env[SECRET] = "from-file";
  await setAppCredential(ID, " id-1 ", "a@emplio.app");
  await setAppCredential(SECRET, "s3cret", "a@emplio.app");
  expect(process.env[ID]).toBe("id-1");
  expect(process.env[SECRET]).toBe("s3cret");
  const [stored] = await db.select().from(appCredentials).where(inArray(appCredentials.name, [SECRET]));
  expect(stored!.value).not.toContain("s3cret");

  const list = await listAppCredentials();
  expect(list.find((c) => c.name === ID)).toMatchObject({ from: "console", shown: "id-1", updatedBy: "a@emplio.app" });
  expect(list.find((c) => c.name === SECRET)!.shown).toBe("6 characters");

  await removeAppCredential(SECRET);
  expect(process.env[SECRET]).toBe("from-file");
  await removeAppCredential(ID);
  expect(process.env[ID]).toBeUndefined();
});

test("only sign-in apps' ids and secrets can be saved", async () => {
  await expect(setAppCredential("ENCRYPTION_KEY", "x", "a")).rejects.toThrow();
  await expect(setAppCredential("DATABASE_URL", "x", "a")).rejects.toThrow();
  await expect(setAppCredential("GITLAB_CLIENT_SECRET", "  ", "a")).rejects.toThrow();
});

test("a reload picks up a change another server process made", async () => {
  await setAppCredential(ID, "id-2", "a");
  await db.delete(appCredentials).where(inArray(appCredentials.name, [ID]));
  await loadAppCredentials();
  expect(process.env[ID]).toBeUndefined();
});
