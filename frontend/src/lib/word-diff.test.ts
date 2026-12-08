import { expect, test } from "bun:test";
import { wordDiff } from "./word-diff";

test("a draft's changes, word by word", () => {
  const d = wordDiff("Hi Sarah, please pay by Friday.", "Hi Sarah, kindly pay by Monday.");
  expect(d.filter((p) => p.kind === "added").map((p) => p.text.trim())).toEqual(["kindly", "Monday."]);
  expect(d.filter((p) => p.kind === "removed").map((p) => p.text.trim())).toEqual(["please", "Friday."]);
  // the new version reads back exactly from what's kept and added
  expect(d.filter((p) => p.kind !== "removed").map((p) => p.text).join("")).toBe("Hi Sarah, kindly pay by Monday.");
  expect(wordDiff("same", "same")).toEqual([{ text: "same", kind: "same" }]);
});
