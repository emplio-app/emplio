import { expect, test } from "bun:test";
import { emailTypo } from "./email-typo";

test("offers the common address it was meant to be", () => {
  expect(emailTypo("Asha@gmail")).toBe("asha@gmail.com");
  expect(emailTypo("asha@gmial.com")).toBe("asha@gmail.com");
  expect(emailTypo("asha@gmail.con")).toBe("asha@gmail.com");
  expect(emailTypo("asha@yahoo.co")).toBe("asha@yahoo.com");
  expect(emailTypo("asha@gmail.com")).toBeNull();
  expect(emailTypo("asha@kulp.ai")).toBeNull();
  expect(emailTypo("asha@firm.co.in")).toBeNull();
  expect(emailTypo("asha")).toBeNull();
});
