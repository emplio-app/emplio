import { expect, test } from "bun:test";
import { cardText } from "./card-text";

test("a result keeps its lines, without its markdown", () => {
  expect(cardText("**Tomorrow: 2 events, first at 7:00**\n\n- **7:00** · Team call\n- 10:00 · [Draft review](https://a.co/x)\n")).toBe("Tomorrow: 2 events, first at 7:00\n7:00 · Team call\n10:00 · Draft review");
  expect(cardText("Two unpaid\n\n| Client | Due |\n|---|---:|\n| Litware | 12 Jan |\n| Contoso | |\n")).toBe("Two unpaid\nLitware · 12 Jan\nContoso");
  expect(cardText("Saved as my_report_v2.pdf, 3 * 4 = 12")).toBe("Saved as my_report_v2.pdf, 3 * 4 = 12");
});

test("a long one is cut between words", () => {
  const out = cardText("someone@example.com ".repeat(80));
  expect(out.length).toBeLessThanOrEqual(1001);
  expect(out).toEndWith("someone@example.com…");
});
