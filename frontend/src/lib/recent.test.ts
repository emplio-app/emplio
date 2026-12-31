import { expect, test } from "bun:test";
import type { Task } from "@emplio/shared";
import { batchOf, doneOf } from "./recent";

const t = (o: Partial<Task>) => ({ id: "1", job: "ready:gstr1", client: "acme", assigneeId: null, byItself: false, createdAt: "2026-12-29T08:00:00Z", status: "doing", ...o }) as Task;

test("a job started for many clients in a day is one piece of work, anything else its own", () => {
  const a = t({});
  expect(batchOf(t({ id: "2", client: "birla", status: "done" }))).toBe(batchOf(a));
  for (const o of [{ createdAt: "2026-12-28T08:00:00Z" }, { byItself: true }, { job: "ready:tds" }, { client: null }, { job: null }, { assigneeId: "u" }]) expect(batchOf(t({ id: "3", ...o }))).not.toBe(batchOf(a));
  expect(doneOf([a, t({ id: "2", status: "done" })])).toBe("1 of 2 done");
});
