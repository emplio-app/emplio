import { expect, test } from "bun:test";
import { slugOf, toolDefined, toolsIn, toolsUsed } from "./toolset";

test("slugs", () => {
  expect(slugOf("Supplier Finder!")).toBe("supplier-finder");
  expect(slugOf("skillset/supplier-finder")).toBe("supplier-finder");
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
