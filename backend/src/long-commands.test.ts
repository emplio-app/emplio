import { expect, test } from "bun:test";

// needs a Linux computer's shell and Python
const linuxOnly = test.skipIf(process.platform === "win32");
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sleepRefusal } from "./chat";
import type { Box } from "./computer";
import { awakeMs, BACKGROUND_MAX_S, commandLimit, FOREGROUND_MAX_S, hold, release, stopWithReply } from "./sandbox";

// Long commands (#387) and waiting (#388): how long a command may run, the computer kept awake for it, and the
// background run that stops itself at its limit and says how it ended.

test("a command gets the setting, or the longer limit it asks for, never past what's left of the reply", () => {
  expect(commandLimit({ setting: 180, background: false, leftS: 800 })).toEqual({ seconds: 180, background: false, promoted: false });
  expect(commandLimit({ asked: 420, setting: 180, background: false, leftS: 800 })).toEqual({ seconds: 420, background: false, promoted: false });
  expect(commandLimit({ asked: 600, setting: 180, background: false, leftS: 300 }).seconds).toBe(300);
  expect(commandLimit({ asked: 600, setting: 180, background: false, leftS: -50 }).seconds).toBe(10);
});

test("asked for over 10 minutes it runs in the background, up to an hour", () => {
  expect(commandLimit({ asked: 1800, setting: 180, background: false, leftS: 800 })).toEqual({ seconds: 1800, background: true, promoted: true });
  expect(commandLimit({ asked: 99_999, setting: 180, background: false, leftS: 800 }).seconds).toBe(BACKGROUND_MAX_S);
  // a background run doesn't hold the reply, so what's left of it doesn't count; without a timeout it gets the hour
  expect(commandLimit({ setting: 180, background: true, leftS: 60 })).toEqual({ seconds: BACKGROUND_MAX_S, background: true, promoted: false });
  expect(FOREGROUND_MAX_S).toBe(600);
});

test("the computer stays awake for its longest command or background run, then goes back to the usual wait", () => {
  const now = 1_000_000;
  const idle = awakeMs("box-x", now);
  expect(idle).toBe(5 * 60_000);
  hold("box-x", "a", now + 20 * 60_000);
  hold("box-x", "b", now + 2 * 60_000);
  expect(awakeMs("box-x", now)).toBe(25 * 60_000);
  release("box-x", "a");
  expect(awakeMs("box-x", now)).toBe(7 * 60_000);
  // past its time, a hold is dropped even if nothing said it ended
  expect(awakeMs("box-x", now + 3 * 60_000)).toBe(idle);
});

test("a step that starts by sleeping isn't run; a short pause or a sleep later on is", () => {
  expect(sleepRefusal("await sleep(30);\nconsole.log(1)", true)).toContain("waitUntil");
  expect(sleepRefusal('await bash("sleep 60 && ls")', true)).toContain("Not run");
  expect(sleepRefusal("sleep 120; curl x", false)).toContain("Not run");
  expect(sleepRefusal("await sleep(2);\nconsole.log(1)", true)).toBeNull();
  expect(sleepRefusal("const rows = load();\nawait sleep(30)", true)).toBeNull();
});

const KERNEL = join(import.meta.dir, "python/kernel.py");

linuxOnly("a background run stops at its limit, says so as its log's last line, and tells the server", async () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  const log = join(work, "run.log");
  let told = "";
  const server = Bun.serve({ port: 0, fetch: async (req) => ((told = `${new URL(req.url).pathname} ${await req.text()}`), new Response("")) });
  const p = Bun.spawn(["sh", "-c", `python3 ${KERNEL} once > ${log} 2>&1`], {
    stdin: new Blob([`print("working")\nsh("sleep 30")`]),
    env: { PATH: process.env.PATH!, EMPLIO_WORK: work, EMPLIO_LIMIT: "1", EMPLIO_LOG: log, EMPLIO_LIVE: `http://localhost:${server.port}/live/t` },
  });
  await p.exited;
  server.stop(true);
  const lines = readFileSync(log, "utf8").trim().split("\n");
  expect(lines.at(-1)).toBe("[background run ended: stopped at its time limit of 1 seconds]");
  expect(lines[0]).toBe("working");
  expect(told).toStartWith("/live/t/FINISHED working\n");
  expect(told).toContain("[background run ended: stopped at its time limit of 1 seconds]");
}, 15_000);

linuxOnly("a background run that ends by itself says its exit code", async () => {
  const work = mkdtempSync(join(tmpdir(), "work-"));
  const p = Bun.spawn(["python3", KERNEL, "once"], { stdin: new Blob(["raise SystemExit(3)"]), env: { PATH: process.env.PATH!, EMPLIO_WORK: work, EMPLIO_LIMIT: "60" } });
  const out = await new Response(p.stdout).text();
  expect(await p.exited).toBe(3);
  expect(out.trim()).toBe("[background run ended: exit 3]");
});

const py = (code: string) => {
  const p = Bun.spawnSync(["python3", "-c", `import emplio, time\nslept, clock = [], [0]\ntime.monotonic = lambda: clock[0]\ntime.sleep = lambda s: (slept.append(s), clock.__setitem__(0, clock[0] + s))\n${code}`], {
    env: { PATH: process.env.PATH!, PYTHONPATH: join(import.meta.dir, "python/py") },
  });
  return { out: p.stdout.toString().trim(), err: p.stderr.toString() };
};

linuxOnly("wait_until returns what the check found, checking no faster than every 5 seconds", () => {
  const { out, err } = py(`n = [0]\ndef check():\n    n[0] += 1\n    return n[0] >= 3 and "paid"\nprint(emplio.wait_until(check, every=1, timeout=60), n[0], slept)`);
  expect(err).toBe("");
  expect(out).toBe("paid 3 [5, 5]");
});

linuxOnly("wait_until gives up at its time limit and says so", () => {
  const { err } = py(`emplio.wait_until(lambda: None, every=5, timeout=12)`);
  expect(err).toContain("TimeoutError: still not ready after 12s (3 checks)");
});

test("Stop on the reply that started a background run ends it, and quietly", () => {
  const ran: string[] = [];
  const box = { id: "box-y", run: async (command: string) => (ran.push(command), { exitCode: 0, result: "" }) } as unknown as Box;
  const stop = new AbortController();
  const run: { stopped?: boolean } = {};
  hold("box-y", "t", Date.now() + 60 * 60_000);
  stopWithReply(box, 4242, stop.signal, "t", run);
  expect(ran).toEqual([]);
  stop.abort();
  expect(run.stopped).toBe(true);
  expect(ran[0]).toContain("kill -TERM -- -4242");
  expect(awakeMs("box-y")).toBe(5 * 60_000);
});
