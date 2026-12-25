export type HealthResponse = { ok: boolean; version: string };
// GET /changelog: one version's "What's new" (backend changelog.ts), newest first. image: a picture or GIF of the
// change, a path on the website; only changes with one become slides in the card shown after an update.
export type Change = { text: string; image?: string };
export type Release = { version: string; date: string; changes: Change[] };

export type User = { id: string; email: string; name: string | null };
// currency: what its prices and fees are in (ISO code: INR, USD, GBP)
export type Workspace = { id: string; name: string; role: "owner" | "admin" | "member"; currency: string; kind: string | null };

export * from "./kinds";

export type AuthStartRequest = { email: string };
// notEmailed: no email service on this server, so the code is only in its log
export type AuthStartResponse = { isNewUser: boolean; notEmailed?: boolean };

export type AuthVerifyRequest = { email: string; code: string };

// email: signing up by phone; phone: signing up by email or Google, when phone sign-in is on
export type SetNameRequest = { name: string; email?: string; phone?: string };
// a team invite's link, for the sign-up chat's greeting
export type InviteInfo = { email: string; business: string; inviter: string | null };
// needsEmail: a new number, checked; the account is made once they give their name and email
export type AuthPhoneVerifyResponse = { ok: true; needsEmail?: boolean };

export type MeResponse = { user: User; workspaces: Workspace[] };

// running: a reply is being written right now; unread: one finished while the chat wasn't open
// channel: where the person talks in it (the web app, or Telegram)
// waiting: an Allow card in it is open
// kind main: the person's main chat (the same one on their phone), listed first
export type ConversationSummary = { id: string; title: string; updatedAt: string; running: boolean; unread: boolean; channel: "web" | "telegram" | "whatsapp"; kind: "chat" | "main"; archived: boolean; waiting: boolean };
// A job's own chat, as GET /conversations/:id adds it: the job it is
// from: the chat that started it, for the way back in its header (the main chat is called that, not by its title)
export type ChatJob = { id: string; name: string; agent: string | null; status: JobInfo["status"]; from: { id: string; title: string } | null };
export type UpdateConversationRequest = { title?: string; archived?: boolean };

export type Role = Workspace["role"];
// reportsTo: the user id of who they report to, if anyone
// slug: their notes' folder, company/team/<slug>/; title: what they do here ("Design lead"); joined: signed in at least once
export type TeamMember = { id: string; name: string | null; email: string; role: Role; reportsTo: string | null; slug: string | null; title: string | null };
export type AddMemberRequest = { email: string; name?: string; role?: "admin" | "member"; title?: string };
export type UpdateMemberRequest = { role?: "admin" | "member"; reportsTo?: string | null; title?: string | null };

// label: which account (the Gmail address, or a name the person gave it); tells several of one app apart
// problem: why it isn't (fully) working, said to the person, such as permissions left out when it was connected
export type Connection = { id: string; app: string; name: string; label: string; logo?: string; keyField?: KeyField; signIn?: boolean; status: "pending" | "active" | "expired" | "failed"; problem?: string; createdAt: string; updatedAt: string };
// keyField: the app is connected by pasting a key (shown as a form), not by signing in on its page
export type KeyField = { label: string; help: string; placeholder?: string };
// signIn: besides the key, can be signed in to on the app's own page
export type AppInfo = { app: string; name: string; description: string; logo?: string; category?: AppCategory; keyField?: KeyField; signIn?: boolean };
// shown in the chat when the agent asks someone to connect an app; path is our own /connect link on the API
// Categories offered when browsing apps; providers map these keys to their own.
export const APP_CATEGORIES = [
  { key: "email", label: "Email" },
  { key: "calendar", label: "Calendar" },
  { key: "docs", label: "Docs" },
  { key: "spreadsheets", label: "Spreadsheets" },
  { key: "accounting", label: "Accounting" },
  { key: "crm", label: "CRM" },
  { key: "chat", label: "Team chat" },
  { key: "messaging", label: "Messaging" },
  { key: "payments", label: "Payments" },
  { key: "productivity", label: "Productivity" },
  { key: "developer", label: "Developer" },
  { key: "ai", label: "AI models" },
] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number]["key"];
// connection: set when it reconnects one account (of several) rather than adding one
// existing: the person's accounts of the app when it was made, so a card adding another isn't "done" by them
// mcp: an MCP server's sign-in (path is its page), not an app's
export type ConnectCard = { app: string; name: string; logo?: string; path: string; keyField?: KeyField; signIn?: boolean; connection?: string; existing?: string[]; mcp?: boolean };
// A saved password or key (never its value): the AI uses it by name, the server fills it in (backend logins.ts).
// day-one setup (backend setup.ts): briefed and written down, skipped by the owner, or not yet; at: when done or skipped
export type SetupStatus = { state: "done" | "skipped" | "not-started"; at: string | null };
// Bringing a person's memory over from another AI (backend imports.ts)
export const IMPORT_SOURCES = { claude: "Claude", chatgpt: "ChatGPT", gemini: "Gemini", grok: "Grok", openclaw: "OpenClaw", hermes: "Hermes", other: "another AI" } as const;
export type ImportSource = keyof typeof IMPORT_SOURCES;
// notes: files saved to their own folder; chats: old chats saved (archived, searchable), new ones only; sorting: the AI's task sorting it
export type ImportResult = { notes: number; chats: number; messages: number; made: number; sorting: boolean };
export type LoginKind = "login" | "key";
// fields: the labels a login was saved with ("Email", "Password"); username: the first one that isn't secret
// from: where it's kept, when not in Emplio itself (read from there each time it's used, never copied)
export type Login = { id: string; name: string; kind: LoginKind; site: string; username: string | null; fields: string[]; usedAt: string | null; createdAt: string; from?: "1password"; client?: RecordRef | null };
// Passwords & keys' 1Password bar: connected, how many of its items Emplio can use, how many it left out (no website)
// connection: its id, to replace the token; keyField: the connect form
export type OnePasswordStatus = { connection: string | null; label: string | null; items: number; skipped: number; error: string | null; keyField: KeyField };
// a login: fields, label → what to type (whatever that site's sign-in page asks for); a key: value
// client: the slug of the client it's for
export type LoginInput = { name: string; kind: LoginKind; site: string; fields?: Record<string, string>; value?: string; client?: string };
// "Save a login" button the chat shows under a reply (emplio logins ask)
// fields: what the site's sign-in page asks for, as labelled there; none given → email/username and password
export type SaveLoginCard = { name: string; kind: LoginKind; site: string; fields?: string[] };
// A question with answers to tap (emplio ask); the tapped answer is sent as the person's next message
// multi: any number of answers may be picked (sent as one line, "Gmail, Slack")
// text: what they need to read to answer (a draft, a list), shown above the question
// pick: the answer Emplio would choose (a * before it in `emplio ask`)
export type AskCard = { id: string; question: string; options: string[]; multi?: boolean; text?: string; pick?: number };
// The closable card after a reply: where things stand, the question that moves the work on, answers to tap
export type NextStep = { summary: string; question: string; buttons: string[] };
export const DEFAULT_LOGIN_FIELDS = ["Email or username", "Password"];
// a field typed in hidden (password, PIN, security answer), and never shown back
export const isSecretField = (label: string) => /pass|pin\b|secret|security|answer|passcode|mpin/i.test(label);
export type ActionInfo = { action: string; description: string };
// "github.create_a_pull_request" as people read it, "Create a pull request": for actions whose provider has no name for them.
// From the last dot, so an MCP server's "mcp.posthog.exec" is "Exec", not "Posthog.exec"
export const actionTitle = (action: string) => {
  const words = action.slice(action.lastIndexOf(".") + 1).replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
// title: the provider's own name for it ("Send Email"); readOnly: only looks things up, so it runs without asking
export type ActionDetail = ActionInfo & {
  app: string;
  input: { name: string; type: string; required: boolean; description: string }[];
  title?: string;
  readOnly?: boolean;
  // asks the person first (sends to people, deletes for good, moves money, shares): set by the app, else isRisky's guess
  risky?: boolean;
};
// Nov 2026: every write asked (an upload, a new folder), and people tapped Allow dozens of times a day. Now only these
// ask: sending to people, deleting for good (trash can be undone), money, and sharing or access. Read from the name
// (gmail.send_email, sendEmail); an app can say better on the action itself (ActionDetail.risky). Catch-alls that can do
// anything (graphql_mutation, execute_sql, raw requests) count as risky.
const RISKY_WORDS = /(^|_)(send|forward|reply|post|publish|tweet|broadcast|sms|invite|delete|destroy|purge|erase|wipe|empty|pay|payment|payout|refund|charge|transfer|withdraw|share|sharing|permission|permissions|acl|public|collaborator|grant|revoke|mutation|execute|raw|sql|proxy)(s|es|ed|ing)?(_|$)/i;
export const isRisky = (action: string, detail?: Pick<ActionDetail, "readOnly" | "risky"> | null) =>
  !detail?.readOnly && (detail?.risky ?? RISKY_WORDS.test(action.slice(action.indexOf(".") + 1).replace(/([a-z0-9])([A-Z])/g, "$1_$2")));
// GET /mentions?q=: something the chat box's @ menu offers. id: a teammate's user id, a file's path under /work
// (company/..., me/..., restricted/...), a chat id, a connection id or a table name. Picked ones go in the
// message as a part { type: "data-mentions", data: Mention[] }.
export type MentionKind = "person" | "agent" | "record" | "task" | "file" | "chat" | "app" | "table";
export type Mention = { kind: MentionKind; id: string; label: string; detail?: string; logo?: string };
// A message sent from one of the app's pages (Today, Clients, …) rather than the chat: which page, and what was open on
// it. Goes in the message as a part { type: "data-sent-from", data: SentFrom }; the server words the note the model gets.
export type SentFrom = {
  page: string;
  open?: { kind: "client" | "project" | "contact" | "teammate" | "service" | "task" | "process" | "note" | "table"; title: string; ref: string };
};

// GET /commands?q=: what the chat box's / menu offers. A skill or app is put in the message as /name; an
// automation runs right away. Searched on the server, so a thousand apps don't all come to the page.
export type SlashCommand =
  | { kind: "skill"; name: string; description: string; scope: Skill["scope"] }
  | { kind: "automation"; name: string; description: string }
  | { kind: "app"; name: string; description: string; logo?: string; connected: boolean };

// GET /skills: a skill the chat box offers as /name; scope "me" is the person's own, "emplio" one of Emplio's own
export type Skill = { name: string; description: string; scope: "company" | "me" | "emplio" };

// An app action waiting for the person's OK (anything that sends, changes or deletes), shown above the chat box
// with Allow / Always allow / Deny. decision: set once answered, or "timeout" when nobody did. Kept on the server
// (the approvals table): a saved reply holds the card as it was asked, and its answer and outcome come from there.
export type Approval = {
  id: string;
  action: string;
  app: string;
  appName: string;
  logo?: string;
  title: string;
  input: unknown;
  // after this nobody can answer it (approvals.ts)
  expiresAt?: string;
  // asked every time: no "Always allow" (installing a skill from the public store)
  oneOff?: boolean;
  // its text fields can be changed before allowing (app actions: an email's body, a message)
  editable?: boolean;
  // something only they can read, typed straight into the page (a code sent to them, a CAPTCHA): a box for it in place of
  // Allow. It comes back as input.code, which isn't kept. picture: what's to be read, as a data address
  box?: { label: string; picture?: string };
  // skipped: they wrote a message instead of answering
  decision?: "once" | "always" | "deny" | "timeout" | "skipped";
  // how the action went once it was allowed; text: why it failed; output: what it gave back (cut at 4000 characters)
  result?: { ok: boolean; text?: string; output?: string };
};
// GET /approvals/always: an action the person said "Always allow" to, named as its card showed it
export type AllowedAction = { action: string; title: string; appName: string };
export type ActionRun = { id: string; action: string; ok: boolean; error: string | null; conversationId: string | null; createdAt: string };

// An automation: company/automations/<name>.md, as the server reads it. error: why it can't run.
export type AutomationRun = {
  id: string;
  name: string;
  reason: "trigger" | "schedule" | "manual" | "new client";
  status: "running" | "done" | "failed";
  error: string | null;
  conversationId: string | null;
  startedAt: string;
  finishedAt: string | null;
};
export type Automation = {
  name: string;
  when: "trigger" | "schedule" | "manual" | "new client";
  trigger: string | null;
  schedule: string | null;
  timezone: string | null;
  enabled: boolean;
  prompt: string;
  // each run starts this process (for each client, or the new one) instead of anything else
  process: string | null;
  // each run starts this saved job (its key)
  job: string | null;
  // who does the task each run makes (handler, owner, a person, an agent); null: Emplio, in a chat of its own
  who: string | null;
  // the agent its runs hand the work to
  agent: string | null;
  // the app actions its runs take that send or change something (gmail.send_email), and those of them allowed: runs do
  // those without asking; anything else they're refused
  actions: { action: string; title: string; app: string; logo?: string; allowed: boolean }[];
  error: string | null;
  // who it runs as: whoever last saved it
  owner: { id: string; name: string } | null;
  nextRunAt: string | null;
  lastRun: AutomationRun | null;
  // done for each client: ["*"] every active one, else their names; null: not per client
  clients: string[] | null;
};

// A message found by searching one's chats; snippet marks the matches with **. A chat found by its title: messageId and snippet empty.
export type SearchHit = {
  conversationId: string;
  title: string;
  messageId: string;
  role: "system" | "user" | "assistant";
  createdAt: string;
  snippet: string;
  // its place in the chat (1 = first message)
  n: number;
};

// A client, contact, project, service or meeting found by the search box: line is a few of its details; href opens it
export type RecordHit = { kind: "client" | "contact" | "project" | "service" | "meeting"; slug: string; name: string; line: string; href: string };

// The few things about how the AI employee behaves that a business may want to tune: the Settings screen
// draws itself from this list and the server checks against it. A workspace stores only what it changed;
// everything else is the default (the server's env can move a default, see backend/src/settings.ts).
export const SETTING_SECTIONS = [
  { key: "work", label: "Agent", help: "Which models it uses and how it works." },
  { key: "memory", label: "Context", help: "Keeping long chats cheap." },
  { key: "computer", label: "Sandbox", help: "Limits on its computer." },
  { key: "schedule", label: "Schedule", help: "What it does on its own in the background, and when." },
] as const;

// A check-in's message to the agent starts with this; the chat shows it as a small "Check-in" line.
export const CHECK_IN_PREFIX = "[Check-in] ";
// The day's first check-in and the evening one (heartbeat.ts); shown as "Morning brief" and "End-of-day report".
export const BRIEF_PREFIX = "[Morning brief] ";
export const REPORT_PREFIX = "[End-of-day report] ";
// Jobs' reports handed to the chat after its reply ended (they took longer); shown as "Jobs finished".
export const JOBS_DONE_PREFIX = "[Jobs done] ";
// What the person did in the live browser with "Show Emplio how", handed to Emplio; shown as "You showed Emplio how".
export const SHOWN_PREFIX = "[Shown] ";
// A thread telling Emplio something the person said in its chat (`emplio threads notify`); shown as "Message from Emplio's work".
// The prefixes keep their old words: they're in saved chats, and matched there.
export const JOB_NOTE_PREFIX = "[From a job] ";
// In a job's own chat: a message from Emplio (its brief, or a follow-up); the rest are the person's, written to it
// directly. Shown with an "Emplio" label.
export const FROM_EMPLIO = "[From Emplio] ";
// A reply that tells the person nothing (only sent work back, only answered a job): not shown, not pushed
export const SILENT = "[SILENT]";
// A part on a message that only the AI reads (a nudge to the AI from the server): the chat doesn't show it.
export const HIDDEN_PART = "data-hidden";
export const isHidden = (m: { parts: { type: string }[] }) => m.parts.some((p) => p.type === HIDDEN_PART);
// the same, in chats from before jobs were called workers
export const WORKERS_DONE_PREFIX = "[Workers done] ";
// A reply a server restart cut off, carried on once it's back (resume.ts); shown as "Picked up after a restart".
export const RESUMED_PREFIX = "[Resumed] ";
// Something Emplio remembered (notes.ts), and where: a client's name, Company, or Me
export type Note = { id: string; text: string; place: string; at: string };

// A note the old background skill review left in chats of what it saved; still shown as a "Learned" line.
export const LEARNED_PREFIX = "[Learned] ";
// An automation's or task's instructions to the agent; shown as "Automation started" / "Task started".
export const AUTOMATION_PREFIX = "[Automation] ";
// what an automation's test run came to, told to the chat that set it up (automations.ts): shown as a label there
export const TEST_DONE_PREFIX = "[Test run done] ";
// A job's run after its report that keeps reusable steps as tools (backend jobs.ts SAVE_TOOL); shown as a line, and its
// answer when it kept nothing isn't shown at all
export const KEEP_TOOLS_PREFIX = "[Keep tools] ";
export const NOTHING_TO_KEEP = "Nothing to keep.";
export const keptNothing = (text: string) => /^\s*nothing to keep\.?\s*$/i.test(text);
export const TASK_PREFIX = "[Task] ";

export type SettingField = {
  key: string;
  section: (typeof SETTING_SECTIONS)[number]["key"];
  label: string;
  help: string;
  // shown under Advanced, for whoever on the team wants to pick models themselves
  advanced?: boolean;
} & (
  | { type: "number"; default: number; min: number; max: number; unit: string }
  // hint: one line on what picking it means, shown under the choice while it's picked
  | { type: "choice"; default: string; options: { value: string; label: string; hint?: string }[] }
  | { type: "toggle"; default: boolean }
  // any model from GET /models (picked by maker, then searched by name), or "auto": the one MODEL_SETS has for it
  | { type: "model"; default: string }
  // any OpenRouter model that makes pictures, from GET /models?kind=image (no "auto")
  | { type: "imageModel"; default: string }
  // a secret: stored encrypted, sent back only as KEY_MASK + its last 4 characters
  | { type: "key"; default: string; placeholder: string }
);
export const KEY_MASK = "••••••••";

export const SETTING_FIELDS = [
  {
    key: "modelSet",
    section: "work",
    label: "Quality",
    help: "Better models handle harder jobs but cost more.",
    type: "choice",
    // the values are what's stored, so they keep their old names: "save" is Standard, "default" is Smarter
    default: "save",
    options: [
      { value: "free", label: "Free", hint: "Free models. Often busy or wrong, and their makers may keep your data." },
      { value: "save", label: "Standard", hint: "Claude Haiku for everything. Fast, and the cheapest paid option. Fine for most everyday work." },
      { value: "default", label: "Smarter", hint: "Claude Sonnet for chats, Haiku for background and handed-off work. Better at harder jobs, costs more." },
      { value: "best", label: "Best", hint: "Claude Opus for chats, Sonnet for background and handed-off work. About twice the cost of Smarter." },
    ],
  },
  {
    key: "chatModel",
    section: "work",
    advanced: true,
    label: "Chat model",
    help: "Runs chats people type in.",
    type: "model",
    default: "auto",
  },
  {
    key: "backgroundModel",
    section: "work",
    advanced: true,
    label: "Background model",
    help: "Runs check-ins, automations and tasks, with nobody waiting on the reply.",
    type: "model",
    default: "auto",
  },
  {
    key: "jobModel",
    section: "work",
    advanced: true,
    label: "Job model",
    help: "Runs the work Emplio hands off in a chat.",
    type: "model",
    default: "auto",
  },
  {
    key: "imageModel",
    section: "work",
    advanced: true,
    label: "Image model",
    help: "Makes and edits pictures when asked.",
    type: "imageModel",
    default: "google/gemini-nano-banana-2.1",
  },
  {
    key: "openrouterKey",
    section: "work",
    advanced: true,
    label: "Your OpenRouter key",
    help: "Bill AI use to your own OpenRouter account. Empty uses ours.",
    type: "key",
    default: "",
    placeholder: "sk-or-…",
  },
  {
    key: "reasoning",
    section: "work",
    advanced: true,
    label: "Reasoning effort",
    help: "How much Emplio thinks before replying to you. Its agents think a little before each step, whatever this says.",
    type: "choice",
    default: "medium",
    options: [
      { value: "off", label: "Off", hint: "Answers at once. Fastest, but more mistakes." },
      { value: "low", label: "Low", hint: "A quick think. Fine for simple questions." },
      { value: "medium", label: "Medium", hint: "A good balance." },
      { value: "high", label: "High", hint: "Most careful. Slowest and priciest." },
    ],
  },
  {
    key: "maxSteps",
    section: "work",
    label: "Max steps per reply",
    help: "Stops a reply after this many actions, so a stuck one can't run up costs. A thread that hits it carries on in a fresh run.",
    type: "number",
    default: 100,
    min: 1,
    max: 200,
    unit: "steps",
  },
  {
    key: "approvals",
    section: "work",
    label: "Before sending or changing things",
    help: "Emails, messages, edits and deletes in your apps. Lookups never ask.",
    type: "choice",
    default: "ask",
    options: [
      { value: "ask", label: "Ask first", hint: "You approve each one in the chat." },
      { value: "auto", label: "Just do it", hint: "No approval. Faster, but nobody checks." },
    ],
  },
  {
    key: "visualReplies",
    section: "work",
    label: "Rich replies",
    help: "Tables, charts and buttons in replies. Makes each reply a bit pricier.",
    type: "toggle",
    default: false,
  },
  {
    key: "compactAt",
    section: "memory",
    label: "Compact at",
    help: "Past this size, older messages are summarised to keep replies cheap. Nothing is deleted.",
    type: "number",
    default: 100_000,
    min: 5_000,
    max: 1_000_000,
    unit: "tokens",
  },
  {
    key: "summaryModel",
    section: "work",
    advanced: true,
    label: "Compaction model",
    help: "Writes those summaries. A cheap, fast one is fine.",
    type: "model",
    default: "auto",
  },
  {
    key: "checkIns",
    section: "schedule",
    label: "Briefs and reports",
    help: "A morning brief and an end-of-day report, with only what needs you.",
    type: "choice",
    // "4h" is what On was stored as; an older choice (1h, 2h, daily) falls back to it
    default: "4h",
    options: [
      { value: "off", label: "Off", hint: "Only works when messaged, on tasks and automations." },
      { value: "4h", label: "On" },
    ],
  },
  {
    key: "briefHour",
    section: "schedule",
    label: "Morning brief",
    help: "Your brief of the day, and the start of its working day.",
    type: "choice",
    default: "9",
    options: [
      { value: "7", label: "7am" },
      { value: "8", label: "8am" },
      { value: "9", label: "9am" },
      { value: "10", label: "10am" },
      { value: "11", label: "11am" },
    ],
  },
  {
    key: "staffBriefs",
    section: "schedule",
    label: "Staff briefs and reports",
    help: "Each team member gets their own morning brief (their meetings, tasks and emails) and end-of-day report (their day, and tomorrow), at the same times as yours. Silent when there's nothing for them.",
    type: "toggle",
    default: true,
  },
  {
    key: "reportHour",
    section: "schedule",
    label: "End-of-day report",
    help: "What got done, what didn't and what's next. Its working day ends an hour after this.",
    type: "choice",
    default: "19",
    options: [
      { value: "off", label: "Off", hint: "No report." },
      { value: "17", label: "5pm" },
      { value: "18", label: "6pm" },
      { value: "19", label: "7pm" },
      { value: "20", label: "8pm" },
      { value: "21", label: "9pm" },
    ],
  },
  {
    key: "commandSeconds",
    section: "computer",
    label: "Command timeout",
    help: "Stops a command that runs longer than this, unless the AI asks for longer (up to 10 minutes, or an hour in the background).",
    type: "number",
    default: 180,
    min: 10,
    max: 600,
    unit: "seconds",
  },
] as const satisfies readonly SettingField[];

type Field = (typeof SETTING_FIELDS)[number];
export type Settings = {
  [F in Field as F["key"]]: F["type"] extends "number" ? number : F["type"] extends "toggle" ? boolean : string;
};
// What each Quality choice (modelSet) runs, per job. A model setting left on "auto" uses its job's one here.
// ponytail: Anthropic for the agent's own work because chat.ts's prompt caching is written for it; test others before adding them
export const MODEL_SETS = {
  // OpenRouter's own pick among its free models (with tools), a different one per request
  free: { chatModel: "openrouter/free", backgroundModel: "openrouter/free", jobModel: "openrouter/free", summaryModel: "openrouter/free" },
  save: { chatModel: "anthropic/claude-haiku-5.5", backgroundModel: "anthropic/claude-haiku-5.5", jobModel: "anthropic/claude-haiku-5.5", summaryModel: "anthropic/claude-haiku-5.5" },
  default: { chatModel: "anthropic/claude-sonnet-5.5", backgroundModel: "anthropic/claude-haiku-5.5", jobModel: "anthropic/claude-haiku-5.5", summaryModel: "anthropic/claude-haiku-5.5" },
  best: { chatModel: "anthropic/claude-opus-5.5", backgroundModel: "anthropic/claude-sonnet-5.5", jobModel: "anthropic/claude-haiku-5.5", summaryModel: "anthropic/claude-haiku-5.5" },
} as const;
export type ModelJob = keyof (typeof MODEL_SETS)["default"];

// The model a job runs on: its own setting, or with that on "auto", the one its Quality choice has.
export const modelFor = <J extends ModelJob>(settings: Pick<Settings, "modelSet" | J>, job: J): string =>
  settings[job] !== "auto" ? settings[job] : (MODEL_SETS[settings.modelSet as keyof typeof MODEL_SETS] ?? MODEL_SETS.default)[job];

// The makers whose models can be the brain, in the order the picker shows them.
export const MODEL_PROVIDERS = [
  { key: "anthropic", label: "Anthropic (Claude)" },
  { key: "openai", label: "OpenAI (GPT)" },
  { key: "google", label: "Google (Gemini)" },
  { key: "x-ai", label: "xAI (Grok)" },
  { key: "qwen", label: "Alibaba (Qwen)" },
  { key: "z-ai", label: "Zhipu (GLM)" },
  { key: "deepseek", label: "DeepSeek" },
  { key: "mistralai", label: "Mistral" },
  { key: "meta-llama", label: "Meta (Llama)" },
] as const;

// GET /models: models that read text, images and files, write text and can use tools; ?kind=image: models that make
// pictures. Prices per million tokens.
export type ModelOption = {
  id: string;
  name: string;
  provider: (typeof MODEL_PROVIDERS)[number]["key"];
  context: number;
  input: number;
  output: number;
};

// `emplio report`: Emplio telling its makers about a fault. The person never sees it, so the chat leaves its line out.
export const isReport = (command?: string) => /^\s*emplio report\b/.test(command ?? "");

// One step of the checklist the agent keeps for a long job (emplio plan), as a command's output carries it.
export type PlanStep = { text: string; status: "todo" | "doing" | "done" };

// GET /agents: Emplio's agents, read-only for the Team window (made and changed by Emplio in chat)
// createdBy: the user id of whoever made it (a team member), when known
export type AgentInfo = { slug: string; name: string; description: string; skills: string[]; tools: string[]; bucket: "company" | "restricted" | "me"; lessons: string[]; createdBy?: string; strong?: boolean };

// GET /jobs/:id: a piece of work Emplio handed off (emplio hand), shown live in the chat.
// GET /jobs: the person's latest jobs (Emplio's own, not theirs), nested under Chat in the sidebar
// startedIn: the chat it nests under in the sidebar, through any jobs that started it
export type JobSummary = Pick<JobInfo, "id" | "name" | "agent" | "status" | "chatId"> & { startedIn: string; updatedAt: string; running: boolean };

// A hand-off's card, in a command's output: the job and the run its prompt started (`job/run`, the prompt's message
// id in the job's chat). Each prompt is its own run, so an earlier card stays finished. Older ones: the job alone.
export const runRef = (job: string, run: string) => `${job}/${run}`;
export const splitRef = (ref: string) => {
  const [id, run] = ref.split("/");
  return { id: id!, run };
};

// A job still at work for a chat, or waiting on an answer (GET /conversations/:id/working)
// done: finished, but its browser is still open, so its tab stays until that closes
// asks: its unanswered question cards (emplio ask), answered over the chat box (POST /jobs/:id/answer)
export type WorkingJob = { id: string; chatId: string; name: string; agent: string; status: "working" | "asking" | "done"; browser: boolean; asks?: AskCard[] };

export type JobInfo = {
  id: string;
  name: string;
  // the agent it runs as, by name ("Supplier Finder"); null: Emplio's own copy
  agent: string | null;
  // asking: it ended with a question and waits for the answer
  status: "working" | "done" | "asking" | "failed" | "stopped";
  // saved/connect: files it offered the person and apps it asked them to connect, as a command's output has them
  actions: {
    id: string;
    description: string;
    exitCode?: number;
    error?: boolean;
    done: boolean;
    saved?: { url: string; filename: string; id?: string }[];
    connect?: ConnectCard[];
    logins?: SaveLoginCard[];
    approvals?: Approval[];
    // jobs it started (workers: the same, saved before jobs were called workers)
    jobs?: string[];
    workers?: string[];
  }[];
  report: string | null;
  // the job was given more work after this run: whatever this run ended on, it isn't waiting on anyone
  carriedOn?: boolean;
  // its own chat (a conversation of kind "job"), where it works and the person can talk to it; null: a job
  // from before jobs were chats
  chatId: string | null;
  // how long this run has taken: so far while it works, in all once finished
  ms?: number;
};

// GET /knowledge: the notes (.md files) this person can see, by folder (a git repo)
export type KnowledgeFolder = { repo: string; label: string; files: string[] };
// GET /knowledge/graph: the notes (id: repo/path, or a record's own page as its record, clients/northwind) and the
// links between them by id; an id with no node is a record from the database or a note not written yet
export type BrainGraph = { nodes: { id: string; repo: string; path: string; title: string | null }[]; edges: [string, string][] };

export type DbTable = { name: string; type: string; rows: number | null; private: boolean };
export type DbRows = { columns: string[]; rows: (string | number | null)[][]; total: number; offset: number; limit: number };

// GET /settings; PUT /settings takes Partial<Record<key, value | null>>, null putting it back to the default
// modelLock: why the business runs on other models than these for now (the free trial), shown above Quality
export type SettingsResponse = { values: Settings; defaults: Settings; canEdit: boolean; modelLock?: string };

// Tasks for people and for the AI (assigneeId null).
// suggested: Emplio's own idea nobody asked for, waiting for a Start (it runs then) or a Hide (hidden: never again);
// gone by itself after SUGGEST_DAYS or its due time (tasks.ts chase). Neither counts as open anywhere.
export const TASK_STATUSES = ["todo", "doing", "waiting", "review", "done", "cancelled", "suggested", "hidden"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type Task = {
  id: string;
  title: string;
  notes: string | null;
  status: TaskStatus;
  waitingOn: string | null;
  assigneeId: string | null;
  // the AI's own, done by this agent of its: its id (slug, "inbox-triage") and what it's called now
  agent: string | null;
  agentName: string | null;
  assigneeName: string;
  requesterId: string | null;
  requesterName: string | null;
  dueAt: string | null;
  conversationId: string | null;
  // the AI's own: the chat it last worked on it in
  workConversationId: string | null;
  // the AI is working on it right now (its work chat is replying)
  running: boolean;
  chases: number;
  // the client (its slug) and project it's for
  client: string | null;
  clientName: string | null;
  project: { slug: string; name: string } | null;
  // owners, admins, who does it and who asked only (and a private client's handlers)
  private: boolean;
  updatedAt: string;
  // a process's step: which go (and its process's file name), which step of how many, where sending it back goes
  // (an OK step), and what was filled in when it started
  process: { runId: string; name: string; title: string; step: number; of: number; backTo: string | null; inputs: RunInput[] } | null;
  // the saved job it's a go of (its key), if any
  job: string | null;
  createdAt: string;
  doneAt: string | null;
  // the latest line on how it's going, shown under its title
  summary: string | null;
};
// client and project: a slug (or, from commands, a name); a project sets its client too. updatedAt: as read (the app),
// refusing the change when it's older than the task's.
export type TaskInput = { title?: string; notes?: string | null; private?: boolean; status?: TaskStatus; waitingOn?: string | null; assigneeId?: string | null; agent?: string | null; dueAt?: string | null; client?: string | null; project?: string | null; updatedAt?: string };

// A job to start again (backend saved-jobs.ts): ready-made for the kind of business, or saved from work done before.
// What to fill in before it starts. each: differs from client to client, so with several clients Emplio asks in each one's chat
export type JobInput = { label: string; kind: "text" | "long" | "number" | "date" | "choice" | "several" | "yesno" | "file"; options: string[]; each: boolean };
export type SavedJob = {
  // a row's id, or "ready:<key>"
  key: string;
  name: string;
  hint: string;
  group: string | null;
  brief: string;
  forClient: boolean;
  inputs: JobInput[];
  skills: string[];
  readyMade: boolean;
  // only its maker sees it
  private: boolean;
  // when a monthly one is next due (YYYY-MM-DD)
  dueOn: string | null;
  // may this person change or remove it
  mine: boolean;
};
export type JobStart = { clients?: string[]; answers?: { label: string; value: string }[]; files?: { url: string; mediaType: string; filename: string }[]; note?: string };

// A process (backend processes.ts): steps done in order, for each client or anything else with a name. The file is
// company/processes/<name>.md; each go of it is a ProcessRun, and each step a task.
export type ProcessStep = {
  name: string;
  // "handler" (whoever looks after the client), "owner", "emplio", "client" (waiting on them), a person, or an agent
  who: string;
  how?: string;
  // due this many days after the step starts, or after an earlier step (1-based) finished, or the start, or a date
  // filled in (afterInput: its key; days may be negative there: that many days before it)
  days?: number;
  after?: number | "start";
  afterInput?: string;
  // an OK step: sending it back goes to this step (1-based)
  back?: number;
};
export type Process = {
  name: string;
  title: string;
  // what each go is for: a client, or anything else with a name
  for: "client" | "other";
  // what's filled in when one starts
  inputs: ProcessInput[];
  // the automations that start it (on a schedule, for each new client); none: started by hand
  startedBy: Pick<Automation, "name" | "when" | "schedule" | "trigger" | "clients">[];
  steps: ProcessStep[];
  // how it's done, in the file's words
  about: string;
  // its file is in restricted/processes/: owners and admins only
  private: boolean;
  error: string | null;
  active: number;
};
// Something filled in when a process starts: an invoice number, an amount, a deadline. key is the name in lowercase
// with dashes (due-date), what a command passes it as (--due-date).
export const INPUT_TYPES = ["text", "number", "date", "choice"] as const;
export type ProcessInput = { name: string; key: string; type: (typeof INPUT_TYPES)[number]; required: boolean; options?: string[] };
// one on a run, with what was filled in (a number as digits, a date as 2026-12-01; null: left empty)
export type RunInput = ProcessInput & { value: string | null };

export type ProcessRun = {
  id: string;
  process: string;
  processTitle: string;
  subject: string;
  // the client (slug) and project it's for
  client: string | null;
  project: { slug: string; name: string } | null;
  // what was filled in when it started (changed since, maybe); the first one names it beside its client
  inputs: RunInput[];
  period: string | null;
  status: "active" | "done" | "stopped";
  // the step it's on (0-based); steps.length once done
  step: number;
  steps: (ProcessStep & { finishedAt: string | null })[];
  // the task of the step it's on
  current: { taskId: string; assigneeName: string; status: TaskStatus; dueAt: string | null; waitingOn: string | null } | null;
  startedAt: string;
  doneAt: string | null;
};

// --- Records (backend records.ts): clients, contacts, services, projects. Rows the server keeps; the app and
// `emplio <kind>` call the same functions; notes about one are the file company/<kind>/<slug>/index.md. A slug is set
// once and never changes; renaming changes only the name. Archived ones are kept, out of lists unless asked for.

// A stage is the business's own word for where a client is (Onboarding, Retainer, On hold), each in one of three
// categories the app reasons with: prospect (not won yet), active (being worked for), past (no longer).
export const STAGE_CATEGORIES = ["prospect", "active", "past"] as const;
export type StageCategory = (typeof STAGE_CATEGORIES)[number];
export type ClientStage = { id: string; name: string; category: StageCategory; position: number };
export const FIELD_TYPES = ["text", "number", "date", "choice"] as const;
// The kinds of record a business adds its own fields to (a client's Tax number, a contact's Birthday)
export const FIELD_KINDS = ["client", "contact", "project", "service"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];
export type ClientField = { id: string; key: string; name: string; type: (typeof FIELD_TYPES)[number]; options: string[]; position: number };
export const MONEY_PERIODS = ["once", "monthly", "yearly", "hourly"] as const;
export type MoneyPeriod = (typeof MONEY_PERIODS)[number];
export const PROJECT_STATUSES = ["active", "on_hold", "done", "cancelled"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export type RecordRef = { id: string; slug: string; name: string };
export type PersonRef = { id: string; name: string };
// one field changed: its value before and after (null: empty)
export type RecordChange = { field: string; from: unknown; to: unknown };

export type Client = {
  id: string;
  slug: string;
  name: string;
  // the stage's name, and its category
  stage: string;
  stageCategory: StageCategory;
  handlers: PersonRef[];
  // the business's client fields this one has filled in, in their order: Tax number, Files: Monthly. A process input of
  // the same name is filled in from one; a schedule's clients: [Files=monthly] picks by one.
  details: ClientDetail[];
  openTasks: number;
  waitingTasks: number;
  activeProjects: number;
  externalIds: Record<string, string>;
  // owners and admins only: nobody else sees it, in the app or from Emplio
  private: boolean;
  archivedAt: string | null;
  updatedAt: string;
};
export type ClientDetail = { key: string; name: string; value: string };
// details: only the ones changing, by name or key; "" or null empties one. handlers: each a teammate's id, email or
// name, or "me". updatedAt: as read; a newer one on the server refuses the change. force: add despite a close match.
export type ClientInput = {
  name?: string;
  stage?: string;
  handlers?: string[];
  details?: Record<string, string | null>;
  externalIds?: Record<string, string | null>;
  private?: boolean;
  updatedAt?: string;
  force?: boolean;
};

export type Contact = {
  id: string;
  slug: string;
  name: string;
  email: string | null;
  phone: string | null;
  title: string | null;
  // where they work when it isn't a client (the auditor's firm)
  org: string | null;
  clients: (RecordRef & { role: string | null })[];
  // the business's contact fields this one has filled in
  details: ClientDetail[];
  // owners and admins only: nobody else sees it, in the app or from Emplio
  private: boolean;
  // private only because every client they're at is (their names): shared again with them, not on their own
  privateBecause: string | null;
  archivedAt: string | null;
  updatedAt: string;
};
// clients: the whole list it's at, each a client (slug or name) with their role there
export type ContactInput = {
  name?: string;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  org?: string | null;
  clients?: { client: string; role?: string | null }[];
  details?: Record<string, string | null>;
  private?: boolean;
  updatedAt?: string;
  force?: boolean;
};

export type Money = { amount: number | null; currency: string | null; period: MoneyPeriod | null };
export type Service = Money & {
  id: string;
  slug: string;
  name: string;
  priceNote: string | null;
  // the process a project of it runs (its file name)
  process: string | null;
  activeProjects: number;
  details: ClientDetail[];
  // owners and admins only: nobody else sees it, in the app or from Emplio
  private: boolean;
  archivedAt: string | null;
  updatedAt: string;
};
// amount: a number, or as written ("18,000", "1.5L"); null clears it
export type ServiceInput = { name?: string; amount?: number | string | null; period?: MoneyPeriod | null; priceNote?: string | null; process?: string | null; details?: Record<string, string | null>; private?: boolean; updatedAt?: string };

export type Project = Money & {
  id: string;
  slug: string;
  name: string;
  client: RecordRef;
  service: RecordRef | null;
  lead: PersonRef | null;
  status: ProjectStatus;
  startOn: string | null;
  dueOn: string | null;
  feeNote: string | null;
  openTasks: number;
  details: ClientDetail[];
  // owners and admins only: nobody else sees it, in the app or from Emplio
  private: boolean;
  // private only because its client is (the client's name): shared again with it, not on its own
  privateBecause: string | null;
  doneAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
};
// client and service: slug or name; lead: a teammate's id, email or name, "me", or null
export type ProjectInput = {
  name?: string;
  client?: string;
  service?: string | null;
  lead?: string | null;
  status?: ProjectStatus;
  startOn?: string | null;
  dueOn?: string | null;
  amount?: number | string | null;
  period?: MoneyPeriod | null;
  feeNote?: string | null;
  details?: Record<string, string | null>;
  private?: boolean;
  updatedAt?: string;
};

// one change on a record's history
export type HistoryEntry = { id: string; at: string; who: string | null; via: "app" | "emplio" | "import" | "system" | null; summary: string; changes: RecordChange[] };

// Everything about one client, in one call (the client page)
// A meeting (meetings.ts): when, about which client or project, who was in it. Its notes: `path` (repo/meetings/<slug>.md)
export type Meeting = {
  id: string;
  slug: string;
  title: string;
  on: string;
  client: RecordRef | null;
  project: RecordRef | null;
  team: PersonRef[];
  contacts: RecordRef[];
  others: string[];
  // its own switch; hidden: private for any reason (its client's or project's too)
  private: boolean;
  hidden: boolean;
  path: string;
  updatedAt: string;
};

export type ClientPage = {
  client: Client;
  contacts: Contact[];
  projects: Project[];
  // open work, soonest first: the first 50, and how many in all
  tasks: Task[];
  tasksTotal: number;
  // running ones, then the last 10 finished
  runs: ProcessRun[];
  // company/meetings/<YYYY-MM-DD>-<name>.md notes, and other notes, that link to the client
  // paths start with their folder: company/meetings/...
  meetings: { path: string; title: string; date: string | null }[];
  notes: { path: string; title: string }[];
  // what Emplio was told to remember about them
  known: Note[];
  history: HistoryEntry[];
};

// The kinds a note can link to: [[clients/northwind]] opens that client
export const RECORD_KINDS = ["clients", "contacts", "team", "services", "projects"] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

// A file the AI employee made (backend made.ts): the Files page and the previews in the chat.
export type MadeFile = {
  id: string;
  name: string;
  mediaType: string;
  // our /files/... path of the newest version
  url: string;
  size: number;
  version: number;
  conversationId: string | null;
  conversationTitle: string | null;
  userName: string | null;
  // Word and PowerPoint: a PDF copy of it, to show in the app
  previewUrl: string | null;
  // "made": Emplio made it; "upload": someone attached it to a chat
  source: "made" | "upload";
  // the public link while it's shared
  shareUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

// An MCP server the business added (Settings → Developers → MCP, or emplio mcp). Header values come back masked
// (KEY_MASK + last 4), except {{NAME}} references to a person's saved key, which are shown as is.
// signedIn: the person looking has signed in to it (servers with their own sign-in)
// An MCP server's icon: its site's favicon, looked up by the API (GET /favicon, mcp.ts), so a path on it.
// "" for an address that isn't one yet.
export function mcpLogo(url: string) {
  try {
    const host = new URL(url.trim()).hostname;
    return host.includes(".") ? `/favicon?host=${host}` : "";
  } catch {
    return "";
  }
}

export type McpServer = { id: string; name: string; url: string; headers: { name: string; value: string }[]; enabled: boolean; signedIn?: boolean };
// a masked value sent back unchanged keeps the saved one
export type McpServerInput = { name: string; url: string; headers: { name: string; value: string }[]; enabled: boolean };
export type McpTool = { name: string; description: string; readOnly: boolean };


// How well a name fits what's typed in the @ and / menus; lower is better. q is lowercase and trimmed.
// 0 the name starts with it, 1 a word does, 2 it's anywhere, 3 it's in the description; FUZZY and up, on the name only:
// its letters in order, then a small typo. The server and the app's instant results rank alike.
export const FUZZY = 4;
export const NO_MATCH = 9;

const WORD_BREAK = /[\s._/-]+/;

// letters in order, starting at a word, and close together: "rnmd" is Runmind; a letter from each end of a long name isn't
function inOrder(name: string, q: string) {
  for (let start = name.indexOf(q[0]!); start !== -1; start = name.indexOf(q[0]!, start + 1)) {
    if (start > 0 && !WORD_BREAK.test(name[start - 1]!)) continue;
    let at = start;
    for (let i = 1; i < q.length && at !== -1; i++) at = name.indexOf(q[i]!, at + 1);
    if (at !== -1 && at - start < q.length * 3) return true;
  }
  return false;
}

// edits between two words, a swap of neighbours counting as one
function edits(a: string, b: string) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  return rows[a.length]![b.length]!;
}

export function matchScore(name: string, more: string, q: string) {
  if (!q) return 0;
  const n = name.toLowerCase();
  if (n.startsWith(q)) return 0;
  const words = n.split(WORD_BREAK).filter(Boolean);
  if (words.some((w) => w.startsWith(q))) return 1;
  if (n.includes(q)) return 2;
  if (more.toLowerCase().includes(q)) return 3;
  if (q.length < 3) return NO_MATCH;
  if (inOrder(n, q)) return FUZZY;
  if (q.length < 4) return NO_MATCH;
  // the whole word, or the part of it typed so far
  const allowed = q.length < 8 ? 1 : 2;
  return words.some((w) => edits(w, q) <= allowed || edits(w.slice(0, q.length), q) <= allowed) ? FUZZY + 1 : NO_MATCH;
}
