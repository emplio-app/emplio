// Older kinds of records into what replaced them: a process is a saved job, a run going is a task of Emplio's, an
// automation that started a process starts its job, a project is a line on its client, services are one page. The old
// rows and files stay as they are. Safe to run again: what's there already isn't made twice.
//   bun scripts/to-jobs.ts            how many, per business (changes nothing)
//   bun scripts/to-jobs.ts --apply    do it
//   --workspace <id>                  one business only
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { JobInput } from "@emplio/shared";
import { db } from "../src/db";
import { automations, clients, notes, processes, processRuns, projects, savedJobs, services, tasks, users, workspaceMembers, workspaces, type ProcessInput, type ProcessStepDef } from "../src/db/schema";
import { ensureRepo, readFile, UPKEEP, writeFiles } from "../src/gitea";
import { syncAutomations } from "../src/automations";
import { money } from "../src/records";

const DAY = 86_400_000;

// one step in words: what, who does it, by when
export function stepLine(s: ProcessStepDef, i: number, inputs: Pick<ProcessInput, "key" | "name">[] = []) {
  const who =
    s.who === "emplio" ? ""
    : s.who === "client" ? " (the client's part: ask them, then wait for it)"
    : s.who === "handler" ? " (whoever looks after the client does this: add them a task, then wait for it)"
    : ` (${s.who === "owner" ? "the owner" : s.who} does this: add them a task, then wait for it)`;
  const date = s.afterInput && (inputs.find((x) => x.key === s.afterInput)?.name ?? s.afterInput);
  const d = Math.abs(s.days ?? 0);
  const days = `${d} day${d === 1 ? "" : "s"}`;
  const by =
    s.days === undefined ? ""
    : date ? `, ${s.days === 0 ? "on" : `${days} ${s.days < 0 ? "before" : "after"}`} the ${date}`
    : `, within ${days}${s.after === "start" ? " of starting" : s.after ? ` of step ${s.after}` : ""}`;
  return `${i + 1}. ${s.name}${who}${by}${s.back ? `. Not right: go back to step ${s.back}` : ""}${s.how ? `. ${read(s.how)}` : ""}`;
}
// written for a file: lines wrapped at a width, pages as [[links]]
const read = (s: string) =>
  s.trim().replace(/([^\n])\n(?!\n|\s*(?:[-*#>|]|\d+[.)]\s))/g, "$1 ").replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, to: string, as?: string) => as ?? `the "${to.split("/").pop()!.replace(/\.md$/, "").replace(/-/g, " ")}" page`);
export const briefOf = (p: { about: string; steps: ProcessStepDef[]; inputs?: ProcessInput[] }) =>
  [read(p.about), "Steps, in order:", ...p.steps.map((s, i) => stepLine(s, i, p.inputs))].filter(Boolean).join("\n");
const KINDS = { text: "text", number: "number", date: "date", choice: "choice" } as const;
export const inputsOf = (list: ProcessInput[]): JobInput[] => list.map((i) => ({ label: i.name, kind: KINDS[i.type], options: i.options ?? [], each: true }));

// a step's task named the process's file and a command that are gone; where it was in the work stays
export const plainNotes = (s: string) =>
  s.replace(/; how this process goes: company\/processes\/\S+\.md\./g, ".").replace(/(^|\n\n)An OK step: [^\n]*\(emplio processes back [^\n]*/g, "").trim();

if (import.meta.main) {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const only = args.includes("--workspace") ? args[args.indexOf("--workspace") + 1] : null;
  if (args.includes("--workspace") && !only) throw new Error("--workspace needs an id");
  let failed = 0;
  for (const ws of await db.select({ id: workspaces.id }).from(workspaces).where(only ? eq(workspaces.id, only) : undefined)) {
    try {
      const did = await move(ws.id, apply);
      if (Object.values(did).some(Boolean)) console.log(`${ws.id}: ${Object.entries(did).filter(([, n]) => n).map(([k, n]) => `${n} ${k}`).join(", ")}`);
    } catch (e) {
      failed++;
      console.error(`${ws.id}: failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  process.exit(failed ? 1 : 0);
}

export async function move(ws: string, apply: boolean) {
  const did = { jobs: 0, "broken processes left": 0, "runs carried on": 0, automations: 0, "project lines": 0, "private projects left": 0, services: 0 };
  const [owner] = await db.select().from(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, ws), eq(workspaceMembers.role, "owner")));

  // processes → saved jobs
  const jobOf = new Map<string, string>();
  const have = await db.select().from(savedJobs).where(and(eq(savedJobs.workspaceId, ws), isNull(savedJobs.readyMade)));
  for (const p of await db.select().from(processes).where(eq(processes.workspaceId, ws))) {
    if (p.error || !p.steps.length) {
      did["broken processes left"]++;
      continue;
    }
    // removed counts as there: someone took it off Home, so it isn't put back
    const there = have.find((j) => j.name === p.title && j.shared === !p.private);
    if (there) {
      jobOf.set(p.name, there.id);
      continue;
    }
    did.jobs++;
    if (!apply) continue;
    const [row] = await db
      .insert(savedJobs)
      .values({ workspaceId: ws, userId: owner?.userId ?? null, shared: !p.private, name: p.title, brief: briefOf(p), forClient: p.for !== "other", inputs: inputsOf(p.inputs) })
      .returning();
    jobOf.set(p.name, row!.id);
  }

  // runs going → what's left of each is Emplio's: in the task it's doing, or a task that starts once the person's is due
  const runs = await db.select().from(processRuns).where(and(eq(processRuns.workspaceId, ws), eq(processRuns.status, "active")));
  const owners = new Set((await db.select({ id: users.id }).from(users).innerJoin(workspaceMembers, eq(workspaceMembers.userId, users.id)).where(eq(workspaceMembers.workspaceId, ws))).map((u) => u.id));
  for (const r of runs) {
    did["runs carried on"]++;
    if (!apply) continue;
    await db.transaction(async (tx) => {
      const [now] = await tx.select().from(tasks).where(and(eq(tasks.runId, r.id), eq(tasks.stepIndex, r.step), inArray(tasks.status, ["todo", "doing", "waiting", "review"])));
      const left = r.steps.slice(r.step + 1).map((s, i) => stepLine(s, r.step + 1 + i, r.inputs));
      const filled = r.inputs.filter((i) => i.value).map((i) => `${i.name}: ${i.value}`).join(" · ");
      if (left.length && now && !now.assigneeId)
        await tx.update(tasks).set({ notes: [now.notes, `Then carry on yourself, to the end:\n${left.join("\n")}`].filter(Boolean).join("\n\n"), updatedAt: new Date() }).where(eq(tasks.id, now.id));
      else if (left.length)
        await tx
          .insert(tasks)
          .values({
            workspaceId: ws,
            title: `${r.processTitle}${r.clientId ? "" : ` · ${r.subject}`}${r.period ? ` · ${r.period}` : ""}`.slice(0, 300),
            notes: [
              now ? `Step ${r.step + 1}, "${now.title}", is with someone on the team (task ${now.id.slice(0, 8)}). Not done yet: chase it and wait. Done: carry on, to the end:` : "Carry on with this, to the end:",
              left.join("\n"),
              filled && `Details: ${filled}`,
            ].filter(Boolean).join("\n\n"),
            requesterId: r.startedBy && owners.has(r.startedBy) ? r.startedBy : (owner?.userId ?? null),
            clientId: r.clientId,
            projectId: r.projectId,
            private: now?.private ?? false,
            job: jobOf.get(r.process) ?? null,
            dueAt: new Date(Math.max(Date.now(), now?.dueAt?.getTime() ?? 0) + DAY),
            repeatKey: `run/${r.id}`,
          })
          .onConflictDoNothing();
      await tx.update(processRuns).set({ status: "stopped", doneAt: new Date() }).where(eq(processRuns.id, r.id));
    });
  }

  if (apply)
    for (const t of await db.select({ id: tasks.id, notes: tasks.notes }).from(tasks).where(and(eq(tasks.workspaceId, ws), isNotNull(tasks.runId), inArray(tasks.status, ["todo", "doing", "waiting", "review"]))))
      if (t.notes && plainNotes(t.notes) !== t.notes) await db.update(tasks).set({ notes: plainNotes(t.notes) }).where(eq(tasks.id, t.id));

  // automations that start a process → its job
  const changed: { path: string; content: string }[] = [];
  for (const a of await db.select().from(automations).where(eq(automations.workspaceId, ws))) {
    const path = `automations/${a.name}.md`;
    const text = await readFile(ws, "company", path);
    const name = /^process:\s*["']?([^"'\s#]+)/m.exec(text?.split(/^---\s*$/m)[1] ?? "")?.[1];
    if (!text || !name) continue;
    did.automations++;
    const job = jobOf.get(name);
    if (job) changed.push({ path, content: text.replace(/^process:.*$/m, `job: ${job}`) });
    else if (apply) console.error(`  ${ws}: automation ${a.name} starts a process that isn't there`);
  }
  if (apply && changed.length) {
    await writeFiles(ws, "company", changed, "Automations start jobs", UPKEEP);
    await syncAutomations(ws);
  }

  // projects → a line on their client; one private on its own stays where only its people see it
  const ps = await db
    .select({ p: projects, service: services.name, lead: users.name })
    .from(projects)
    .leftJoin(services, eq(services.id, projects.serviceId))
    .leftJoin(users, eq(users.id, projects.leadId))
    .where(and(eq(projects.workspaceId, ws), isNull(projects.archivedAt)));
  for (const { p, service, lead } of ps) {
    if (p.private) {
      did["private projects left"]++;
      continue;
    }
    const line = [
      `${p.name}: ${p.status === "on_hold" ? "on hold" : p.status}`,
      service && service !== p.name && service,
      lead && `led by ${lead}`,
      p.startOn && `started ${p.startOn}`,
      p.dueOn && `due ${p.dueOn}`,
      p.amount && money(p.amount, p.currency, p.period),
      p.feeNote,
      ...Object.entries(p.details).map(([k, v]) => v && `${k.replace(/-/g, " ")} ${v}`),
    ].filter(Boolean).join(", ").slice(0, 500);
    // by its name, so a run after the project moved on doesn't add it twice
    const there = await db.select({ text: notes.text }).from(notes).where(eq(notes.clientId, p.clientId));
    if (there.some((n) => n.text.startsWith(`${p.name}: `))) continue;
    did["project lines"]++;
    if (apply) await db.insert(notes).values({ workspaceId: ws, clientId: p.clientId, text: line, byId: owner?.userId ?? null });
  }

  // services → one page, and one in the owners' folder for the private ones
  const ss = await db.select().from(services).where(and(eq(services.workspaceId, ws), isNull(services.archivedAt))).orderBy(services.name);
  for (const [repo, list] of [["company", ss.filter((s) => !s.private)], ["restricted", ss.filter((s) => s.private)]] as const) {
    const path = "knowledge/services-and-prices.md";
    if (!list.length || (await readFile(ws, repo, path))) continue;
    did.services += list.length;
    if (!apply) continue;
    const parts = await Promise.all(
      list.map(async (s) => {
        const more = (await readFile(ws, repo, `services/${s.slug}/index.md`))?.replace(/^#\s.*\n+/, "").trim();
        const facts = Object.entries(s.details).filter(([, v]) => v).map(([k, v]) => `- ${k.replace(/-/g, " ")}: ${v}`);
        return [`## ${s.name}`, [s.amount && money(s.amount, s.currency, s.period), s.priceNote].filter(Boolean).join(", "), facts.join("\n"), more?.replace(/^#/gm, "##")].filter(Boolean).join("\n\n");
      }),
    );
    await ensureRepo(ws, repo, repo === "company" ? "Shared company files" : "Finance, HR and owner notes");
    await writeFiles(ws, repo, [{ path, content: `# Services and prices\n\n${parts.join("\n\n")}\n` }], "Services and prices on one page", UPKEEP);
  }
  return did;
}
