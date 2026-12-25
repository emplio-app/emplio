import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { answer, bare, carried, changes, commands, forget, quickRun, runsHere } from "./quick";
import { EZ } from "./sandbox";

// a step run here, with answers given by hand; what it asked for
async function step(code: string, answers: Record<string, string | null | Error> = {}, chat = crypto.randomUUID()) {
  const asked: { tag: string; words: string[] }[] = [];
  const ran = await quickRun(chat, code, {
    seconds: 30,
    later: (tag, words) => `[later ${tag} ${words.join(" ")}]`,
    ask: async (tag, words, path) => {
      asked.push({ tag, words });
      const a = path in answers ? answers[path]! : "ok";
      if (a instanceof Error) throw a;
      return a;
    },
  });
  return { ran, asked };
}

// The same calls through the real library and command line, as on a computer: each must become the same request
const CALLS = [
  'emplio.clients.list(stage="active", archived=False)',
  'emplio.clients.add("Northwind", "Fee=5000", stage="prospect", handler="me", force=True)',
  'emplio.clients.update("northwind", updated_at="2026-12-01T00:00:00Z", private="no")',
  'emplio.notes.add("Prefers email", client="Northwind", from_="prefers email")',
  'emplio.meetings.list(with_="Asha")',
  'emplio.tasks.add("Send it", to="me", due="2026-12-26", client=None, notes="a\\nb")',
  'emplio.tasks.list(all=True, who=None)',
  'emplio.processes.start("payment-chase", client="Northwind", amount=85000, due_date="2026-12-01")',
  'emplio.processes.add("onboarding", input="---\\ntitle: x\\n---")',
  'emplio.automations.update("daily", input="---\\nwhen: manual\\n---\\nhi")',
  'emplio.apps.run("gmail.send_email", {"to": "a@example.com", "n": 1.5, "ok": True, "x": None, "list": [1, 2]}, account="work")',
  'emplio.apps.run("gmail.send_email", input="{}", account="work")',
  'emplio.apps.actions("gmail", "send")',
  'emplio.apps.help()',
  'emplio.mcp.call("linear", "list_issues", {"q": "a"})',
  'emplio.db.sql("select 1", limit=5)',
  'emplio.db.script(input="create table a(x)")',
  'emplio.web.search("ca firms", n=8, site="a.com,b.com")',
  'emplio.web.read("https://a.example", "https://b.example")',
  'emplio.plan.set("one", "two")',
  'emplio.plan.set(["one", "two"])',
  'emplio.plan.done(1, 2)',
  'emplio.ask("Which?", "*A", "B", multi=True)',
  'emplio.ask("OK?", "Yes", input="the draft\\n")',
  'emplio.hand("Researcher", new=True, input="Find three\\nsuppliers")',
  'emplio.hand("ab12cd34", input="Carry on")',
  'emplio.threads.stop("ab12cd34")',
  'emplio.report("it broke", input="how")',
  'emplio.agents.add("Researcher", description="Finds things", input="Look first")',
  'emplio.agents.learn("researcher", "one line")',
  'emplio.history.show("ab12cd34", 5)',
  'emplio.channels.send("a@example.com", "hi")',
  'emplio.settings.set("checkIns", "off")',
  'emplio.activity("invoice", who="me")',
  'emplio.files.share("ab12cd34")',
  'emplio.skills.find("gst")',
  'emplio.logins.list()',
  'emplio.team.list()',
];
test("every call asks for the same thing here as on a computer", async () => {
  const home = mkdtempSync(join(tmpdir(), "quick-"));
  writeFileSync(join(home, "emplio"), EZ, { mode: 0o755 });
  const p = Bun.spawnSync(["python3", "-c", `import emplio\n${CALLS.map((c) => `print("==")\n${c}`).join("\n")}`], {
    env: { PATH: `${home}:${process.env.PATH}`, HOME: home, EZ_KEY: "k", PYTHONPATH: join(import.meta.dir, "python/py") },
  });
  expect(p.stderr.toString()).toBe("");
  const there = p.stdout.toString().split("==\n").slice(1).map((block) => {
    const m = /^([A-Z]+):k\t(.*)$/m.exec(block)!;
    return { tag: m[1]!, words: m[2]!.startsWith("@") ? Buffer.from(readFileSync(m[2]!.slice(1), "utf8"), "base64").toString().split("\0").slice(0, -1) : m[2]!.split("\t") };
  });
  const here = [];
  for (const c of CALLS) here.push((await step(c)).asked[0]!);
  // a shell drops the blank line at the end of what it read
  const same = (r: { tag: string; words: string[] }) => ({ tag: r.tag, words: r.words.map((w) => w.replace(/\n+$/, "").replaceAll('": ', '":').replaceAll(', "', ',"').replaceAll("1, 2", "1,2")) });
  expect(here.map(same)).toEqual(there.map(same));
}, 60_000);

test("only a step it can do for certain runs here", async () => {
  for (const code of [
    "print(emplio.clients.list())",
    "import json, re, datetime\nfor c in emplio.clients.list():\n    print(f\"{c['name']:<10}\", datetime.date.today())",
    'emplio.hand("Designer", input="Open (the site) emplio.browser.open and sh(ls) it, don\'t stop")',
    "x = emplio.web.read('https://emplio.app/for/x')  # don't open (it)\nprint(len(x))",
  ]) expect([code, await runsHere(code)]).toEqual([code, true]);
  for (const code of [
    "print(1)",
    "print(rows, emplio.clients.list())",
    'print(sh("ls"), emplio.clients.list())',
    'open("/work/x").read(); emplio.clients.list()',
    "import pandas as pd\nemplio.clients.list()",
    "from tools.gmail import send\nemplio.clients.list()",
    'emplio.browser.open("https://a.example")',
    "emplio.map(emplio.web.read, ['a'])",
    'emplio.apps.run("gmail.send_email", {"attachment": {"file": "/work/out/a.pdf"}})',
    'emplio.files.show("report.pdf")',
    'emplio.files.get("ab12cd34")',
    "emplio.clients.list(",
    'print(f"{open(chr(97)).read()}", emplio.clients.list())',
  ]) expect([code, await runsHere(code)]).toEqual([code, false]);
  expect(commands(bare("emplio.clients.list(); emplio.ask('emplio.sh?')"))).toEqual(["clients.list", "ask"]);
});

test("answers come as data, a refusal raises, and the output is what was printed", async () => {
  const { ran } = await step(
    `rows = emplio.clients.list()
print(len(rows), rows[0]["name"])
try:
    emplio.clients.show("nobody")
except Exception as e:
    print("caught", e)
emplio.clients.add("x")`,
    { "clients.list": '[{"name": "Northwind"}]', "clients.show": "error: no client nobody", "clients.add": "error: there's already one" },
  );
  expect(ran!.exitCode).toBe(1);
  expect(ran!.output).toContain("1 Northwind\ncaught error: no client nobody\n");
  expect(ran!.output).toEndWith("EmplioError: error: there's already one");
  expect((await step("emplio.clients.list()")).ran!.output).toBe("(no output: print what you need to see)");
  expect(answer("usage: emplio apps ...", true)).toEqual({ value: "usage: emplio apps ..." });
});

test("a hand-off, or what waits for their OK, keeps its place for after the run", async () => {
  const { ran } = await step('print("a")\nr = emplio.hand("Designer", input="b")\nprint(r)', { hand: null });
  expect(ran!.output).toBe("a\n[later WORK hand Designer b]\nemplio hand: its answer comes after this run, below the output.");
});

test("what a step sets is there for the next one, here or on the computer", async () => {
  const chat = crypto.randomUUID();
  const list = { "clients.list": '[{"name": "Northwind"}]' };
  await step('import datetime\nrows = emplio.clients.list()\nday = datetime.date(2026, 1, 2)\ndef first(r):\n    """The first name."""\n    return r[0]["name"]\n', list, chat);
  expect((await step('print(first(rows), day); emplio.plan.done(1)', {}, chat)).ran!.output).toBe("Northwind 2026-01-02");
  const code = carried(chat, "print(rows)");
  const p = Bun.spawnSync(["python3", "-c", `${code}print(first(rows), day)`]);
  expect([p.stdout.toString().trim(), p.stderr.toString()]).toEqual(["Northwind 2026-01-02", ""]);
  // it lives there now: a step that reads it goes there too
  expect(carried(chat, "")).toBe("");
  expect((await step("print(rows, emplio.plan.done(1))", {}, chat)).ran).toBeNull();
  forget(chat);
});

test("Python it doesn't know goes to the computer, unless something was already changed", async () => {
  // no classes of its own that are errors
  const odd = "class Bad(Exception):\n    pass\n";
  expect((await step(`emplio.clients.list()\n${odd}`)).ran).toBeNull();
  const after = (await step(`emplio.tasks.add("x")\n${odd}`)).ran!;
  expect(after.exitCode).toBe(1);
  expect(changes("tasks.add", [])).toBe(true);
  expect(changes("db.sql", ["select 1"])).toBe(false);
  expect(changes("db.sql", ["delete from a"])).toBe(true);
});

test("it can't reach anything of ours, and stops when told", async () => {
  expect((await step("emplio.clients.list()\nimport os\nprint(os.environ)")).ran).toBeNull();
  const stop = new AbortController();
  const waiting = quickRun(crypto.randomUUID(), "emplio.web.read('a')", { seconds: 30, later: () => "", signal: stop.signal, ask: () => new Promise(() => {}) });
  setTimeout(() => stop.abort(new Error("stopped")), 100);
  await expect(waiting).rejects.toThrow("stopped");
});
