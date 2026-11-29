// One-time move of saved tools' risk labels to safe / risky (Nov 2026). The old "changes" label made every tool that
// wrote anything ask, even one that only edits a file on the computer or calls an app action that asks by itself, so
// people were asked twice (one person tapped Allow 26 times in 13 minutes). Now a tool is "risky" only when it does a
// dangerous step no app action covers: it drives a website (clicks, fills, sends) or sends something out with a
// command or a direct web request. "spends" stays risky (money). Everything else is "safe". Labels already safe or
// risky are left alone, so a second run changes nothing.
//
//   bun scripts/relabel-tools.ts            what it would do, changing nothing
//   bun scripts/relabel-tools.ts --apply    do it
import { eq } from "drizzle-orm";
import { db } from "../src/db";
import { users, workspaceMembers, workspaces } from "../src/db/schema";
import { listPaths, readFile, UPKEEP, writeFiles } from "../src/gitea";

const APPLY = process.argv.includes("--apply");
// ponytail: a text match, not a parse; a tool it gets wrong is fixed by saving it again with the right risk
const DANGER = new RegExp(
  [
    /\bbrowser\.(click|fill|type|press|send|submit|upload|drag)\b/, // emplio.browser steps that act on a page
    /\.(click|fill|type|press|dblclick|set_input_files|drag_to)\(/, // page code
    /\b(curl|wget)\b[^\n]*(-X\s*["']?(POST|PUT|PATCH|DELETE)|--data|\s-d\s|\s-F\s)/,
    /\bgit\s+push\b|\bscp\s|\bsendmail\b|\bsmtplib\b/,
    /\b(requests|httpx|session)\.(post|put|patch|delete)\(|method\s*=\s*["'](PUT|PATCH|DELETE)/,
  ]
    .map((r) => r.source)
    .join("|"),
  "i",
);

// a name that says it only looks (read_flairs, swipe_report_totals): its clicks and POSTs are how it reads
const LOOKS = /^(read|get|list|find|fetch|search|count|check|is|has|load|pull|show|view|scan|peek|sum|total|report|status|stats|ledger|balance|price|usage|psql_ro|server_sql_readonly|open_site|sign_in|try_saved|ensure|account|item|thread|sub|user|my|f_user|posts_in|removed|join_requirements|comment_stats|day_usage|vercel|openrouter|zoho_trial|zoho_account_ledger|zoho_customer_payments|zoho_tds_settings|swipe|reddit_get|reddit_listing|reddit_thread|subreddit_rules|sharepoint_folder|locus|play_publishing|google_hotel|count_image|render)/;
const looks = (name: string) => LOOKS.test(name) || /(^|_)(rows|totals|summary|register|status|state|rules|json|tree|daily|spend|keys|names|list|leaderboard|likes)$/.test(name);

// Each old label (reads, changes, spends) in a toolset file becomes safe or risky: risky when the function, or one of
// the file's functions it calls, does a DANGER step, unless it was labelled reads or its name says it only looks.
export function relabelled(py: string) {
  const lines = py.split("\n");
  const starts = lines.flatMap((l, i) => (/^(?:async\s+def|def|class|@)/.test(l) ? [i] : []));
  const defs = lines.flatMap((l, i) => {
    const m = /^(?:async\s+)?def\s+(\w+)\s*\(/.exec(l);
    const end = starts.find((s) => s > i) ?? lines.length;
    return m ? [{ name: m[1]!, at: i, body: lines.slice(i, end).join("\n") }] : [];
  });
  const risky = new Set(defs.filter((d) => DANGER.test(d.body)).map((d) => d.name));
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of defs)
      if (!risky.has(d.name) && [...risky].some((n) => n !== d.name && new RegExp(`\\b${n}\\(`).test(d.body.slice(d.body.indexOf("\n")))))
        risky.add(d.name), (grew = true);
  }
  // the def a label line belongs to: the next def line below its comments and decorators
  const out = lines.map((l, i) => {
    const m = /^#\s*risk:\s*(reads|changes|spends)\b/i.exec(l);
    if (!m) return l;
    let j = i + 1;
    while (j < lines.length && /^(#|@)/.test(lines[j]!)) j++;
    const d = defs.find((d) => d.at === j);
    const old = m[1]!.toLowerCase();
    const next = old === "spends" || (old === "changes" && d && risky.has(d.name) && !looks(d.name)) ? "risky" : "safe";
    return `# risk: ${next}`;
  });
  return out.join("\n");
}

async function relabel(w: typeof workspaces.$inferSelect) {
  const people = await db.select({ id: users.id }).from(workspaceMembers).innerJoin(users, eq(users.id, workspaceMembers.userId)).where(eq(workspaceMembers.workspaceId, w.id));
  let safe = 0;
  let risky = 0;
  for (const r of ["company", "restricted", ...people.map((p) => `me-${p.id}`)]) {
    const paths = (await listPaths(w.id, r).catch(() => [])).filter((p) => /^toolset\/[a-z0-9_]+\.py$/.test(p.path));
    const files: { path: string; content: string }[] = [];
    for (const p of paths) {
      const old = (await readFile(w.id, r, p.path)) ?? "";
      const next = relabelled(old);
      if (next === old) continue;
      files.push({ path: p.path, content: next });
      const now = [...next.matchAll(/^#\s*risk:\s*(safe|risky)$/gm)].map((m) => m[1]);
      const was = old.split("\n");
      const turned = next.split("\n").flatMap((l, i) => (l !== was[i] ? [l.slice(8)] : []));
      safe += turned.filter((t) => t === "safe").length;
      risky += turned.filter((t) => t === "risky").length;
      const names = next.split("\n").flatMap((l, i, all) => (l === "# risk: risky" && l !== was[i] ? [/def\s+(\w+)/.exec(all.slice(i + 1).find((x) => /^(async\s+)?def\s/.test(x)) ?? "")?.[1]] : []));
      console.log(`  ${w.name} ${r}/${p.path}: ${now.length} tools${names.length ? `, risky: ${names.join(", ")}` : ""}`);
    }
    if (APPLY && files.length) await writeFiles(w.id, r, files, "Tools labelled safe or risky", UPKEEP);
  }
  if (safe || risky) console.log(`  ${w.name}: ${safe} safe, ${risky} risky`);
  return { safe, risky };
}

if (import.meta.main) {
  let safe = 0;
  let risky = 0;
  for (const w of await db.select().from(workspaces)) {
    try {
      const n = await relabel(w);
      (safe += n.safe), (risky += n.risky);
    } catch (error) {
      console.log(`  FAILED ${w.name} (${w.id}): ${error instanceof Error ? error.message : error}`);
    }
  }
  console.log(`${safe} safe, ${risky} risky. ${APPLY ? "done" : "dry run: nothing changed (--apply to do it)"}`);
  process.exit(0);
}
