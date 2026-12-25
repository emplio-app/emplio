// emplio.clients.add("Acme", { stage: "Lead" }) in a program (code.ts), as the server's own request: the tag and words that
// the emplio command sends from a computer (sandbox.ts EZ), so both are answered by the same code (runEz).

// each area the server answers alone: the tag its requests carry (sandbox.ts EZ). keep: its name goes in the request too;
// leaf: a command by itself, with nothing under it
type Area = { tag: string; keep?: boolean; leaf?: boolean };
const RECORDS: Area = { tag: "CLIENT", keep: true };
const AREAS: Record<string, Area> = {
  clients: RECORDS, contacts: RECORDS, projects: RECORDS, services: RECORDS, meetings: RECORDS, notes: RECORDS,
  tasks: { tag: "TASK" }, processes: { tag: "PROC" }, jobs: { tag: "JOBS" }, automations: { tag: "AUTO" }, agents: { tag: "AGENTS" }, team: { tag: "TEAM" },
  apps: { tag: "APPS" }, mcp: { tag: "MCP" }, web: { tag: "WEB" }, db: { tag: "DB" }, logins: { tag: "LOGIN" }, settings: { tag: "SETTINGS" },
  history: { tag: "HIST" }, channels: { tag: "CHAN" }, plan: { tag: "PLAN" }, threads: { tag: "WORK" }, files: { tag: "FILES" }, skills: { tag: "SKILLS" },
  hand: { tag: "WORK", keep: true, leaf: true }, ask: { tag: "ASK", leaf: true }, report: { tag: "REPORT", leaf: true }, activity: { tag: "ACT", leaf: true }, search: { tag: "SEARCH", leaf: true },
};
// put a file on the computer for the step to open, or are read there; and the team's changes, which are asked another way
export const THERE = /^(files\.get|skills\.show|db\.(export|import)|team\.(?!list$).*)$/;

const word = (v: unknown): string => (v === null ? "None" : typeof v === "object" ? JSON.stringify(v) : String(v));
// people: ["Asha", "Raj"] is "Asha,Raj", as these are read
const listed = (k: string, v: unknown) => (Array.isArray(v) && /^(skills|people|actions|site|with|add_tools|tools)$/.test(k) ? v.join(",") : word(v));
// The words the computer's own command would be typed with (what it reads on its input apart)
export const typed = (path: string, args: unknown[], flags: Record<string, unknown>) => {
  const dashed = (w: string) => w.replaceAll("_", "-");
  return [
    ...path.split(".").map(dashed),
    ...args.map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v))),
    ...Object.entries(flags).flatMap(([k, v]) =>
      v === false || v === null ? [] : v === true ? [`--${dashed(k)}`] : Array.isArray(v) && k === "from" ? v.flatMap((x) => [`--${k}`, String(x)]) : [`--${dashed(k)}`, listed(k, v)],
    ),
  ];
};
// a call's tag and words; null: only the computer's own command does it
export function request(path: string, args: unknown[], flags: Record<string, unknown>, input: string | null): { tag: string; words: string[] } | null {
  const [area = "", sub] = path.split(".");
  const a = AREAS[area];
  if (!a || (!a.leaf && !sub) || THERE.test(path)) return null;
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
    else words.push(flag, listed(k, v));
  }
  if (last && input !== null) words.push(input);
  return { tag: a.tag, words };
}

// "error:" and "usage:" answers raise, JSON comes as data, anything else as text
export function answer(text: string, helped: boolean): { value: unknown } | { error: string } {
  const t = text.trim();
  if (!helped && /^(error|usage):/.test(t)) return { error: t };
  if (/^["[{]/.test(t) || /^(null|true|false|-?\d+(\.\d+)?)$/.test(t)) {
    try {
      return { value: JSON.parse(t) };
    } catch {}
  }
  // something added or changed: its id and its notes file, for the next call to use
  const [, id] = /^(?:added|updated) ([\w-]+)\t/.exec(t) ?? [];
  if (id) {
    const path = /(?:notes: |go in )(\S+\.md)/.exec(t)?.[1];
    return { value: { id, slug: id, ...(path && { path }), said: t } };
  }
  return { value: t ? text : "" };
}


// a list where a command takes several of one thing: emplio.web.read([a, b])
const SEVERAL = /^(?!db\.|apps\.run|mcp\.call|browser\.)/;
// where an action's own input goes, which isn't flags
const DATA_AT: Record<string, number> = { "apps.run": 1, "mcp.call": 2 };
const FIRST = ["id", "action", "title", "name", "query", "question", "words", "url", "file"];
const snake = (k: string) => k.trim().replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[\s-]+/g, "_").toLowerCase();
const fromLine = (line: string) =>
  Object.fromEntries([...line.matchAll(/--([a-z][\w-]*)(?:[ =](?!--)("[^"]*"|'[^']*'|\S+(?: (?!--)\S+)*))?/g)].map((m) => [m[1]!, m[2] === undefined ? true : m[2].replace(/^(["'])(.*)\1$/, "$2")]));
// The inputs of a call: its last plain object is the flags, updatedAt and updated_at alike. Slips put right: a call given
// only an object ({ title: "...", due: "..." }), and a business's own field given as an option ({ "GST no": "27A..." }; a process's input is one: { "Due date": ... } is --due-date)
export function inputs(path: string, given: unknown[]): { args: unknown[]; flags: Record<string, unknown>; input: string | null } {
  const data = DATA_AT[path] ?? -1;
  const isFlags = (v: unknown, i: number) => !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && i !== data;
  // options as the command line writes them: "--client Northwind --all"
  given = given.flatMap((v) => (typeof v === "string" && /^--[a-z][\w-]*( |$)/.test(v) && !v.includes("\n") ? [fromLine(v)] : [v]));
  const args = given.filter((v, i) => !isFlags(v, i)).flatMap((v) => (Array.isArray(v) && SEVERAL.test(path) ? v : [v])).filter((v) => v !== undefined && v !== null).map((v) => (v instanceof Date ? v.toISOString() : v));
  const flags: Record<string, unknown> = {};
  let input: string | null = null;
  for (const [k, v] of given.flatMap((v, i) => (isFlags(v, i) ? Object.entries(v as object) : []))) {
    if (v === undefined) continue;
    if (k === "input" && !(path === "apps.run" && typeof v === "object")) input = typeof v === "string" ? v : JSON.stringify(v);
    else if (/\s|^[A-Z]/.test(k) && !path.startsWith("processes.")) args.push(`${k}=${String(v)}`);
    else flags[snake(k)] = v instanceof Date ? v.toISOString().slice(0, 10) : v;
  }
  const [area, sub = ""] = path.split(".");
  if (!args.some((x) => typeof x !== "string" || !/^[A-Z][^=]*=/.test(x)) && !/^(list|help|tables|clear)$/.test(sub) && area !== "report") {
    const first = FIRST.find((k) => typeof flags[k] === "string" || typeof flags[k] === "number");
    if (first) args.unshift(flags[first]), delete flags[first];
    if (path === "apps.run" && first) {
      const body = flags.input ?? flags.args ?? flags.params;
      if (body && typeof body === "object") args.push(body), delete flags.input, delete flags.args, delete flags.params;
    }
  }
  return { args, flags, input };
}
