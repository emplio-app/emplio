import { readFileSync } from "node:fs";
import { createRunner, RunError, setMaxWorkers } from "run";
import { keepable, type Kept, storedAs, Unreadable, untouched, withKept } from "./kept";

// Code mode: how everything is done. The AI writes a short JavaScript program, and it always runs right here, sealed in
// (QuickJS: no files, no network, nothing but what it's handed). What it's handed: emplio (the business's records, tasks,
// apps, the web, the browser), answered by this server, and bash, the only thing that goes to the person's computer.
// This file knows nothing of either: the host (sandbox.ts codeStep) answers what a program calls.
export type Host = {
  // emplio.clients.list("Acme", { all: true }) comes as "clients.list", ["Acme", { all: true }]
  emplio: (path: string, args: unknown[]) => Promise<unknown>;
  bash: (command: string, o: Record<string, unknown>) => Promise<unknown>;
  python: (code: string, o: Record<string, unknown>) => Promise<unknown>;
  readFile: (path: string) => Promise<unknown>;
  writeFile: (path: string, text: string) => Promise<unknown>;
  save: (name: string, source: string, o: Record<string, unknown>, session: Record<string, string | null>) => Promise<unknown>;
};
export type Ran = { exitCode: number; output: string; kept: Kept };

// programs at once, for all chats together; the rest wait their turn, first come first served. About 15 MB each
const AT_ONCE = 60;
setMaxWorkers(AT_ONCE);
let free = AT_ONCE;
const line: (() => void)[] = [];
async function inLine<T>(signal: AbortSignal | undefined, go: () => Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  if (free > 0) free--;
  else
    await new Promise<void>((resolve, reject) => {
      const mine = () => (signal?.removeEventListener("abort", stop), resolve());
      const stop = () => (line.splice(line.indexOf(mine), 1), reject(signal!.reason));
      signal?.addEventListener("abort", stop, { once: true });
      line.push(mine);
    });
  try {
    return await go();
  } finally {
    const next = line.shift();
    if (next) next();
    else free++;
  }
}

// What a program finds when it starts
const ROOM = readFileSync(new URL("./code-room.js", import.meta.url), "utf8");

// each saved tool a program calls, put in the room under its area (toolset/<area>.js, saved-tools.ts)
export type Area = { area: string; source: string; tools: { name: string; signature?: string }[] };
const withTools = (areas: Area[]) =>
  areas.map((a) => `try { __tools[${JSON.stringify(a.area)}] = (() => {\n${a.source}\nreturn { ${a.tools.map((t) => `${t.name}: { run: ${t.name}, how: ${JSON.stringify(t.signature ?? t.name)} }`).join(", ")} };\n})(); } catch (e) { print("the saved tools of ${a.area} can't be read: " + e.message); }`).join("\n");

const MB = 1024 * 1024;
// text out of the room, as it comes (code-room.js __pack)
type Packed = string | Uint8Array | Uint16Array;
const unpack = (t: Packed) => (typeof t === "string" ? t : Buffer.from(t.buffer, t.byteOffset, t.byteLength).toString(t instanceof Uint16Array ? "utf16le" : "latin1"));
// store: puts away a value too big for the next step's front, and gives the id emplio.output finds it by. Its name works
// in the next steps like any other: told only where it was, the AI used the name anyway
export async function runCode(js: string, o: { kept: Kept; host: Host; seconds: number; signal?: AbortSignal; timezone?: string; areas?: Area[]; store?: (json: string) => Promise<string>; printer?: (print: (text: string) => void) => void }): Promise<Ran> {
  let out = "";
  const print = (text: string) => void (out.length < 5 * MB && (out += `${text}\n`));
  o.printer?.(print);
  // big answers go in as JSON text, each with its number: what a program keeps as it came is taken from here
  const gave: string[] = [];
  const give = (v: unknown) => {
    if (!v || (typeof v !== "object" && (typeof v !== "string" || v.length < 2048))) return v;
    const text = JSON.stringify(v);
    if (!text || text.length < 2048 || text.length > 8 * MB || (typeof v === "object" && !Bun.deepEquals(JSON.parse(text), v, true))) return v;
    return { __n: gave.push(text) - 1, __text: text };
  };
  const taken = (t: Packed | number) => (typeof t === "number" ? gave[t]! : unpack(t));
  const { host } = o;
  const timeZone = o.timezone || "UTC";
  const until = Date.now() + o.seconds * 1000;
  const does: Record<string, (...a: never[]) => Promise<unknown>> = {
    ...(host as unknown as Record<string, (...a: never[]) => Promise<unknown>>),
    sleep: (s: number) => Bun.sleep(Math.max(0, Math.min(Number(s) || 0, 600)) * 1000),
  };
  const runner = createRunner({
    syncHostFunctions: {
      __s: {
        print: ((text: Packed) => print(unpack(text))) as never,
        now: (() => {
          const d = new Date();
          const f = (x: Intl.DateTimeFormatOptions) => d.toLocaleString("sv-SE", { timeZone, ...x });
          return { date: f({ dateStyle: "short" }), time: f({ timeStyle: "short" }), weekday: d.toLocaleDateString("en", { timeZone, weekday: "long" }), timeZone };
        }) as never,
        // null: not an address
        url: ((u: string, base: string | null, set: "href" | null, to: string | null) => {
          try {
            const x = new URL(u, base ?? undefined);
            if (set) x[set] = to!;
            const { href, origin, protocol, username, password, host, hostname, port, pathname, search, hash } = x;
            return { href, origin, protocol, username, password, host, hostname, port, pathname, search, hash };
          } catch {
            return null;
          }
        }) as never,
        query: ((q: string | [string, string][]) => (typeof q === "string" ? [...new URLSearchParams(q)] : new URLSearchParams(q).toString())) as never,
        locale: ((v: { date?: number; number?: number }, how: "toLocaleString" | "toLocaleDateString" | "toLocaleTimeString", a: [string?, Intl.DateTimeFormatOptions?]) =>
          v.date !== undefined ? new Date(v.date)[how](a[0] ?? undefined, { timeZone, ...a[1] }) : v.number!.toLocaleString(a[0] ?? undefined, a[1] as Intl.NumberFormatOptions)) as never,
      },
    },
  });
  const over = (exitCode: number, text: string, kept = o.kept) => (print(text), { exitCode, output: out, kept });
  let source: string;
  try {
    source = `${ROOM}\n${withTools(o.areas ?? [])}\n${withKept(js, o.kept)}`;
  } catch (e) {
    if (!(e instanceof Unreadable)) throw e;
    return over(1, `${e.message}. Nothing ran.${/^\s*(import \w|from \w+ import|def \w+\(|print\(f")/m.test(js) ? " This is JavaScript: Python goes in python(\`...\`)." : ""}`);
  }
  try {
    const got = await inLine(o.signal, () =>
      runner.run<{ out: Packed; wrong: { line: number; name: string; message: string } | null; kept: Record<string, Packed | number | null>; big: Record<string, Packed | number> }>({
        source,
        abortSignal: o.signal,
        limits: { timeoutMs: Math.max(1000, until - Date.now()), cpuTimeoutMs: 30_000, memoryLimitBytes: 256 * MB, maxResultBytes: 16 * MB, maxSourceBytes: 8 * MB, maxHostFunctionArgumentsBytes: 16 * MB, maxHostFunctionOutputBytes: 32 * MB, maxBridgeRequests: 20_000, maxInFlightBridgeRequests: 200 },
        hostFunctions: {
          __h: {
            call: (async (what: string, args: never[] | Packed) => {
              try {
                return give(await does[what]!(...(Array.isArray(args) ? args : (JSON.parse(unpack(args)) as never[]))));
              } catch (e) {
                // of any other error the program would only hear that something failed
                throw RunError.isInstance(e) || o.signal?.aborted ? e : new RunError((e as Error).message, "CALL");
              }
            }) as never,
          },
        },
      }),
    );
    if (got.status !== "completed") throw new Error("stopped partway");
    const { wrong, big } = got.value;
    const value = unpack(got.value.out);
    const all = Object.fromEntries(Object.entries(got.value.kept).map(([n, t]) => [n, t === null ? null : taken(t)]));
    const unused = untouched(o.kept, all);
    const { kept: now, lost } = keepable(all, unused);
    // in the order they were, so a step that changes nothing saves nothing
    const after = { ...unused, ...now };
    const kept: Kept = Object.fromEntries([...new Set([...Object.keys(o.kept), ...Object.keys(now)])].filter((n) => Object.hasOwn(after, n)).map((n) => [n, after[n]!]));
    if (value) print(value);
    const stored = new Set<string>();
    for (const [name, json] of Object.entries(big)) {
      const id = await o.store?.(taken(json)).catch((e) => void console.error("a big value wasn't stored:", e));
      if (!id) continue;
      stored.add(name);
      kept[name] = storedAs(id);
    }
    const gone = lost.filter((n) => !stored.has(n));
    if (gone.length && !wrong) print(`(not kept for your next step, only plain values and functions are: ${gone.join(", ")})`);
    if (wrong) {
      const at = js.split("\n")[wrong.line - 1]?.trim().slice(0, 200);
      return over(1, `${at ? `  line ${wrong.line}: ${at}\n` : ""}${wrong.name === "RunError" || /^Run\w*Error$/.test(wrong.name) ? "Error" : wrong.name}: ${wrong.message}`, kept);
    }
    return { exitCode: 0, output: out, kept };
  } catch (e) {
    if (o.signal?.aborted) throw e;
    const code = RunError.isInstance(e) ? e.code : "";
    if (/TIMEOUT/.test(code)) return over(124, `[stopped after ${/CPU/.test(code) ? "30 seconds of pure computing: do heavy work in python(...)" : `${o.seconds} seconds, its limit`}. What it did before that is done, but nothing it set is kept: check, then do the rest, with a longer timeout if it needs one.]`);
    return over(1, `Error: ${(e as Error).message}`);
  }
}
