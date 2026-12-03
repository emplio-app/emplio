// The kinds of business Emplio is set up for, picked once at sign-up (the welcome page) and changeable in Settings.
// Each brings its own starting jobs (the empty chat), apps to suggest and a first repeating process to offer, so a
// new business sees its own work from the first minute. "other" has none of these and gets the general ones.
export type BusinessKind = {
  id: string;
  label: string;
  // lucide icon name, drawn by the app
  icon: string;
  // a line under the label on the picker
  hint: string;
  // first jobs to hand over, word for word
  jobs: string[];
  // integration keys (backend integrations) worth connecting first
  apps: string[];
  // the repeating work to offer as a first process
  process?: { name: string; steps: string[] };
};

export const BUSINESS_KINDS: BusinessKind[] = [
  {
    id: "accounting",
    label: "Accounting",
    icon: "calculator",
    hint: "Books, tax",
    jobs: [
      "Every Monday, check which clients still haven't sent this month's bank statements and invoices, and draft a reminder to each",
      "Make a deadline tracker of every client's filings and warn me two weeks before each",
      "Read this month's client emails and list every document we're still waiting on, by client",
    ],
    apps: ["gmail", "googledrive", "zoho_books", "googlesheets", "whatsapp", "karbon"],
    process: { name: "Monthly books", steps: ["Collect documents", "Reconcile", "Review", "Send to client"] },
  },
  {
    id: "marketing",
    label: "Marketing",
    icon: "megaphone",
    hint: "Campaigns, content",
    jobs: [
      "Every Friday, write each client a short update on their campaigns and send them to me to approve",
      "Check which client approvals have waited more than two days and draft a nudge for each",
      "Build this month's report for one client from our numbers, as a PDF",
    ],
    apps: ["gmail", "slack", "googledrive", "asana", "clickup", "whatsapp"],
    process: { name: "Monthly client report", steps: ["Pull numbers", "Draft", "Review", "Send to client"] },
  },
  {
    id: "legal",
    label: "Legal",
    icon: "scale",
    hint: "Cases, contracts",
    jobs: [
      "Every morning, list every deadline and hearing in the next 14 days, who's on each and what's still missing",
      "Check which clients still owe us a signature or document and draft a reminder to each",
      "Turn my notes from today's client meeting into a short summary with next steps",
    ],
    apps: ["gmail", "outlook", "googledrive", "googlecalendar", "dropbox_sign", "whatsapp"],
    process: { name: "New matter", steps: ["Conflict check", "Engagement letter", "Documents in", "First advice"] },
  },
  {
    id: "consulting",
    label: "Consulting",
    icon: "lightbulb",
    hint: "Advice, projects",
    jobs: [
      "After each client call, write the summary and next steps and send them to me to approve",
      "Research a prospect before my meeting: what they do, who runs it and recent news, on one page",
      "Every Friday, tell me where each client project stands and what's at risk",
    ],
    apps: ["gmail", "googlecalendar", "zoom", "googledrive", "notion", "whatsapp"],
    process: { name: "Client project", steps: ["Kick-off", "Research", "Draft findings", "Review", "Present"] },
  },
  {
    id: "software",
    label: "Software",
    icon: "code",
    hint: "Apps, websites",
    jobs: [
      "Every Friday, read what we shipped for each client and draft a plain-English update for them",
      "List what's blocked on clients (logins, content, approvals) and draft a chase for each",
      "Tell me which client retainers are close to their hours this month",
    ],
    apps: ["github", "linear", "jira", "slack", "gmail", "whatsapp"],
    process: { name: "Website launch", steps: ["Content in", "Build", "Client review", "Fixes", "Go live"] },
  },
  {
    id: "design",
    label: "Design",
    icon: "pen-tool",
    hint: "Brand, product",
    jobs: [
      "Check which clients haven't given feedback on their latest round and draft a nudge to each",
      "Every Monday, tell me which client deadlines are this week and who's on them",
      "Write a short proposal template for new brand projects, as a Word file",
    ],
    apps: ["figma", "gmail", "slack", "googledrive", "notion", "whatsapp"],
    process: { name: "Brand project", steps: ["Brief", "Concepts", "Client feedback", "Final files"] },
  },
  {
    id: "compliance",
    label: "Compliance",
    icon: "stamp",
    hint: "Filings, registers",
    jobs: [
      "Every Monday, list every client company's filings and meetings due in the next 30 days and what we're still waiting on",
      "Check which directors still owe us a signature and draft a reminder to each",
      "Make a calendar of every client company's annual filings",
    ],
    apps: ["gmail", "outlook", "googledrive", "googlecalendar", "googlesheets", "whatsapp"],
    process: { name: "Annual compliance", steps: ["Collect documents", "Prepare forms", "Director signs", "File"] },
  },
  {
    id: "recruitment",
    label: "Recruitment",
    icon: "user-search",
    hint: "Hiring for clients",
    jobs: [
      "Every morning, check which clients owe us interview feedback and draft a nudge to each hiring manager",
      "Every Friday, write each client a short update on their open roles for me to approve",
      "Make a sheet of every open role with its stage and next step",
    ],
    apps: ["gmail", "outlook", "linkedin", "googlecalendar", "googlesheets", "whatsapp"],
    process: { name: "Placement", steps: ["Brief", "Shortlist", "Interviews", "Offer", "Start date"] },
  },
  {
    id: "pr",
    label: "PR",
    icon: "newspaper",
    hint: "Media, launches",
    jobs: [
      "Every Monday, find last week's coverage for each client and put it in a short report for me to check",
      "Build a list of 30 journalists who cover our client's industry, with what they wrote lately",
      "Check which client approvals on quotes and releases are still waiting and draft a nudge",
    ],
    apps: ["gmail", "googledrive", "googlesheets", "slack", "linkedin", "whatsapp"],
    process: { name: "Launch campaign", steps: ["Press release", "Client approval", "Pitching", "Coverage report"] },
  },
  {
    id: "architecture",
    label: "Architecture",
    icon: "ruler",
    hint: "Buildings, interiors",
    jobs: [
      "Every Friday, list the decisions we're waiting on from clients and consultants and draft a reminder for each",
      "Turn my notes from today's site meeting into minutes with actions and owners",
      "Tell me which projects are close to their fee for the current stage",
    ],
    apps: ["gmail", "outlook", "googledrive", "googlecalendar", "asana", "whatsapp"],
    process: { name: "Project stages", steps: ["Brief", "Concept", "Planning", "Technical design", "On site"] },
  },
  {
    id: "it",
    label: "IT services",
    icon: "server",
    hint: "Support, devices",
    jobs: [
      "Every Friday, read each client's tickets for the week and draft a short summary for them",
      "Make a list of every client's licences, domains and contracts with renewal dates, and warn me a month before each",
      "Read today's client emails and tell me which need a ticket",
    ],
    apps: ["outlook", "microsoftteams", "gmail", "zendesk", "freshdesk", "jira"],
    process: { name: "New client onboarding", steps: ["Contract", "Access", "Device audit", "Handover notes"] },
  },
  {
    id: "hr",
    label: "HR and payroll",
    icon: "wallet",
    hint: "People, pay",
    jobs: [
      "Five days before each client's payroll, check who hasn't sent hours and changes, and draft a reminder to each",
      "Make a calendar of every client's payroll cut-off and payday and warn me two days before each",
      "Draft an offer letter template from our usual terms, as a Word file",
    ],
    apps: ["gmail", "outlook", "googledrive", "googlesheets", "zoho_books", "whatsapp"],
    process: { name: "Monthly payroll", steps: ["Collect inputs", "Check changes", "Run payroll", "Send payslips"] },
  },
  { id: "other", label: "Something else", icon: "briefcase", hint: "Tell Emplio in the chat", jobs: [], apps: [] },
];

export const kindOf = (id: string | null | undefined) => BUSINESS_KINDS.find((k) => k.id === id);
