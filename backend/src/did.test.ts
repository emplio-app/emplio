import { expect, test } from "bun:test";
import { Doings, fileName, named, nameOf } from "./did";

const o = { appName: (a: string) => ({ gmail: "Gmail", zohobooks: "Zoho Books" })[a] ?? a, site: "example.com" };
const never = { waits: () => false, held: () => false };

test("a call reads as what it did, in plain words", () => {
  expect(nameOf("apps.run", ["gmail.fetch_emails", {}], o)).toBe("Checking emails in Gmail");
  expect(nameOf("apps.run", ["gmail.send_email", {}], o)).toBe("Sending email in Gmail");
  expect(nameOf("apps.run", ["zohobooks.list_all_invoices_by_customer", {}], o)).toBe("Checking invoices in Zoho Books");
  expect(nameOf("apps.run", ["gmail.chats_get_all_chats", {}], o)).toBe("Checking chats in Gmail");
  expect(nameOf("apps.run", ["gmail.reply_to_thread", {}], o)).toBe("Replying in Gmail");
  expect(nameOf("apps.run", ["gmail.active_meetings", {}], o)).toBe("Using Gmail");
  expect(nameOf("jobs.start", ["File returns"], o)).toBeNull();
  expect(nameOf("browser.open", ["https://www.example.com/login?x=1"], o)).toBe("Opening example.com");
  expect(nameOf("browser.press", ["e12"], o)).toBe("Pressing a button on example.com");
  expect(nameOf("clients.update", ["Acme", "Stage=won"], o)).toBe("Updating “Acme”");
  expect(nameOf("clients.show", ["3f2a9c1b-0000"], o)).toBe("Looking at a client");
  expect(nameOf("db.sql", ["select 1"], o)).toBe("Looking through the records");
  // its own housekeeping isn't news
  for (const path of ["plan.set", "tasks.done", "skills.use", "apps.actions", "ask", "clients.help"]) expect(nameOf(path, ["x"], o)).toBeNull();
  expect(fileName("/work/out/Sales June.xlsx", "Reading")).toBe("Reading Sales June.xlsx");
  expect(fileName("/work/tmp/a.csv", "Reading")).toBeNull();
});

test("its own name for a call is taken off what's passed on", () => {
  expect(named(["gmail.send_email", { to: "a" }, { doing: " Writing to  Acme " }])).toEqual({ doing: "Writing to Acme", args: ["gmail.send_email", { to: "a" }] });
  expect(named(["x", { doing: "Reading", n: 2 }])).toEqual({ doing: "Reading", args: ["x", { n: 2 }] });
  expect(named(["x", { n: 2 }])).toEqual({ doing: null, args: ["x", { n: 2 }] });
});

test("each thing is a line, the same thing once, many of a kind folded, and what waits for an OK isn't done", async () => {
  let heard = 0;
  const d = new Doings("Checking the month", () => heard++);
  const ok = async () => "ok";
  await d.run("bash", undefined, ok, never);
  await d.run("db.sql", "Looking through the records", ok, never);
  await d.run("db.sql", "Looking through the records", ok, never);
  await d.run("plan.set", null, ok, never);
  for (const n of [1, 2, 3, 4, 5, 6]) await d.run("readFile", `Reading ${n}.pdf`, ok, never);
  await d.run("web.read", "Reading example.com", () => Promise.reject(new Error("no")), never).catch(() => {});
  await d.run("apps.run", "Sending email in Gmail", async () => "waits", { waits: (v) => v === "waits", held: () => false });
  expect(d.lines()).toEqual([
    { text: "Checking the month" },
    { text: "Looking through the records" },
    { text: "Reading 1.pdf and 5 more" },
    { text: "Reading example.com", failed: true },
  ]);
  let end = (_: string) => {};
  const slow = d.run("bash", "Adding it up", () => new Promise<string>((r) => (end = r)), never);
  expect(d.now()).toBe("Adding it up");
  expect(d.lines().at(-1)).toEqual({ text: "Adding it up", on: true });
  expect(d.lines(true).at(-1)).toEqual({ text: "Adding it up" });
  end("ok");
  await slow;
  expect(heard).toBeGreaterThan(20);
});
