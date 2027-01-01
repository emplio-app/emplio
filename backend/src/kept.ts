import { parse, type Node, type Pattern, type Program } from "acorn";

// A step's JavaScript, made ready to run (code.ts). Two things happen to it here.
// What it declares at its top is there for the chat's next steps, as in a notebook. Each step runs in a fresh, sealed
// room, so that's kept as source, name by name, and put back in front: it's there after a restart too. Lost: what only
// lives in memory (promises, things made by a class).
// And the slips every model makes are put right rather than told off: a call to Emplio left without its await, and
// backslashes in Python or shell text in backticks.
export type Kept = Record<string, string>;
// what's too big for that is kept as where it's stored instead (sandbox.ts storeValue): fetched by a step that uses its name
export const storedAs = (id: string) => `await emplio.output(${JSON.stringify(id)})`;
const STORED = /^await emplio\.output\("[^"]*"\)$/;
const MOST = 400_000;
// what a step made always has this much room, whatever is kept already, so a function (which can't be stored elsewhere)
// isn't lost to old data; up to ALL in total. What's kept and not used costs a step next to nothing
const ALWAYS = 50_000;
const ALL = 2_000_000;
const roomBeside = (unused: number) => Math.max(0, MOST - unused, Math.min(ALWAYS, ALL - unused));
// and of what's too big for that, kept in our storage instead (sandbox.ts): a run's whole answer may be 16 MB, up to 3 bytes a character
const MOST_STORED = 4_500_000;

// what a step calls that answers later; bash and the like take their text as it's written
const CALLS = new Set(["emplio", "bash", "sh", "python", "readFile", "writeFile", "sleep", "waitUntil", "map", "now"]);
const AS_WRITTEN = new Set(["bash", "sh", "python", "writeFile"]);

const namesIn = (p: Pattern | null): string[] => {
  if (!p) return [];
  if (p.type === "Identifier") return [p.name];
  if (p.type === "ObjectPattern") return p.properties.flatMap((x) => namesIn(x.type === "Property" ? x.value : x.argument));
  if (p.type === "ArrayPattern") return p.elements.flatMap(namesIn);
  if (p.type === "AssignmentPattern") return namesIn(p.left);
  return p.type === "RestElement" ? namesIn(p.argument) : [];
};

type Any = Node & Record<string, unknown>;
const isNode = (v: unknown): v is Any => !!v && typeof v === "object" && typeof (v as Any).type === "string";
const childrenOf = (n: Any) => Object.values(n).flatMap((v) => (Array.isArray(v) ? v.filter(isNode) : isNode(v) ? [v] : []));
const isGlobal = (n: Any) => n.type === "Identifier" && n.name === "globalThis";
// what's set as globalThis.rows = …: meant for the steps after, and told nowhere that it wasn't kept
function setOnGlobal(n: Any, found: string[] = []): string[] {
  const to = n.left as Any;
  if (n.type === "AssignmentExpression" && to.type === "MemberExpression" && !to.computed && isGlobal(to.object as Any)) found.push((to.property as Any).name as string);
  childrenOf(n).forEach((c) => setOnGlobal(c, found));
  return found;
}
// every name a piece of code reads (not the names of properties)
export function namesUsed(source: string): Set<string> {
  const found = new Set<string>();
  const go = (n: Any) => {
    if (n.type === "Identifier") found.add(n.name as string);
    if (n.type === "MemberExpression" && !n.computed) {
      // globalThis.rows is rows
      if (isGlobal(n.object as Any)) found.add((n.property as Any).name as string);
      return go(n.object as Any);
    }
    if (n.type === "Property" && !n.computed && !n.shorthand) return go(n.value as Any);
    childrenOf(n).forEach(go);
  };
  go(parse(source, { ecmaVersion: "latest", sourceType: "module", allowAwaitOutsideFunction: true }) as unknown as Any);
  return found;
}

const rootOf = (n: Any): string | null => (n.type === "Identifier" ? (n.name as string) : n.type === "MemberExpression" ? rootOf(n.object as Any) : null);
// where to put an await, and where text in backticks is to be taken as written
function slips(program: Program, source: string) {
  // what to put where: [from, to, text]
  const puts: [number, number, string][] = [];
  const go = (n: Any, up: Any | null, inAsync: boolean) => {
    if (/Function/.test(n.type)) inAsync = !!n.async;
    if (n.type === "CallExpression") {
      const callee = n.callee as Any;
      const root = rootOf(callee);
      if (root && CALLS.has(root) && (root === "emplio" ? callee.type === "MemberExpression" : callee.type === "Identifier")) {
        const text = (n.arguments as Any[])[root === "writeFile" ? 1 : 0];
        if (AS_WRITTEN.has(root) && text?.type === "TemplateLiteral") puts.push([text.start, text.start, "__asIs"]);
        // one of several done at once, or handed on as it is, is waited for there
        const then = up?.type === "MemberExpression" && up.object === n && ["then", "catch", "finally"].includes((up.property as Any).name as string);
        const waited = !up || then || ["AwaitExpression", "ArrayExpression", "ReturnStatement"].includes(up.type) || (up.type === "ArrowFunctionExpression" && up.body === n);
        if (inAsync && !waited) puts.push([n.start, n.start, "(await "], [n.end, n.end, ")"]);
      }
      // the room knows no languages or time zones: written the way the person's country does by the server
      const how = callee.type === "MemberExpression" && !callee.computed && !callee.optional && ((callee.property as Any).name as string);
      if (how && /^toLocale(Date|Time)?String$/.test(how)) puts.push([n.start, n.start, "__locale("], [source.lastIndexOf(".", (callee.property as Any).start), (n.arguments as Any[])[0]?.start ?? n.end - 1, `, "${how}"${(n.arguments as Any[]).length ? ", " : ""}`]);
    }
    childrenOf(n).forEach((c) => go(c, n, inAsync));
  };
  go(program as unknown as Any, null, true);
  return puts;
}

// Runs in the room: a value as the source that makes it again. Throws for what can't be
const SHOW = `const __show = (v, deep = 0) => {
  const __j = deep ? undefined : __json(v);
  if (__j !== undefined) return __j;
  if (deep > 30) throw 0;
  if (typeof v === "function") { const s = String(v); if (/\\[native code\\]|__host\\b/.test(s)) throw 0; return s; }
  if (typeof v === "bigint") return v + "n";
  if (v === null || typeof v !== "object") { if (typeof v === "symbol") throw 0; return typeof v === "string" ? JSON.stringify(v) : String(v); }
  if (Array.isArray(v)) return "[" + v.map((x) => __show(x, deep + 1)).join(",") + "]";
  if (v instanceof Date) return "new Date(" + v.getTime() + ")";
  if (v instanceof RegExp) return String(v);
  if (v instanceof Map || v instanceof Set) return "new " + (v instanceof Map ? "Map" : "Set") + "(" + __show([...v], deep + 1) + ")";
  if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) throw 0;
  return "{" + Object.entries(v).map(([k, x]) => {
    const s = __show(x, deep + 1);
    return typeof x === "function" && !/^(async\\s*)?(function|class|\\()|^(async\\s+)?[\\w$]+\\s*=>/.test(s) ? s : JSON.stringify(k) + ":" + s;
  }).join(",") + "}";
};`;

export class Unreadable extends Error {}

// Plain data, as most of what's kept is: read by the engine itself, in the room too, far faster than as source
const isJson = (source: string) => {
  if (!/^[[{"\d\-tfn]/.test(source)) return false;
  try {
    return JSON.parse(source), true;
  } catch {
    return false;
  }
};

// The step with what was kept in front, answering { out, kept, big, wrong }. big: what's too big to put in front, as JSON
export function withKept(js: string, kept: Kept): string {
  const HEAD = "export default async () => {\n";
  const read = (source: string) => {
    const program = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true });
    const [first] = program.body;
    if (program.body.length !== 1 || first?.type !== "ExportDefaultDeclaration" || first.declaration.type !== "ArrowFunctionExpression" || first.declaration.body.type !== "BlockStatement") throw new Error("a } too many");
    return { source, program, body: first.declaration.body.body };
  };
  let it: ReturnType<typeof read>;
  try {
    it = read(`${HEAD}${js}\n}`);
  } catch (e) {
    try {
      // with types in it
      it = read(new Bun.Transpiler({ loader: "ts" }).transformSync(`${HEAD}${js}\n}`));
    } catch {
      const at = (e as { loc?: { line: number; column: number } }).loc;
      const line = at && js.split("\n")[at.line - 2];
      throw new Unreadable(`SyntaxError: ${(e as Error).message.replace(/ \(\d+:\d+\)$/, "")}${line === undefined ? "" : ` (line ${at!.line - 1}: ${line.trim().slice(0, 200)})`}`);
    }
  }
  const puts = slips(it.program, it.source);
  if (puts.length) {
    let source = it.source;
    for (const [from, to, text] of puts.map((p, i) => ({ p, i })).sort((a, b) => b.p[0] - a.p[0] || b.i - a.i).map((x) => x.p)) source = source.slice(0, from) + text + source.slice(to);
    it = read(source);
  }
  const text = (n: Node) => it.source.slice(n.start, n.end);
  // only what this step uses, itself or through a function kept from before: putting all of it in front, and taking it
  // out again, cost every step of a chat with much data seconds. The rest stays as it is (untouched)
  const used = new Set<string>();
  let all = false;
  try {
    for (const next = [...namesUsed(it.source)]; next.length; ) {
      const n = next.pop()!;
      if (used.has(n)) continue;
      used.add(n);
      if (Object.hasOwn(kept, n) && !STORED.test(kept[n]!) && !isJson(kept[n]!)) next.push(...namesUsed(`(${kept[n]}\n)`));
    }
    // code made from text can use any name
    all = used.has("eval") || used.has("Function");
  } catch {
    all = true;
  }
  const names = new Set(Object.keys(kept).filter((n) => used.has(n) || (all && !STORED.test(kept[n]!))));
  const unused = Object.entries(kept).reduce((sum, [n, v]) => sum + (names.has(n) ? 0 : v.length), 0);
  const first: string[] = [];
  const rest: string[] = [];
  for (const s of it.body) {
    const at = `__line = ${s.loc!.start.line - 1};`;
    if (s.type === "VariableDeclaration") {
      for (const d of s.declarations) for (const n of namesIn(d.id)) names.add(n);
      rest.push(`;${at}(${s.declarations.map((d) => (d.init ? text(d) : `${text(d.id)} = undefined`)).join(", ")});`);
    } else if (s.type === "FunctionDeclaration" || s.type === "ClassDeclaration") {
      names.add(s.id.name);
      // a function can be called above where it's written
      (s.type === "FunctionDeclaration" ? first : rest).push(`;${s.id.name} = ${text(s)};`);
    } else if (s === it.body.at(-1) && s.type === "ExpressionStatement") {
      // a value on the last line is shown, as in a notebook
      rest.push(`;${at}return await (${text(s.expression)}\n);`);
    } else rest.push(`;${at}${text(s)}`);
  }
  for (const n of setOnGlobal(it.program as unknown as Any)) names.add(n);
  for (const n of names) if (n.startsWith("__")) names.delete(n);
  // Emplio's own names stay Emplio's in the steps after
  const list = [...names].filter((n) => !CALLS.has(n));
  const own = [...names].filter((n) => CALLS.has(n));
  return `${SHOW}
let __line = 0;
const __was = {};
${list.length ? `let ${list.join(", ")};` : ""}
${Object.entries(kept).filter(([n]) => list.includes(n)).map(([n, source]) => `try { ${isJson(source) ? `${n} = JSON.parse(__was.${n} = ${JSON.stringify(source)})` : `${n} = (${source}\n); __was.${n} = ${STORED.test(source) ? `__show(${n})` : JSON.stringify(source)}`}; } catch {${STORED.test(source) ? ` print("(${n}, set in an earlier step, couldn't be fetched: make it again)"); ` : ""}}`).join("\n")}
${used.has("globalThis") ? list.map((n) => `try { Object.defineProperty(globalThis, "${n}", { get: () => ${n}, set: (v) => { ${n} = v; }, configurable: true }); } catch {}`).join("\n") : ""}
const __sources = () => { const __a = {}; ${list.map((n) => `try { __a.${n} = __show(${n}); } catch { __a.${n} = null; }`).join(" ")} return __a; };
__host.sources = __sources;
const __kept = () => {
  const __k = __sources(), __b = {}, __v = { ${list.map((n) => `${n}: () => ${n}`).join(", ")} };
  // read and not changed: it's kept as it was, as what's not used is (untouched). Handing it all out again is the slow part
  const __size = { ${list.filter((n) => Object.hasOwn(kept, n)).map((n) => `${n}: ${kept[n]!.length}`).join(", ")} };
  let unused = ${unused};
  for (const n in __was) if (__k[n] === __was[n]) delete __k[n], (unused += __size[n]);
  let left = Math.max(0, ${MOST} - unused, Math.min(${ALWAYS}, ${ALL} - unused)), room = ${MOST_STORED};
  // the smallest first: functions stay, and what goes to storage is the biggest
  for (const [n, s] of Object.entries(__k).filter((x) => x[1] !== null).sort((x, y) => x[1].length - y[1].length)) {
    if (s.length <= left) { left -= s.length; continue; }
    __k[n] = null;
    try {
      const text = __json(__v[n]()) ?? JSON.stringify(__v[n](), (k, v) => { if (typeof v === "function" || v instanceof Map || v instanceof Set || v instanceof RegExp) throw 0; return v; });
      if (text.length <= room) (__b[n] = text), (room -= text.length);
    } catch {}
  }
  // one that's as the server gave it: by its number, the server has the text
  const out = (all) => { for (const n in all) if (all[n] !== null) all[n] = __came.get(all[n]) ?? __pack(all[n]); return all; };
  return { kept: out(__k), big: out(__b) };
};
let __out, __wrong = null;
try {
  __out = await (async () => {
${own.length ? `let ${own.join(", ")};` : ""}
${first.join("\n")}
${rest.join("\n")}
  })();
  await __host.settled();
} catch (e) { __wrong = { line: __line, name: e?.name ?? "Error", message: String(e?.message ?? e) }; }
if (__wrong) await __host.settled(true);
return { out: __pack(__host.text(__out)), wrong: __wrong, ...__kept() };`;
}

// What a step didn't use: still there for the next, as it was
export const untouched = (kept: Kept, all: Record<string, unknown>): Kept => Object.fromEntries(Object.entries(kept).filter(([n]) => !Object.hasOwn(all, n)));

// What to keep of what came back, and the names of what couldn't be
export function keepable(all: Record<string, string | null>, unused: Kept = {}): { kept: Kept; lost: string[] } {
  const kept: Kept = {};
  const lost: string[] = [];
  let left = roomBeside(Object.values(unused).reduce((sum, v) => sum + v.length, 0));
  for (const [name, source] of Object.entries(all)) {
    try {
      if (source === null || source.length > left) throw 0;
      if (!isJson(source)) parse(`(${source}\n)`, { ecmaVersion: "latest", allowAwaitOutsideFunction: false });
      kept[name] = source;
      left -= source.length;
    } catch {
      lost.push(name);
    }
  }
  return { kept, lost };
}
