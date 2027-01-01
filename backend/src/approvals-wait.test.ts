import type { Approval } from "@emplio/shared";
import { afterAll, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Again, approve, decide, loadCards, mayShare, moveOn, NOT_YET, openCardsIn, pageClosed, passPress, pressOpens, remindCards, sameFacts, settledCards, usePress } from "./approvals";
import { db } from "./db";
import { approvals, conversations, tasks, users, workspaceMembers, workspaces } from "./db/schema";
import { isDemoSite } from "./said-fine";
import type { Session } from "./sandbox";
import { tasksCommand } from "./tasks";

// against the local database, with no model: a job asks, waits, and what they answer is carried out once
const tag = crypto.randomUUID().slice(0, 8);
const [ws] = await db.insert(workspaces).values({ name: `wait-${tag}` }).returning();
const [user] = await db.insert(users).values({ email: `wait-${tag}@example.com`, name: "Sarah" }).returning();
const ids = { workspaceId: ws!.id, userId: user!.id };
await db.insert(workspaceMembers).values({ ...ids, role: "owner" });
afterAll(async () => {
  await db.delete(workspaces).where(eq(workspaces.id, ws!.id));
  await db.delete(users).where(eq(users.id, user!.id));
});
const job = async (extra: Partial<Session> = {}) => {
  const chat = crypto.randomUUID();
  await db.insert(conversations).values({ id: chat, ...ids, title: "job", kind: "background" });
  const shown: Approval[] = [];
  const s = { conversationId: chat, workspaceId: ws!.id, user: { id: user!.id, name: "Sarah" }, settings: { approvals: "ask" }, task: true, live: true, notify: (a: Approval) => shown.push(a), ...extra } as unknown as Session;
  return { chat, shown, s };
};
const own = (title: string, run: () => Promise<unknown> = async () => "sent", alwaysAsk = false) => ({ title, readOnly: false, appName: "Mail", alwaysAsk, run });
// another card left open in the chat: what comes of the first is held for it, so no reply (and no model) starts here
const holdBack = async (s: Session) => void (await approve({ ...s, notify: () => {} } as Session, "mail.hold", {}, { own: own("Hold") }));
const row = async (id: string) => (await db.query.approvals.findFirst({ where: eq(approvals.id, id) }))!;

test("a job is told it isn't done yet, isn't held up, and asking the same again shows no second card", async () => {
  const { s, shown, chat } = await job();
  const first = await approve(s, "mail.send", { to: "a@b.co" }, { own: own("Send email") });
  expect(first).toStartWith("NOT DONE YET");
  expect(await approve(s, "mail.send", { to: "a@b.co" }, { own: own("Send email") })).toBe(first);
  expect(shown).toHaveLength(1);
  expect(shown[0]!.expiresAt).toBeUndefined();
  await approve(s, "mail.send", { to: "c@d.co" }, { own: own("Send email") });
  expect(openCardsIn(chat)).toHaveLength(2);
});

test("a job with a card up can't be called done", async () => {
  const { s, chat, shown } = await job();
  const [t] = await db.insert(tasks).values({ workspaceId: ws!.id, title: "Send it", requesterId: user!.id, status: "doing", workConversationId: chat }).returning();
  const who = { ...ids, role: "owner" as const };
  await approve(s, "mail.send", {}, { own: own("Send email") });
  for (const args of [["done", t!.id], ["update", t!.id, "--status", "done"], ["update", t!.id, "--status", "review"]]) expect(await tasksCommand(who, chat, args)).toContain("isn't finished");
  expect((await db.query.tasks.findFirst({ where: eq(tasks.id, t!.id) }))!.status).toBe("doing");
  moveOn(chat);
  expect(await tasksCommand(who, chat, ["done", t!.id])).toContain("done");
  expect(await row(shown[0]!.id)).toMatchObject({ decision: "skipped" });
});

test("a card outlives a restart: allowed after it, the job does the same again without a second card, once", async () => {
  const { s, chat } = await job();
  // asked by the server before the restart: only its row is left
  const id = crypto.randomUUID();
  const card = { id, action: "mail.send", app: "mail", appName: "Mail", title: "Send email", input: { to: "a@b.co", n: 1 } };
  await db.insert(approvals).values({ id, ...ids, conversationId: chat, showIn: chat, card, how: {} });
  await loadCards();
  expect(openCardsIn(chat)).toHaveLength(1);
  await holdBack(s);
  expect(await decide(id, ws!.id, user!.id, "once")).toContain("Doing it now");
  expect((await row(id)).passedAt).not.toBeNull();
  // something else, or something more, still asks
  expect(await approve(s, "mail.send", { to: "x@y.co", n: 1 }, { own: own("Send email") })).toStartWith("NOT DONE YET");
  expect(await approve(s, "mail.send", { n: 1, to: "a@b.co" }, { own: own("Send email") })).toBeNull();
  expect(await approve(s, "mail.send", { n: 1, to: "a@b.co" }, { own: own("Send email") })).toStartWith("NOT DONE YET");
});

test("two taps on one card carry it out once, and an error an action says counts as one", async () => {
  const { s, shown } = await job();
  let ran = 0;
  await approve(s, "mail.send", {}, { own: own("Send email", async () => (await Bun.sleep(30), ran++, "error: the mailbox is full")) });
  const [a, b] = await Promise.all([decide(shown[0]!.id, ws!.id, user!.id, "once"), decide(shown[0]!.id, ws!.id, user!.id, "once")]);
  expect(ran).toBe(1);
  expect([a, b].filter(Boolean)).toHaveLength(1);
  expect((await row(shown[0]!.id)).result).toMatchObject({ ok: false, text: "the mailbox is full" });
});

test("a button allowed after its page closed: pressed only if the page says the same, clocks aside, and once", async () => {
  const { s, shown, chat } = await job();
  const action = "browser.press_on_shop.example";
  const press = { button: "Pay", page: "shop.example/pay", facts: ["Total 500", "Session ends in 04:59", "Card: …4242"] };
  const gone = async () => {
    throw new Again("open it again.");
  };
  await holdBack(s);
  const ask = () => approve(s, action, { on: "x" }, { press, own: own('Press "Pay"', gone, true) });
  await ask();
  await decide(shown[0]!.id, ws!.id, user!.id, "once");
  expect(await usePress(chat, action, { ...press, button: "Delete" })).toBeNull();
  expect(await usePress(chat, action, { ...press, page: "shop.example/pay/2", facts: ["Total 500", "Session ends in 03:10", "Card: …4242"] })).toBe("go");
  expect(await usePress(chat, action, press)).toBeNull();
  // the amount is another one now: not pressed, and the old yes is used up
  await ask();
  await decide(shown[1]!.id, ws!.id, user!.id, "once");
  expect(await usePress(chat, action, { ...press, facts: ["Total 900", "Card: …4242"] })).toBe("changed");
  expect(await usePress(chat, action, press)).toBeNull();
  // answered in time in a chat, with the page gone
  await passPress(chat, action, "Pay");
  expect(await usePress(chat, action, press)).toBe("go");
  // one that only opened a form: the same again on the way to the next button asks nothing, however often; another amount does
  await pressOpens(chat, action, "Pay");
  for (let i = 0; i < 2; i++) expect(await usePress(chat, action, press)).toBe("go");
  expect(await usePress(chat, action, { ...press, facts: ["Total 900"] })).toBeNull();
  expect(sameFacts({ page: "a", facts: [] }, { page: "b", facts: [] })).toBe(false);
});

test("a page's card in a job: nothing waits on it, whoever the job is answering; an app's action still gathers", async () => {
  // they wrote in the job's own chat (not a run of ours): the same
  for (const task of [true, false]) {
    const { s, shown, chat } = await job({ task, ownWork: true, live: false });
    const said = await approve(s, "browser.type_code", { code: "" }, { box: { label: "Type it" }, own: own("Type it", undefined, true) });
    expect(said).toStartWith(NOT_YET);
    expect(said).toContain("stops here by itself");
    expect(openCardsIn(chat).map((c) => c.id)).toEqual([shown[0]!.id]);
  }
  const { s } = await job({ ownWork: true });
  expect(await approve(s, "mail.send", {}, { own: own("Send email") })).toContain("do everything else");
});

test("a code whose page has closed: the card asks if they're here, what they type is never used, and the job gets a new one", async () => {
  const { s, shown, chat } = await job({ ownWork: true });
  let typed = 0;
  const input = { code: "" };
  await approve(s, "browser.type_code", input, { box: { label: "Type it", picture: "data:x" }, own: own("Type it", async () => void typed++, true) });
  await approve(s, "browser.press_on_x.com", {}, { press: { button: "Pay", page: "x.com", facts: [] }, own: own('Press "Pay"', undefined, true) });
  await pageClosed(chat);
  const [code, press] = [await row(shown[0]!.id), await row(shown[1]!.id)];
  expect(code.card.box).toEqual({ label: "Type it", old: true });
  expect(press.card.box).toBeUndefined();
  // (no task here carries on, so nothing starts: the words are kept for whoever does)
  await db.update(approvals).set({ conversationId: chat }).where(eq(approvals.id, code.id));
  const said = decide(code.id, ws!.id, user!.id, "once", { code: "1234" });
  expect(await said).toBe("Getting a new one now.");
  expect(typed).toBe(0);
  expect(JSON.stringify(await row(code.id))).not.toContain("1234");
});

test("a job whose card was just answered isn't looked at until it's been told", async () => {
  const { s, shown, chat } = await job({ ownWork: true });
  await approve(s, "browser.type_code", { code: "" }, { box: { label: "Type it" }, own: own("Type it", () => Bun.sleep(400), true) });
  await holdBack(s);
  const began = Date.now();
  const going = decide(shown[0]!.id, ws!.id, user!.id, "once", { code: "1" });
  await Bun.sleep(20);
  await settledCards(chat);
  expect(Date.now() - began).toBeGreaterThan(380);
  await going;
});

test("only plain things share a card: never money, deleting, filing or a button on a site", () => {
  const may = (action: string, title = "x", more = {}) => mayShare({ action, title, ...more });
  for (const a of ["gmail.send_email", "slack.chat_post_message", "mcp.crm.sendNote", "github.git_push"]) expect([a, may(a)]).toEqual([a, true]);
  for (const a of ["razorpay.create_refund", "googledrive.delete_file", "googledrive.update_permissions", "sql.execute_sql", "browser.press_on_x.com", "http.api.x.com", "mcp.bank.transferMoney"]) expect([a, may(a)]).toEqual([a, false]);
  expect(may("gmail.send_email", "x", { oneOff: true })).toBe(false);
  expect(may("mcp.x.go", "Pay invoice")).toBe(false);
});

test("left for a day: one reminder, not one each and not again", async () => {
  const { s, shown } = await job();
  await approve(s, "mail.send", { to: "1" }, { own: own("Send email") });
  await approve(s, "mail.send", { to: "2" }, { own: own("Send email") });
  for (const c of shown) await db.update(approvals).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(approvals.id, c.id));
  const sent: string[] = [];
  const go = () => remindCards(async (id) => id === user!.id, async (_, __, text) => sent.push(text));
  await go();
  await go();
  expect(sent).toEqual(["2 things still wait for your OK."]);
});

test("a demo site by its address, never by a word inside a real one", () => {
  for (const p of ["www.demoblaze.com/cart.html", "www.saucedemo.com", "demo.opencart.com/x", "sandbox.paypal.com", "shop-staging.acme.com", "localhost:3000/x"]) expect([p, isDemoSite(p)]).toEqual([p, true]);
  for (const p of ["www.amazon.in/demo", "demolition.com", "latest.com", "contest.example.org", "demo.com", "mydemoblaze.com", "paypal.com"]) expect([p, isDemoSite(p)]).toEqual([p, false]);
});
