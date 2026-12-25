// Quick steps: Python that only asks Emplio things (records, tasks, apps, the web) and works with the answers runs right
// here, in a sealed-in Python of our own (Monty: no files, no network, nothing but what it's handed), instead of on the
// person's computer. Same code, same `emplio` library, same answers: only the trip there and back is gone. Whatever it
// can't do for certain (files, shell, the browser, saved tools, other libraries, a name set on the computer) goes to the
// computer as before: that's decided before anything runs, by Monty's own checker, never by trying.
import { Monty, MontyComplete, MontyRuntimeError, MontyTypingError, type MontySession, NameLookupSnapshot, FunctionSnapshot } from "@pydantic/monty";

// each area the server answers alone: the tag its requests carry (sandbox.ts EZ). keep: its name goes in the request too;
// leaf: a command by itself, with nothing under it
type Area = { tag: string; keep?: boolean; leaf?: boolean };
const RECORDS: Area = { tag: "CLIENT", keep: true };
const AREAS: Record<string, Area> = {
  clients: RECORDS, contacts: RECORDS, projects: RECORDS, services: RECORDS, meetings: RECORDS, notes: RECORDS,
  tasks: { tag: "TASK" }, processes: { tag: "PROC" }, automations: { tag: "AUTO" }, agents: { tag: "AGENTS" }, team: { tag: "TEAM" },
  apps: { tag: "APPS" }, mcp: { tag: "MCP" }, web: { tag: "WEB" }, db: { tag: "DB" }, logins: { tag: "LOGIN" }, settings: { tag: "SETTINGS" },
  history: { tag: "HIST" }, channels: { tag: "CHAN" }, plan: { tag: "PLAN" }, threads: { tag: "WORK" }, files: { tag: "FILES" }, skills: { tag: "SKILLS" },
  hand: { tag: "WORK", keep: true, leaf: true }, ask: { tag: "ASK", leaf: true }, report: { tag: "REPORT", leaf: true }, activity: { tag: "ACT", leaf: true }, search: { tag: "SEARCH", leaf: true },
};
// put a file on the computer for the step to open, or are read there; and the team's changes, which are asked another way
const THERE = /^(files\.get|skills\.show|db\.(export|import)|team\.(?!list$).*)$/;

// the code without its comments and what's inside its plain strings (a brief says "open (the page)"); an f-string runs code
export const bare = (code: string) =>
  code.replace(/#[^\n]*|(?<!\w)([a-zA-Z]{0,2})("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')/g, (all, prefix?: string) =>
    prefix === undefined ? "" : /f/i.test(prefix) ? all : '""');

// every emplio command a step names, "clients.list"; null when one of them isn't for here
export function commands(code: string): string[] | null {
  const found = new Set<string>();
  for (const m of bare(code).matchAll(/(?<![\w./@-])emplio\s*\.\s*([a-z_]+)(?:\s*\.\s*([a-z_]+))?/g)) {
    // our own web address in some text
    if (/^(app|ai|com|io)$/.test(m[1]!)) continue;
    const area = AREAS[m[1]!];
    if (!area || (!area.leaf && !m[2])) return null;
    const path = area.leaf ? m[1]! : `${m[1]}.${m[2]}`;
    if (THERE.test(path)) return null;
    found.add(path);
  }
  return [...found];
}

// what only looks: when nothing but these was asked, a step that turned out to need the computer can start over there
const LOOKS = /^(list|show|search|actions|info|accounts|help|tables|read|answer|runs|find|similar|tools|use)$/;
export const changes = (path: string, args: unknown[]) => {
  const [area, sub] = path.split(".");
  if (area === "search" || area === "activity") return false;
  if (path === "db.sql") return !/^\s*select\b/i.test(String(args[0] ?? ""));
  return !LOOKS.test(sub ?? "");
};

const word = (v: unknown): string => (v === null ? "None" : typeof v === "object" ? JSON.stringify(v) : String(v));
// a call as the server's request: its tag and words (python/py/emplio _words, and what EZ does with input). Null: not for here
export function request(path: string, args: unknown[], flags: Record<string, unknown>, input: string | null): { tag: string; words: string[] } | null {
  const [area = "", sub] = path.split(".");
  const a = AREAS[area];
  if (!a) return null;
  if (area === "plan" && args.length === 1 && Array.isArray(args[0])) args = args[0];
  // a "-" of their own for "read it from the input"
  if (input !== null && args.at(-1) === "-") args = args.slice(0, -1);
  // a brief, an agent's instructions: after the flags
  const last = area === "hand" || path === "agents.add" || path === "agents.update";
  const words = [...(a.keep ? [area] : []), ...(sub ? [sub.replace(/_+$/, "").replaceAll("_", "-")] : []), ...args.map(word)];
  // emplio.hand reads as its own command
  if (input !== null) {
    if (area === "ask") words.unshift("--text", input);
    else if (["db.sql", "db.script", "automations.add", "automations.update", "processes.add", "processes.update", "apps.run", "mcp.call", "plan.set", "threads.notify", "report"].includes(path)) words.push(input);
    else if (!last) return null;
  }
  for (const [k, v] of Object.entries(flags)) {
    if (v === null && (k === "client" || k === "project") && area === "tasks") words.push(`--${k}`, "none");
    if (v === null || v === false) continue;
    const flag = `--${k.replace(/_+$/, "").replaceAll("_", "-")}`;
    if (v === true) words.push(flag);
    else words.push(flag, k === "skills" && Array.isArray(v) ? v.join(",") : word(v));
  }
  if (last && input !== null) words.push(input);
  return { tag: a.tag, words };
}

const PRELUDE = `import json, re
class _Area:
    pass
def _mk(path):
    def go(*args, input=None, **flags):
        got = json.loads(_ez(path, json.dumps(list(args)), json.dumps(flags), input))
        if "error" in got: raise RuntimeError(got["error"])
        return got["value"]
    return go
def _need(paths):
    for p in paths:
        a = p.split(".")
        if len(a) == 1:
            setattr(emplio, a[0], _mk(p))
        else:
            if not hasattr(emplio, a[0]): setattr(emplio, a[0], _Area())
            setattr(getattr(emplio, a[0]), a[1], _mk(p))
emplio = _Area()
`;
// what a step set, written out so Python can read it back: for the computer, when a later step goes there
const VALUES = `__o = {}
for __k, __v in list(locals().items()):
    if __k.startswith("_") or __k in ("emplio", "json", "re"): continue
    try:
        __r = repr(__v)
        __o[__k] = __r if eval(__r) == __v else None
    except Exception:
        __o[__k] = None
print(json.dumps(__o))`;

const MB = 1024 * 1024;
let pool: Promise<Monty | null> | undefined;
// a system Monty doesn't run on (it ships a program per system): every step goes to the computer, as before
const monty = () => (pool ??= Monty.create({ maxProcesses: 8, checkoutTimeout: 5 }).catch((error) => (console.error("quick steps are off:", (error as Error).message), null)));

// what a chat's quick steps have set, for its next one. In memory: after a restart those names are unknown here, so the
// step goes to the computer, which says the session is new, as it does after its own restarts
type Kept = { state: Uint8Array; names: string[]; values: Record<string, string | null>; defs: Map<string, string>; imports: Set<string> };
const kept = new Map<string, Kept>();
const CHATS = 500;
export const forget = (chat: string) => void kept.delete(chat);

// needs the computer whatever the checker says: files, shell, the browser, saved tools, waiting, many at once
const ELSEWHERE = /\bopen\s*\(|(?<![.\w])help\s*\(|\binput\s*\(|\b(eval|exec|compile|globals|vars|__import__)\s*\(|^\s*(from\s+emplio\b|import\s+(?!emplio\s*$).*\bemplio\b)/m;
const MODULES = /^\s*(?:import|from)\s+(?!(?:json|re|datetime|math|decimal|collections|itertools|functools|statistics|string|textwrap|emplio|random|time|base64|csv|difflib|html|typing|copy|operator)\b)\w/m;
// what a file on the computer is asked for by: a path of ours in an app's input, a file shown by its name
const FILES = /emplio\.(apps\.run|mcp\.call)[\s\S]*(\/work\/|["']file["'])|emplio\.files\.show\(\s*(?!f?["'][0-9a-f]{8}\b)/;

// Could this step run here? Names it reads must be set in it, or by an earlier quick step of the chat.
export async function runsHere(code: string, known: string[] = []): Promise<boolean> {
  const plain = bare(code);
  if (code.length > 200_000 || ELSEWHERE.test(plain) || MODULES.test(plain) || FILES.test(code)) return false;
  if (!commands(code)?.length) return false;
  const p = await monty();
  if (!p) return false;
  const s = await p.checkout({
    typeCheck: true,
    typeCheckFormat: "concise",
    typeCheckStubs: ["from typing import Any", ...["emplio", "json", "re", ...known].map((n) => `${n}: Any`)].join("\n"),
    limits: { maxMemory: 256 * MB, maxFeedDurationSecs: 2 },
  });
  try {
    // the last line is always wrong, so the checker stops it: nothing here ever runs
    await s.feedRun(`${code}\n__only_checked__\n`);
    return false;
  } catch (e) {
    if (!(e instanceof MontyTypingError)) return false;
    return !e.display().split("\n").some((l) => /\[(unresolved-reference|unresolved-import|import-not-found|invalid-syntax)\]/.test(l) && !l.includes("__only_checked__"));
  } finally {
    await s.close().catch(() => {});
  }
}

// each top-level function and import of a step, as written
function defined(code: string) {
  const defs = new Map<string, string>();
  const imports = new Set<string>();
  const lines = code.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^(import|from)\s/.test(lines[i]!) && !/^import\s+emplio\s*$/.test(lines[i]!)) imports.add(lines[i]!);
    const m = /^def\s+(\w+)/.exec(lines[i]!);
    if (!m) continue;
    let from = i;
    while (from > 0 && lines[from - 1]!.startsWith("@")) from--;
    let to = i + 1;
    while (to < lines.length && (/^(\s|$|#|\))/.test(lines[to]!))) to++;
    defs.set(m[1]!, lines.slice(from, to).join("\n").trimEnd());
  }
  return { defs, imports };
}

// What earlier quick steps of this chat set, as code for the computer's own session: it's where they live from then on.
const CARRY = 500_000;
export function carried(chat: string, code: string): string {
  const k = kept.get(chat);
  if (!k) return "";
  kept.delete(chat);
  let room = CARRY;
  const said = (n: string) => new RegExp(`\\b${n}\\b`).test(code);
  const values = Object.entries(k.values)
    .filter((v): v is [string, string] => v[1] !== null && !k.defs.has(v[0]))
    .sort((a, b) => Number(said(b[0])) - Number(said(a[0])))
    .filter(([, v]) => (room -= v.length) > 0);
  const lines = [...(values.some(([, v]) => v.includes("datetime.")) ? ["import datetime"] : []), ...(values.some(([, v]) => v.includes("Decimal(")) ? ["from decimal import Decimal"] : []), ...k.imports, ...values.map(([n, v]) => `${n} = ${v}`), ...k.defs.values()];
  return lines.length ? `${lines.join("\n")}\n` : "";
}

// "error:" and "usage:" answers raise, JSON comes as data, anything else as text (python/py/emplio _run, _parse)
export function answer(text: string, helped: boolean): { value: unknown } | { error: string } {
  const t = text.trim();
  if (!helped && /^(error|usage):/.test(t)) return { error: t };
  if (/^["[{]/.test(t) || /^(null|true|false|-?\d+(\.\d+)?)$/.test(t)) {
    try {
      return { value: JSON.parse(t) };
    } catch {}
  }
  return { value: t ? text : "" };
}

export class NeedsComputer extends Error {}
export type Ran = { exitCode: number; output: string };
// Run a step here, or null when it belongs on the computer. ask answers one request: its text, or null when it's finished
// after the run (a hand-off, something that waits for their OK); later: the line that marks its place in the output.
export async function quickRun(
  chat: string,
  code: string,
  o: { ask: (tag: string, words: string[], path: string) => Promise<string | null>; later: (tag: string, words: string[]) => string; timezone?: string; seconds: number; signal?: AbortSignal },
): Promise<Ran | null> {
  const before = kept.get(chat);
  if (!(await runsHere(code, before?.names).catch(() => false))) return null;
  const p = (await monty())!;
  const session: MontySession = await p.checkout({
    scriptName: "step.py",
    limits: { maxMemory: 128 * MB, maxFeedDurationSecs: Math.min(o.seconds, 20) },
    osPolicy: { timezone: o.timezone ?? "utc" },
  });
  let out = "";
  let changed = false;
  const until = Date.now() + o.seconds * 1000;
  const printCallback = (_: string, text: string) => void (out.length < 5 * MB && (out += text));
  const stopped = new Promise<never>((_, no) => {
    const stop = () => no(o.signal!.reason ?? new Error("stopped"));
    if (o.signal?.aborted) stop();
    else o.signal?.addEventListener("abort", stop, { once: true });
  });
  stopped.catch(() => {});
  let status = 0;
  try {
    if (before) await session.loadSession(before.state);
    else await session.feedRun(PRELUDE);
    await session.feedRun(`_need(${JSON.stringify(commands(code))})`);
    try {
      let at = await session.feedStart(code.replace(/^(\s*)import\s+emplio[ \t]*$/gm, "$1pass"), { printCallback });
      while (!(at instanceof MontyComplete)) {
        if (at instanceof NameLookupSnapshot) at = at.objectId === null && at.variableName === "_ez" ? await at.resume("_ez") : await at.resume();
        else if (at instanceof FunctionSnapshot && at.functionName === "_ez") {
          const [path, args, flags, input] = at.args as [string, string, string, string | null];
          const words = request(path, JSON.parse(args), JSON.parse(flags), input);
          if (!words) throw new NeedsComputer();
          if (Date.now() > until) {
            at = await at.resume(JSON.stringify({ error: `this step ran out of time (${o.seconds} seconds), so ${path} wasn't done. Do big jobs in fewer calls, or give the step a longer timeout.` }));
            continue;
          }
          changed ||= changes(path, JSON.parse(args));
          const text = await Promise.race([o.ask(words.tag, words.words, path), stopped]);
          if (text === null) out += `${out && !out.endsWith("\n") ? "\n" : ""}${o.later(words.tag, words.words)}\n`;
          at = await at.resume(JSON.stringify(text === null ? { value: `emplio ${path.replace(".", " ")}: its answer comes after this run, below the output.` } : answer(text, path.endsWith(".help"))));
        } else if (at instanceof FunctionSnapshot && at.isOsFunction) at = await at.resumeAuto();
        else throw new NeedsComputer();
      }
    } catch (e) {
      if (!(e instanceof MontyRuntimeError)) throw e;
      const { typeName, message } = e.exception;
      const ours = typeName === "RuntimeError" && /raise RuntimeError\(got\["error"\]\)/.test(e.display("traceback"));
      // Python this one doesn't know: on the computer, from the start, as long as nothing was changed yet
      if (!ours && !changed) return null;
      status = 1;
      const line = e.traceback().find((f) => f.filename.startsWith("step.py") || f.filename.startsWith("<python"));
      out += `${out && !out.endsWith("\n") ? "\n" : ""}${line ? `  line ${line.line}: ${line.sourceLine?.trim() ?? ""}\n` : ""}${ours ? "EmplioError" : typeName}: ${message}\n`;
    }
    let set = "";
    await session.feedRun(VALUES, { printCallback: (_, t) => void (set += t) });
    const values = JSON.parse(set) as Record<string, string | null>;
    const { defs, imports } = defined(code);
    if (kept.size >= CHATS && !kept.has(chat)) kept.delete(kept.keys().next().value!);
    const state = await session.dump();
    if (state.length < 5 * MB) kept.set(chat, { state, values, names: Object.keys(values), defs: new Map([...(before?.defs ?? []), ...defs]), imports: new Set([...(before?.imports ?? []), ...imports]) });
    else kept.delete(chat);
    return { exitCode: status, output: out.trim() ? out.trimEnd() : status ? out : "(no output: print what you need to see)" };
  } catch (e) {
    if (o.signal?.aborted) throw e;
    // it stopped in the middle (its Python crashed, or asked for something that isn't here): over again there, unless
    // something was changed, which must not be done twice
    if (!changed) return null;
    console.error("a quick step broke off:", e);
    return { exitCode: 1, output: `${out}\nerror: this step broke off partway, after changing something: check what was done before doing it again.` };
  } finally {
    await session.close().catch(() => {});
  }
}
