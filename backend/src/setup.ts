// Day one, like a new hire's: the owner briefs the agent, and it writes the business
// down in company/README.md and its own job in a "## Your job" section of company/AGENT.md. Whether that's done
// is kept here, per business, not guessed from the files: the agent marks it with `emplio setup done` (refused until
// both are written) or `emplio setup skip`, and the owner can run it again from Settings (`redo`). Until then owner and
// admin chats get the day-one note (onboarding(), last in the prompt); afterwards it costs nothing in the prompt.
import type { SetupStatus } from "@emplio/shared";
import { kindOf } from "@emplio/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { record } from "./activity";
import { context } from "./auth";
import { db } from "./db";
import { workspaces } from "./db/schema";
import { readFile } from "./gitea";

type Who = { workspaceId: string; userId: string; role: "owner" | "admin" | "member" };

export async function setupStatus(workspaceId: string): Promise<SetupStatus> {
  const w = await db.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId), columns: { setupOfferedAt: true, setupDoneAt: true, setupSkippedAt: true } });
  return {
    state: w?.setupDoneAt ? "done" : w?.setupSkippedAt ? "skipped" : "not-started",
    at: (w?.setupDoneAt ?? w?.setupSkippedAt)?.toISOString() ?? null,
  };
}

// a company file as the agent's chat sees it now: from its computer mid-reply, since what it writes there only
// reaches git when the reply ends
type Read = (file: string) => Promise<string | null>;

// What `done` needs: a README with more than Gitea's starter text, and the job section.
// ponytail: "more than the starter" is a length check; a real summary is far longer
export async function missing(workspaceId: string, read: Read = (f) => readFile(workspaceId, "company", f)) {
  const [readme, agent] = await Promise.all(["README.md", "AGENT.md"].map(read));
  const body = (readme ?? "").replace(/^# company\s*$/m, "").replace(/^Shared company files\s*$/m, "").trim();
  return [
    ...(body.length < 200 ? ["company/README.md: the business on one page (what it does, for which clients, how it charges, who does what)"] : []),
    ...(!/^##\s+Your job/im.test(agent ?? "") ? ['a "## Your job" section at the end of company/AGENT.md (what you own, who you answer to, what you do alone, what needs asking)'] : []),
  ];
}

const set = (workspaceId: string, values: Partial<typeof workspaces.$inferInsert>) => db.update(workspaces).set(values).where(eq(workspaces.id, workspaceId));

export async function redo(w: Who) {
  // offered: it's been asked for, so the next chat just starts
  await set(w.workspaceId, { setupDoneAt: null, setupSkippedAt: null, setupOfferedAt: new Date() });
  record({ workspaceId: w.workspaceId, userId: w.userId, kind: "settings", summary: "Started setup again" });
}

// The day-one note for an owner or admin chat while setup isn't done or skipped; "" otherwise (and for staff,
// automations, tasks and check-ins). The first one ever also asks the agent to offer it, once per business.
export async function onboarding(w: Who & { name: string; automation?: boolean; task?: boolean }) {
  if (w.role === "member" || w.automation || w.task) return "";
  const row = await db.query.workspaces.findFirst({ where: eq(workspaces.id, w.workspaceId), columns: { setupOfferedAt: true, setupDoneAt: true, setupSkippedAt: true, kind: true, name: true } });
  if (!row || row.setupDoneAt || row.setupSkippedAt) return "";
  if (!row.setupOfferedAt) await set(w.workspaceId, { setupOfferedAt: new Date() });
  // its kind of work (shared kinds.ts, picked on the welcome page): the first repeating process to offer
  const kind = kindOf(row.kind);
  const jobs = kind ? kind.jobs.join(" / ") : "Chase documents / Client updates / Monthly report";
  const example = kind?.process ? `for ${kind.label.toLowerCase()} work: ${kind.process.name}, with the steps ${kind.process.steps.join(" → ")}` : "for example a monthly client report";
  return `## Not set up yet
Nobody has briefed you on the business or your job yet. ${
    row.setupOfferedAt
      ? `You've offered setup before: don't offer it again unprompted.`
      : `First do whatever ${w.name} asked, then end that reply with one extra line offering it, e.g. "I don't know much about the business yet. Got 5 minutes to brief me?" (this overrides "no offers" above).`
  }
- Setup is any time ${w.name} tells you about the business, whether they agreed to it or just started explaining. Don't send a list of questions to type answers to. Find what you can yourself first (below), then ask only what you still need as tap questions with \`emplio ask\`, at most three, all in one command: which jobs to take off their plate (\`--multi\`, answers from their kind of work, e.g. ${jobs}); whether to check with them before every client message, or only for new kinds of messages; anything you found that doesn't match (e.g. which currency). For the rest (goals, who handles what, how it charges), write your best guess marked "(assumed)" and learn it as you work.
- When setup starts (they agreed, or opened with "Let's do the setup"), your very first words, before you run any command, introduce yourself in two or three short lines, with no "Got it" or "On it" line before it: you're Emplio, their AI employee, with your own computer and browser, working in their apps and on their phone, any time of day, and asking before anything risky or that speaks for the business. Then look around, then the tap questions.
- If no email is connected, run \`emplio apps add gmail\` (or \`outlook\`) so a Connect button shows, and say that connecting it lets you find their clients and team yourself.
- Look around yourself too, before asking: a website they gave (\`emplio web read <url>\`), files they attached, the team list, the connected apps, recent email and Drive files if connected. Don't ask what those already answered.
- Their clients: if the business works for clients, find them yourself first (recent email, Drive folder names, invoices, imported memory, their website), add each with \`emplio clients add "<name>"\` (\`--stage prospect\` for ones not won yet) and a notes file with what you learned, then ask once who on the team looks after which client (\`--handler\`). Don't ask them to list clients you could find.
${/'s workspace$/.test(row.name) ? `- When you learn the business's name, rename it from "${row.name}": \`emplio settings set name "<its name>"\`.
` : ""}- If the business isn't in India, change the India line in company/AGENT.md to its country, currency and formats.
- Once you know enough, write company/README.md (the business on one page: what it does, for which clients, how it charges, who does what) and a "## Your job" section at the end of company/AGENT.md (what you own, who you answer to, what you do alone, what needs asking; anything you weren't told: a sensible default marked "(assumed)"), the goals they gave in company/goals.md (under its headings; leave out what they didn't say), and facts in company/knowledge/. Then run \`emplio setup done\` (it says what's still missing) and show ${w.name} a few lines on what you wrote.
- Once setup is done, offer one repeating process that fits their kind of work (${example}), set up for the clients you found, and create it only after a yes. Then suggest they add their team, since everyone can give you work.
- If they say not now or don't want it: \`emplio setup skip\`. They can start it again from Settings.`;
}

const USAGE = `usage: emplio setup status       is the business set up (briefed, README and your job written)
       emplio setup done         mark setup finished (refused until company/README.md and "## Your job" are written)
       emplio setup skip         the owner doesn't want it now (they can start it again in Settings)
       emplio setup redo         start it again, to add to what you were told`;

export async function setupCommand(w: Who, args: string[], read?: Read) {
  const [sub] = args;
  if (sub === "status" || !sub) {
    const s = await setupStatus(w.workspaceId);
    const gaps = s.state === "done" ? [] : await missing(w.workspaceId, read);
    return `${s.state}${s.at ? ` (${s.at.slice(0, 10)})` : ""}${gaps.length ? `\nstill to write:\n- ${gaps.join("\n- ")}` : ""}`;
  }
  if (!["done", "skip", "redo"].includes(sub)) return USAGE;
  if (w.role === "member") return "error: only the owner or an admin's chat can change setup";
  if (sub === "redo") {
    await redo(w);
    return "setup started again: ask what's changed or missing, update company/README.md and \"## Your job\", then emplio setup done";
  }
  if (sub === "skip") {
    await set(w.workspaceId, { setupSkippedAt: new Date(), setupDoneAt: null });
    record({ workspaceId: w.workspaceId, userId: w.userId, kind: "settings", summary: "Skipped setup" });
    return "skipped; it won't be offered again (the owner can start it in Settings)";
  }
  const gaps = await missing(w.workspaceId, read);
  if (gaps.length) return `error: not yet. Still to write:\n- ${gaps.join("\n- ")}`;
  await set(w.workspaceId, { setupDoneAt: new Date(), setupSkippedAt: null });
  record({ workspaceId: w.workspaceId, userId: w.userId, kind: "settings", summary: "Finished setup" });
  return "setup done";
}

export async function setupRoutes(app: FastifyInstance) {
  app.get("/setup", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    return setupStatus(ctx.workspaceId);
  });

  // Settings' "Brief your AI employee": the web app then opens a new chat that starts it
  app.post("/setup/redo", async (req, reply) => {
    const ctx = await context(req, reply);
    if (!ctx) return;
    if (ctx.role === "member") return reply.code(403).send({ error: "Only the owner or an admin can do this" });
    await redo(ctx);
    return setupStatus(ctx.workspaceId);
  });
}
