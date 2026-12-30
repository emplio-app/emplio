import { expect, test } from "bun:test";
import "./sandbox"; // loaded first: files.ts on its own meets sandbox.ts half-made through cloud.ts
import { resolveFiles, removeStored, storeFile } from "./files";

// a tax-portal download named .pdf (Java bytes inside) once failed every reply in the chat it was attached to
test("a file whose bytes aren't its type goes to the computer, not the model", async () => {
  const ws = crypto.randomUUID();
  const fake = await storeFile(ws, "ITR.pdf", "application/pdf", new Uint8Array([0xac, 0xed, 0x00, 0x05, 0x75]));
  const real = await storeFile(ws, "FS.pdf", "application/pdf", new TextEncoder().encode("%PDF-1.7\n"));
  const [m] = await resolveFiles([{ id: "u", role: "user", parts: [{ type: "file", ...fake }, { type: "file", ...real }] }]);
  const [a, b] = m!.parts as { type: string; text?: string; url?: string }[];
  expect(a!.type).toBe("text");
  expect(a!.text).toContain("/work/in/ITR.pdf");
  expect(b!.url).toStartWith("data:application/pdf;base64,");
  // shown to the AI, with where it is, so a job can be handed it
  expect(m!.parts[2]).toEqual({ type: "text", text: '("FS.pdf" is at /work/in/FS.pdf)' });
  await Promise.all([removeStored(fake.url), removeStored(real.url)]);
});
