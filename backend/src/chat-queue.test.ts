import { expect, test } from "bun:test";
import { queue, steered, wentIn } from "./chat";

test("a message waiting for a job's chat stops its replies until it goes in itself, however many go in first", () => {
  queue("job", "50%");
  queue("job", "40%");
  expect(steered("job")).toBe(true);
  expect(steered("other")).toBe(false);
  // the 50% reply begins with the 40% message still waiting: it stops at its first step too
  wentIn("job", "50%");
  expect(steered("job")).toBe(true);
  wentIn("job", "40%");
  expect(steered("job")).toBe(false);
  // one that never waited, or went in already, changes nothing
  wentIn("job", "40%");
  wentIn("other", "x");
  expect(steered("job")).toBe(false);
});
