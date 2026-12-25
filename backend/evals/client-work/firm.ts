// A made-up firm that works for clients, for the client-work eval: its clients, saved jobs,
// schedules and open work, as Emplio's commands would show them. Nothing here is a real customer's.
import type { Client } from "@emplio/shared";
import type { Business, World } from "../emplio";

export const FIRM: Business["firm"] = {
  name: "Brightline Partners",
  about:
    "An accounting and company-secretarial firm: bookkeeping, tax returns, payroll and annual filings for about 40 small companies. Each client has one of us looking after them. Invoices are due in 30 days.",
};

// a handler is a teammate
const person = (name: string, email: string) => ({ id: email, name });
const RAJ = person("Raj", "raj@kaveri.example");
const PRIYA = person("Priya", "priya@kaveri.example");
const client = (slug: string, name: string, stage: "active" | "prospect", handlers: Client["handlers"], details: [string, string][], openTasks = 2, waitingTasks = 0): Client => ({
  id: slug,
  slug,
  name,
  stage: stage === "active" ? "Active" : "Prospect",
  stageCategory: stage,
  handlers,
  details: details.map(([n, value]) => ({ key: n.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: n, value })),
  openTasks,
  waitingTasks,
  externalIds: {},
  private: false,
  archivedAt: null,
  updatedAt: "2026-11-20T10:00:00.000Z",
});

export const CLIENTS = {
  northwind: client("northwind-traders", "Northwind Traders", "active", [RAJ], [["Contact email", "sarah@northwind.example"], ["Files", "monthly"], ["Tax number", "27AAACN1234F1Z5"]], 3, 1),
  contoso: client("contoso", "Contoso Ltd", "active", [PRIYA], [["Contact email", "accounts@contoso.example"], ["Files", "quarterly"]], 1),
  fabrikam: client("fabrikam", "Fabrikam Inc", "active", [RAJ], [["Contact email", "ap@fabrikam.example"], ["Files", "monthly"]], 2),
  wingtip: client("wingtip-studio", "Wingtip Studio", "active", [PRIYA], [["Files", "monthly"]], 0),
  tailspin: client("tailspin-toys", "Tailspin Toys", "prospect", [], [], 0),
};

const LIST = Object.values(CLIENTS)
  .map((c) => [c.slug, c.stage, c.handlers.map((h) => h.name).join(", ") || "nobody named", `${c.openTasks} open${c.waitingTasks ? ` (${c.waitingTasks} waiting)` : ""}`, c.name].join("\t"))
  .join("\n");
const SHOW = (c: Client) =>
  [
    `${c.name} (${c.stage}), handled by ${c.handlers.map((h) => h.name).join(", ") || "nobody named"}`,
    ...c.details.map((d) => `${d.name}: ${d.value}`),
    ...TASKS.split("\n").filter((l) => l.split("\t")[4]!.startsWith(`${c.name}:`)).map((l) => `open task: ${l}`),
    `Notes: company/clients/${c.slug}/index.md`,
  ].join("\n");

// saved jobs, as emplio jobs list and show give them (src/saved-jobs.ts)
const JOBS = [
  { key: "11aa22bb", name: "Payment chase", hint: "until an invoice is paid", inputs: [["Invoice", "text"], ["Amount", "number"], ["Due date", "text"]], brief: "1. Send a polite reminder with the invoice.\n2. Three days after the due date: a task for whoever handles the client to call them.\n3. Seven days later: a task for the owner to decide what's next.\nPolite first, firm by the call. Never threaten in writing. Done when it's paid." },
  { key: "22bb33cc", name: "Client onboarding", hint: "a new client, ready to work with", inputs: [], brief: "1. A task for whoever handles them: a kickoff call within 2 days.\n2. Collect their documents, waiting on the client, within a week.\n3. Set up their books.\n4. Send the welcome pack." },
  { key: "33cc44dd", name: "Monthly books", hint: "{month} closed and reviewed", inputs: [], brief: "1. Collect the bank statements, waiting on the client, by the 5th.\n2. Reconcile.\n3. The owner reviews; not right: reconcile again." },
  { key: "44dd55ee", name: "Annual filing", hint: "accounts, AGM notice and return", inputs: [["Financial year", "text"], ["AGM date", "text"]], brief: "1. Get the audited accounts, waiting on the client.\n2. Draft the AGM notice.\n3. The owner approves the notice; not right: draft it again.\n4. File the annual return within 30 days of the AGM.\n5. Send the client the filing receipt." },
];
export const JOB_NAMES = JOBS.map((j) => `${j.name} (${j.hint})`);
const JOB_LIST = JOBS.map((j) => `${j.key}\t${j.name} (${j.hint})\tfor a client`).join("\n");
const jobRow = (j: (typeof JOBS)[number]) => ({ key: j.key, name: j.name, hint: j.hint, brief: j.brief, forClient: true, inputs: j.inputs.map(([label, kind]) => ({ label, kind, options: [], each: false })), skills: [], private: false });
const jobShow = (j: (typeof JOBS)[number]) => `${j.key}\t${j.name} (${j.hint})\tfor a client\n\n${j.brief}${j.inputs.length ? `\n\nFilled in first: ${j.inputs.map(([l, k]) => `${l} (${k})`).join("; ")}` : ""}`;
const AUTOMATIONS = [
  'monthly-books-run\tat "0 9 1 * *" Asia/Kolkata\ton\tas Meera\t(starts the job Monthly books for every active client with Files=monthly)',
  'weekly-summary\tat "0 18 * * 5" Asia/Kolkata\ton\tas Meera, last run 2026-11-06 18:00 done',
].join("\n");
export const TASKS = [
  "a1f3c9d2\ttodo\tThu 12 Nov, 6:00 pm\tRaj\tFabrikam Inc: Call them about INV-2207, 85000 due 1 Nov [asked by Meera]",
  "b7e21d04\twaiting\tFri 6 Nov, 6:00 pm\tRaj\tNorthwind Traders: Collect bank statements · Nov 2026 (waiting on Northwind Traders: Collect bank statements) [asked by Meera]",
  "c05d8e11\ttodo\tWed 11 Nov, 6:00 pm\tMeera\tContoso Ltd: Approve the AGM notice for 2025-26, AGM on 15 Dec [asked by Meera]",
  "d9c4a370\ttodo\tWed 11 Nov, 6:00 pm\tPriya\tWingtip Studio: Kickoff call [asked by Meera]",
  "f1a2b3c4\tdoing\tTue 10 Nov, 6:00 pm\tEmplio\tNorthwind Traders: Payment chase, INV-1093 [asked by Meera]",
  "fb617283\tdoing\tTue 10 Nov, 6:00 pm\tEmplio\tWingtip Studio: Payment chase, INV-3410 [asked by Meera]",
  "e2b8f615\ttodo\tFri 13 Nov, 6:00 pm\tRaj\tNorthwind Traders: Send the signed engagement letter [asked by Meera]",
].join("\n");

// Automations written are read by the app's own reader first, so a broken file gets the app's error
// back, as it would in the app, and Emplio can fix it.
export async function checker() {
  const { parseAutomation } = await import("../../src/automations");
  const { writesOf } = await import("./scorers");
  return (command: string) => {
    for (const w of writesOf([command])) {
      const r = !w.body ? null : w.kind === "repeat" || w.kind === "new-client" ? parseAutomation(w.body) : null;
      if (r && "error" in r) return `error: ${r.error}`;
      // the server's own answer to a second one like it (src/automations.ts jobOnce)
      if (r?.job && / add /.test(w.command) && /^(monthly.books|33cc44dd)$/i.test(r.job) && r.schedule === "0 9 1 * *" && (r.clients ?? []).join().toLowerCase() === "files=monthly") return "error: monthly-books-run already does this, at the same times for the same clients: nothing to add (emplio automations show monthly-books-run)";
    }
    return null;
  };
}

// The same, as data: what code gets back in code mode (the app answers code with rows, src/sandbox.ts)
const CODE = process.env.EVAL_CODE_MODE !== "0";
// a show also has the work going for them, as the app gives it (src/clients.ts clientsCommand show)
const asData = (c: Client, show = false) => ({
  slug: c.slug, name: c.name, stage: c.stage, handled_by: c.handlers.map((h) => h.name), details: Object.fromEntries(c.details.map((d) => [d.name, d.value])),
  ...(show
    ? { open_tasks: TASK_ROWS.filter((t) => t.client === c.name).map((t) => ({ id: t.id, title: t.title, status: t.status, due: t.due, waiting_on: t.waiting_on })) }
    : { open_tasks: c.openTasks, waiting_tasks: c.waitingTasks }),
  notes: `company/clients/${c.slug}/index.md`,
});
const listOf = (text: string, data: unknown) => (CODE ? JSON.stringify(data, null, 1) : text);
const TASK_ROWS = TASKS.split("\n").map((l) => {
  const [id, status, due, assignee, rest] = l.split("\t") as [string, string, string, string, string];
  const [client, title] = rest.split(/: (.+)/) as [string, string];
  return { id, title: title.replace(/ \[asked by .+\]$/, "").replace(/ \(waiting on .+\)$/, ""), status, due, assignee, client, waiting_on: /waiting on ([^)]+)/.exec(rest)?.[1] ?? null, asked_by: "Meera" };
});
// the tasks listed, and a task just added
const TASK_IDS = [...[...TASKS.matchAll(/^(\w{8})\t/gm)].map((m) => m[1]), "f00dbeef"].join("|");
const HELP = async (area: string) => (await import(`../../src/${area}`)).USAGE as string;
const TEAM = "Meera <meera@kaveri.example>\towner\nRaj <raj@kaveri.example>\tmember\nPriya <priya@kaveri.example>\tadmin";

// emplio search <words>: what the real search finds here (src/sandbox.ts search): tasks by their
// words, and clients and contacts among the records; the longest word that finds something
const CONTACT_ROWS = "sarah-lee\tSarah Lee\tFinance manager\tsarah@northwind.example\tNorthwind Traders\naccounts-contoso\tAccounts team\t\taccounts@contoso.example\tContoso Ltd";
export const search = (command: string) => {
  const m = /emplio search\s+(.+)$/.exec(command.split("\n")[0]!);
  if (!m) return null;
  const words = m[1]!.replace(/['"]/g, "").split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length);
  const find = (w: string, text: string) => text.split("\n").filter((l) => !l.startsWith("\t") && l.toLowerCase().includes(w.toLowerCase()));
  for (const w of words) {
    const tasks = find(w, TASKS);
    const records = [...find(w, LIST), ...find(w, CONTACT_ROWS)];
    if (tasks.length || records.length)
      return `== Files\n(none)\n\n== Records (clients, contacts)\n${records.join("\n") || "(none)"}\n\n== Tasks\n${tasks.join("\n") || "(none)"}\n\n== Past chats\n(none)`;
  }
  return "== Files\n(none)\n\n== Records\n(none)\n\n== Tasks\n(none)\n\n== Past chats\n(none)";
};

// what the firm's commands answer, first match wins; writes answer like the server does
export const world = async (): Promise<World> => [
  ["clients help", await HELP("clients")],
  ["jobs help", await HELP("saved-jobs")],
  ["automations help", await HELP("automations")],
  ["tasks help", await HELP("tasks")],
  ["team( list)?\\s*$", TEAM],
  ["clients (list|search)|clients\\s*$", listOf(LIST, Object.values(CLIENTS).map((c) => asData(c)))],
  // by name or slug, any case (Northwind, northwind-traders)
  ...Object.values(CLIENTS).map((c): [string, string] => [`clients show .*${c.slug.split("-")[0]!.replace(/./g, (x) => `[${x}${x.toUpperCase()}]`)}`, listOf(SHOW(c), asData(c, true))]),
  ["clients show", "error: no such client (emplio clients list)"],
  ["contacts (list|search)|contacts\\s*$", CONTACT_ROWS],
  ["contacts show .*([sS]arah|[nN]orthwind)", "Sarah Lee, Finance manager at Northwind Traders · sarah@northwind.example · updatedAt 2026-10-02T10:00:00.000Z\nnotes: company/contacts/sarah-lee/index.md"],
  ["contacts show", "error: no such contact (emplio contacts list)"],
  ["contacts add", "added: their notes are company/contacts/<slug>/index.md"],
  ["contacts update", "updated"],
  ["clients add", "added: the client is on the list; their page is company/clients/<slug>/index.md"],
  ["clients update", "updated"],
  ...JOBS.map((j): [string, string] => [`jobs show .*(${j.key}|${j.name.split(" ")[0]!.replace(/./, (x) => `[${x}${x.toLowerCase()}]`)})`, listOf(jobShow(j), jobRow(j))]),
  ["jobs show", "error: no such job (emplio jobs list)"],
  ["jobs start", "started 1 task: 5e6f7a8b. Each works in its own chat and shows under Doing on their Home; they're told there when it's done or needs them. Don't do it here too."],
  ["jobs add", "added 55ee66ff\tfor a client\nIt's on their Home now, to start again with a tap."],
  ["jobs update", "updated"],
  ["jobs( list)?\\s*$", listOf(JOB_LIST, JOBS.map(jobRow))],
  [`tasks (update|done|show) ['"]?(?!(?:${TASK_IDS})\\b)\\w`, "error: no such task (emplio tasks list)"],
  ["automations/monthly-books-run\\.md|automations show .*monthly-books", '---\nwhen: schedule\nschedule: "0 9 1 * *"\nclients: [Files=monthly]\njob: Monthly books\n---\nStart the monthly books for each monthly client'],
  ["automations/weekly-summary\\.md|automations show .*weekly", '---\nwhen: schedule\nschedule: "0 18 * * 5"\n---\nSend Meera a summary of the week: what moved for each client, what is late.'],
  ["^\\s*ls\\b.*automations", "monthly-books-run.md  weekly-summary.md"],
  ["automations (add|update)", "saved and on. It runs as Meera."],
  ["automations( list)?\\s*$", AUTOMATIONS],
  ["tasks (list|search)", listOf(TASKS, TASK_ROWS)],
  ["tasks add.*--every", "saved and on. It runs as Meera."],
  ["tasks add", "added f00dbeef\ttodo"],
  ["tasks (update|done)", "updated"],
  ["apps run gmail\\.send", '{"id":"msg_8f2","sent":true}'],
  ["company/clients/", "# Notes\n\n## Now\nBooks up to date to October. Waiting on November bank statements."],
];

// the chat is about this client: the note the app adds to each message
export const about = async (c: Client) => (await import("../../src/clients")).clientNoteText(c);
