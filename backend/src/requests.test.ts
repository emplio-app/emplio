import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answer, inputs, request, typed } from "./requests";
import { EZ, inCode, skillShown } from "./sandbox";

// Calls as a program makes them. The computer's own command, typed with the same words, must become the same request
const CALLS: [string, ...unknown[]][] = [
  ["clients.list", { stage: "active", archived: false }],
  ["clients.add", "Northwind", "Fee=5000", { stage: "prospect", handler: "me", force: true }],
  ["clients.update", "northwind", { updatedAt: "2026-12-01T00:00:00Z", private: "no" }],
  ["notes.add", "Prefers email", { client: "Northwind", from: "prefers email" }],
  ["meetings.list", { with: "Asha" }],
  ["tasks.add", "Send it", { to: "me", due: "2026-12-26", notes: "a\nb" }],
  ["tasks.list", { all: true, who: undefined }],
  ["processes.start", "payment-chase", { client: "Northwind", amount: 85000, dueDate: "2026-12-01" }],
  ["processes.add", "onboarding", { input: "---\ntitle: x\n---" }],
  ["apps.run", "gmail.send_email", { to: "a@example.com", n: 1.5, ok: true, x: null, list: [1, 2] }, { account: "work" }],
  ["apps.actions", "gmail", "send"],
  ["mcp.call", "linear", "list_issues", { q: "a" }],
  ["db.sql", "select 1", { limit: 5 }],
  ["web.search", "ca firms", { n: 8, site: ["a.com", "b.com"] }],
  ["web.read", ["https://a.example", "https://b.example"]],
  ["plan.set", ["one", "two"]],
  ["plan.done", 1, 2],
  ["ask", "Which?", "*A", "B", { multi: true }],
  ["ask", "OK?", "Yes", { input: "the draft" }],
  ["hand", "Researcher", { new: true, input: "Find three\nsuppliers" }],
  ["threads.stop", "ab12cd34"],
  ["report", "it broke", { input: "how" }],
  ["agents.add", "Researcher", { description: "Finds things", input: "Look first" }],
  ["history.show", "ab12cd34", 5],
  ["files.share", "ab12cd34"],
  ["team.list"],
];
test("every call asks for the same thing here as the command does on a computer", () => {
  const home = mkdtempSync(join(tmpdir(), "requests-"));
  writeFileSync(join(home, "emplio"), EZ, { mode: 0o755 });
  for (const [path, ...given] of CALLS) {
    const { args, flags, input } = inputs(path, given);
    const p = Bun.spawnSync([join(home, "emplio"), ...typed(path, args, flags), ...(path === "processes.add" ? ["-"] : [])], { env: { PATH: `${home}:${process.env.PATH}`, HOME: home, EZ_KEY: "k", EMPLIO_DATA: "1" }, stdin: input === null ? null : new TextEncoder().encode(input) });
    const m = /^([A-Z]+):k\t(.*)$/m.exec(p.stdout.toString());
    if (!m) throw new Error(`${path}: ${p.stdout}${p.stderr}`);
    const there = { tag: m[1]!, words: m[2]!.startsWith("@") ? Buffer.from(readFileSync(m[2]!.slice(1), "utf8"), "base64").toString().split("\0").slice(0, -1) : m[2]!.split("\t") };
    const here = request(path, args, flags, input)!;
    // the shell puts a line end after what it read
    expect([path, here.tag, here.words]).toEqual([path, there.tag, there.words.map((w) => w.replace(/\n$/, ""))]);
  }
}, 60_000);

test("a call written another way still says the same", () => {
  expect(inputs("tasks.add", [{ title: "Call Asha", due: "2026-12-26" }])).toEqual({ args: ["Call Asha"], flags: { due: "2026-12-26" }, input: null });
  expect(inputs("clients.update", ["Northwind", { "GST no": "27A", stage: "active" }])).toEqual({ args: ["Northwind", "GST no=27A"], flags: { stage: "active" }, input: null });
  expect(inputs("processes.start", ["annual-filing", { "AGM date": "2026-12-15" }, { client: "Northwind" }])).toEqual({ args: ["annual-filing"], flags: { agm_date: "2026-12-15", client: "Northwind" }, input: null });
  expect(inputs("processes.runs", ["--client Northwind Traders --all"])).toEqual({ args: [], flags: { client: "Northwind Traders", all: true }, input: null });
  expect(inputs("apps.run", ["gmail.search", { query: "from:asha" }])).toEqual({ args: ["gmail.search", { query: "from:asha" }], flags: {}, input: null });
});

test("an error raises, data comes as data, words as they are", () => {
  expect(answer("error: no client", false)).toEqual({ error: "error: no client" });
  expect(answer("usage: emplio tasks", true)).toEqual({ value: "usage: emplio tasks" });
  expect(answer('[{"a": 1}]\n', false)).toEqual({ value: [{ a: 1 }] });
  expect(answer("Added.\n", false)).toEqual({ value: "Added.\n" });
  const m = "added 2026-11-10-kickoff\t2026-11-10\tKickoff\nnotes: /work/company/meetings/2026-11-10-kickoff.md (write them there)";
  expect(answer(m, false)).toEqual({ value: { id: "2026-11-10-kickoff", slug: "2026-11-10-kickoff", path: "/work/company/meetings/2026-11-10-kickoff.md", said: m } });
});

test("a skill saved in the old ways reads in today's", () => {
  const old = skillShown("SKILL:k1\n# Reading\n1. `ez web read <url>` first.\n2. `ez browser`:\n   t = new_tab(\"https://a.com\")\nSKILL:k1\n");
  expect(old).toContain("1. `emplio.web.read(");
  expect(old).not.toMatch(/\bez |SKILL:/);
  expect(old).toContain("are from before");
  expect(skillShown("# Reading\nAn ez way: `emplio web read <url>`")).toBe('# Reading\nAn ez way: `emplio.web.read("<url>")`');
});

test("help is in the words a program writes", () => {
  expect(inCode("usage: emplio clients list [--stage <stage>] [--archived]   every client")).toBe('usage: emplio.clients.list({ stage?: "<stage>", archived?: true })   every client');
  expect(inCode("       emplio processes start <name> --client <name> [--<input> <value>]...   start one")).toBe('       emplio.processes.start("<name>", { client: "<name>", <input>?: "<value>" })   start one');
  expect(inCode("       emplio contacts archive <name> | restore <name>  (owner)")).toBe('       emplio.contacts.archive("<name>") | emplio.contacts.restore("<name>")  (owner)');
  expect(inCode("       emplio automations on|off <name>           turn it on")).toBe('       emplio.automations.on|off("<name>")           turn it on');
  expect(inCode('Run `emplio db sql "select 1" --limit 5`, or `--all`.')).toBe('Run `emplio.db.sql("select 1", { limit: 5 })`, or `all: true`.');
});
