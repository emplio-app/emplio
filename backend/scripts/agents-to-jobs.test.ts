import { expect, test } from "bun:test";
import { asSkill, parseOld } from "./agents-to-jobs";

test("an agent's words, skills, tools and lessons all end up in its skill; one already there keeps its own", () => {
  const a = parseOld("gst-filer", "---\nname: GST Filer\ndescription: Files returns\nskills: [gst-tips]\ntools: [gst.open, gst.file]\nlevel: strong\n---\nOpen the portal first.\n");
  expect(a).toMatchObject({ name: "GST Filer", skills: ["gst-tips"], tools: ["gst.open", "gst.file"], archived: false });
  const md = asSkill(a, ["- 2026-12-01: ask for the code before the captcha"], null);
  expect(md).toStartWith("---\nname: gst-filer\ndescription: Files returns\n---\n");
  for (const kept of ["Open the portal first.", "- gst-tips", "- emplio.tools.gst.file", "ask for the code before the captcha"]) expect(md).toContain(kept);
  expect(asSkill(a, [], "---\nname: gst-filer\n---\nOurs.\n")).toMatch(/^---\nname: gst-filer\n---\nOurs\.\n\n# GST Filer\n/);
});
