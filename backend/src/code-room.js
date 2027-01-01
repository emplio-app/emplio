// What every program finds in the room when it starts (code.ts runs this in front of it, sealed in: no files, no network).
// __h and __s are the only ways out: what the server answers later, and at once.
// Text handed out as text is gone over letter by letter inside the room, 3 seconds a megabyte on a fast computer; as
// bytes it's a third of that. And JSON is read and written by the engine itself, many times faster than by a program
const __pack = (t) => {
  const n = t.length;
  if (n < 2048) return t;
  const b = new Uint8Array(n);
  let i = 0;
  for (let c; i < n && (c = t.charCodeAt(i)) < 256; i++) b[i] = c;
  if (i === n) return b;
  const w = new Uint16Array(n);
  for (i = 0; i < n; i++) w[i] = t.charCodeAt(i);
  return w;
};
const __plain = Object.prototype, __list = Array.prototype, __above = Object.getPrototypeOf;
// a value as JSON, or nothing when JSON would lose some of it (a function, a date, undefined, a class of its own)
const __json = (v) => {
  try {
    return JSON.stringify(v, function (k, x) {
      if (x !== this[k] || x === undefined) throw 0;
      if (typeof x === "number") { if (x - x !== 0) throw 0; }
      else if (typeof x === "object" ? x !== null && __above(x) !== __plain && !(Array.isArray(x) && __above(x) === __list) : typeof x !== "string" && typeof x !== "boolean") throw 0;
      return x;
    });
  } catch {}
};
// what the server answered with, by its text: kept as it came, it needn't be handed back to be kept (code.ts)
const __came = new Map();
const __open = (r) => {
  if (!r || typeof r !== "object" || typeof r.__text !== "string") return r;
  __came.set(r.__text, r.__n);
  return JSON.parse(r.__text);
};
const __isRows = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === "object" && !Array.isArray(x));
// a value as it's printed: rows one to a line, half the length of one value to a line
const __text = (v) => {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  if (v instanceof Error) return v.name + ": " + v.message;
  if (v instanceof Map || v instanceof Set) v = [...v];
  try {
    if (__isRows(v)) return "[\n" + v.map((x) => " " + JSON.stringify(x)).join(",\n") + "\n]";
    if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).some(__isRows))
      return "{\n" + Object.entries(v).map(([k, x]) => " " + JSON.stringify(k) + ": " + __text(typeof x === "string" ? JSON.stringify(x) : x)).join(",\n") + "\n}";
    const s = JSON.stringify(v, null, 1);
    return s === undefined ? String(v) : s.length < 120 ? JSON.stringify(v) : s;
  } catch {
    return String(v);
  }
};
const __all = [];
// What's called answers later. One nobody waited for is waited for at the end, and its error still ends the program
const __later = (p) => {
  const one = { p, seen: false };
  __all.push(one);
  p.then(() => {}, () => {});
  const seen = (f) => (...a) => ((one.seen = true), p[f](...a));
  return { then: seen("then"), catch: seen("catch"), finally: seen("finally") };
};
const __ask = (what, args) => {
  const text = __json(args);
  return __h.call(what, text && text.length >= 2048 ? __pack(text) : args).then(__open);
};
const __call = (what, ...args) => __later(__ask(what, args));
// a value that isn't there would otherwise go on as nothing, or as a file called "undefined"
const __there = (what, args) => {
  const at = args.findIndex((v, i) => v === undefined && !(i > 0 && i === args.length - 1));
  if (at >= 0) throw new TypeError(what + ": input " + (at + 1) + " is undefined: what you took it from hasn't got it, so print that and look");
};
const __host = {
  text: __text,
  sources: () => ({}),
  settled: async (over) => {
    for (const one of __all) if (!one.seen && !over) await one.p;
    await Promise.allSettled(__all.map((x) => x.p));
  },
};
const print = (...a) => void __s.print(__pack(a.map(__text).join(" ")));
const console = { log: print, info: print, warn: print, error: print, debug: print, table: print, dir: print };
// text in backticks for bash, Python or a file: taken as it's written, backslashes too
const __asIs = (s, ...v) => s.raw.map((t, i) => t.replaceAll("\\`", "`").replaceAll("\\$" + "{", "$" + "{") + (i < v.length ? __text(v[i]) : "")).join("");
const __locale = (v, how, ...a) =>
  typeof v === "number" || typeof v === "bigint" || v instanceof Date ? __s.locale(v instanceof Date ? { date: v.getTime() } : { number: Number(v) }, how, a) : v[how](...a);
const Intl = {
  NumberFormat: class {
    constructor(...a) { this.a = a; }
    format(n) { return __s.locale({ number: Number(n) }, "toLocaleString", this.a); }
  },
  DateTimeFormat: class {
    constructor(...a) { this.a = a; }
    format(d) { return __s.locale({ date: new Date(d ?? Date.now()).getTime() }, "toLocaleDateString", this.a); }
    resolvedOptions() { return { timeZone: __s.now().timeZone }; }
  },
};
// web addresses: the server reads them, the room holds the plain parts
const URLSearchParams = class {
  constructor(v = "", then) {
    this.__p = typeof v === "string" ? __s.query(v) : (v[Symbol.iterator] ? [...v] : Object.entries(v)).map(([k, x]) => [String(k), String(x)]);
    this.__then = then;
  }
  __now(p) { this.__p = p; this.__then?.(this.toString()); }
  get(k) { return this.__p.find((x) => x[0] === String(k))?.[1] ?? null; }
  getAll(k) { return this.__p.filter((x) => x[0] === String(k)).map((x) => x[1]); }
  has(k) { return this.__p.some((x) => x[0] === String(k)); }
  append(k, v) { this.__now([...this.__p, [String(k), String(v)]]); }
  delete(k) { this.__now(this.__p.filter((x) => x[0] !== String(k))); }
  set(k, v) {
    const at = this.__p.findIndex((x) => x[0] === String(k));
    if (at < 0) return this.append(k, v);
    this.__now(this.__p.filter((x, i) => i <= at || x[0] !== String(k)).map((x, i) => (i === at ? [x[0], String(v)] : x)));
  }
  forEach(f) { this.__p.forEach(([k, v]) => f(v, k, this)); }
  keys() { return this.__p.map((x) => x[0])[Symbol.iterator](); }
  values() { return this.__p.map((x) => x[1])[Symbol.iterator](); }
  entries() { return this.__p.map((x) => [...x])[Symbol.iterator](); }
  [Symbol.iterator]() { return this.entries(); }
  toString() { return __s.query(this.__p); }
  toJSON() { return this.toString(); }
};
const URL = class {
  constructor(u, base) {
    this.__u = __s.url(String(u), base === undefined ? null : String(base), null, null);
    if (!this.__u) throw new TypeError("not a web address: " + u);
  }
  static canParse(u, base) { return !!__s.url(String(u), base === undefined ? null : String(base), null, null); }
  get searchParams() { return (this.__q ??= new URLSearchParams(this.__u.search, (s) => void (this.__u = __s.url(this.__u.href, null, "search", s)))); }
  toString() { return this.__u.href; }
  toJSON() { return this.__u.href; }
};
for (const k of ["href", "origin", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash"])
  Object.defineProperty(URL.prototype, k, {
    get() { return this.__u[k]; },
    set(v) { const u = __s.url(this.__u.href, null, k, String(v)); if (u) (this.__u = u), (this.__q = undefined); },
  });
const now = () => __s.now();
const sleep = (seconds) => __call("sleep", seconds);
const setTimeout = (f, ms = 0) => void sleep(ms / 1000).then(() => f());
const fetch = () => { throw new Error("no fetch here: emplio.web.read(url) reads a page, emplio.browser works a site, and bash has curl"); };
const bash = (command, o) => (__there("bash", [command]), 0) || __call("bash", command, o ?? {});
const sh = bash;
const python = (code, o) => (__there("python", [code]), 0) || __call("python", code, o ?? {});
const readFile = (path) => (__there("readFile", [path]), 0) || __call("readFile", path);
const writeFile = (path, text) => (__there("writeFile", [path, text, 0]), 0) || __call("writeFile", path, __text(text));
const waitUntil = async (check, o) => {
  if (typeof check !== "function") [check, o] = [o, check];
  const { every = 10, timeout = 300 } = o ?? {};
  for (const end = Date.now() + timeout * 1000; ; ) {
    const got = await check();
    if (got) return got;
    if (Date.now() + every * 1000 > end) throw new Error("waited " + timeout + " seconds and it still isn't so");
    await sleep(Math.max(5, every));
  }
};
const map = async (f, items, o) => {
  if (typeof f !== "function") [f, items] = [items, f];
  const all = [...items], out = new Array(all.length);
  let next = 0;
  const one = async () => {
    while (next < all.length) {
      const i = next++;
      try { out[i] = await f(all[i], i); } catch (e) { out[i] = { failed: true, item: all[i], error: String(e?.message ?? e) }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(typeof o === "number" ? o : (o?.limit ?? 5), all.length) }, one));
  return out;
};
// what Emplio answers with reads as what it holds in `${client}` and String(client) too, not "[object Object]"
const __said = (v) => {
  for (const x of v && typeof v === "object" ? [v, ...Object.values(v)] : [])
    if (x && typeof x === "object" && Object.isExtensible(x)) Object.defineProperty(x, "toString", { value: () => __text(x), enumerable: false, writable: true, configurable: true });
  return v;
};
const __tools = {};
// emplio.map(...) and the like are the room's own
const __mine = { map, sh, bash, python, print, sleep, waitUntil, wait_until: waitUntil, now, readFile, writeFile };
const __do = (path, args) => {
  if (path.length === 1 && __mine[path[0]]) return __mine[path[0]](...args);
  if (path.join(".") === "tools.save" && typeof args[0] === "function") {
    const { area } = args[1] ?? {}, run = args[0];
    // this program can call it too, not only the next one
    return __later(__ask("save", [run.name, String(run), args[1] ?? {}, __host.sources()]).then((v) => ((__tools[area] ??= {})[run.name] = { run }, v)));
  }
  if (path[0] === "tools" && path.length === 3) {
    const name = path[1] + "." + path[2], f = __tools[path[1]]?.[path[2]];
    if (!f) {
      // what this area does have, so finding the right one isn't another step
      const has = Object.values(__tools[path[1]] ?? {}).map((t) => t.how).filter(Boolean);
      throw new Error("no saved tool " + name + (has.length ? ". In " + path[1] + ": " + has.slice(0, 20).join(", ") : "") + ': emplio.tools.search("<words>") finds them');
    }
    return __later((async () => {
      try {
        return await f.run(...args);
      } catch (e) {
        // which tool it was: job-tools.ts reads this line too
        throw new Error("emplio.tools." + name + " stopped: " + (e?.message ?? e));
      }
    })());
  }
  __there("emplio." + path.join("."), args);
  return __later(__ask("emplio", [path.join("."), args]).then(__said));
};
const __node = (path) =>
  new Proxy(() => {}, {
    get: (_, k) => (typeof k !== "string" || ["then", "toJSON", "prototype", "constructor"].includes(k) ? undefined : __node([...path, k])),
    apply: (_, __, args) => __do(path, args),
  });
const emplio = __node([]);
