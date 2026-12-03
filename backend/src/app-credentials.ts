// Our own sign-in apps' client ids and secrets, kept in the database (app_credentials) and set from the internal
// console, so connecting a new app needs no edit to backend/.env and no restart. The code keeps reading
// process.env.<APP>_CLIENT_ID as before: what's saved here is laid over it, and wins over the settings file.
import { db } from "./db";
import { appCredentials } from "./db/schema";
import { decrypt, encrypt } from "./secrets";
import { eq } from "drizzle-orm";

// Only sign-in apps' ids and secrets: never a way to change the server's own settings (ENCRYPTION_KEY, DATABASE_URL…)
export const CREDENTIAL = /^[A-Z][A-Z0-9_]*_CLIENT_(ID|SECRET)$/;

// what the settings file said before anything was laid over it, to go back to when a saved one is removed
const fromFile = new Map<string, string | undefined>();
const saved = new Set<string>();

// Lays what's saved over process.env; names removed since go back to the settings file's value.
// ponytail: every server process reloads each minute, so a change made through another process lands within a minute
export async function loadAppCredentials() {
  const rows = await db.select().from(appCredentials);
  const now = new Set<string>();
  for (const r of rows) {
    if (!CREDENTIAL.test(r.name)) continue;
    if (!fromFile.has(r.name)) fromFile.set(r.name, process.env[r.name]);
    process.env[r.name] = decrypt(r.value);
    now.add(r.name);
  }
  for (const name of saved) {
    if (now.has(name)) continue;
    const before = fromFile.get(name);
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
  saved.clear();
  for (const n of now) saved.add(n);
}

export async function setAppCredential(name: string, value: string, by: string) {
  if (!CREDENTIAL.test(name)) throw new Error("only <APP>_CLIENT_ID or <APP>_CLIENT_SECRET");
  const v = value.trim();
  if (!v) throw new Error("empty");
  await db
    .insert(appCredentials)
    .values({ name, value: encrypt(v), updatedBy: by })
    .onConflictDoUpdate({ target: appCredentials.name, set: { value: encrypt(v), updatedBy: by, updatedAt: new Date() } });
  await loadAppCredentials();
}

export async function removeAppCredential(name: string) {
  await db.delete(appCredentials).where(eq(appCredentials.name, name));
  await loadAppCredentials();
}

// Every id and secret this server has, and where from. A client id is public and shown; a secret never leaves.
export async function listAppCredentials() {
  const rows = await db.select({ name: appCredentials.name, updatedBy: appCredentials.updatedBy, updatedAt: appCredentials.updatedAt }).from(appCredentials);
  const inDb = new Map(rows.map((r) => [r.name, r]));
  const names = new Set([...inDb.keys(), ...Object.keys(process.env).filter((n) => CREDENTIAL.test(n) && process.env[n])]);
  return [...names]
    .filter((n) => CREDENTIAL.test(n))
    .sort()
    .map((name) => {
      const r = inDb.get(name);
      const value = process.env[name] ?? "";
      return {
        name,
        from: r ? ("console" as const) : ("settings file" as const),
        shown: name.endsWith("_CLIENT_ID") ? value : `${value.length} characters`,
        updatedBy: r?.updatedBy ?? null,
        updatedAt: r?.updatedAt?.toISOString() ?? null,
      };
    });
}
