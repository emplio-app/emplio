import { basename } from "node:path";

// What a program does, a line for each thing, for whoever's watching: they never see the code (live.ts onScreen).
// The AI names what only it knows the point of (its own commands, Python, a page step), with `doing`. The rest is named
// here from what was really called, so it costs nothing and can't say what didn't happen.
export type Did = { text: string; on?: boolean; failed?: boolean };
type One = Did & { key: string };

const MOST = 70;
const short = (s: string) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MOST ? `${t.slice(0, MOST - 1).trimEnd()}…` : t;
};
const quoted = (v: unknown) => (typeof v === "string" && v.trim() ? ` “${short(v).slice(0, 48)}”` : "");
// a file they'd know: one of theirs or one made for them, not a script or its workings
const theirs = (path: unknown) => (typeof path === "string" && !/\/tmp\/|\/skillset\/|\/toolset\//.test(path) && /\.(pdf|docx?|xlsx?|csv|pptx?|png|jpe?g|webp|txt|md)$/i.test(path) ? basename(path) : null);
const host = (v: unknown) => (typeof v === "string" ? (/^(?:https?:\/\/)?(?:www\.)?([\w-]+(?:\.[\w-]+)+)/i.exec(v)?.[1] ?? "") : "");

const VERBS: [RegExp, string][] = [
  [/^(get|list|fetch|read|query|retrieve|describe|count|lookup|check|show|view)$/, "Checking"],
  [/^(search|find)$/, "Searching"],
  [/^reply$/, "Replying"],
  [/^(send|forward|post|publish)$/, "Sending"],
  [/^(create|add|insert|append|make|upsert)$/, "Adding"],
  [/^(update|edit|modify|patch|set|replace|move|rename|mark|batch)$/, "Updating"],
  [/^(delete|remove|trash|archive|cancel)$/, "Removing"],
  [/^upload$/, "Uploading"],
  [/^(download|export)$/, "Downloading"],
];
// gmail.fetch_emails: "Checking emails in Gmail"
function onApp(action: unknown, appName: (app: string) => string) {
  if (typeof action !== "string") return null;
  const [app = "", name = ""] = action.split(".");
  // some say what first: chats_get_all_chats
  let words = name.toLowerCase().split("_").filter((w) => !/^(v\d+|all|an?|the|my)$/.test(w));
  words = words.slice(Math.max(0, words.findIndex((w) => VERBS.some(([is]) => is.test(w)))));
  const verb = VERBS.find(([is]) => is.test(words[0] ?? ""))?.[1];
  const by = words.findIndex((w, i) => i > 0 && /^(by|with|from|for|to|in|id|ids|metadata|as)$/.test(w));
  const what = words.slice(1, by > 0 ? by : 4).join(" ");
  return verb ? `${verb} ${what && `${what} `}in ${appName(app)}` : `Using ${appName(app)}`;
}

const KINDS: Record<string, [one: string, all: string]> = {
  clients: ["a client", "clients"],
  contacts: ["a contact", "contacts"],
  projects: ["a project", "projects"],
  services: ["a service", "services"],
  meetings: ["a meeting", "meetings"],
  processes: ["a process", "processes"],
  tasks: ["a task", "tasks"],
  automations: ["an automation", "automations"],
  jobs: ["a saved job", "saved jobs"],
  files: ["a file", "files"],
  team: ["the team", "the team"],
  history: ["past chats", "past chats"],
  activity: ["recent activity", "recent activity"],
  db: ["the records", "the records"],
  logins: ["a sign-in", "saved sign-ins"],
};
// one of Emplio's own calls, or null: its own housekeeping (its checklist, how-tos, which action to use), or something that
// already shows as a card
export function nameOf(path: string, args: unknown[], o: { appName: (app: string) => string; site?: string }): string | null {
  const [area = "", sub = ""] = path.split(".");
  const [first] = args;
  // a name reads well in a line, an id doesn't
  const it = typeof first === "string" && /[a-z]{2}/i.test(first) && !/^[0-9a-f-]{6,}$/i.test(first) ? quoted(first) : "";
  if (path === "apps.run") return onApp(first, o.appName);
  if (path === "search") return it ? `Looking for${it}` : null;
  if (path === "view") return theirs(first) && `Checking ${theirs(first)}`;
  if (path === "image") return "Making a picture";
  if (path === "channels.send") return "Sending a message";
  if (path === "automations.test") return "Testing an automation";
  if (path === "web.read") return host(first) ? `Reading ${host(first)}` : "Reading a web page";
  if (area === "web") return `Searching the web${it && ` for${it}`}`;
  if (path === "logins.fill") return `Signing in${o.site ? ` to ${o.site}` : ""}`;
  if (area === "browser") {
    if (sub === "open") return host(first) ? `Opening ${host(first)}` : "Opening a page";
    const on = o.site ? ` on ${o.site}` : "";
    if (/^(press|click)$/.test(sub)) return `Pressing a button${on}`;
    if (/^(fill|write|type|choose|select|send|upload)$/.test(sub)) return `Filling in the page${on}`;
    return null;
  }
  const kind = KINDS[area];
  // a file shown, a question asked, a task closed: seen where it happens
  if (!kind || /^(files\.show|jobs\.learned|tasks\.(done|answer)|\w+\.help)$/.test(path)) return null;
  if (sub === "search" && it) return `Looking through ${kind[1]} for${it}`;
  if (/^(show|get|read)$/.test(sub)) return it && !["history", "files"].includes(area) ? `Looking up${it}` : `Looking at ${kind[0]}`;
  if (sub === "add") return `Adding ${it ? it.trim() : kind[0]}`;
  if (/^(update|rename|restore)$/.test(sub)) return `Updating ${it ? it.trim() : kind[0]}`;
  if (/^(remove|archive|delete)$/.test(sub)) return `Removing ${it ? it.trim() : kind[0]}`;
  if (path === "db.sql" && /^\s*(insert|update|delete|create|alter|drop)/i.test(String(first))) return "Updating the records";
  return /^(list|search|sql|tables|)$/.test(sub) ? `Looking through ${kind[1]}` : null;
}
export const fileName = (path: unknown, verb: "Reading" | "Writing") => theirs(path) && `${verb} ${theirs(path)}`;

// its own name for a step, taken off what's passed on
export function named(args: unknown[]): { doing: string | null; args: unknown[] } {
  const o = args.at(-1);
  if (!o || typeof o !== "object" || Array.isArray(o) || !("doing" in o)) return { doing: null, args };
  const { doing, ...rest } = o as { doing: unknown };
  // options that were only the name: gone, not an empty input
  return { doing: typeof doing === "string" && doing.trim() ? short(doing) : null, args: Object.keys(rest).length ? [...args.slice(0, -1), rest] : args.slice(0, -1) };
}

// more of one kind than this read as one line: "Reading Acme's ledger and 39 more"
const EACH = 4;
const LINES = 40;
export class Doings {
  private all: One[] = [];
  // whole: the step's own label, for what nobody named; changed: a line came or ended
  constructor(private whole: string, private changed: () => void) {}
  // text null: housekeeping, not shown
  async run<T>(key: string, text: string | null | undefined, go: () => Promise<T>, o: { waits: (v: T) => boolean; held: () => boolean }): Promise<T> {
    if (text === null) return go();
    const one: One = text === undefined ? { key: "", text: this.whole, on: true } : { key, text, on: true };
    this.all.push(one);
    this.changed();
    try {
      const v = await go();
      // it hasn't happened: it waits for their OK on its card
      if (o.waits(v)) this.all.splice(this.all.indexOf(one), 1);
      return v;
    } catch (e) {
      if (o.held()) this.all.splice(this.all.indexOf(one), 1);
      else one.failed = true;
      throw e;
    } finally {
      one.on = false;
      this.changed();
    }
  }
  // the words for this moment: the last thing begun that isn't over, else the last one
  now = () => (this.all.filter((x) => x.on).at(-1) ?? this.all.at(-1))?.text;
  lines(over = false): Did[] {
    const out: Did[] = [];
    const kinds = new Map<string, { all: One[]; texts: Set<string> }>();
    for (const one of this.all) {
      const kind = kinds.get(one.key) ?? { all: [], texts: new Set() };
      kinds.set(one.key, kind);
      kind.all.push(one);
      kind.texts.add(one.text);
    }
    const add = (texts: One[], text: string) => {
      const on = !over && texts.some((x) => x.on);
      out.push({ text, ...(on && { on }), ...(texts.every((x) => x.failed) && { failed: true }) });
    };
    const told = new Set<string>();
    for (const one of this.all) {
      const { all, texts } = kinds.get(one.key)!;
      const many = texts.size > EACH;
      const id = many ? one.key : `${one.key}\n${one.text}`;
      if (told.has(id)) continue;
      told.add(id);
      if (many) add(all, `${one.text} and ${texts.size - 1} more`);
      else add(all.filter((x) => x.text === one.text), one.text);
    }
    return out.length > LINES ? [...out.slice(0, LINES - 1), { text: `and ${out.length - LINES + 1} more` }] : out;
  }
}
