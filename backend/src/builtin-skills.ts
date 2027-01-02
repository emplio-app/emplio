// Emplio's own skills (backend/skillset/<name>/: slides, documents, spreadsheets, pdfs, brand, charts, google-files), the same for every
// business and kept fresh on every computer: each reply's first command brings the files that changed since that
// computer last got them into /work/emplio/skillset/, read-only (a business changes one by copying it into
// company/skillset/<name>/, which then wins, like their own over the company's). Not in git and not in the skills
// table: a deploy is the update.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Skill } from "@emplio/shared";
import type { Box } from "./computer";

// ours, and the cloud folder's when there is one (cloud.ts): what its ready-made jobs use
const ROOTS = ["../skillset/", "../../cloud/skillset/"].map((p) => fileURLToPath(new URL(p, import.meta.url)));
export const BUILTIN_DIR = "emplio/skillset"; // under /work

type File = { path: string; bytes: Uint8Array; hash: string };

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    // macOS litter (._x on non-Apple disks, .DS_Store) and Python's caches never go to a computer
    if (n.startsWith(".") || n === "__pycache__") return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function load() {
  const paths = ROOTS.filter((r) => existsSync(r)).flatMap((root) => walk(root).map((p) => [root, p] as const));
  const files = paths.sort((a, b) => (a[1] < b[1] ? -1 : 1)).map(([root, p]): File => {
    const bytes = new Uint8Array(readFileSync(p));
    // "/" even on a Windows server: these are paths on the Linux computer, and SKILL.md is found by them
    return { path: relative(root, p).replaceAll("\\", "/"), bytes, hash: createHash("sha256").update(bytes).digest("hex").slice(0, 16) };
  });
  const skills = files.flatMap((f) => {
    const name = /^([^/_][^/]*)\/SKILL\.md$/.exec(f.path)?.[1];
    if (!name) return [];
    // a Windows checkout may have CRLF line ends, which hid every description and "listed: no"
    const md = new TextDecoder().decode(f.bytes).replaceAll("\r\n", "\n");
    return [{ name, description: describe(md), scope: "emplio" as const, md }];
  });
  const version = createHash("sha256").update(files.map((f) => `${f.hash} ${f.path}`).join("\n")).digest("hex").slice(0, 16);
  return { files, skills, version };
}

// A SKILL.md's description line (front matter), or its first line of text.
export function describe(md: string) {
  const front = /^---\n([\s\S]*?)\n---/.exec(md);
  const line = front && /^description:\s*(.+)$/m.exec(front[1]!)?.[1];
  const text = line?.replace(/^["']|["']$/g, "") ?? md.slice(front?.[0].length ?? 0).split("\n").find((l) => l.trim() && !l.startsWith("#")) ?? "(no description)";
  return text.trim().slice(0, 150);
}

const loaded = load();
// "listed: no" in its front matter: one only a saved job names, so not in every chat's list (still used by name)
const unlisted = (md: string) => /^---\n(?:.*\n)*?listed: no\n/.test(md);
export const builtinSkills = (): Skill[] => loaded.skills.filter((s) => !unlisted(s.md)).map(({ name, description, scope }) => ({ name, description, scope }));
// one fixed look for every document: still on the computers for the tools businesses saved that call it, never shown to the AI
const OLD = new Set(["documents/doc.py"]);
export const builtinPaths = () => loaded.files.map((f) => f.path).filter((p) => !OLD.has(p));
export const builtinSkill = (name: string) => loaded.skills.find((s) => s.name === name)?.md ?? null;

// The changes between what a computer has ("<sha256> ./<path>" lines, as sha256sum prints) and what this server has:
// files to write (new, changed, or edited on the computer), paths to remove.
export function diff(remote: string, files: File[] = loaded.files) {
  const have = new Map(
    remote.split("\n").flatMap((l) => {
      const m = /^([0-9a-f]{64})\s+\*?(?:\.\/)?(.+)$/.exec(l.trim());
      return m ? [[m[2]!, m[1]!.slice(0, 16)] as const] : [];
    }),
  );
  return {
    write: files.filter((f) => have.get(f.path) !== f.hash),
    remove: [...have.keys()].filter((p) => !files.some((f) => f.path === p)),
  };
}

// Bring a computer's copy up to date: once per computer while this server runs, so a reply pays one listing the
// first time and nothing after; one at a time per computer. The listing hashes what is really there, so a file
// changed on the computer is put back too.
const synced = new Map<string, string>();
const busy = new Map<string, Promise<void>>();
const LIST = `mkdir -p ${BUILTIN_DIR} && cd ${BUILTIN_DIR} && find . -type f -exec sh -c 'sha256sum "$@" 2>/dev/null || shasum -a 256 "$@"' _ {} +`;
export function syncBuiltins(box: Box, work: string): Promise<void> {
  if (!loaded.files.length || synced.get(box.id) === loaded.version) return Promise.resolve();
  const run = (busy.get(box.id) ?? Promise.resolve()).then(async () => {
    if (synced.get(box.id) === loaded.version) return;
    const listed = await box.run(LIST, { cwd: work, timeoutMs: 60_000 });
    if (listed.exitCode) throw new Error(`listing emplio skills failed: ${listed.result.slice(0, 300)}`);
    const { write, remove } = diff(listed.result);
    if (write.length || remove.length) {
      const q = (p: string) => `'${p.replace(/'/g, "'\\''")}'`;
      // files writable while changing them, read-only after (folders stay writable, so the work folder can always be
      // deleted): a skill is changed by copying it into company/skillset/
      await box.run(`chmod -R u+w ${BUILTIN_DIR} 2>/dev/null; true`, { cwd: work, timeoutMs: 30_000 });
      for (const f of write) await box.write(`${work}/${BUILTIN_DIR}/${f.path}`, f.bytes);
      const rm = remove.map((p) => q(`${BUILTIN_DIR}/${p}`)).join(" ");
      await box.run(`${rm ? `rm -f ${rm}; ` : ""}find ${BUILTIN_DIR} -type d -empty -delete 2>/dev/null; find ${BUILTIN_DIR} -type f -exec chmod a-w {} + 2>/dev/null; true`, { cwd: work, timeoutMs: 30_000 });
    }
    synced.set(box.id, loaded.version);
  });
  busy.set(box.id, run.catch(() => {}));
  return run;
}
