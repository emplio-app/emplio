import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { Boxes } from "./box.js";
import { Tools } from "./tools.js";

// on Windows the first command fetches and unpacks Git for Windows
if (process.platform === "win32") setDefaultTimeout(180_000);

let base, boxes;
const p = (command, extra = {}) => ({ box: "11112222-0000", name: "Acme", command, cwd: "/work", timeoutMs: 20000, ...extra });
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "emplio-box-")));
  boxes = new Boxes(base);
  // kept between runs, so Git and Python are fetched once, not every time
  boxes.tools = new Tools(join(tmpdir(), "emplio-test-tools"));
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

test("commands see /work as their folder and print it as /work", async () => {
  const r = await boxes.run(1, p("pwd && echo hi > /work/tmp/a.txt && cat /work/tmp/a.txt && ls /work"));
  expect(r.exitCode).toBe(0);
  expect(r.result).toBe("/work\nhi\nin\nout\ntmp\n");
});

test("a command can't write outside the folder, or read the person's keys", async () => {
  const w = await boxes.run(2, p(`echo x > "${homedir()}/emplio-should-not-exist" 2>&1; echo code=$?`));
  expect(w.result).toContain("code=1");
  expect(existsSync(join(homedir(), "emplio-should-not-exist"))).toBe(false);
  const rd = await boxes.run(3, p(`ls "${homedir()}/Documents" 2>&1; echo code=$?`));
  expect(rd.result).toMatch(/not permitted|Permission denied/);
});

test("setsid, timeout and a git of its own work", async () => {
  const r = await boxes.run(4, p(`git config --global user.name Emplio && git config --global user.name && setsid true && echo setsid-ok && timeout 5 echo timeout-ok`));
  expect(r.result).toBe("Emplio\nsetsid-ok\ntimeout-ok\n");
  // git's settings went to the folder's own home, not the person's
  expect(existsSync(join(base, "acme-11112222", "home", ".gitconfig"))).toBe(true);
});

test("a long command is stopped at its timeout, as the cloud computer does", async () => {
  const r = await boxes.run(5, p("sleep 30", { timeoutMs: 700 }));
  expect(r).toEqual({ exitCode: 124, result: "Command timed out after 1s" });
});

test("a command can be cancelled", async () => {
  const running = boxes.run(6, p("sleep 30; echo late"));
  await Bun.sleep(300);
  boxes.cancel(6);
  const r = await running;
  expect(r.result).not.toContain("late");
});

test("a program a command leaves running doesn't keep the command running", async () => {
  const started = Date.now();
  const r = await boxes.run(8, p("sleep 4 & echo hi"));
  expect(r).toEqual({ exitCode: 0, result: "hi\n" });
  expect(Date.now() - started).toBeLessThan(3500);
});

test("files go in and out under /work only", async () => {
  await boxes.write(p("", { path: "/work/tmp/in.bin", b64: Buffer.from("héllo").toString("base64") }));
  expect(Buffer.from((await boxes.read(p("", { path: "/work/tmp/in.bin" }))).b64, "base64").toString()).toBe("héllo");
  await boxes.remove(p("", { path: "/work/tmp/in.bin" }));
  await expect(boxes.read(p("", { path: "/work/tmp/in.bin" }))).rejects.toThrow();
  await expect(boxes.write(p("", { path: "/etc/x", b64: "" }))).rejects.toThrow();
});

test("a background command keeps running after the command that started it", async () => {
  const r = await boxes.run(7, p(`setsid nohup bash -c 'sleep 1; echo done > /work/tmp/bg.txt' > /work/tmp/bg.log 2>&1 < /dev/null & echo $!`));
  expect(Number(r.result.trim())).toBeGreaterThan(0);
  await Bun.sleep(1800);
  expect((await boxes.read(p("", { path: "/work/tmp/bg.txt" })).then((x) => Buffer.from(x.b64, "base64").toString()))).toBe("done\n");
});

test("with full access on (the Mac's Settings), a command runs unfenced", async () => {
  if (process.platform !== "darwin") return;
  const open = new Boxes(base, { fullAccess: () => true });
  const out = join(homedir(), `emplio-full-access-${process.pid}`);
  try {
    const r = await open.run(99, p(`echo x > "${out}" && echo ok`));
    expect(r.result).toBe("ok\n");
    expect(existsSync(out)).toBe(true);
  } finally {
    rmSync(out, { force: true });
  }
});
