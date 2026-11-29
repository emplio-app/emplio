import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The emplio Python library against a stand-in `emplio` command that prints what it was given.
const py = (code: string, env: Record<string, string> = {}) => {
  const home = mkdtempSync(join(tmpdir(), "pylib-"));
  writeFileSync(join(home, "emplio"), `#!/usr/bin/env python3\nimport json, sys\nprint(json.dumps({"args": sys.argv[1:], "stdin": sys.stdin.read()}))\n`, { mode: 0o755 });
  const p = Bun.spawnSync(["python3", "-c", `import emplio\n${code}`], {
    env: { PATH: `${home}:${process.env.PATH}`, PYTHONPATH: join(import.meta.dir, "python/py"), ...env },
  });
  return { out: p.stdout.toString(), err: p.stderr.toString(), home };
};

test("input= reaches commands that read it after a '-'", () => {
  const { out, err } = py(`print(emplio.automations.add("daily", input="---\\nwhen: manual\\n---\\nhi"))\nprint(emplio.db.sql(input="select 1"))\nprint(emplio.apps.run("gmail.send", input="{}"))`);
  expect(err).toBe("");
  const [auto, sql, app] = out.trim().split("\n").map((l) => JSON.parse(l.replace(/'/g, '"')));
  expect(auto.args).toEqual(["automations", "add", "daily", "-"]);
  expect(auto.stdin).toContain("when: manual");
  expect(sql.args).toEqual(["db", "sql", "-"]);
  expect(app.args).toEqual(["apps", "run", "gmail.send", "-"]);
});

test("a process's text goes in with input=, as the command line's '-'", () => {
  const { out, err } = py(`print(emplio.processes.add("onboarding", input="---\\ntitle: Onboarding\\n---"))\nprint(emplio.processes.start("onboarding", client="Northwind"))`);
  expect(err).toBe("");
  const [add, start] = out.trim().split("\n").map((l) => JSON.parse(l.replace(/'/g, '"')));
  expect(add.args).toEqual(["processes", "add", "onboarding", "-"]);
  expect(add.stdin).toContain("title: Onboarding");
  expect(start.args).toEqual(["processes", "start", "onboarding", "--client", "Northwind"]);
});

test("a process's inputs go in as flags, due_date= as --due-date, numbers as text", () => {
  const { out, err } = py(`print(emplio.processes.start("payment-chase", client="Northwind", invoice="INV-1042", amount=85000, due_date="2026-12-01"))\nprint(emplio.processes.set("ab12cd34", amount=60000))`);
  expect(err).toBe("");
  const [start, set] = out.trim().split("\n").map((l) => JSON.parse(l.replace(/'/g, '"')));
  expect(start.args).toEqual(["processes", "start", "payment-chase", "--client", "Northwind", "--invoice", "INV-1042", "--amount", "85000", "--due-date", "2026-12-01"]);
  expect(set.args).toEqual(["processes", "set", "ab12cd34", "--amount", "60000"]);
});

test("a tool saved with /work paths works where /work is a folder in the person's home", () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  mkdirSync(join(work, "company/toolset"), { recursive: true });
  writeFileSync(join(work, "company/toolset/s.py"), `KEY = "/work/tmp/key.pem"\nOTHER = "/workspace/x"\n`);
  const { out, err } = py(`s = emplio.tools.s; print(s.KEY); print(s.OTHER)`, { EMPLIO_WORK: work });
  expect(err).toBe("");
  expect(out.trim().split("\n")).toEqual([`${work}/tmp/key.pem`, "/workspace/x"]);
});

test("a tool saved on a person's own computer keeps /work, not their folder", () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  mkdirSync(join(work, "company/toolset"), { recursive: true });
  const file = join(work, "company/toolset/s.py");
  writeFileSync(file, `KEY = "${work}/restricted/key.pem"\n`);
  const p = Bun.spawnSync(["python3", "-c", "import sys, kernel; print(kernel.check_saved(sys.argv[1]))", file], {
    env: { PATH: process.env.PATH!, PYTHONPATH: join(import.meta.dir, "python"), EMPLIO_WORK: work },
  });
  expect(p.stderr.toString()).toBe("");
  expect(readFileSync(file, "utf8")).toBe(`KEY = "/work/restricted/key.pem"\n`);
});

test("an old-style functions.py written by a run gets a note to keep tools instead", () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  mkdirSync(join(work, "company/skillset/s"), { recursive: true });
  const file = join(work, "company/skillset/s/functions.py");
  writeFileSync(file, "def f():\n    pass\n");
  const p = Bun.spawnSync(["python3", "-c", "import sys, kernel; print(kernel.check_saved(sys.argv[1]))", file], {
    env: { PATH: process.env.PATH!, PYTHONPATH: join(import.meta.dir, "python"), EMPLIO_WORK: work },
  });
  expect(p.stdout.toString()).toContain("emplio.tools.save(fn");
});

test("a tool that uses another tool passes the after-run check; emplio.skill says where tools are", () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  mkdirSync(join(work, "company/toolset"), { recursive: true });
  writeFileSync(join(work, "company/toolset/gmail.py"), '# risk: reads\ndef find(q):\n    """Find."""\n    return q\n');
  const file = join(work, "company/toolset/acme.py");
  writeFileSync(file, 'from tools.gmail import find\n\n\n# risk: reads\ndef acme(q):\n    """Acme mail."""\n    return find(q)\n');
  const p = Bun.spawnSync(["python3", "-c", "import sys, kernel; print(kernel.check_saved(sys.argv[1]))", file], {
    env: { PATH: process.env.PATH!, PYTHONPATH: join(import.meta.dir, "python"), EMPLIO_WORK: work },
  });
  expect(p.stdout.toString().trim()).toBe("None");
  const { err } = py(`emplio.skill("github-issues")`, { EMPLIO_WORK: work });
  expect(err).toContain("from tools.github_issues import");
});

test("Stop ends what the code started, not just Python", async () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  const p = Bun.spawn(["python3", join(import.meta.dir, "python/kernel.py"), "run", "stop"], {
    // the program writes the file itself: a shell that ran it is killed by Python either way
    stdin: new Blob([`sh("python3 -c \\"import time; time.sleep(2); open('${work}/ran', 'w')\\" && true")`]),
    env: { PATH: process.env.PATH!, EMPLIO_WORK: work },
  });
  await Bun.sleep(1000);
  p.kill("SIGTERM"); // what the runner does on Stop
  await Bun.sleep(2500);
  const { pid } = JSON.parse(readFileSync(join(work, "tmp/.emplio/sessions/stop.json"), "utf8"));
  process.kill(pid); // the session lives on for the next step, as it should
  expect(existsSync(join(work, "ran"))).toBe(false);
});

// what the runner does on Stop: ends the client, so the session hears it gone
async function stopMidway(code: string, waitMs: number) {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  const p = Bun.spawn(["python3", join(import.meta.dir, "python/kernel.py"), "run", "stop"], {
    stdin: new Blob([code.replaceAll("WORK", work)]),
    env: { PATH: process.env.PATH!, EMPLIO_WORK: work },
  });
  await Bun.sleep(1000);
  const { pid } = JSON.parse(readFileSync(join(work, "tmp/.emplio/sessions/stop.json"), "utf8"));
  p.kill("SIGTERM");
  await Bun.sleep(waitMs);
  const alive = (() => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  })();
  if (alive) process.kill(pid);
  return { work, alive };
}

test("Stop force-ends a program that ignores the interrupt, after a short grace", async () => {
  const { work, alive } = await stopMidway(`sh("python3 -c \\"import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(5); open('WORK/ran', 'w')\\" && true")`, 6000);
  expect(existsSync(join(work, "ran"))).toBe(false);
  expect(alive).toBe(true); // Python stopped by itself: the session is kept
}, 15_000);

test("Stop ends a session whose Python won't stop, so the computer is freed", async () => {
  const { alive } = await stopMidway(`import signal, time\nsignal.signal(signal.SIGINT, signal.SIG_IGN)\ntime.sleep(30)`, 7000);
  expect(alive).toBe(false);
}, 15_000);

test("Stop ends a wait_until mid-wait: no more checks after it", async () => {
  const { work, alive } = await stopMidway(`emplio.wait_until(lambda: open("WORK/checks", "a").write("x") and False, every=5, timeout=60)`, 6000);
  expect(readFileSync(join(work, "checks"), "utf8")).toBe("x");
  expect(alive).toBe(true);
}, 15_000);

test("Stop leaves alone what an earlier step left running (a server, a watcher)", async () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  const step = (code: string) =>
    Bun.spawn(["python3", join(import.meta.dir, "python/kernel.py"), "run", "keep"], { stdin: new Blob([code]), env: { PATH: process.env.PATH!, EMPLIO_WORK: work } });
  // it ignores the interrupt, as a server started with & does: only the force-kill would end it
  const first = step(`import subprocess\nserver = subprocess.Popen(["python3", "-c", "import signal, time; signal.signal(signal.SIGINT, signal.SIG_IGN); time.sleep(30)"])\nprint(server.pid)`);
  const server = Number((await new Response(first.stdout).text()).trim());
  const second = step(`sh("sleep 30")`);
  await Bun.sleep(1000);
  second.kill("SIGTERM");
  await Bun.sleep(4500);
  // a killed child nobody has waited for lingers as a zombie (Z): that's dead too
  const alive = (pid: number) => /^[^Z]/.test(Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)]).stdout.toString().trim());
  const { pid } = JSON.parse(readFileSync(join(work, "tmp/.emplio/sessions/keep.json"), "utf8"));
  const kept = alive(server) && alive(pid);
  for (const p of [server, pid]) process.kill(p, "SIGKILL");
  expect(kept).toBe(true);
}, 15_000);
