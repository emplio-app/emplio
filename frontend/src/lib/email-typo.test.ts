import { expect, test } from "bun:test";
import { emailTypo } from "./email-typo";

test('"@gmail" with no ".com" gets the .com', () => {
  expect(emailTypo("Asha@gmail")).toBe("asha@gmail.com");
  expect(emailTypo("asha@yahoo")).toBe("asha@yahoo.com");
});

test('a misspelt domain ("@gmial.com") gets the one it was meant to be', () => {
  expect(emailTypo("asha@gmial.com")).toBe("asha@gmail.com");
  expect(emailTypo("asha@gmail.con")).toBe("asha@gmail.com");
  expect(emailTypo("asha@yahoo.co")).toBe("asha@yahoo.com");
});

test("a right or unknown address gets nothing", () => {
  expect(emailTypo("asha@gmail.com")).toBeNull();
  expect(emailTypo("asha@kulp.ai")).toBeNull();
  expect(emailTypo("asha@firm.co.in")).toBeNull();
  expect(emailTypo("asha")).toBeNull();
});
