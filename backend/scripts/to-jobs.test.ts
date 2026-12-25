import { expect, test } from "bun:test";
import { briefOf, inputsOf, stepLine } from "./to-jobs";

test("a process reads as a job's brief: who, by when, and where to go back to", () => {
  const steps = [
    { name: "Send a reminder", who: "emplio" },
    { name: "Call them", who: "handler", days: 3, afterInput: "due-date" },
    { name: "Approve it", who: "owner", days: 1, back: 1, how: "Look at the amount." },
  ] as Parameters<typeof briefOf>[0]["steps"];
  const inputs = [{ key: "due-date", name: "Due date", type: "date" }] as Parameters<typeof inputsOf>[0];
  const brief = briefOf({ about: "Polite first.", steps, inputs });
  expect(brief.split("\n")).toEqual([
    "Polite first.",
    "Steps, in order:",
    "1. Send a reminder",
    "2. Call them (whoever looks after the client does this: add them a task, then wait for it), 3 days after the Due date",
    "3. Approve it (the owner does this: add them a task, then wait for it), within 1 day. Not right: go back to step 1. Look at the amount.",
  ]);
  expect(inputsOf(inputs)).toEqual([{ label: "Due date", kind: "date", options: [], each: true }]);
  expect(stepLine({ name: "Get the papers", who: "client" } as (typeof steps)[number], 0)).toContain("the client's part");
});
