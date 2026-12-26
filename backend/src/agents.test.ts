import { expect, test } from "bun:test";
import { agentMd, flags, parseAgent, skillsUsed, slugOf, toolDefined, toolsIn, toolsUsed } from "./agents";

test("AGENT.md round-trips", () => {
  const a = { name: "Supplier Finder", description: "Finds suppliers. Use for: cheaper vendor", skills: ["web-research", "price-compare"], tools: ["gmail.send", "suppliers.find_near"], level: "strong" as const, archived: false, instructions: "Near first, then wider." };
  expect(parseAgent("supplier-finder", agentMd(a))).toEqual({ slug: "supplier-finder", ...a });
  expect(parseAgent("x", agentMd({ ...a, archived: true })).archived).toBe(true);
  // hand-written, quoted, no level: light
  expect(parseAgent("x", `---\nname: "X"\nskills: ["a", b]\n---\nDo it.`)).toMatchObject({ name: "X", skills: ["a", "b"], tools: [], level: "light", instructions: "Do it." });
  // no tools: AGENT.md stays as it was before agents had tools
  expect(agentMd({ ...a, tools: [] })).not.toContain("tools:");
  expect(parseAgent("x", `---\nname: X\ntools: [gmail.send, not a tool, b.c]\n---\n`).tools).toEqual(["gmail.send", "b.c"]);
});

test("slugs and flags", () => {
  expect(slugOf("Supplier Finder!")).toBe("supplier-finder");
  expect(slugOf("agents/supplier-finder")).toBe("supplier-finder");
  expect(flags(["find", "--agent", "Supplier Finder", "brief", "--level", "strong"], ["agent", "level"])).toEqual({ set: { agent: "Supplier Finder", level: "strong" }, rest: ["find", "brief"] });
});

test("a toolset file's tools: labelled functions, with what they take and do; Python ones are gone", async () => {
  const js = "// Saved tools: gmail\n\nconst pad = (s) => s;\n\n// risk: safe\n// search(q, { limit = 10 } = {}): Finds mails. Returns a list.\nconst search = async (q, { limit = 10 } = {}) => [];\n\n// risk: risky\n// send(to): Sends a mail. Returns its id.\nconst send = async (to) => 1;\n";
  expect(toolsIn("gmail", js)).toEqual([
    { name: "gmail.search", signature: "search(q, { limit = 10 } = {})", description: "Finds mails. Returns a list.", risk: "safe" },
    { name: "gmail.send", signature: "send(to)", description: "Sends a mail. Returns its id.", risk: "risky: asks first" },
  ]);
  expect(toolsIn("gmail", '# risk: safe\ndef search(q):\n    """Find mails."""\n')).toEqual([]);
  const read = async (area: string) => (area === "gmail" ? js : null);
  expect(await toolDefined(read, "gmail.send")).toMatchObject({ signature: "send(to)" });
  expect(await toolDefined(read, "gmail.gone")).toBeNull();
  expect(await toolDefined(read, "mail.send")).toBeNull();
});

test("the tools a piece of work saved or used", () => {
  const parts = [
    { input: { code: "emplio.tools.save(grant_pro, area='billing', risk='changes')" }, output: { output: "Saved tool billing.grant_pro (risky). Call it: " } },
    { input: { code: "await emplio.tools.reddit.post(x)" } },
    { input: { code: "print('Saved tool not.this (')" }, output: { output: "Saved tool  x" } },
  ];
  expect(toolsUsed(parts).sort()).toEqual(["billing.grant_pro", "reddit.post"]);
});

test("the skills a run read or wrote", () => {
  const parts = [
    { input: { code: 'print(emplio.skills.use("website-login")[:3000])' } },
    { input: { command: "emplio skills use courier-booking" } },
    { input: { code: 'Path("/work/company/skillset/returns/SKILL.md").write_text(text)' } },
    { input: { code: 'print(open("/work/company/skillset/other/SKILL.md").read())' } },
  ];
  expect(skillsUsed(parts).sort()).toEqual(["courier-booking", "returns", "website-login"]);
});

