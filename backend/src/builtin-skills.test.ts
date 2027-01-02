import { expect, test } from "bun:test";
import { builtinSkills, diff } from "./builtin-skills";

const h = (c: string) => c.repeat(64);
const f = (path: string, c: string) => ({ path, hash: h(c).slice(0, 16), bytes: new Uint8Array() });

test("a computer gets only what changed, and loses what's gone", () => {
  const now = [f("slides/deck.py", "a"), f("slides/SKILL.md", "b"), f("_kit/kit.py", "c")];
  const listing = (rows: [string, string][]) => rows.map(([c, p]) => `${h(c)}  ./${p}`).join("\n");
  expect(diff(listing([["a", "slides/deck.py"], ["b", "slides/SKILL.md"], ["c", "_kit/kit.py"]]), now)).toEqual({ write: [], remove: [] });
  const d = diff(listing([["0", "slides/deck.py"], ["b", "slides/SKILL.md"], ["d", "old/SKILL.md"]]), now);
  expect(d.write.map((x) => x.path)).toEqual(["slides/deck.py", "_kit/kit.py"]);
  expect(d.remove).toEqual(["old/SKILL.md"]);
  expect(diff("", now).write.length).toBe(3);
  expect(diff("find: no such file\n", now).remove).toEqual([]);
});

test("every skill has a name and a description, and the kit isn't one", () => {
  const all = builtinSkills();
  // arrayContaining: a checkout with cloud/ adds the cloud's own skills
  expect(all.map((s) => s.name)).toEqual(expect.arrayContaining(["brand", "charts", "client-work", "documents", "emplio-help", "google-files", "pdfs", "pictures", "skill-writing", "slides", "spreadsheets"]));
  expect(all.filter((s) => s.name.startsWith("_"))).toEqual([]);
  for (const s of all) {
    expect(s.scope).toBe("emplio");
    expect(s.description.length).toBeGreaterThan(40);
  }
});
