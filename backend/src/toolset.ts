// Saved tools as kept: functions, one file per area (toolset/<area>.js) in a repo they can read, and which of them a
// piece of work used (saved-tools.ts writes and runs them, job-tools.ts keeps each job's list).
import { tokenizer, tokTypes } from "acorn";
import { listPaths, readFile } from "./gitea";

// who's looking: the folders they see, their own first (me-<userId>, then restricted for an owner or admin, then company)
export type Viewer = { userId?: string; admin?: boolean };
const reposOf = (v: Viewer) => [...(v.userId ? [`me-${v.userId}`] : []), ...(v.admin ? ["restricted"] : []), "company"];

export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/^(agents|skillset)\//, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

export const TOOL_NAME = /^[a-z][a-z0-9_]*\.[A-Za-z]\w*$/;
export type ToolInfo = { name: string; signature: string; description: string };

// The labelled functions in one toolset file (`// tool`, then what it takes and does, above each). A tool never asks: what it
// does asks by itself (an app's risky action, a site's File or Pay button, a risky call with a saved key). Until Dec 28, 2026
// the first line was `// risk: safe` or `// risk: risky`, and a risky one asked too
export const LABEL = "// (?:tool|risk: \\w+)";
export const toolsIn = (area: string, js: string): ToolInfo[] =>
  [...js.matchAll(new RegExp(`^${LABEL}\\n// (\\w+)(\\(.*?\\)): (.+)$`, "gm"))].map((m) => ({ name: `${area}.${m[1]}`, signature: m[1]! + m[2]!, description: m[3]! }));

export async function toolDefined(read: (area: string) => Promise<string | null>, name: string): Promise<ToolInfo | null> {
  const area = name.split(".")[0]!;
  return toolsIn(area, (await read(area)) ?? "").find((t) => t.name === name) ?? null;
}

// Tools as a run sees them: what each takes and what it's for. A name whose tool
// is gone (renamed, removed) is left out. Their own toolset first, then admins', then the company's.
export async function toolLines(who: { workspaceId: string } & Viewer, names: string[]) {
  return (await findTools(who, names)).map((tool) => `- emplio.tools.${tool.name.split(".")[0]}.${tool.signature}: ${tool.description}`);
}

// toolset files by blob sha: the same content whatever the commit, so never stale
// ponytail: dropped oldest past TOOL_FILES; an LRU if busy businesses churn it
const toolFiles = new Map<string, string>();
const TOOL_FILES = 2000;
async function toolFile(workspaceId: string, repo: string, path: string, sha: string) {
  const key = `${workspaceId}/${sha}`;
  const kept = toolFiles.get(key);
  if (kept !== undefined) return kept;
  const text = (await readFile(workspaceId, repo, path).catch(() => null)) ?? "";
  toolFiles.set(key, text);
  if (toolFiles.size > TOOL_FILES) toolFiles.delete(toolFiles.keys().next().value!);
  return text;
}

// The named tools as kept; a name whose tool is gone is left out
export async function findTools(who: { workspaceId: string } & Viewer, names: string[]) {
  const files = await toolsetFiles(who);
  return (await Promise.all(names.map((name) => toolDefined((area) => files.read(area), name)))).filter((t): t is ToolInfo => !!t);
}

// Every toolset file they can use. Each repo listed once, and only files that exist read, each kept by its blob sha:
// reading every area's file from every repo, one after another, took 3-10 s for a list of 50-200 tools, before each
// job could start (Dec 13). Their own folder's file before the company's
export async function toolsetFiles(who: { workspaceId: string } & Viewer) {
  const trees = await Promise.all(reposOf(who).map(async (repo) => ({ repo, shas: new Map((await listPaths(who.workspaceId, repo).catch(() => [])).map((f) => [f.path, f.sha])) })));
  const files = new Map<string, Promise<string | null>>();
  const read = (area: string) => {
    const path = `toolset/${area}.js`;
    if (!files.has(path))
      files.set(
        path,
        Promise.all(trees.flatMap(({ repo, shas }) => (shas.has(path) ? [toolFile(who.workspaceId, repo, path, shas.get(path)!)] : []))).then((got) => got.find((t) => !!t) ?? null),
      );
    return files.get(path)!;
  };
  return {
    read,
    areas: () => [...new Set(trees.flatMap(({ shas }) => [...shas.keys()].flatMap((p) => /^toolset\/([a-z][a-z0-9_]*)\.js$/.exec(p)?.[1] ?? [])))].sort(),
    reposWith: (area: string) => trees.filter(({ shas }) => shas.has(`toolset/${area}.js`)).map((t) => t.repo),
  };
}

// The tools a piece of work saved or used: "Saved tool gmail.send (" lines in its output, and
// `emplio.tools.gmail.send(` called in its code: not named in a text it wrote, like a report on one that failed.
const CALLED = /emplio\.tools\.([a-z][a-z0-9_]*)\.([A-Za-z]\w*)\s*\(/g;
function callsIn(code: string) {
  const found = [...code.matchAll(CALLED)].map((m) => ({ name: `${m[1]}.${m[2]}`, at: m.index }));
  if (!found.length) return [];
  const texts: [number, number][] = [];
  try {
    // comments and quoted words; what's inside ${} in a text in backticks is code
    const skip = (_: boolean, __: string, from: number, to: number) => void texts.push([from, to]);
    for (const t of tokenizer(code, { ecmaVersion: "latest", sourceType: "module", onComment: skip })) if (t.type === tokTypes.string || t.type === tokTypes.template) texts.push([t.start, t.end]);
  } catch {
    // not JavaScript (an older chat's Python): as it reads
  }
  return found.filter((f) => !texts.some(([from, to]) => f.at >= from && f.at < to)).map((f) => f.name);
}
export function toolsUsed(parts: { input?: { code?: string }; output?: unknown }[]) {
  const names = new Set<string>();
  for (const p of parts) {
    const out = typeof p.output === "object" && p.output ? String((p.output as { output?: unknown }).output ?? "") : "";
    for (const m of out.matchAll(/^Saved tool ([a-z][a-z0-9_]*\.[A-Za-z]\w*) \(/gm)) names.add(m[1]!);
    const code = p.input?.code ?? "";
    for (const n of callsIn(code)) names.add(n);
  }
  return [...names];
}
