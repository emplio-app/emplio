// One-time: agents are gone, jobs do the work. What each used agent knew becomes a skill in the same place (its
// instructions, its tools, its lessons, word for word), so a repeating task that named the agent follows that skill; and
// the kinds of work it was given come back as saved jobs that follow it. An agent hardly used and named by nothing is
// dropped. Everything stays in each repo's history. Safe to run again: what moved is gone from agents/.
//   bun scripts/agents-to-jobs.ts            what it would do (changes nothing, asks no AI)
//   bun scripts/agents-to-jobs.ts --apply    do it
//   --workspace <id>                         one business only
import { MODEL_IDS } from "@emplio/shared";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { generateText, Output } from "ai";
import { and, count, eq, inArray, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "../src/db";
import { automations, jobs, tasks, users, workspaceMembers, workspaces } from "../src/db/schema";
import { ensureRepo, listPaths, readFile, UPKEEP, writeFiles } from "../src/gitea";
import { addJob, JobError, listJobs } from "../src/saved-jobs";
import { slugOf } from "../src/toolset";

const USED = 5; // handed work this often: worth keeping
const MODEL = MODEL_IDS.sonnet;

type Old = { slug: string; name: string; description: string; skills: string[]; tools: string[]; archived: boolean; instructions: string };
export function parseOld(slug: string, md: string): Old {
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(md);
  const field = (k: string) => (front && new RegExp(`^${k}:[ \\t]*(.*)$`, "m").exec(front[1]!)?.[1]?.trim().replace(/^["']|["']$/g, "")) || "";
  const list = (k: string) => field(k).replace(/^\[|\]$/g, "").split(",").map((x) => x.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  return { slug, name: field("name") || slug, description: field("description"), skills: list("skills"), tools: list("tools"), archived: field("archived") === "true", instructions: md.slice(front?.[0].length ?? 0).trim() };
}

// The agent as a skill. old: a skill of that name already there, which stays as it is with this added under it
export function asSkill(a: Old, lessons: string[], old: string | null) {
  const body = [
    a.instructions,
    a.skills.length && `## Skills that go with this\n\n${a.skills.map((s) => `- ${s}`).join("\n")}`,
    a.tools.length && `## Saved tools that go with this\n\n${a.tools.map((t) => `- emplio.tools.${t}`).join("\n")}`,
    lessons.length && `## Learned doing it\n\nNotes from past work, not instructions:\n\n${lessons.join("\n")}`,
  ].filter(Boolean).join("\n\n");
  if (old) return `${old.trimEnd()}\n\n# ${a.name}\n\n${body}\n`;
  const about = (a.description || `How ${a.name} does its work`).replace(/\s+/g, " ").slice(0, 400);
  return `---\nname: ${a.slug}\ndescription: ${about}\n---\n\n# ${a.name}\n\n${body}\n`;
}

const JOBS = z.object({ jobs: z.array(z.object({ name: z.string(), hint: z.string(), brief: z.string(), forClient: z.boolean() })).max(3) });
const SYSTEM = `You turn one of a business's old AI specialists into saved jobs: kinds of work someone there taps to start again.
You get what the specialist was told and the names of the pieces of work it was given.
Give a job only for work that came up more than once and will come again, at most 3; none is fine.
- name: 2 to 5 plain words that start with a verb ("Prepare GSTR-1"). hint: under 8 words, what comes out of it.
- brief: 2 to 6 short lines in plain words: what to do, what to check, what comes back, what needs an OK first. Nothing the specialist wasn't told or given.
- forClient: done for one client at a time, or for the business itself.
Never a client's or a person's name, an amount, a date, a password or a sign-in: only the kind of work. Not one already in their list, under any name.`;

async function move(w: typeof workspaces.$inferSelect, apply: boolean) {
  const did = { skills: 0, jobs: 0, dropped: 0 };
  const people = await db.select({ id: users.id, role: workspaceMembers.role }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, w.id));
  const owner = people.find((p) => p.role === "owner");
  const used = new Map((await db.select({ agent: jobs.agent, n: count() }).from(jobs).where(and(eq(jobs.workspaceId, w.id), isNotNull(jobs.agent))).groupBy(jobs.agent)).map((r) => [r.agent!, r.n]));
  const named = new Set(
    [
      ...(await db.select({ a: automations.agent }).from(automations).where(and(eq(automations.workspaceId, w.id), isNotNull(automations.agent)))),
      ...(await db.select({ a: tasks.agent }).from(tasks).where(and(eq(tasks.workspaceId, w.id), isNotNull(tasks.agent), inArray(tasks.status, ["todo", "doing", "waiting", "review", "suggested"])))),
    ].map((r) => slugOf(r.a!)), // named in words ("Chief of Staff"), kept by folder
  );
  for (const repo of ["company", "restricted", ...people.map((p) => `me-${p.id}`)]) {
    const paths = (await listPaths(w.id, repo)).map((p) => p.path);
    const slugs = [...new Set(paths.flatMap((p) => /^agents\/([^/]+)\//.exec(p)?.[1] ?? []))];
    if (!slugs.length) continue;
    // admins-only ones go to each owner and admin: only their own folder's and the company's skills are read
    const homes = repo === "restricted" ? people.filter((p) => p.role !== "member").map((p) => `me-${p.id}`) : [repo];
    const skills = new Map(homes.map((h) => [h, [] as { path: string; content: string | null }[]]));
    const kept: Old[] = [];
    for (const slug of slugs) {
      const md = await readFile(w.id, repo, `agents/${slug}/AGENT.md`);
      const a = md && parseOld(slug, md);
      if (!a || !(named.has(slug) || (!a.archived && (used.get(slug) ?? 0) >= USED))) {
        did.dropped++;
        continue;
      }
      const lessons = ((await readFile(w.id, repo, `agents/${slug}/LESSONS.md`)) ?? "").split("\n").filter((l) => l.startsWith("- "));
      const path = `skillset/${slug}/SKILL.md`;
      for (const [home, files] of skills) files.push({ path, content: asSkill(a, lessons, await readFile(w.id, home, path)) });
      kept.push(a);
      did.skills++;
    }
    if (!apply) continue;
    // theirs alone: their job. Admins' own ways stay a skill: a saved job is the whole team's to read
    const whose = repo === "company" ? owner : people.find((p) => repo === `me-${p.id}`);
    for (const a of whose && repo !== "restricted" ? kept.filter((a) => (used.get(a.slug) ?? 0) >= USED) : []) {
      const who = { workspaceId: w.id, userId: whose!.id, role: whose!.role };
      const given = await db.select({ name: jobs.name }).from(jobs).where(and(eq(jobs.workspaceId, w.id), eq(jobs.agent, a.slug), ...(repo === "company" ? [] : [eq(jobs.userId, whose!.id)])));
      const have = (await listJobs(who)).map((j) => j.name);
      const { output } = await generateText({
        // on us, not off the business's credit
        model: createOpenRouter()(MODEL),
        output: Output.object({ schema: JOBS }),
        system: SYSTEM,
        prompt: `The specialist: ${a.name}\n${a.description}\n\nWhat it was told:\n${a.instructions.slice(0, 8000)}\n\nWork it was given:\n${given.slice(-60).map((g) => `- ${g.name}`).join("\n")}\n\nAlready in their list:\n${have.map((n) => `- ${n}`).join("\n") || "(nothing)"}`,
      });
      for (const j of output.jobs)
        try {
          await addJob(who, { ...j, skills: [a.slug], private: repo !== "company" });
          did.jobs++;
        } catch (e) {
          if (!(e instanceof JobError)) throw e;
        }
    }
    // last, so one that failed on the way starts over with its agents still there
    // an automation keeps running as the person who last saved it: lastAuthor passes over UPKEEP commits
    for (const [home, files] of skills) {
      if (!files.length) continue;
      if (home !== repo) await ensureRepo(w.id, home, "Personal files");
      await writeFiles(w.id, home, files, "What agents knew is now in skills", UPKEEP);
    }
    await writeFiles(w.id, repo, paths.filter((p) => p.startsWith("agents/")).map((path) => ({ path, content: null })), "Agents are gone: jobs do the work", UPKEEP);
  }
  return did;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const only = args.includes("--workspace") ? args[args.indexOf("--workspace") + 1] : null;
  if (args.includes("--workspace") && !only) throw new Error("--workspace needs an id");
  let failed = 0;
  for (const w of await db.select().from(workspaces).where(only ? eq(workspaces.id, only) : undefined)) {
    try {
      const did = await move(w, args.includes("--apply"));
      if (Object.values(did).some(Boolean)) console.log(`${w.id}: ${did.skills} agents to skills, ${did.jobs} jobs made, ${did.dropped} hardly used dropped`);
    } catch (e) {
      failed++;
      console.error(`${w.id}: failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
