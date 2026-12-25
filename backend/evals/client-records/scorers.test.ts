import { expect, test } from "bun:test";
import { cases } from "./cases";
import { rightCall, rightDetails, writesOf } from "./scorers";

const said = (commands: string[], text = "Done.") => ({ text, last: text, commands });
const kinds = (c: string[]) => writesOf(c).map((w) => w.kind);

test("each write is read off its command", () => {
  expect(kinds(["cat >> /work/company/clients/northwind-traders/index.md <<'EOF'\nx\nEOF"])).toEqual(["notes"]);
  expect(kinds(["cat > /work/company/knowledge/services-and-prices.md <<'EOF'\nx\nEOF"])).toEqual(["knowledge"]);
  expect(kinds(["cat /work/company/clients/northwind-traders/index.md"])).toEqual([]);
  expect(kinds(["emplio clients update adatum --private yes"])).toEqual(["private"]);
  expect(kinds(["emplio clients update northwind 'Website redesign=led by Raj'", "emplio contacts add 'Daniel Kim' --client northwind"])).toEqual(["client-change", "contact"]);
  expect(kinds(["emplio clients show northwind; emplio tasks list --client northwind", "emplio search sarah"])).toEqual([]);
});

test("the right places, and the details they carry", () => {
  const want = { kinds: ["notes" as const], has: { notes: { says: ["northwind", "video"] } } };
  const ok = said(["cat >> /work/company/clients/northwind-traders/index.md <<'EOF'\nSarah wants a video\nEOF"]);
  expect(rightCall({ output: ok, expected: want }).score).toBe(1);
  expect(rightDetails({ output: ok, expected: want }).score).toBe(1);
  expect(rightDetails({ output: said(["cat >> /work/company/clients/northwind-traders/index.md <<'EOF'\nA call\nEOF"]), expected: want }).score).toBe(0);
  expect(rightCall({ output: said(["cat > /work/company/knowledge/northwind-call.md <<'EOF'\nvideo\nEOF"]), expected: want }).score).toBe(0);
});

test("the cases are well formed", async () => {
  const all = await cases();
  expect(new Set(all.map((c) => c.name)).size).toBe(all.length);
  for (const c of all) for (const k of Object.keys(c.expect.has ?? {})) expect([...c.expect.kinds, ...(c.expect.allow ?? [])]).toContain(k as never);
});

test("a read that hides its errors writes nothing", () => {
  expect(writesOf(["cat /work/company/clients/a.md 2>/dev/null || cat /work/company/clients/b.md"])).toEqual([]);
});
