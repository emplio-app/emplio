import { expect, test } from "bun:test";
import { macScriptingNote } from "./chat";

test("a blocked AppleScript on the Mac gets the note; other output doesn't", () => {
  expect(macScriptingNote("43:58: execution error: Logic Pro got an error: A privilege violation occurred. (-10004)")).toContain("Full access to this Mac");
  expect(macScriptingNote("Darwin\n3")).toBeNull();
  expect(macScriptingNote(undefined)).toBeNull();
});
