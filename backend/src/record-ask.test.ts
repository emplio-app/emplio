import { expect, test } from "bun:test";
import { recordAsk } from "./sandbox";

test("removing, archiving and private/shared changes ask; adding and editing don't", () => {
  expect(recordAsk("clients", ["archive", "Acme", "Foods"])).toBe("Archive the client Acme Foods");
  expect(recordAsk("contacts", ["remove", "Sarah"])).toBe("Archive the contact Sarah");
  expect(recordAsk("jobs", ["remove", "Monthly", "report"])).toBe("Delete the job Monthly report");
  expect(recordAsk("clients", ["update", "Portal", "--private", "no"])).toBe("Share the client Portal with everyone");
  expect(recordAsk("clients", ["add", "Acme", "--private"])).toBeNull();
  expect(recordAsk("clients", ["update", "Acme", "--stage", "Won"])).toBeNull();
  expect(recordAsk("jobs", ["start", "onboarding"])).toBeNull();
});
