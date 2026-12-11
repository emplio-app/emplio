import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { and, asc, eq, inArray, like } from "drizzle-orm";
import { db } from "./db";
import { conversations, madeFileVersions, madeFiles, users, workspaceMembers, workspaces } from "./db/schema";
import { removeStored } from "./files";
import { filesCommand, getMade, listMade, recordMade, removeOldVersions, shareMade, uploadRead } from "./made";
import { collectOut } from "./sandbox";

// against the local database: a throwaway business with an owner and a member
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `files-test-${tag}` }).returning();
const [owner, member] = await db.insert(users).values([{ email: `owner-${tag}@test.local` }, { email: `member-${tag}@test.local` }]).returning();
await db.insert(workspaceMembers).values([
  { workspaceId: ws!.id, userId: owner!.id, role: "owner" },
  { workspaceId: ws!.id, userId: member!.id, role: "member" },
]);
const [chat] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: member!.id, title: "Quote for Acme" }).returning();
const asOwner = { workspaceId: ws!.id, userId: owner!.id, role: "owner" as const };
const asMember = { workspaceId: ws!.id, userId: member!.id, role: "member" as const };
afterAll(async () => {
  // activity lines are written in the background: let them land before the business goes
  await Bun.sleep(100);
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(inArray(users.id, [owner!.id, member!.id]));
  // they outlive their files on purpose: gone here, so the cleanup never looks for them
  await db.delete(madeFileVersions).where(like(madeFileVersions.url, `/files/${ws!.id}/%`));
});

const pdf = (_: number) => ({ url: `/files/${ws!.id}/${crypto.randomUUID()}/quote.pdf`, filename: "quote.pdf", mediaType: "application/pdf" });

// A file in out/ already stored (as `id`, with these bytes) and written again unchanged: only its time moved.
// What the pickup stored, and the list it kept on the computer.
const ONE = new TextEncoder().encode("one\n");
const ONE_HASH = createHash("sha256").update(ONE).digest("hex");
const txt = (name: string) => ({ url: `/files/${ws!.id}/${crypto.randomUUID()}/${name}`, filename: name, mediaType: "text/plain" });
async function writtenAgain(conversationId: string, id: string, name: string) {
  const saved: string[] = [];
  const box = {
    id: `box-${crypto.randomUUID()}`,
    run: async () => ({ exitCode: 0, result: `/work/out/${name}\t1:4\t${id}\t${ONE_HASH}\n\u001f\n/work/out/${name}\t2\t4\n\u001f\n` }),
    read: async () => ONE,
    write: async (_: string, text: string) => void saved.push(text),
  };
  const session = { workspaceId: ws!.id, conversationId, role: "member", user: { id: member!.id, name: "M", email: "m@test.local" } };
  const made = await collectOut(box as never, session as never, false);
  for (const f of made.stored) await removeStored(f.url);
  return { stored: made.stored.length, saved };
}
// these tests' files go again after them, so the listing tests below see only their own
const forget = (...names: string[]) => db.delete(madeFiles).where(and(eq(madeFiles.workspaceId, ws!.id), inArray(madeFiles.name, names)));

test("a file in out/ written again with the same bytes isn't stored again in the chat that made it", async () => {
  try {
    const id = await recordMade(asMember, chat!.id, txt("same.txt"), 4, "one");
    const { stored, saved } = await writtenAgain(chat!.id, id, "same.txt");
    expect(stored).toBe(0);
    expect((await getMade(asMember, id))!.version).toBe(1);
    // its new time is kept, so it isn't fetched again after the next command
    expect(saved).toEqual([`/work/out/same.txt\t2:4\t${id}\t${ONE_HASH}\n`]);
  } finally {
    await forget("same.txt");
  }
});

test("the same bytes again are still stored in another chat, or once the file was removed from Files", async () => {
  try {
    const [elsewhere] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: member!.id, title: "Elsewhere" }).returning();
    const theirs = await recordMade(asMember, elsewhere!.id, txt("other.txt"), 4, "one");
    expect((await writtenAgain(chat!.id, theirs, "other.txt")).stored).toBe(1);
    const gone = await recordMade(asMember, chat!.id, txt("gone.txt"), 4, "one");
    await db.delete(madeFiles).where(eq(madeFiles.id, gone));
    expect((await writtenAgain(chat!.id, gone, "gone.txt")).stored).toBe(1);
  } finally {
    await forget("other.txt", "gone.txt");
  }
});

test("older versions go after the cutoff; the newest stays until its file is removed, then goes too", async () => {
  try {
    const id = await recordMade(asMember, chat!.id, txt("old.txt"), 4, "");
    await recordMade(asMember, chat!.id, txt("old.txt"), 4, "");
    await recordMade(asMember, chat!.id, txt("old.txt"), 4, "");
    const gone = await recordMade(asMember, chat!.id, txt("dropped.txt"), 4, "");
    await recordMade(asMember, chat!.id, txt("dropped.txt"), 4, "");
    // made long ago, so the cutoffs below never reach a real file in this database
    await db.update(madeFileVersions).set({ createdAt: new Date("2000-01-01") }).where(inArray(madeFileVersions.fileId, [id, gone]));
    const versions = async (fileId: string) =>
      (await db.select().from(madeFileVersions).where(eq(madeFileVersions.fileId, fileId)).orderBy(asc(madeFileVersions.version))).map((v) => [v.version, !!v.removedAt]);
    expect(await removeOldVersions(new Date("1999-01-01"))).toBe(0);
    expect(await versions(id)).toEqual([[1, false], [2, false], [3, false]]);

    const dropped = (await db.select().from(madeFileVersions).where(eq(madeFileVersions.fileId, gone))).map((v) => v.url);
    expect(await filesCommand(asMember, chat!.id, ["remove", gone], async () => "")).toBe("removed");
    // old.txt's two older ones, and dropped.txt's older one (its newest went when it was removed)
    expect(await removeOldVersions(new Date("2001-01-01"))).toBe(3);
    expect(await versions(id)).toEqual([[1, true], [2, true], [3, false]]);
    // the removed file's both: its newest when it was removed, the older one now
    const left = await db.select().from(madeFileVersions).where(inArray(madeFileVersions.url, dropped));
    expect(left.map((v) => !!v.removedAt)).toEqual([true, true]);
  } finally {
    await forget("old.txt", "dropped.txt");
  }
});

test("past 10 versions the oldest go at once, however new", async () => {
  try {
    const id = await recordMade(asMember, chat!.id, txt("many.txt"), 4, "");
    for (let i = 0; i < 11; i++) await recordMade(asMember, chat!.id, txt("many.txt"), 4, "");
    // a cutoff long ago: only the count decides
    await removeOldVersions(new Date("1999-01-01"));
    const kept = (await db.select().from(madeFileVersions).where(eq(madeFileVersions.fileId, id)).orderBy(asc(madeFileVersions.version))).map((v) => [v.version, !!v.removedAt]);
    expect(kept).toEqual(Array.from({ length: 12 }, (_, i) => [i + 1, i < 2]));
  } finally {
    await forget("many.txt");
  }
});

test("the same name in the same chat is the next version; search finds the words inside", async () => {
  const id = await recordMade(asMember, chat!.id, pdf(1), 100, "Acme Traders revised quote");
  const again = await recordMade(asMember, chat!.id, pdf(2), 120, "Acme Traders revised quote, 5% off");
  expect(again).toBe(id);
  const f = await getMade(asMember, id.slice(0, 8));
  expect(f?.version).toBe(2);
  expect(f?.conversationTitle).toBe("Quote for Acme");
  expect((await listMade(asMember, "acme trad")).map((x) => x.id)).toEqual([id]);
  expect(await listMade(asMember, "invoice")).toEqual([]);
});

test("a member sees only their own; the owner sees everyone's", async () => {
  await recordMade(asOwner, chat!.id, { ...pdf(3), filename: "payroll.xlsx" }, 10, "");
  expect((await listMade(asMember)).map((f) => f.name)).toEqual(["quote.pdf"]);
  expect((await listMade(asOwner)).length).toBe(2);
  expect(await filesCommand(asMember, chat!.id, ["show", (await listMade(asOwner))[0]!.id], async () => "")).toStartWith("error: no file");
});

test("sharing gives one link until it's unshared", async () => {
  const [f] = await listMade(asMember);
  const a = await shareMade(asMember, f!.id, true);
  const b = await shareMade(asMember, f!.id, true);
  expect("url" in a && a.url).toMatch(/\/s\/[0-9a-f]{32}$/);
  expect(b).toEqual(a);
  expect(await shareMade(asMember, f!.id, false)).toEqual({ url: null });
});

test("an attached file is its own file, never a version of one Emplio made, and gets its words later", async () => {
  // as recordUploads stores it (without asking storage for its size)
  const sent = { ...pdf(4), filename: "brief.pdf" };
  await db.insert(madeFiles).values({ workspaceId: ws!.id, userId: member!.id, conversationId: chat!.id, source: "upload", name: sent.filename, mediaType: sent.mediaType, url: sent.url, size: 50 });
  const made = await recordMade(asMember, chat!.id, { ...pdf(5), filename: "brief.pdf" }, 60, "");
  const uploads = await listMade(asMember, undefined, 200, "upload");
  expect(uploads.map((f) => [f.name, f.source, f.version])).toEqual([["brief.pdf", "upload", 1]]);
  expect((await listMade(asMember, undefined, 200, "made")).some((f) => f.id === made)).toBe(true);
  await uploadRead(ws!.id, sent.url, "Mansha Auto board brief");
  expect((await listMade(asMember, "mansha")).map((f) => f.source)).toEqual(["upload"]);
});

test("get finds a stored file by its name, the newest one, so another computer can fetch it", async () => {
  const older = await recordMade(asOwner, chat!.id, { ...pdf(4), filename: "NIDHI 01 Architecture.pdf" }, 10, "");
  await Bun.sleep(5);
  const [other] = await db.insert(conversations).values({ id: crypto.randomUUID(), workspaceId: ws!.id, userId: owner!.id, title: "Redo" }).returning();
  const newer = await recordMade(asOwner, other!.id, { ...pdf(5), filename: "NIDHI 01 Architecture.pdf" }, 20, "");
  let got = "";
  const reply = await filesCommand(asOwner, chat!.id, ["get", "NIDHI", "01", "Architecture.pdf"], async (f) => (got = f.id));
  expect(reply).toBe(newer);
  expect(got).not.toBe(older);
  expect(await filesCommand(asOwner, chat!.id, ["remove", "NIDHI 01 Architecture.pdf"], async () => "")).toStartWith("error: no file");
  expect(await filesCommand(asMember, chat!.id, ["get", "NIDHI 01 Architecture.pdf"], async () => "")).toStartWith("error: no file");
});
