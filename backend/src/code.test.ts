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
  readFile: say("readFile"), writeFile: say("writeFile"), save: say("save"),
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

test("a saved tool runs in the room, asking nothing itself; one that fails says which", async () => {
  const areas = [{ area: "mail", source: "const pad = (s) => '>' + s;\nconst send = async (to, { cc = null } = {}) => pad(to) + cc;\nasync function wipe() { return 1 }", tools: [{ name: "send" }, { name: "wipe" }] }];
  expect((await run('print(await emplio.tools.mail.send("a", { cc: "b" }), await emplio.tools.mail.wipe(1))', { areas })).output).toBe(">ab 1\n");
  expect(calls).toEqual([]);
  expect((await run("await emplio.tools.old.thing(2)", { areas })).output).toContain("no saved tool old.thing");
  expect((await run('await emplio.tools.mail.open("a")', { areas: [{ area: "mail", source: "const open = async (id) => { throw new Error(\"page changed\") };", tools: [{ name: "open" }] }] })).output).toContain("emplio.tools.mail.open stopped: page changed");
  await run("const helper = (x) => x * 2; const twice = (x) => helper(x); await emplio.tools.save(twice, { area: 'sums' })");
  expect(calls[0]!.slice(0, 3)).toEqual(["save", "twice", "(x) => helper(x)"]);
  expect((calls[0]![4] as Kept).helper).toBe("(x) => x * 2");
  // the same program can call it at once
  expect((await run("const six = () => 6; await emplio.tools.save(six, { area: 'sums' }); print(await emplio.tools.sums.six())")).output).toContain("6");
  expect(calls.map((c) => c[0])).toEqual(["save"]);
});

test("a value too big for the next step is stored, and its name works in the next ones", async () => {
  const stored: string[] = [];
  const store = async (json: string) => `id${(stored.includes(json) ? stored.indexOf(json) : stored.push(json) - 1) + 1}`;
  const fetched: string[] = [];
  const o = { store, host: { ...host, emplio: async (path: string, [id]: unknown[]) => {
    if (path !== "output") throw new Error("error: no client by that name");
    fetched.push(id as string);
    const v = stored[Number((id as string).slice(2)) - 1];
    if (!v) throw new Error("no kept output with that id");
    return JSON.parse(v);
  } } as Host };
  const big = "const t = { messages: [{ from: 'a', text: 'é'.repeat(500000), none: undefined }] }; const n = 1;";
  const size = "const size = () => t.messages[0].text.length;";
  kept = {};
  expect((await run(big + size, o)).output).toBe("");
  expect(JSON.parse(stored[0]!)).toEqual({ messages: [{ from: "a", text: "é".repeat(500000) }] });
  // fetched only by a step that uses it, by name or through a function, and stored once
  expect((await run("n + 1", o)).output).toBe("2\n");
  expect(fetched).toEqual([]);
  expect((await run("t.messages[0].from", o)).output).toBe("a\n");
  expect((await run("size()", o)).output).toBe("500000\n");
  expect([fetched, stored.length]).toEqual([["id1", "id1"], 1]);
  // still there after a step that can't be read, and after one that fails
  await run("const x = ;", o);
  expect((await run("t.messages.push(1); await emplio.clients.show('Zed')", o)).exitCode).toBe(1);
  expect((await run("t.messages.length", o)).output).toBe("2\n");
  // set again: small now, so it's kept as the rest is
  expect((await run("const t = 5; t", o)).output).toBe("5\n");
  expect(kept.t).toBe("5");
  // several that only together are too much
  await run("const a = 'x'.repeat(300000); const b = 'y'.repeat(300000);", o);
  expect((await run("a.length + b.length", o)).output).toBe("600000\n");
  // gone from storage: said so, and it can be made again
  kept = { t: 'await emplio.output("id99")' };
  expect((await run("typeof t", o)).output).toBe("(t, set in an earlier step, couldn't be fetched: make it again)\nundefined\n");
  // nowhere to put it, or not plain data: the old words
  kept = {};
  expect((await run(big, { store: async () => { throw new Error("down"); } })).output).toBe("(not kept for your next step, only plain values and functions are: t)\n");
  expect((await run("const m = new Map([[1, 'x'.repeat(500000)]]);", { store })).output).toContain("functions are: m)");
  // far too big to store: the step itself still ends well
  expect(await run("const h = 'x'.repeat(6000000);", { store })).toMatchObject({ exitCode: 0, output: "(not kept for your next step, only plain values and functions are: h)\n" });
}, 30_000);

test("what a step doesn't use is kept as it was, and found through a function, eval or a tool being saved", async () => {
  kept = {};
  await run('const big = Array.from({ length: 3000 }, (_, i) => ({ i, name: "row " + i }));\nconst rate = 3;\nconst times = (n) => n * rate;\nconst twice = (n) => times(n) * 2;\nlet count = 1;');
  const was = { ...kept };
  expect((await run("console.log(1)")).kept).toEqual(was);
  expect(JSON.stringify(kept)).toBe(JSON.stringify(was));
  // through two functions, by shorthand, in a template, and by a name only put together as it runs
  expect((await run("twice(2)")).output).toBe("12\n");
  expect((await run("console.log({ count }, `${big.length}`)")).output).toBe('{"count":1} 3000\n');
  const { output } = await run('eval("big.le" + "ngth")');
  expect(output).toMatch(/3000|eval/);
  // changed in place, and by a function that isn't handed it
  await run('big.push("last"); const up = () => { count++; };');
  await run("up()");
  expect((await run("[big.length, big.at(-1), count]")).output).toBe('[3001,"last",2]\n');
  // a step that fails loses nothing it didn't touch
  const failed = await run("twice(1); throw new Error('no')");
  expect(failed.exitCode).toBe(1);
  expect(Object.keys(kept).sort()).toEqual(["big", "count", "rate", "times", "twice", "up"]);
  await run("emplio.tools.save(twice, { area: 'sums', about: 'x' })");
  expect(Object.keys((calls.find((c) => c[0] === "save")![4] ?? {}) as object).sort()).toEqual(["rate", "times", "twice"]);
});

test("what's kept has one limit, used or not", async () => {
  kept = {};
  const store = async () => "11111111-1111-1111-1111-111111111111";
  await run('const one = "a".repeat(300000);', { store });
  await run('const two = "b".repeat(300000);', { store });
  expect(kept.one!.length).toBe(300002);
  expect(kept.two).toContain("emplio.output(");
  // full: a new function still stays, and the big value goes to storage before it
  await run('const three = "c".repeat(99000);', { store });
  expect((await run('const four = "d".repeat(90000); const help = () => 4;', { store })).output).toBe("");
  expect(kept.help).toBe("() => 4");
  expect(kept.four).toContain("emplio.output(");
  expect((await run("help()", { store })).output).toBe("4\n");
});

test("what a step only reads stays as it was, not handed out or stored again; any change to it is kept", async () => {
  kept = {};
  let stored = 0;
  const store = async () => `id${++stored}`;
  await run('const rows = [{ n: 1 }], seen = new Map([[1, 2]]), day = new Date(5), count = (x) => x + rows.length;');
  await run('const big = "a".repeat(450000);', { store });
  const before = kept;
  await run("count(1) + seen.size + day.getTime() + big.length", { store });
  expect(kept).toEqual(before);
  expect(stored).toBe(1);
  await run("rows[0].n = 2; const add = () => seen.set(3, 4); add(); day.setTime(9);");
  expect(kept).toMatchObject({ rows: '[{"n":2}]', seen: "new Map([[1,2],[3,4]])", day: "new Date(9)" });
}, 60_000);

test("any name a step picks is kept, ours never in its way", async () => {
  kept = {};
  const names = ["all", "big", "left", "room", "text", "n", "s", "k", "v", "sources", "used"];
  await run(names.map((n, i) => `const ${n} = [${i}];`).join("\n"));
  expect((await run(`[${names.join(", ")}].map((x) => x[0]).join()`)).output).toBe(`${names.map((_, i) => i).join()}\n`);
  const store = async (json: string) => (expect(JSON.parse(json).length).toBe(450000), "id1");
  for (const n of ["all", "big", "kept"]) (kept = {}), await run(`const ${n} = "a".repeat(450000);`, { store }), expect(kept[n]).toContain("emplio.output(");
}, 60_000);

test("what's set on globalThis is there for the next steps too, by either name, and in functions", async () => {
  kept = {};
  await run("globalThis.total = 5; globalThis.add = (n) => (globalThis.total += n); if (false) globalThis.later = 1; 1");
  expect(Object.keys(kept).sort()).toEqual(["add", "later", "total"]);
  expect((await run("add(2); [total, globalThis.total, typeof later]")).output).toBe('[7,7,"undefined"]\n');
  expect((await run("const total = globalThis.total ?? 0; const one = (total) => globalThis.total + total; [total, one(1)]")).output).toBe("[7,8]\n");
  kept = { rows: "[1,2]" };
  expect((await run("const r = globalThis.rows; r.length")).output).toBe("2\n");
});

test("big data comes and goes whole: letters of every kind, dates, gaps, and what's changed in it", async () => {
  kept = {};
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: i, t: 'say "é ₹ 😀" \u2028 \\ ' + i, none: null }));
  const text = "ab\n\ud83d ₹".repeat(900);
  const wrote: string[] = [];
  const big = { host: { ...host, emplio: async () => rows, readFile: async () => text, writeFile: async (_: string, t: string) => (wrote.push(t), "ok") } as unknown as Host };
  await run("const rows = await emplio.x.list(), t = await readFile('a'); await writeFile('b', t + '!'); await writeFile('c', JSON.stringify(rows)); 1", big);
  expect(wrote).toEqual([`${text}!`, JSON.stringify(rows)]);
  expect(kept).toEqual({ rows: JSON.stringify(rows), t: JSON.stringify(text) });
  await run("rows[0].when = new Date(7); rows[1].n = NaN; rows[2].f = () => 3; 1", big);
  expect((await run("[rows[0].when.getTime(), String(rows[1].n), rows[2].f(), rows[199].t, rows.length].join('|')")).output).toBe(`7|NaN|3|${rows[199]!.t}|200\n`);
  const out = await run("console.log(t); t");
  expect(out.output).toBe(`${text}\n${text}\n`);
});

test("a saved tool that isn't there: told which its area has", async () => {
  const areas = [{ area: "wa", source: "const chatLines = async (chat) => chat;", tools: [{ name: "chatLines", signature: "chatLines(chat)" }] }];
  expect((await run("await emplio.tools.wa.read_chat('x')", { areas })).output).toContain('no saved tool wa.read_chat. In wa: chatLines(chat): emplio.tools.search(');
});
