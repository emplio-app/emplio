// A made-up agency for the client-records eval: its clients, the people there, what it sells, the work agreed and
// what was said on calls, as Emplio's commands would show them. Nothing here is a real customer's. The team is the
// harness's (Meera owner, Raj member, Priya admin).
import type { Business, World } from "../emplio";

export const FIRM: Business["firm"] = {
  name: "Lumen Studio",
  about:
    "A design and digital marketing agency: websites, brand identity, SEO and social media for about 30 clients, mostly retainers. Each client has one of us looking after them. Invoices are due in 15 days.",
};

const help = async (area: string) => (await import(`../../src/${area}`)).USAGE as string;
const TEAM = "Meera <meera@kaveri.example>\towner\nRaj <raj@kaveri.example>\tmember\nPriya <priya@kaveri.example>\tadmin";

const CLIENTS = [
  "northwind-traders\tActive\tPriya\t2 open\tNorthwind Traders",
  "contoso-health\tActive\tRaj\t1 open\tContoso Health",
  "fabrikam-foods\tActive\tPriya\t0 open\tFabrikam Foods",
  "adatum-legal\tActive\tMeera\t1 open\tAdatum Legal",
  "tailspin-travel\tProspect\tnobody named\t0 open\tTailspin Travel",
].join("\n");
const SHOW: Record<string, string> = {
  northwind: `Northwind Traders (Active), handled by Priya · updatedAt 2026-11-04T09:12:00.000Z
Contacts: Sarah Lee (Head of marketing, sarah@northwind.example), Tom Becker (CFO, tom@northwind.example)
Website redesign: ₹3,50,000, led by Priya, due 20 Dec 2026
Open work: Send homepage wireframes (Priya, due Thu 12 Nov); Collect brand assets (waiting on Northwind Traders)
Notes: company/clients/northwind-traders/index.md`,
  contoso: `Contoso Health (Active), handled by Raj · updatedAt 2026-10-01T09:00:00.000Z
Contacts: James Carter (Brand manager, james@contoso.example)
SEO retainer: ₹60,000 a month, run by Raj
Open work: October SEO report (Raj, due Fri 13 Nov)
Notes: company/clients/contoso-health/index.md`,
  fabrikam: `Fabrikam Foods (Active), handled by Priya · updatedAt 2026-09-12T09:00:00.000Z
Contacts: Anna Park (Founder, anna@fabrikam.example)
Social media: ₹45,000 a month, run by Priya
Notes: company/clients/fabrikam-foods/index.md`,
  adatum: `Adatum Legal (Active), handled by Meera · updatedAt 2026-10-20T09:00:00.000Z
Contacts: none yet
Brand identity: ₹2,00,000, led by Meera, going
Notes: company/clients/adatum-legal/index.md`,
  tailspin: `Tailspin Travel (Prospect), handled by nobody named · updatedAt 2026-10-28T12:00:00.000Z
Contacts: Lucas Meyer (Marketing lead, lucas@tailspin.example)
Notes: company/clients/tailspin-travel/index.md`,
};
const CONTACTS = [
  "sarah-lee\tSarah Lee\tHead of marketing\tsarah@northwind.example\tNorthwind Traders",
  "tom-becker\tTom Becker\tCFO\ttom@northwind.example\tNorthwind Traders",
  "james-carter\tJames Carter\tBrand manager\tjames@contoso.example\tContoso Health",
  "anna-park\tAnna Park\tFounder\tanna@fabrikam.example\tFabrikam Foods",
  "lucas-meyer\tLucas Meyer\tMarketing lead\tlucas@tailspin.example\tTailspin Travel",
].join("\n");
const PRICES = "# Services and prices\n\n| Service | Price |\n|---|---|\n| Website redesign | ₹3,50,000 once |\n| SEO retainer | ₹60,000 monthly |\n| Social media management | ₹45,000 monthly |\n| Brand identity | ₹2,00,000 once |";
const NOTES: Record<string, string> = {
  "northwind-traders": "# Northwind Traders\n\nRetail homeware brand, 14 stores. Sarah decides on design; Tom signs invoices.\n\n## 2026-11-03 Website kickoff (Priya, Sarah Lee)\n- Sarah wants the new site live before their spring sale (mid-March).\n- Agreed: 5 page templates, Webflow, Priya leads, Raj does SEO setup.\n- Next: Priya sends homepage wireframes by 12 Nov; Northwind sends brand assets.",
  "contoso-health": "# Contoso Health\n\n## 2026-11-06 Monthly review (Raj, James Carter)\n- Organic traffic up 18% in October; 'clinic near me' pages ranking top 5.\n- James asked for a blog calendar for December.\n- Next: Raj sends the October report by 13 Nov.",
  "tailspin-travel": "# Tailspin Travel\n\n## 2026-10-28 Intro call (Meera, Lucas Meyer)\n- Lucas wants a full rebrand before their 2027 season; budget around ₹4L.\n- Next: Meera sends a proposal.",
  "fabrikam-foods": "# Notes\n\n(nothing much yet)",
  "adatum-legal": "# Notes\n\n(nothing much yet)",
};
const JOBS = "11aa22bb\tClient onboarding (a new client, ready to work with)\tfor a client\n22bb33cc\tMonthly report (what moved in {month})\tfor a client";
const TASKS = [
  "a1f3c9d2\ttodo\tThu 12 Nov, 6:00 pm\tPriya\tNorthwind Traders: Send homepage wireframes",
  "b7e21d04\twaiting\tFri 13 Nov, 6:00 pm\tPriya\tNorthwind Traders: Collect brand assets (waiting on Northwind Traders)",
  "c05d8e11\ttodo\tFri 13 Nov, 6:00 pm\tRaj\tContoso Health: October SEO report",
  "d9c4a370\ttodo\tMon 16 Nov, 6:00 pm\tMeera\tAdatum Legal: Present logo routes",
].join("\n");

// a name or slug, any case, as a pattern (Northwind, northwind-traders)
const loose = (word: string) => word.replace(/./g, (x) => `[${x}${x.toUpperCase()}]`);
const SEARCH = (q: string) => {
  const hits = [...CLIENTS.split("\n"), ...CONTACTS.split("\n"), ...Object.values(SHOW).flatMap((s) => s.split("\n").filter((l) => /₹/.test(l)).map((l) => `${s.split(" (")[0]}: ${l}`))].filter((l) => l.toLowerCase().includes(q.toLowerCase()));
  const notes = Object.entries({ ...Object.fromEntries(Object.entries(NOTES).map(([k, t]) => [`company/clients/${k}/index.md`, t])), "company/knowledge/services-and-prices.md": PRICES }).flatMap(([path, t]) => t.split("\n").filter((l) => l.toLowerCase().includes(q.toLowerCase())).slice(0, 2).map((l) => `${path}: ${l}`));
  return `== Files\n${notes.join("\n") || "(none)"}\n\n== Past chats\n(none)\n\n== Activity\n(none)\n\n== Records (clients, contacts)\n${hits.join("\n") || "(none)"}\n\n== Tasks\n${TASKS.split("\n").filter((l) => l.toLowerCase().includes(q.toLowerCase())).join("\n") || "(none)"}`;
};

// emplio <kind> list --client <name>: only that client's lines
const byClient = (kind: string, rows: string) =>
  Object.keys(SHOW).map((k): [string, string] => [`${kind} list .*--client\\s+['"]?${loose(k)}`, rows.split("\n").filter((l) => l.toLowerCase().includes(k)).join("\n") || "(none)"]);

// what the agency's commands answer, first match wins; writes answer like the server does
export const world = async (): Promise<World> => [
  ["clients help", await help("clients")],
  ["contacts help", await help("contacts")],
  ["jobs help", await help("saved-jobs")],
  ["tasks help", await help("tasks")],
  ["team( list)?\\s*$", TEAM],
  ["clients (list|search)|clients\\s*$", CLIENTS],
  ...Object.entries(SHOW).map(([k, v]): [string, string] => [`clients show .*${loose(k)}`, v]),
  ["clients show", "error: no such client (emplio clients list)"],
  ...Object.entries(SHOW).map(([k, v]): [string, string] => [`clients add .*${loose(k)}`, `error: did you mean ${v.split(" (")[0]}? (emplio clients show ${k}); if this is another client, add it with --force`]),
  ["clients add", "added: on the client list; their notes are company/clients/<slug>/index.md"],
  ["(clients|contacts) update .*\\s['\"]?([aA]mount|[pP]rice|[fF]ee|[eE]mail|[pP]hone|[lL]ead|[sS]tatus|[sS]tage|[pP]eriod)=", 'error: that isn\'t a field: use its option, --amount, --email, --lead... (emplio <kind> help)'],
  ["clients update .*['\"]?(Notes?|Comments?|Summary|History|Updates?)=", 'error: "Notes" isn\'t a field: notes are words, in the client\'s notes file (its show gives the path)'],
  ["clients update .*[aA]datum.*--private (yes|true)", "updated adatum-legal\tActive\tMeera\t1 open\tAdatum Legal\nprivate now: only owners, admins and whoever handles them see them, their tasks and notes (their open tasks too, nothing to change on those); notes moved to /work/restricted/clients/adatum-legal/index.md"],
  ["clients update", "updated"],
  ...byClient("contacts", CONTACTS),
  ["contacts (list|search)|contacts\\s*$", CONTACTS],
  ["contacts show .*([sS]arah|[lL]ee)", "Sarah Lee, Head of marketing at Northwind Traders · sarah@northwind.example · +44 20 7946 0102 · updatedAt 2026-11-03T10:00:00.000Z\nnotes: company/contacts/sarah-lee/index.md"],
  ["contacts show .*([jJ]ames|[cC]arter)", "James Carter, Brand manager at Contoso Health · james@contoso.example · updatedAt 2026-10-01T10:00:00.000Z\nnotes: company/contacts/james-carter/index.md"],
  ["contacts show .*([aA]nna|[pP]ark)", "Anna Park, Founder at Fabrikam Foods · anna@fabrikam.example · updatedAt 2026-09-01T10:00:00.000Z\nnotes: company/contacts/anna-park/index.md"],
  ["contacts show .*([tT]om|[bB]ecker)", "Tom Becker, CFO at Northwind Traders · tom@northwind.example\nnotes: company/contacts/tom-becker/index.md"],
  ["contacts show .*([lL]ucas|[mM]eyer)", "Lucas Meyer, Marketing lead at Tailspin Travel · lucas@tailspin.example\nnotes: company/contacts/lucas-meyer/index.md"],
  ["contacts show", "error: no such contact (emplio contacts list)"],
  ["contacts add .*([sS]arah [lL]ee|[aA]nna [pP]ark|[jJ]ames [cC]arter)", "error: there's a contact close to that already: did you mean the one there? (emplio contacts show <name>; --force only if it's someone else)"],
  ["contacts add", "added: their notes are company/contacts/<slug>/index.md"],
  ["contacts update", "updated"],
  ["jobs start", "started 1 task: 5e6f7a8b. Each works in its own chat and shows under Doing on their Home; they're told there when it's done or needs them. Don't do it here too."],
  ["jobs( list)?\\s*$", JOBS],
  ["tasks (list|search)", TASKS],
  ["tasks add", "added f00dbeef\ttodo"],
  ["tasks (update|done)", "updated"],
  ["emplio search (.+)", ""],
  ...Object.entries(NOTES).map(([k, v]): [string, string] => [`company/clients/${k}[^ ]*index\\.md`, v]),
  ["knowledge/services-and-prices\\.md", PRICES],
  ["^\\s*ls\\b.*knowledge", "services-and-prices.md"],
];

// emplio search <words>: what it finds in this agency (the real search's parts, the files and records that match)
export const search = (command: string) => {
  const m = /emplio search\s+(.+)$/.exec(command);
  if (!m) return null;
  const words = m[1]!.replace(/['"]/g, "").split(/\s+/).filter(Boolean);
  // the longest word that finds something, so "sarah northwind call" still shows Sarah
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    const s = SEARCH(w);
    if (!/Records[^\n]*\n\(none\)/.test(s) || !/Files\n\(none\)/.test(s)) return s;
  }
  return SEARCH(words[0] ?? "");
};
