import { expect, test } from "bun:test";

// needs a Linux computer's shell and Python
const linuxOnly = test.skipIf(process.platform === "win32");
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

process.env.CODE_MODE = "0"; // no pip in a test
const { forgetInstalled, installEmplio, missingEmplio } = await import("./sandbox");

linuxOnly("emplio's files go to a computer once per version, and again only when they went missing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "install-version-"));
  const at = (p: string) => p.replaceAll("/work", join(dir, "work"));
  mkdirSync(at("/work/tmp"), { recursive: true });
  const calls: string[] = [];
  const box = {
    id: "local:test",
    local: true,
    run: async (command: string, o: { cwd: string }) => {
      calls.push("run");
      const p = Bun.spawnSync(["bash", "-c", at(command)], { cwd: at(o.cwd) });
      return { exitCode: p.exitCode, result: p.stdout.toString() + p.stderr.toString() };
    },
    write: async (path: string, bytes: Uint8Array | string) => {
      calls.push("write");
      mkdirSync(dirname(at(path)), { recursive: true });
      writeFileSync(at(path), bytes);
    },
  } as never;

  await installEmplio(box); // nothing there: a look, then the files
  expect(calls.filter((c) => c === "write").length).toBe(2);
  expect(Bun.spawnSync(["test", "-x", join(dir, "bin/emplio")]).exitCode).toBe(0);
  calls.length = 0;
  await installEmplio(box); // one look finds the version written in place
  expect(calls).toEqual(["run"]);
  calls.length = 0;
  await installEmplio(box); // known now: no trip at all
  expect(calls).toEqual([]);

  rmSync(join(dir, "bin"), { recursive: true }); // wiped from under us, version file still there
  expect(missingEmplio("bash: line 1: emplio: command not found")).toBe(true);
  expect(missingEmplio("python3: can't open file '/work/tmp/.emplio/kernel.py': [Errno 2] No such file or directory")).toBe(true);
  expect(missingEmplio("all fine")).toBe(false);
  forgetInstalled("local:test");
  await installEmplio(box); // the version file isn't trusted: straight to the files
  expect(calls[0]).toBe("write");
  expect(Bun.spawnSync(["test", "-x", join(dir, "bin/emplio")]).exitCode).toBe(0);
  rmSync(dir, { recursive: true });
  delete process.env.CODE_MODE; // other test files share this process
});
