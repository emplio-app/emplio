import { expect, test } from "bun:test";
import { briefOf, inputsOf, stepLine, plainNotes } from "./to-jobs";

test("a process reads as a job's brief: who, by when, and where to go back to", () => {
  const steps = [
    { name: "Send a reminder", who: "emplio" },
    { name: "Call them", who: "handler", days: 3, afterInput: "due-date" },
    { name: "Approve it", who: "owner", days: 1, back: 1, how: "Look at the amount." },
  ] as Parameters<typeof briefOf>[0]["steps"];
  const inputs = [{ key: "due-date", name: "Due date", type: "date" }] as Parameters<typeof inputsOf>[0];
  const brief = briefOf({ about: "Polite first,\nas in [[knowledge/how-we-write]].", steps, inputs });
  expect(brief.split("\n")).toEqual([
    'Polite first, as in the "how we write" page.',
    "Steps, in order:",
    "1. Send a reminder",
    "2. Call them (whoever looks after the client does this: add them a task, then wait for it), 3 days after the Due date",
    "3. Approve it (the owner does this: add them a task, then wait for it), within 1 day. Not right: go back to step 1. Look at the amount.",
  ]);
  expect(inputsOf(inputs)).toEqual([{ label: "Due date", kind: "date", options: [], each: true }]);
  expect(stepLine({ name: "Get the papers", who: "client" } as (typeof steps)[number], 0)).toContain("the client's part");
});

test("a step's task keeps where it was, without the process's file and command", () => {
  expect(plainNotes('Details: Month: May\n\nStep 3 of 5 of "Books" for Contoso; how this process goes: company/processes/books.md.\n\nAn OK step: if it isn\'t right, send it back to step 2 (emplio processes back 1a2b --note "<what to fix>").')).toBe('Details: Month: May\n\nStep 3 of 5 of "Books" for Contoso.');
});
