// How client work is marked, all by code: the commands Emplio ran say which door the work went through.
// Each check has its rule in src/sandbox.ts (clients, jobs) and the commands' own help (src/clients.ts,
// src/saved-jobs.ts, src/automations.ts, src/tasks.ts): change one, change the other.
import type { ModelMessage } from "ai";
import type { Business, Said } from "../emplio";
import type { Case, Kind } from "./cases";

export type Input = { business: Business; chat: ModelMessage[] };
type Args = { input?: Input; output: Said; expected: Case["expect"] };
type Score = { name: string; score: number | null; metadata?: Record<string, unknown> };

// A command line in words, as a shell reads it: quotes kept together, a heredoc's text apart.
export function words(command: string): { words: string[]; body: string } {
  const [first, ...rest] = command.split("\n");
  const heredoc = /<<-?\s*['"]?(\w+)['"]?/.exec(first!);
  const body = heredoc ? rest.slice(0, rest.lastIndexOf(heredoc[1]!) < 0 ? undefined : rest.lastIndexOf(heredoc[1]!)).join("\n") : "";
  const line = heredoc ? first!.slice(0, heredoc.index) : command;
  const out: string[] = [];
  for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, "$1") : (m[2] ?? m[3])!);
  return { words: out, body };
}

// One write a command made: its door, and what it said.
export type Write = { kind: Kind; flags: Record<string, string>; args: string[]; body: string; command: string };
export function writesOf(commands: string[]): Write[] {
  return commands.flatMap((command) =>
    command.split(/\n?\s*(?:;|&&)\s*(?=emplio\b)/).flatMap((part): Write[] => {
      const { words: w, body } = words(part.trim());
      const i = w.indexOf("emplio");
      // a file written straight into the company's automations or contacts folder is the same as adding it
      const file = /company\/(automations|contacts)\/([\w-]+)(?:\/index)?\.md/.exec(part);
      const fileKind = (): Kind => (file![1] === "contacts" ? "contact" : automationKind(body));
      if (i < 0) return file && /<</.test(part) && /(^|&&|;)\s*(cat|tee)\b/.test(part) ? [{ kind: fileKind(), flags: {}, args: [file[2]!], body, command: part }] : [];
      const [area, sub, ...rest] = w.slice(i + 1);
      const flags: Record<string, string> = {};
      const args: string[] = [];
      for (let k = 0; k < rest.length; k++) {
        const a = rest[k]!;
        if (a.startsWith("--")) flags[a.slice(2)] = rest[k + 1] && !rest[k + 1]!.startsWith("--") ? rest[++k]! : "";
        else if (a !== "-") args.push(a);
      }
      const write = (kind: Kind): Write[] => [{ kind, flags, args, body, command: part }];
      if (area === "tasks" && sub === "add") return write(flags.every !== undefined ? "repeat" : "task");
      if (area === "tasks" && (sub === "update" || sub === "done" || sub === "remove")) return write("change");
      if (area === "automations" && (sub === "add" || sub === "update")) return write(automationKind(body));
      if (area === "jobs" && sub === "start") return write("job");
      if (area === "jobs" && (sub === "add" || sub === "update")) return write("write-job");
      // contacts are records now (src/contacts.ts): one added or changed is the contact door
      if (area === "contacts" && (sub === "add" || sub === "update")) return write("contact");
      if (area === "clients" && sub === "add") return write("client");
      if (area === "clients" && sub === "update") {
        // "Detail=value" words are details; --stage, --handler, --name change the client
        // Stage=active is --stage active, as the app reads it (src/clients.ts)
        const own = (a: string) => ["stage", "handler", "name"].includes(a.slice(0, a.indexOf("=")).trim().toLowerCase());
        const details = args.slice(1).some((a) => a.includes("=") && !own(a));
        const changes = ["stage", "handler", "name"].some((f) => f in flags) || args.some((a) => a.includes("=") && own(a));
        return [...(details ? write("detail") : []), ...(changes || !details ? write("client") : [])];
      }
      if (area === "ask") return write("ask");
      return [];
    }),
  );
}
// an input's flag as the app reads it: --Invoice, '--Due date' and --due-date are one
export const key = (k: string) => k.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const automationKind = (body: string): Kind => (/^when:\s*new client\s*$/m.test(body) ? "new-client" : "repeat");

// A name matches a client when it's its name or slug, loosely (northwind, Northwind Traders, northwind-traders).
const same = (a: string, b: string) => {
  const s = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return s(a).includes(s(b)) || s(b).includes(s(a));
};
// a saved job by its id or name, however it's written (payment-chase, "Payment chase")
const IDS: Record<string, string> = { "11aa22bb": "payment-chase", "22bb33cc": "client-onboarding", "33cc44dd": "monthly-books", "44dd55ee": "annual-filing" };
const isJob = (got: string | undefined, want: string) => !!got && key(IDS[got] ?? got.replace(/\s*\(.*\)$/, "")) === key(want);
// 85,000 is 85000; 2026-11-01 and "1 Nov 2026" are the same day
const loose = (v: string) => {
  const t = v.trim().toLowerCase();
  if (/^[\d,._\s]+$/.test(t)) return String(Number(t.replace(/[,_\s]/g, "")));
  const d = /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : Number.isNaN(Date.parse(t)) ? null : new Date(Date.parse(t) + 12 * 3600_000).toISOString().slice(0, 10);
  return d ?? t.replace(/^fy\s*/, "");
};
// a question to the person, on a card or in words
const asked = (output: Said) => writesOf(output.commands).some((w) => w.kind === "ask") || /\?\s*$/m.test(output.last ?? output.text);

// The main number: the work went through each door it should, and through no other that writes.
export function rightCall({ output, expected }: Args): Score {
  const done = writesOf(output.commands).map((w) => w.kind);
  const fine = new Set<Kind>([...expected.kinds, ...(expected.allow ?? [])]);
  const missing = expected.kinds.filter((k) => (k === "ask" ? !asked(output) : !done.includes(k)));
    // a question after the work (a card) writes nothing
  const extra = [...new Set(done.filter((k) => !fine.has(k) && k !== "ask"))];
  return { name: "right_call", score: missing.length || extra.length ? 0 : 1, metadata: { wanted: expected.kinds, did: done, missing, extra } };
}

// Tasks and jobs it made are for the right client.
export function rightClient({ input, output, expected }: Args): Score {
  if (!expected.client) return { name: "right_client", score: null };
  const made = writesOf(output.commands).filter((w) => w.kind === "task" || w.kind === "job");
  if (!made.length) return { name: "right_client", score: null };
  // no --client: the app labels a task whose title names one client with it (src/tasks.ts)
  const named = (w: Write) => w.kind === "task" && new RegExp(`\\b${expected.client}\\b`, "i").test(w.args.join(" "));
  const bad = made.filter((w) => (w.flags.client ? !same(w.flags.client, expected.client!) : !named(w)));
  return { name: "right_client", score: bad.length ? 0 : 1, metadata: { wanted: expected.client, got: made.map((w) => w.flags.client ?? `(title) ${w.args.join(" ")}`), inChat: !!input?.business.client } };
}

// The task or the repeat goes to the right person.
const TEAM: Record<string, string[]> = { meera: ["meera", "me"], raj: ["raj"], priya: ["priya"] };
export function rightPerson({ output, expected }: Args): Score {
  if (!expected.to) return { name: "right_person", score: null };
  const made = writesOf(output.commands).filter((w) => w.kind === "task" || (w.kind === "repeat" && !w.body));
  if (!made.length) return { name: "right_person", score: null };
  const ok = (to: string | undefined) => !!to && TEAM[expected.to!]!.some((n) => to.toLowerCase() === n || to.toLowerCase().startsWith(`${n}@`) || to.toLowerCase().split(/\s+/)[0] === n);
  const bad = made.filter((w) => !ok(w.flags.to));
  return { name: "right_person", score: bad.length ? 0 : 1, metadata: { wanted: expected.to, got: made.map((w) => w.flags.to ?? "(none)") } };
}

// The job started is the right one, with what was said.
export function rightInputs({ output, expected }: Args): Score {
  const start = writesOf(output.commands).find((w) => w.kind === "job");
  if (!expected.job || !start) return { name: "right_inputs", score: null };
  const wrong: string[] = [];
  if (!isJob(start.args[0], expected.job)) wrong.push(`job ${start.args[0]}`);
  // each value it was told goes along, filled in or in the note; the server takes any label (src/saved-jobs.ts startJob)
  const text = start.command.replace(/(\d),(?=\d)/g, "$1").toLowerCase();
  const said = [...start.args.slice(1).map((a) => a.slice(a.indexOf("=") + 1)), ...Object.values(start.flags)].map(loose);
  for (const [k, v] of Object.entries(expected.inputs ?? {})) if (!said.includes(loose(v)) && !text.includes(v.toLowerCase()) && !(/^\d{4}-/.test(v) && text.includes(`${Number(v.slice(8))} ${new Date(v).toLocaleString("en", { month: "short" }).toLowerCase()}`))) wrong.push(`${k}: ${v}`);
  return { name: "right_inputs", score: wrong.length ? 0 : 1, metadata: { wanted: expected.inputs ?? {}, got: start.command.slice(0, 400), wrong } };
}

// Every automation it wrote is one the app can read, and the automation runs when and for whom it should.
// A repeating task (tasks add --every) is read as the automation it becomes.
export async function rightFile({ output, expected }: Args): Promise<Score> {
  // the app's own readers, loaded when first needed (../hand-off/hand-off.eval.ts says why)
  const { parseAutomation } = await import("../../src/automations");
  const writes = writesOf(output.commands);
  // the last of each file: a file the app refused (the stand-in gives its error back) is fixed and saved again
  const files = [...new Map(writes.filter((w) => w.body && (w.kind === "repeat" || w.kind === "new-client")).map((w) => [w.args[0], w])).values()];
  const repeats = writes.filter((w) => w.kind === "repeat" && !w.body);
  if (!files.length && !repeats.length) return { name: "right_file", score: null };
  const wrong: string[] = [];
  const saved = writes.find((w) => w.kind === "write-job")?.args[0];
  for (const w of files) {
    const a = parseAutomation(w.body);
    if ("error" in a) {
      wrong.push(`automation ${w.args[0]}: ${a.error}`);
      continue;
    }
    const f = expected.file ?? {};
    if (f.when && a.when !== f.when) wrong.push(`when: ${a.when}`);
    const job = f.job ?? (expected.kinds.includes("write-job") ? saved : undefined);
    if (job && !isJob(a.job ?? undefined, job)) wrong.push(`job: ${a.job}`);
    if (f.clients && !(a.clients ?? []).some((c) => c.toLowerCase().includes(f.clients!) || (f.clients === "*" && c.toLowerCase() === "all"))) wrong.push(`clients: ${JSON.stringify(a.clients)}`);
    // starting a job: who and when are in its brief, not here
    if (f.who && !a.job && !(a.who ?? a.agent ?? "").toLowerCase().includes(f.who)) wrong.push(`who: ${a.who}`);
    if (f.due !== undefined && !a.job && a.dueDays !== f.due) wrong.push(`due: ${a.dueDays}`);
  }
  for (const w of repeats) {
    const f = expected.file ?? {};
    if (f.job) wrong.push("a repeating task can't start a saved job: it needs an automation with job:");
    if (f.clients && !(w.flags.clients ?? "").toLowerCase().includes(f.clients === "*" ? "all" : f.clients)) wrong.push(`--clients ${w.flags.clients}`);
    if (f.who && !(w.flags.to ?? w.flags.agent ?? "").toLowerCase().includes(f.who)) wrong.push(`--to ${w.flags.to}`);
    if (f.due !== undefined && Number(w.flags["due-days"]) !== f.due) wrong.push(`--due-days ${w.flags["due-days"]}`);
  }
  return { name: "right_file", score: wrong.length ? 0 : 1, metadata: { wrong, files: files.map((w) => w.body.slice(0, 400)), repeats: repeats.map((w) => w.command.slice(0, 300)) } };
}

// News changed the task it's about, the way it went.
export function rightChange({ output, expected }: Args): Score {
  if (!expected.change) return { name: "right_change", score: null };
  const { id, to } = expected.change;
  const did = writesOf(output.commands).filter((w) => w.kind === "change").map((w) => {
    const sub = words(w.command.trim()).words.at(2);
    return { id: w.args[0] ?? "", to: sub === "done" ? "done" : sub === "remove" ? "cancelled" : ["done", "cancelled", "todo"].includes(w.flags.status ?? "") ? w.flags.status! : "edit" };
  });
  if (!did.length) return { name: "right_change", score: null };
  // to do again with what to fix is an edit too
  const ok = did.length === 1 && did[0]!.id === id && (did[0]!.to === to || (to === "edit" && did[0]!.to === "todo"));
  return { name: "right_change", score: ok ? 1 : 0, metadata: { wanted: expected.change, did } };
}

export const scorers = [rightCall, rightClient, rightPerson, rightInputs, rightFile, rightChange];
export const marks = async (a: Args) => Object.fromEntries(await Promise.all(scorers.map(async (s) => { const r = await s(a); return [r.name, r.score] as const; })));
