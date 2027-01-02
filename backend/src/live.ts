import type { UIMessageChunk, WebSocketChatTransportResponse } from "ai";
import type { WebSocket } from "@fastify/websocket";

// What the open apps see as it happens, over WebSockets (routes in chat.ts):
//  - replies: each running reply's chunks are kept until it's saved, so anyone opening that chat (after
//    switching chats, in another tab, on their phone, after a reload) gets it replayed and then follows it live;
//  - events: a nudge to each of a person's open apps naming the lists that changed (a reply started or finished,
//    a title was written, an OK card asked or answered), so they fetch just those again, and the sidebar's working
//    and unread marks stay current; and a notification
//    (push.ts) shown inside the app they're looking at, which tells us here what that is.
// ponytail: in this process's memory; with more than one server, move both to Redis pub/sub

// skip: chunks the catch-up merged away, so its numbering stays gapless (the app drops a reply that skips one)
type Watcher = { socket: WebSocket; requestId: string; skip?: number };
// The code Emplio writes and what it printed stay on the server: a person sees what was done in words (did.ts). The console
// reads them from the database.
const COMMAND = /^(tool-)?(code|bash|python)$/;
export const withoutCode = <P extends object>(p: P): P => {
  const less = (v: unknown, ...keys: string[]) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => !keys.includes(k))) : v);
  const { input, output, errorText } = p as { input?: unknown; output?: unknown; errorText?: unknown };
  return { ...p, ...(input !== undefined && { input: less(input, "code", "command") }), ...(output !== undefined && { output: less(output, "output", "note") }), ...(errorText !== undefined && { errorText: "" }) };
};
// The same for a reply as it's written. Its label comes first, so it shows while the code is still being typed
export function onScreen() {
  // each step's input so far; null: its label has gone out
  const typed = new Map<string, string | null>();
  return (c: UIMessageChunk): UIMessageChunk | null => {
    if (c.type === "tool-input-start" && COMMAND.test(c.toolName)) typed.set(c.toolCallId, "");
    if (!("toolCallId" in c) || !(typed.has(c.toolCallId) || ("toolName" in c && COMMAND.test(c.toolName)))) return c;
    if (!typed.has(c.toolCallId)) typed.set(c.toolCallId, null);
    if (c.type !== "tool-input-delta") return c.type === "tool-input-start" ? c : withoutCode(c);
    const before = typed.get(c.toolCallId);
    if (before === null || before === undefined) return null;
    const all = before + c.inputTextDelta;
    const label = /^\s*\{\s*"description"\s*:\s*"(?:[^"\\]|\\.)*"/.exec(all)?.[0];
    typed.set(c.toolCallId, label ? null : all);
    return label ? { ...c, inputTextDelta: label } : null;
  };
}

// Words come out evenly for whoever reads along, instead of in the bursts the model sends. On its way to the screen only:
// the reply itself never waits for it, and a step that starts (or the answer, after its thinking) puts everything before it
// up at once. About half a second behind: the further behind, the more words at a time.
export async function* paced(stream: AsyncIterable<UIMessageChunk>): AsyncGenerator<UIMessageChunk> {
  const waiting: UIMessageChunk[] = [];
  let over: { error?: unknown } | null = null;
  let wake = () => {};
  void (async () => {
    for await (const chunk of stream) waiting.push(chunk), wake();
  })().then(() => (over = {}), (error) => (over = { error })).then(() => wake());
  for (;;) {
    const c = waiting[0];
    if (!c) {
      const end = over as { error?: unknown } | null;
      if (end && "error" in end) throw end.error;
      if (end) return;
      await new Promise<void>((go) => (wake = go));
    } else if ((c.type !== "text-delta" && c.type !== "reasoning-delta") || waiting.some((w) => w.type.startsWith("tool-") || (c.type === "reasoning-delta" && w.type === "text-delta"))) yield waiting.shift()!;
    else {
      let text = "";
      let n = 0;
      for (let w = waiting[n]; w?.type === c.type && w.id === c.id; w = waiting[++n]) text += w.delta;
      const words = text.match(/\s*\S+\s*/g) ?? [text];
      const now = words.slice(0, Math.ceil(words.length / 20)).join("");
      waiting.splice(0, n, ...(now.length < text.length ? [{ ...c, delta: text.slice(now.length) }] : []));
      yield { ...c, delta: now };
      await Bun.sleep(25);
    }
  }
}

type Reply = { userId: string; chunks: UIMessageChunk[]; watchers: Set<Watcher>; ended: boolean; shown: Promise<void> };

const replies = new Map<string, Reply>();
// Server-side listeners on a chat's replies (a voice call, voice.ts): every chunk of every reply in that chat, then
// null when one ends. Called from `follow`, whoever started the reply (a person, a job's report, an automation).
type Tap = (chunk: UIMessageChunk | null) => void;
const taps = new Map<string, Set<Tap>>();
export function tap(id: string, fn: Tap) {
  taps.set(id, (taps.get(id) ?? new Set()).add(fn));
  return () => {
    taps.get(id)?.delete(fn);
    if (!taps.get(id)?.size) taps.delete(id);
  };
}
const toTaps = (id: string, chunk: UIMessageChunk | null) => {
  for (const fn of taps.get(id) ?? []) {
    try {
      fn(chunk);
    } catch (error) {
      console.error("reply tap failed", error);
    }
  }
};
// each open app, and the page it shows while it's in front of them (visible and focused); null when it isn't
const apps = new Map<string, Map<WebSocket, string | null>>();

type Note = { title: string; body: string; path: string };
// what an app shows that can change without it asking: the chat list, the jobs list, the task list, OK cards
export type Changed = "chats" | "jobs" | "tasks" | "approvals" | "nextStep";
export const send = (socket: WebSocket, frame: WebSocketChatTransportResponse | { type: "changed"; what: Changed[] } | ({ type: "note" } & Note)) => {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(frame));
};

// A reply has started in conversation `id`: keep its chunks and pass each to whoever is watching.
export function follow(id: string, userId: string, stream: AsyncIterable<UIMessageChunk>) {
  const reply: Reply = { userId, chunks: [], watchers: new Set(), ended: false, shown: Promise.resolve() };
  replies.set(id, reply);
  const screen = onScreen();
  reply.shown = (async () => {
    try {
      for await (const whole of stream) {
        const chunk = screen(whole);
        if (!chunk) continue;
        const sequence = reply.chunks.push(chunk) - 1;
        toTaps(id, chunk);
        for (const w of reply.watchers) send(w.socket, { type: "chunk", requestId: w.requestId, sequence: sequence - (w.skip ?? 0), chunk });
      }
      for (const w of reply.watchers) send(w.socket, { type: "end", requestId: w.requestId });
    } catch (error) {
      for (const w of reply.watchers) send(w.socket, { type: "error", requestId: w.requestId, errorText: String(error) });
    }
    reply.ended = true;
    reply.watchers.clear();
    toTaps(id, null);
  })();
  // working marks: in the chat list, the jobs list for a job's chat, the Tasks list for a task's
  notify(userId, ["chats", "jobs", "tasks"]);
  return reply;
}

// The reply is saved: from here the chat loads from the database.
export function settle(id: string, reply: Reply) {
  if (replies.get(id) === reply) replies.delete(id);
  // what the reply did may have added or finished tasks too
  notify(reply.userId, ["chats", "jobs", "tasks"]);
}

export const isReplying = (id: string) => replies.has(id);

// What the reply in this chat is doing now, in the words its own chat shows for it ("Opening the store's cart"): its latest action's
export function doingNow(id: string) {
  const said = (c: UIMessageChunk) =>
    c.type === "tool-input-available" ? (c.input as { description?: unknown } | undefined)?.description : c.type === "tool-output-available" && c.preliminary ? (c.output as { now?: unknown } | undefined)?.now : undefined;
  const chunks = replies.get(id)?.chunks ?? [];
  for (let i = chunks.length - 1; i >= 0; i--) {
    const words = said(chunks[i]!);
    if (typeof words === "string" && words) return words;
  }
  return null;
}

// Chats with a voice call open (voice.ts), counted: the replies there are spoken, so they're written to be heard
const calls = new Map<string, number>();
export const onCall = (id: string) => (calls.get(id) ?? 0) > 0;
export function callStarted(id: string) {
  calls.set(id, (calls.get(id) ?? 0) + 1);
  return () => {
    const n = (calls.get(id) ?? 1) - 1;
    if (n > 0) calls.set(id, n);
    else calls.delete(id);
  };
}
export const isWatched = (id: string) => !!replies.get(id)?.watchers.size;

// Replay the reply so far to `w`, then keep it following. False when there's no reply to follow.
export function watch(id: string, w: Watcher) {
  const reply = replies.get(id);
  if (!reply) return false;
  const sofar = catchUp(reply.chunks);
  sofar.forEach((chunk, sequence) => send(w.socket, { type: "chunk", requestId: w.requestId, sequence, chunk }));
  w.skip = reply.chunks.length - sofar.length;
  if (reply.ended) send(w.socket, { type: "end", requestId: w.requestId });
  else reply.watchers.add(w);
  return true;
}

// The reply so far in as few chunks as gives the same message: words joined, and a command's progress only as it
// is now. Sent one by one, the app drew each step on the way, so opening a chat mid-reply played its last few
// minutes back at speed (every action's line flashing past) before showing where it is.
export function catchUp(chunks: UIMessageChunk[]) {
  const outputs = new Map<string, number>();
  chunks.forEach((c, i) => c.type === "tool-output-available" && outputs.set(c.toolCallId, i));
  const out: UIMessageChunk[] = [];
  chunks.forEach((c, i) => {
    const last = out.at(-1);
    if (c.type === "tool-output-available" && c.preliminary && outputs.get(c.toolCallId) !== i) return;
    if ((c.type === "text-delta" || c.type === "reasoning-delta") && last?.type === c.type && last.id === c.id)
      out[out.length - 1] = { ...last, delta: last.delta + c.delta };
    else if (c.type === "tool-input-delta" && last?.type === c.type && last.toolCallId === c.toolCallId)
      out[out.length - 1] = { ...last, inputTextDelta: last.inputTextDelta + c.inputTextDelta };
    else out.push(c);
  });
  return out;
}

// Stop sending to a watcher (it hung up, switched chats or pressed Stop); the reply goes on.
export function unwatch(match: (w: Watcher) => boolean) {
  for (const reply of replies.values()) for (const w of reply.watchers) if (match(w)) reply.watchers.delete(w);
}

// --- events ---

export function addApp(userId: string, socket: WebSocket) {
  const sockets = apps.get(userId) ?? new Map<WebSocket, string | null>();
  apps.set(userId, sockets.set(socket, null));
  // the app says what's in front of them: { looking: "/chat/…" }, or { looking: null } once it's in the background
  socket.on("message", (data: Buffer) => {
    try {
      const { looking } = JSON.parse(data.toString()) as { looking?: unknown };
      sockets.set(socket, typeof looking === "string" && looking.startsWith("/") ? looking.slice(0, 300) : null);
    } catch {}
  });
  socket.on("close", () => {
    sockets.delete(socket);
    if (!sockets.size && apps.get(userId) === sockets) apps.delete(userId);
  });
}

// Whether this chat is in front of them right now (a page showing it, in a window with focus). A page that's open but
// hidden (the Mac app keeps its window's page alive in the background, a background tab) doesn't count.
export const isLooking = (userId: string, path: string) => [...(apps.get(userId)?.values() ?? [])].includes(path);

// Some of this person's lists changed: their open apps fetch those again (lib/api.ts useLiveEvents).
export function notify(userId: string, what: Changed[]) {
  for (const socket of apps.get(userId)?.keys() ?? []) send(socket, { type: "changed", what });
}

// A notification, inside the app they're looking at right now. False when there's none, so it goes to their devices
// instead (push.ts); true when it's shown, or they're on that very chat and see it arrive anyway.
export function showInApp(userId: string, note: Note) {
  const looking = [...(apps.get(userId) ?? [])].filter(([, page]) => page);
  for (const [socket, page] of looking) if (page !== note.path) send(socket, { type: "note", ...note });
  return looking.length > 0;
}
