import { expect, test } from "bun:test";
import { type Host, runCode } from "./code";
import type { Kept } from "./kept";

const calls: unknown[][] = [];
const say = (name: string, answer: (...a: never[]) => unknown = () => "ok") => async (...a: unknown[]) => (calls.push([name, ...a]), (answer as (...a: unknown[]) => unknown)(...a));
const host = {
  emplio: say("emplio", ((path: string) => {
    if (path === "clients.list") return [{ slug: "acme", name: "Acme" }, { slug: "birch", name: "Birch" }];
    if (path === "clients.show") throw new Error("error: no client by that name");
    return "ok";
  }) as never),
  bash: say("bash", ((c: string) => c) as never),
  python: say("python", ((c: string) => c) as never),
  readFile: say("readFile"), writeFile: say("writeFile"), mayRun: say("mayRun"), save: say("save"),
} as unknown as Host;
let kept: Kept = {};
const run = async (js: string, o: Partial<Parameters<typeof runCode>[1]> = {}) => {
  calls.length = 0;
  const r = await runCode(js, { kept, host, seconds: 5, timezone: "Asia/Kolkata", ...o });
  kept = r.kept;
  return r;
};

test("what a step declares is there for the next one, and its last value is shown", async () => {
  expect((await run('const rows = await emplio.clients.list("a", { all: true });\nconst names = (r) => r.map((x) => x.name);\nnames(rows)')).output).toBe('["Acme","Birch"]\n');
  expect(calls).toEqual([["emplio", "clients.list", ["a", { all: true }]]]);
  expect((await run("console.log(names(rows).length, rows[0])")).output).toBe('2 {"slug":"acme","name":"Acme"}\n');
  expect((await run("const rows = 3; rows + 1")).output).toBe("4\n");
});

test("a forgotten await is put in, and one left running is waited for", async () => {
  expect((await run('const all = emplio.clients.list();\nemplio.tasks.add("x");\nconsole.log(all.length, emplio.clients.list().length)')).output).toBe("2 2\n");
  const r = await run('[1, 2].forEach((n) => emplio.tasks.add("t" + n)); "done"');
  expect(calls.length).toBe(2);
  expect(r.output).toBe("done\n");
  expect((await run('const [a, b] = await Promise.all([emplio.clients.list(), bash("ls")]); a.length + b')).output).toBe("2ls\n");
});

test("an error says its line, keeps what was printed and set, and can be caught", async () => {
  const r = await run('const before = 1;\nconsole.log("one");\nawait emplio.clients.show("Zed");\nconsole.log("two")');
  expect(r.exitCode).toBe(1);
  expect(r.output).toBe('one\n  line 3: await emplio.clients.show("Zed");\nError: error: no client by that name\n');
  expect(r.kept.before).toBe("1");
  expect((await run('try { await emplio.clients.show("Zed") } catch (e) { print("no", e.message) }')).output).toBe("no error: no client by that name\n");
  expect((await run('[1].forEach(() => emplio.clients.show("Zed"))')).exitCode).toBe(1);
  const s = await run("const a = 1;\nconst b = ;");
  expect(s.output).toContain("line 2: const b = ;");
  expect((await run("import json\nprint(json.dumps(1))")).output).toContain("Python goes in python(");
});

test("text for bash and Python in backticks is taken as it's written", async () => {
  const n = 4;
  await run("const n = 4; await python(`print(\"a\\n\", ${n}, r'\\d')`); await bash(`echo \\${HOME} \\`date\\``)");
  expect(calls[0]![1]).toBe(`print("a\\n", ${n}, r'\\d')`);
  expect(calls[1]![1]).toBe("echo ${HOME} `date`");
});

test("money and dates are written the person's way", async () => {
  expect((await run('(1234567.5).toLocaleString("en-IN")')).output).toBe("12,34,567.5\n");
  expect((await run('new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(150000)')).output).toBe("₹1,50,000\n");
  expect((await run('new Date("2026-12-24T20:00:00Z").toLocaleDateString("en-GB")')).output).toBe("25/12/2026\n");
  // web addresses: the next page of a list, and a query changed
  expect((await run('new URL("page-2.html", "https://a.com/books/index.html").href')).output).toBe("https://a.com/books/page-2.html\n");
  expect((await run('const u = new URL("https://a.com/x?q=1&p=2"); u.searchParams.set("p", "a b"); u.hash = "top"; print(u.href, u.searchParams.get("q"), `${new URLSearchParams({ a: 1, b: "é" })}`)')).output).toStartWith("https://a.com/x?q=1&p=a+b#top 1 a=1&b=%C3%A9\n");
  expect((await run('new URL("nope")')).output).toContain("not a web address: nope");
  expect((await run("now().date.length")).output).toBe("10\n");
});

test("it stops at its limit, keeping what it printed", async () => {
  const r = await run('print("begun"); await sleep(20)', { seconds: 1 });
  expect(r.exitCode).toBe(124);
  expect(r.output).toStartWith("begun\n[stopped after 1 seconds");
  const stop = new AbortController();
  setTimeout(() => stop.abort(), 200);
  expect(run("await sleep(20)", { signal: stop.signal })).rejects.toThrow();
});

test("a value that isn't there stops the call, and data reads as data in text", async () => {
  expect((await run("const m = {}; await writeFile(m.path, 'x')")).output).toContain("input 1 is undefined");
  expect((await run("await emplio.tasks.done(({}).id, 'x')")).output).toContain("emplio.tasks.done: input 1 is undefined");
});

test("a saved tool runs in the room; a risky one asks first; one that fails says which", async () => {
  const areas = [{ area: "mail", source: "const pad = (s) => '>' + s;\nconst send = async (to, { cc = null } = {}) => pad(to) + cc;\nasync function wipe() { return 1 }", tools: [{ name: "send", risky: false }, { name: "wipe", risky: true }] }];
  expect((await run('print(await emplio.tools.mail.send("a", { cc: "b" }), await emplio.tools.mail.wipe(1))', { areas })).output).toBe(">ab 1\n");
  expect(calls).toEqual([["mayRun", "mail.wipe", [1]]]);
  expect((await run("await emplio.tools.old.thing(2)", { areas })).output).toContain("no saved tool old.thing");
  expect((await run('await emplio.tools.mail.open("a")', { areas: [{ area: "mail", source: "const open = async (id) => { throw new Error(\"page changed\") };", tools: [{ name: "open", risky: false }] }] })).output).toContain("emplio.tools.mail.open stopped: page changed");
  await run("const helper = (x) => x * 2; const twice = (x) => helper(x); await emplio.tools.save(twice, { area: 'sums' })");
  expect(calls[0]!.slice(0, 3)).toEqual(["save", "twice", "(x) => helper(x)"]);
  expect((calls[0]![4] as Kept).helper).toBe("(x) => x * 2");
  // the same program can call it at once, a risky one only after asking
  expect((await run("const six = () => 6; await emplio.tools.save(six, { area: 'sums', risk: 'risky' }); print(await emplio.tools.sums.six())")).output).toContain("6");
  expect(calls.map((c) => c[0])).toEqual(["save", "mayRun"]);
});

test("a value too big for the next step is stored, and comes back as it was", async () => {
  const stored: string[] = [];
  const store = async (json: string) => `id${stored.push(json)}`;
  const big = "const t = { messages: [{ from: 'a', text: 'é'.repeat(500000), none: undefined }] }; const n = 1;";
  kept = {};
  const r = await run(big, { store });
  expect(r.output).toBe('(t is too big to carry over. It\'s kept: `await emplio.output("id1")` gives it to your next program)\n');
  expect(Object.keys(r.kept)).toEqual(["n"]);
  expect(JSON.parse(stored[0]!)).toEqual({ messages: [{ from: "a", text: "é".repeat(500000) }] });
  // several that only together are too much: what fits stays
  const two = await run("const a = 'x'.repeat(300000); const b = 'y'.repeat(300000);", { store });
  expect(Object.keys(two.kept)).toEqual(["n", "a"]);
  expect(two.output).toStartWith("(b is too big");
  // told after an error too: that's when it's looked for again
  kept = {};
  const failed = await run(big + " await emplio.clients.show('Zed')", { store });
  expect(failed.exitCode).toBe(1);
  expect(failed.output).toContain("(t is too big");
  // nowhere to put it, or not plain data: the old words
  kept = {};
  expect((await run(big, { store: async () => { throw new Error("down"); } })).output).toBe("(not kept for your next step, only plain values and functions are: t)\n");
  expect((await run("const m = new Map([[1, 'x'.repeat(500000)]]);", { store })).output).toContain("functions are: m)");
  // far too big to store: the step itself still ends well
  expect(await run("const h = 'x'.repeat(6000000);", { store })).toMatchObject({ exitCode: 0, output: "(not kept for your next step, only plain values and functions are: h)\n" });
}, 30_000);
