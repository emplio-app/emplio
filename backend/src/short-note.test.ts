import { expect, test } from "bun:test";
import { shortNote } from "./channels";

test("a phone gets a short note whole, and a long one's first lines with a link to the rest", () => {
  expect(shortNote("Morning, Sarah!\n- Call Northwind at 10.", "https://x/chat/1")).toBe("Morning, Sarah!\n- Call Northwind at 10.");
  const long = ["**Morning brief**", "", "Morning, Sarah!", ...Array.from({ length: 8 }, (_, i) => `- Line ${i} with a few more words in it here.`)].join("\n");
  const out = shortNote(long, "https://x/chat/1");
  expect(out.startsWith("**Morning brief**\n\nMorning, Sarah!\n- Line 0")).toBe(true);
  expect(out.endsWith("[More in Emplio](https://x/chat/1)")).toBe(true);
  expect(out.split(/\s+/).length).toBeLessThan(50);
  // one long line is cut by words
  expect(shortNote(Array(80).fill("word").join(" "), "L").split(/\s+/).length).toBeLessThan(40);
});
