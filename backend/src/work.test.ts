import { expect, test } from "bun:test";
import { asCommand, MAKE_IT_A_JOB, notCounted, refusal, remindAt } from "./chat";
import { OWN_LIMIT } from "./work";

test("the reminder that long work is a job comes at 2 commands, then every 15", () => {
  const at = Array.from({ length: 40 }, (_, i) => i + 1).filter(remindAt);
  expect(at).toEqual([2, 17, 32]);
});

test("a chat has no browser, but a brief may mention it; past OWN_LIMIT commands the rest is a job's", () => {
  expect(refusal("emplio browser open https://x.example", 1)).toBeTruthy();
  expect(refusal("emplio logins list; emplio browser snapshot -i", 1)).toBeTruthy();
  expect(refusal("emplio tasks add \"Price check\" --notes \"Open it with emplio browser\"", 1)).toBeNull();
  expect(refusal(asCommand('emplio.tasks.add("Price check", { notes: `They said: "use emplio browser please"` })'), 0)).toBeNull();
  // the old name, from a skill saved before the rename; and one it would install for itself
  expect(refusal(asCommand("await bash(`ez browser <<'EOF'\nnew_tab()\nEOF`)"), 1)).toBeTruthy();
  expect(refusal("pip install -q playwright; python3 -m playwright install chromium", 1)).toBeTruthy();
  expect(refusal("sudo apt-get install -y -q chromium", 1)).toBeTruthy();
  expect(refusal("pip install -q openpyxl; echo chrome", 1)).toBeNull();
  expect(refusal("python go.py", OWN_LIMIT)).toBeNull();
  expect(refusal("python go.py", OWN_LIMIT + 1)).toBe(MAKE_IT_A_JOB);
  // starting jobs, asking and setting up are never counted, so they're never refused (nth 0)
  expect(refusal("emplio tasks add \"Price check\"", 0)).toBeNull();
});

test("starting jobs and the checklist aren't counted as work done by hand", () => {
  for (const open of ["emplio plan done", "emplio report \"broken\"", "emplio ask \"Send it?\" Yes No", "emplio tasks add \"x\"", "emplio automations off daily"]) expect(notCounted(open)).toBe(true);
  for (const work of ["emplio web read https://x.com", "python go.py", "emplio browser open https://x.com", "cat handoff.md"]) expect(notCounted(work)).toBe(false);
});
