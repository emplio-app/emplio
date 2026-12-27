// Saved tools: functions kept so the next job is one call, one file per area (toolset/mail.js) in the company's, the
// admins' or the person's own folder. Written and read here, on the server: a program that names one gets its file put in
// the room it runs in (code.ts). A tool belongs to no job: jobs keep a list of the names they use (job-tools.ts).
// Each looks like this, helpers above it without the two lines:
//   // risk: safe
//   // send(to, { cc }): Sends the reminder. Returns the message's id.
//   const send = async (to, { cc } = {}) => { ... };
import { type Node, parse } from "acorn";
import { TOOL_NAME, type ToolInfo, toolsetFiles, toolsIn, type Viewer } from "./toolset";
import type { Area } from "./code";
import { type Author, editFile } from "./gitea";
import { type Kept, namesUsed } from "./kept";

type Who = { workspaceId: string } & Viewer;
const AREA = /^[a-z][a-z0-9_]*$/;
const NAMES = /\bemplio\s*\.\s*tools\s*\.\s*([a-z][a-z0-9_]*)\s*\.\s*[A-Za-z]/g;
const areasIn = (text: string) => [...text.matchAll(NAMES)].map((m) => m[1]!);

// The areas a program can reach: those it names, those the functions it kept name, and those these files name
export async function areasFor(who: Who, js: string, kept: Kept): Promise<Area[]> {
  const next = [...new Set(areasIn([js, ...Object.values(kept)].join("\n")))];
  if (!next.length) return [];
  const files = await toolsetFiles(who);
  const done = new Map<string, Area>();
  for (let area = next.shift(); area; area = next.shift()) {
    if (done.has(area)) continue;
    const source = (await files.read(area)) ?? "";
    if (!source) continue;
    done.set(area, { area, source, tools: toolsIn(area, source).map((t) => ({ name: t.name.split(".")[1]!, risky: t.risk !== "safe" })) });
    next.push(...areasIn(source));
  }
  return [...done.values()];
}

const all = async (who: Who) => {
  const files = await toolsetFiles(who);
  const found = await Promise.all(files.areas().map(async (area) => toolsIn(area, (await files.read(area)) ?? "")));
  return found.flat();
};
const lineOf = (t: ToolInfo) => `emplio.tools.${t.name.split(".")[0]}.${t.signature}: ${t.description} [${t.risk}]`;

// emplio.tools.list(), search("words"), show("mail.send")
export async function toolsAsked(who: Who, sub: string, args: string[], code = false): Promise<string> {
  if (sub === "show") {
    const [name = ""] = args;
    const tool = (await all(who)).find((t) => t.name === name);
    if (!tool) return `error: no saved tool ${name}: emplio.tools.search("<words>") finds them`;
    const files = await toolsetFiles(who);
    return `${lineOf(tool)}${code ? `\n\n${(await files.read(name.split(".")[0]!)) ?? ""}` : ""}`;
  }
  if (sub !== "list" && sub !== "search") return `usage: emplio.tools.search("<words>"), list(), show("<area>.<name>", { code: true }), save(fn, { area, about, risk }), remove("<area>.<name>"); call one: emplio.tools.<area>.<name>(...)`;
  // any of the words, best match first; short ones (in, to, a) don't count
  const words = args.join(" ").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const tools = (await all(who))
    .map((t) => ({ t, hits: words.filter((w) => `${t.name} ${t.description}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").includes(w)).length }))
    .filter((x) => !words.length || x.hits)
    .sort((x, y) => y.hits - x.hits)
    .map((x) => lineOf(x.t));
  return tools.length ? tools.slice(0, words.length ? 20 : 300).join("\n") : words.length ? "(no saved tool like that)" : "(no saved tools yet)";
}

const read = (source: string) => parse(source, { ecmaVersion: "latest", sourceType: "module", allowAwaitOutsideFunction: true });
// where a file defines a name, the comment lines right above it included
function placeOf(file: string, name: string): { from: number; to: number; labelled: boolean } | null {
  for (const s of read(file).body) {
    const named = (s.type === "FunctionDeclaration" && s.id.name === name) || (s.type === "VariableDeclaration" && s.declarations.some((d) => d.id.type === "Identifier" && d.id.name === name));
    if (!named) continue;
    const above = /(?:^\/\/[^\n]*\n)+(?![\s\S])/m.exec(file.slice(0, s.start))?.[0] ?? "";
    return { from: s.start - above.length, to: s.end, labelled: /^\/\/ risk:/m.test(above) };
  }
  return null;
}
const without = (file: string, at: { from: number; to: number }) => `${file.slice(0, at.from).trimEnd()}\n\n${file.slice(at.to).trimStart()}`.trim();
const declared = (name: string, source: string) => (new RegExp(`^(async\\s+)?function\\s*\\*?\\s*${name}\\b`).test(source) ? source : `const ${name} = ${source};`);

// what Emplio gives every program: inside a tool already, so never handed to it
const GIVEN = /^(emplio|sdk|apps|browser|sh|bash|python|readFile|writeFile|waitUntil|print|log|fetch)$/;

function takes(source: string): string {
  const [s] = read(`(${source}\n)`).body;
  const f = s?.type === "ExpressionStatement" ? s.expression : null;
  if (f?.type !== "ArrowFunctionExpression" && f?.type !== "FunctionExpression") throw new Error("save takes a function: emplio.tools.save(fn, { area, about, risk })");
  const inputs = new Set<string>();
  const walk = (n: unknown, each: (n: Node & Record<string, unknown>) => void): void => {
    if (Array.isArray(n)) return n.forEach((x) => walk(x, each));
    if (!n || typeof n !== "object") return;
    if (typeof (n as Node).type === "string") each(n as Node & Record<string, unknown>);
    for (const v of Object.values(n)) walk(v, each);
  };
  const named = (p: unknown): void => {
    const n = p as { type: string; name: string; left: unknown; argument: unknown; elements: unknown[]; properties: { value?: unknown; argument?: unknown }[] } | null;
    if (n?.type === "Identifier") inputs.add(n.name);
    else if (n?.type === "AssignmentPattern") named(n.left);
    else if (n?.type === "RestElement") named(n.argument);
    else if (n?.type === "ArrayPattern") n.elements.forEach(named);
    else if (n?.type === "ObjectPattern") n.properties.forEach((x) => named(x.value ?? x.argument));
  };
  f.params.forEach(named);
  // ponytail: a name an inner function takes again counts as the input; tell them apart if one is ever refused for it
  const handed = [...inputs].filter((i) => GIVEN.test(i));
  walk(f.body, (n) => {
    const called = n.type === "CallExpression" ? (n.callee as { type: string; name: string }) : null;
    if (called?.type === "Identifier" && inputs.has(called.name)) handed.push(called.name);
  });
  if (handed.length) throw new Error(`a tool takes only plain details (a link, a quantity, a date), not "${handed[0]}": emplio, bash, python and other saved tools are there inside it already, so call them in it`);
  return f.params.map((p: Node) => `(${source}\n)`.slice(p.start, p.end).replace(/\s+/g, " ")).join(", ");
}

// emplio.tools.save(fn, { area, about, risk, bucket }): the function with the helpers of this session it uses
export async function saveTool(who: Who & { admin: boolean; userId: string }, author: Author, name: string, source: string, o: Record<string, unknown>, session: Record<string, string | null>, edit = editFile, clients: string[] = []): Promise<string> {
  const area = String(o.area ?? "");
  const about = String(o.about ?? o.description ?? "").replace(/\s+/g, " ").trim();
  const risk = String(o.risk ?? "");
  if (!AREA.test(area)) throw new Error('say its area, what it\'s about in one lowercase word: emplio.tools.save(fn, { area: "billing", about, risk })');
  if (!TOOL_NAME.test(`${area}.${name}`)) throw new Error("give the function a name: const sendReminder = async (...) => {...}");
  if (/^(tool|fn|func|function|helper|step|test|temp|tmp|main|run|do|it|[a-z])[_\d]*$/i.test(name)) throw new Error(`name it for what it does, so another job finds it: not ${name}, but addToCart or listUnpaid`);
  if (["save", "search", "show", "list", "remove", "help", "allow"].includes(area)) throw new Error("that area's name is taken: pick another");
  if (risk !== "safe" && risk !== "risky") throw new Error('risk is "safe" or "risky" (it submits, pays, sends or deletes where no app action asks: then it asks every run)');
  if (about.length < 15 || !/\b(returns?|gives? back|answers?)\b/i.test(about)) throw new Error('about says what it does and what it returns: { about: "Sends one invoice reminder. Returns the message id." }');
  const signature = takes(source);
  // what it uses from this session: functions come along, values are for whoever calls it
  const bring = new Map<string, string>();
  const need = [source];
  for (let one = need.pop(); one; one = need.pop())
    for (const n of namesUsed(`(${one}\n)`)) {
      if (n === name || bring.has(n) || !(n in session) || localTo(one, n)) continue;
      const has = session[n];
      if (!has || !/^(async\b|function\b|class\b|\(|[\w$]+\s*=>)/.test(has)) throw new Error(`${name} uses "${n}", a value from this job: make it an input, so it works for the next one too`);
      bring.set(n, has);
      need.push(has);
    }
  const fixed = clients.find((c) => c.length > 3 && [source, ...bring.values()].some((s) => new RegExp(`(?<![\\p{L}\\p{N}])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(s)));
  if (fixed) throw new Error(`${name} has the client "${fixed}" written in it: make that an input, so it works for any client`);
  const repo = o.bucket === "me" || !who.admin ? `me-${who.userId}` : o.bucket === "restricted" ? "restricted" : "company";
  const path = `toolset/${area}.js`;
  let refused = "";
  let before = false;
  await edit(who.workspaceId, repo, path, (text) => {
    let file = (text ?? `// Saved tools: ${area}`).trim();
    refused = "";
    const old = placeOf(file, name);
    before = !!old;
    if (old) file = without(file, old);
    for (const [n, s] of bring) {
      const at = placeOf(file, n);
      if (!at) file += `\n\n${declared(n, s)}`;
      else if (!at.labelled && file.slice(at.from, at.to).trim() !== declared(n, s)) refused = `${path} has another helper called ${n}: give yours a name of its own`;
    }
    if (refused) return [];
    file += `\n\n// risk: ${risk}\n// ${name}(${signature}): ${about}\n${declared(name, source)}\n`;
    read(file);
    return [{ path, content: file }];
  }, `Tool ${area}.${name}`, author);
  if (refused) throw new Error(refused);
  return `Saved tool ${area}.${name} (${risk}${before ? ", in place of the one before" : ""}${bring.size ? `, with ${[...bring.keys()].join(", ")}` : ""}). Call it: emplio.tools.${area}.${name}(${signature})`;
}
// a name the function itself declares (a parameter, a const of its own) isn't the session's
const localTo = (source: string, name: string) => {
  let own = false;
  const go = (n: unknown, declares: boolean): void => {
    if (!n || typeof n !== "object" || own) return;
    if (Array.isArray(n)) return n.forEach((x) => go(x, declares));
    const node = n as Node & Record<string, unknown>;
    if (typeof node.type !== "string") return;
    if (declares && node.type === "Identifier") return void (own ||= node.name === name);
    for (const [k, v] of Object.entries(node)) {
      if (declares && ((node.type === "Property" && k === "key") || (node.type === "AssignmentPattern" && k === "right"))) continue;
      go(v, declares ? k !== "right" : (k === "params" && /Function/.test(node.type)) || (k === "id" && node.type === "VariableDeclarator") || (k === "param" && node.type === "CatchClause") || (k === "id" && node.type === "FunctionDeclaration"));
    }
  };
  go(read(`(${source}\n)`).body, false);
  return own;
};

export async function removeTool(who: Who & { admin: boolean; userId: string }, author: Author, name: string): Promise<string> {
  const [area = "", fn = ""] = name.split(".");
  const files = await toolsetFiles(who);
  for (const repo of files.reposWith(area)) {
    let gone = false;
    if (repo !== `me-${who.userId}` && !who.admin) continue;
    await editFile(who.workspaceId, repo, `toolset/${area}.js`, (text) => {
      const at = text && placeOf(text, fn);
      if (!at) return [];
      gone = true;
      const left = without(text, at);
      return [{ path: `toolset/${area}.js`, content: toolsIn(area, left).length ? `${left}\n` : null }];
    }, `Remove tool ${name}`, author);
    if (gone) return `Removed ${name}`;
  }
  return `error: no saved tool ${name}`;
}
