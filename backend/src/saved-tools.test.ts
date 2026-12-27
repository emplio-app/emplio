import { expect, test } from "bun:test";
import { toolsIn } from "./toolset";
import type { editFile } from "./gitea";
import { saveTool } from "./saved-tools";

// The file a saved tool goes in, kept here instead of in git
const files: Record<string, string> = {};
const edit = (async (_ws: string, repo: string, path: string, change: (text: string | null) => { content: string | null }[]) => {
  for (const f of change(files[`${repo}/${path}`] ?? null)) files[`${repo}/${path}`] = f.content ?? "";
}) as unknown as typeof editFile;
const save = (name: string, source: string, o: Record<string, unknown>, session: Record<string, string | null> = {}, admin = true) =>
  saveTool({ workspaceId: "w", userId: "u", admin } as Parameters<typeof saveTool>[0], { name: "Asha", email: "asha@example.com" }, name, source, { area: "billing", about: "Adds tax to an amount. Returns the total.", risk: "safe", ...o }, session, edit);

test("a tool is kept with the helpers it uses, once, and can be saved again", async () => {
  await save("total", "async (amount, { rate = 18 } = {}) => round(amount * (1 + rate / 100))", {}, { round: "(n) => Math.round(n)", other: "() => 1" });
  await save("total", "async (amount) => round(amount * 1.05)", { risk: "risky" }, { round: "(n) => Math.round(n)" });
  const kept = files["company/toolset/billing.js"]!;
  expect(kept.match(/const round = /g)).toHaveLength(1);
  expect(kept).not.toContain("other");
  expect(kept).not.toContain("1 + rate");
  expect(toolsIn("billing", kept)).toMatchObject([{ name: "billing.total", signature: "total(amount)", risk: "risky: asks first" }]);
});

test("what wouldn't work for the next job isn't kept, and a teammate's goes in their own folder", async () => {
  await expect(save("due", "() => client.name", {}, { client: '{"name":"Acme"}' })).rejects.toThrow("make it an input");
  await expect(save("due", "() => 1", { risk: "maybe" })).rejects.toThrow("safe");
  await expect(save("tax", "(n) => round(n)", {}, { round: "(n) => n" })).rejects.toThrow("another helper called round");
  expect(await save("mine", "() => 1", {}, {}, false)).toContain("Saved tool");
  expect(files["me-u/toolset/billing.js"]).toContain("const mine");
});

test("a tool takes plain details only, and never has a client's name in it", async () => {
  for (const source of ["async (emplio, link) => emplio.web.read(link)", "async ({ browser, link }) => browser.open(link)", "async (link, quantity, run = null) => run(link)"])
    await expect(save("addToCart", source, { area: "amazon" })).rejects.toThrow("only plain details");
  await expect(save("tool1", "(n) => n", {})).rejects.toThrow("name it for what it does");
  expect(await save("addToCart", "async ({ link, quantity = 1 }) => { await emplio.browser.open(link); return [quantity].map((q) => q); }", { area: "amazon" })).toContain("addToCart({ link, quantity = 1 })");
  const named = saveTool({ workspaceId: "w", userId: "u", admin: true } as Parameters<typeof saveTool>[0], { name: "Asha", email: "asha@example.com" }, "due", '() => "Contoso Ltd owes"', { area: "billing", about: "Finds what is due. Returns a line.", risk: "safe" }, {}, edit, ["Contoso Ltd"]);
  await expect(named).rejects.toThrow("Contoso Ltd");
});
