import { expect, test } from "bun:test";
import { sendOnce } from "./index";
test("the same text to the same chat within a minute of it going out isn't sent again; a failed send doesn't count", async () => {
  let t = 1_000_000;
  const now = () => t;
  let sent = 0;
  const ok = () => Promise.resolve(++sent);
  const acct = `a${Date.now()}`;
  await expect(sendOnce(acct, "Soniya", "Step 1", () => Promise.reject(new Error("cut")), now)).rejects.toThrow("cut");
  await sendOnce(acct, "Soniya", "Step 1", ok, now);
  t += 10_000;
  await expect(sendOnce(acct, " soniya ", "Step 1 ", ok, now)).rejects.toThrow("10 seconds ago");
  await sendOnce(acct, "Soniya", "Step 2", ok, now);
  t += 60_000;
  await sendOnce(acct, "Soniya", "Step 1", ok, now);
  expect(sent).toBe(3);
});
