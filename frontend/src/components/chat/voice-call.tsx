"use client";

// A voice call with Emplio (backend/src/voice.ts): the mic streams to the server, which hears it, puts what was said
// in the chat, and streams Emplio's voice back. One call at a time, kept here outside React so it carries on while the
// person moves around the app: full screen (CallOverlay), or made small to a pill over any page that can be dragged
// anywhere (CallPill).
import { ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, KeyboardIcon, Maximize2Icon, MicIcon, MicOffIcon, PhoneOffIcon } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import type { Approval } from "@emplio/shared";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnswerBar, changeFirst } from "@/components/chat/answer-bar";
import { stillWaiting } from "@/components/chat/approval-card";
import { API_URL, api, approvalsQueryKey } from "@/lib/api";
import { cn } from "@/lib/utils";

type Phase = "listening" | "thinking" | "working" | "speaking";
export type CallState = {
  chatId: string | null;
  status: "idle" | "connecting" | "live" | "ended";
  phase: Phase;
  label?: string;
  // what they're saying right now, as it's heard
  partial: string;
  muted: boolean;
  startedAt: number;
  error?: string;
  // the full-screen call view; minimised, a pill over every page (CallPill)
  expanded: boolean;
  // what they just said (shown a moment after they finish), and the words Emplio is saying right now
  heard: string;
  caption: string;
  // where in the caption the piece now being said starts (the words before it are already up); and which reply
  captionFrom: number;
  turn: number;
};

const IDLE: CallState = { chatId: null, status: "idle", phase: "listening", partial: "", muted: false, startedAt: 0, expanded: false, heard: "", caption: "", captionFrom: 0, turn: 0 };
let state: CallState = IDLE;
const listeners = new Set<() => void>();
const set = (next: Partial<CallState>) => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};
export const useCall = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
    () => IDLE,
  );
// a call is open: the app's own "reply finished" chime stays quiet (done-sound.ts), the call has its own sounds
export const onCall = () => state.status === "connecting" || state.status === "live";

// --- the audio side, one per call ---

// mic → 16 kHz 16-bit mono in 100 ms frames, and how loud it is (for the orb)
export const MIC_WORKLET = `
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.pos = 0; this.lp = 0; this.out = new Int16Array(1600); this.n = 0; this.sq = 0; this.k = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // a little smoothing before dropping samples, so high sounds don't fold down into the speech band
    const a = Math.min(1, 16000 / sampleRate * 1.6);
    const smooth = new Float32Array(ch.length);
    for (let i = 0; i < ch.length; i++) { this.lp += a * (ch[i] - this.lp); smooth[i] = this.lp; this.sq += ch[i] * ch[i]; this.k++; }
    for (; this.pos < ch.length; this.pos += this.step) {
      const i = Math.floor(this.pos), f = this.pos - i, x = smooth[i], y = i + 1 < ch.length ? smooth[i + 1] : x;
      const s = Math.max(-1, Math.min(1, x + (y - x) * f));
      this.out[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
      if (this.n === this.out.length) {
        this.port.postMessage({ pcm: this.out.buffer, level: Math.sqrt(this.sq / this.k) }, [this.out.buffer]);
        this.out = new Int16Array(1600); this.n = 0; this.sq = 0; this.k = 0;
      }
    }
    this.pos -= ch.length;
    return true;
  }
}
registerProcessor("emplio-mic", Mic);`;

type Engine = {
  ctx: AudioContext;
  out: GainNode;
  meter: AnalyserNode;
  mic: MediaStream;
  ws: WebSocket;
  playing: Set<AudioBufferSourceNode>;
  // when each piece started (its time 0), and while paused the pieces still to play
  startedAt: Map<AudioBufferSourceNode, number>;
  held: { buf: AudioBuffer; from: number }[] | null;
  // when what's queued to play ends (ctx time)
  until: number;
  micLevel: number;
  cleanup: () => void;
  ringing: ReturnType<typeof setInterval> | null;
};
let engine: Engine | null = null;

// Emplio's voice goes out through a loopback WebRTC connection into an <audio> element: the browser's echo
// cancelling only knows about sound that plays that way, so on speakers it doesn't hear itself and stop talking.
// Plain Web Audio where that isn't possible.
async function loopbackOut(ctx: AudioContext, node: AudioNode) {
  try {
    const dest = ctx.createMediaStreamDestination();
    node.connect(dest);
    const a = new RTCPeerConnection();
    const b = new RTCPeerConnection();
    a.onicecandidate = (e) => e.candidate && void b.addIceCandidate(e.candidate);
    b.onicecandidate = (e) => e.candidate && void a.addIceCandidate(e.candidate);
    const el = new Audio();
    el.autoplay = true;
    b.ontrack = (e) => {
      el.srcObject = e.streams[0] ?? new MediaStream([e.track]);
      void el.play().catch(() => {});
    };
    for (const t of dest.stream.getTracks()) a.addTrack(t, dest.stream);
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription!);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription!);
    return () => {
      el.pause();
      el.srcObject = null;
      a.close();
      b.close();
    };
  } catch {
    node.connect(ctx.destination);
    return () => {};
  }
}

// --- sounds, played in the call's own audio, after anything Emplio is saying ---

type Sound = "ring" | "join" | "mute" | "unmute" | "start" | "done" | "ask" | "lost" | "end";
const SOUNDS: Record<Sound, [freq: number, at: number, len: number, vol: number, type?: OscillatorType][]> = {
  ring: [[440, 0, 0.4, 0.06], [480, 0, 0.4, 0.06], [440, 0.5, 0.4, 0.06], [480, 0.5, 0.4, 0.06]],
  join: [[660, 0, 0.16, 0.12], [990, 0.13, 0.28, 0.12]],
  mute: [[320, 0, 0.07, 0.14, "triangle"]],
  unmute: [[620, 0, 0.07, 0.14, "triangle"]],
  start: [[1200, 0, 0.09, 0.07, "triangle"]],
  done: [[1046, 0, 0.35, 0.09], [1318, 0.09, 0.45, 0.08], [1568, 0.18, 0.55, 0.06]],
  ask: [[740, 0, 0.2, 0.16, "triangle"], [988, 0.18, 0.32, 0.16, "triangle"]],
  lost: [[180, 0, 0.14, 0.12, "square"], [180, 0.2, 0.14, 0.12, "square"]],
  end: [[880, 0, 0.18, 0.12], [587, 0.15, 0.38, 0.12]],
};
function play(sound: Sound, now = false) {
  const e = engine;
  if (!e) return;
  const { ctx } = e;
  const at = now ? ctx.currentTime : Math.max(ctx.currentTime, e.until);
  let end = at;
  for (const [freq, t, len, vol, type] of SOUNDS[sound]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type ?? "sine";
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, at + t);
    g.gain.linearRampToValueAtTime(vol, at + t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + t + len);
    o.connect(g).connect(e.out);
    o.start(at + t);
    o.stop(at + t + len + 0.05);
    end = Math.max(end, at + t + len);
  }
  if (!now) e.until = end;
}

// Emplio's voice: 24 kHz 16-bit mono pieces, played back to back
function speak(e: Engine, data: ArrayBuffer) {
  const pcm = new Int16Array(data);
  if (!pcm.length) return;
  const buf = e.ctx.createBuffer(1, pcm.length, 24000);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i]! / 0x8000;
  // paused while they talk: kept to play when it carries on
  if (e.held) e.held.push({ buf, from: 0 });
  else playBuffer(e, buf, 0);
}
function playBuffer(e: Engine, buf: AudioBuffer, from: number) {
  const src = e.ctx.createBufferSource();
  src.buffer = buf;
  src.connect(e.out);
  const at = Math.max(e.ctx.currentTime + 0.03, e.until);
  src.start(at, from);
  e.until = at + buf.duration - from;
  e.playing.add(src);
  e.startedAt.set(src, at - from);
  if (state.phase !== "speaking") set({ phase: "speaking", partial: "" });
  src.onended = () => {
    e.playing.delete(src);
    // all said: their turn (the server says what's next, listening or still working)
    if (!e.playing.size && engine === e) {
      send({ type: "drained" });
      if (state.phase === "speaking") set({ phase: lastServerPhase });
      // its words stay a beat after its voice stops, then go
      clearTimeout(captionTimer);
      captionTimer = setTimeout(() => !engine?.playing.size && set({ caption: "", captionFrom: 0, turn: state.turn + 1 }), 1600);
    }
  };
}
// they started talking: its voice stops where it is, the rest kept (what's playing, from the point reached)
function pause(e: Engine) {
  if (e.held) return;
  const now = e.ctx.currentTime;
  e.held = [...e.playing]
    .map((s) => ({ buf: s.buffer!, start: e.startedAt.get(s) ?? now }))
    .sort((a, b) => a.start - b.start)
    .map((p) => ({ buf: p.buf, from: Math.max(0, now - p.start) }))
    .filter((p) => p.from < p.buf.duration - 0.01);
  for (const s of e.playing) {
    s.onended = null;
    try {
      s.stop();
    } catch {}
  }
  e.playing.clear();
  e.startedAt.clear();
  e.until = now;
}
// it was nothing: carry on from there
function resume(e: Engine) {
  const held = e.held;
  e.held = null;
  for (const p of held ?? []) playBuffer(e, p.buf, p.from);
}
function hush(e: Engine) {
  e.held = null;
  e.startedAt.clear();
  for (const s of e.playing) {
    s.onended = null;
    try {
      s.stop();
    } catch {}
  }
  e.playing.clear();
  e.until = e.ctx.currentTime;
}

let lastServerPhase: Phase = "listening";
let captionTimer: ReturnType<typeof setTimeout> | undefined; // clears the caption once its voice is done
let showTimer: ReturnType<typeof setTimeout> | undefined; // puts the next piece up when its sound starts
let heardTimer: ReturnType<typeof setTimeout> | undefined;
const send = (m: object) => engine?.ws.readyState === WebSocket.OPEN && engine.ws.send(JSON.stringify(m));

export async function startCall(chatId: string, onLive?: () => void) {
  if (onCall()) return;
  set({ ...IDLE, chatId, status: "connecting", startedAt: Date.now(), expanded: true });
  let mic: MediaStream;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error(window.isSecureContext ? "This browser can't use the microphone." : "Calls need a secure (https) page.");
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (error) {
    const message = error instanceof DOMException && error.name === "NotAllowedError" ? "Microphone access is blocked. Allow it for Emplio and call again." : (error as Error).message || "The microphone didn't start.";
    return set({ status: "ended", error: message });
  }
  const ctx = new AudioContext({ latencyHint: "interactive" });
  void ctx.resume();
  const out = ctx.createGain();
  const meter = ctx.createAnalyser();
  meter.fftSize = 512;
  out.connect(meter);
  const unloop = await loopbackOut(ctx, out);
  const ws = new WebSocket(`${API_URL.replace(/^http/, "ws")}/voice/ws?chat=${encodeURIComponent(chatId)}`);
  ws.binaryType = "arraybuffer";
  const e: Engine = { ctx, out, meter, mic, ws, playing: new Set(), startedAt: new Map(), held: null, until: 0, micLevel: 0, ringing: null, cleanup: () => {} };
  engine = e;
  lastServerPhase = "listening";
  play("ring", true);
  e.ringing = setInterval(() => play("ring", true), 2000);

  let node: AudioWorkletNode | null = null;
  try {
    const url = URL.createObjectURL(new Blob([MIC_WORKLET], { type: "text/javascript" }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    node = new AudioWorkletNode(ctx, "emplio-mic");
    const source = ctx.createMediaStreamSource(mic);
    source.connect(node);
    // a worklet only runs when connected onward; silent so the mic isn't played back
    const sink = ctx.createGain();
    sink.gain.value = 0;
    node.connect(sink).connect(ctx.destination);
    node.port.onmessage = (m: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
      e.micLevel = state.muted ? 0 : m.data.level;
      if (ws.readyState === WebSocket.OPEN && state.status === "live") ws.send(m.data.pcm);
    };
  } catch {
    endCall("The microphone didn't start.");
    return;
  }

  ws.onmessage = (m) => {
    if (engine !== e) return;
    if (typeof m.data !== "string") return speak(e, m.data as ArrayBuffer);
    const msg = JSON.parse(m.data) as { type: string; state?: Phase; label?: string; text?: string; name?: Sound; message?: string; fatal?: boolean; ms?: unknown };
    if (msg.type === "ready") {
      if (e.ringing) clearInterval(e.ringing);
      e.ringing = null;
      set({ status: "live", startedAt: Date.now() });
      play("join", true);
      e.until = ctx.currentTime + 0.45;
      onLive?.();
    } else if (msg.type === "state" && msg.state) {
      lastServerPhase = msg.state;
      // its voice still playing: that's what shows until it ends
      if (!e.playing.size) set({ phase: msg.state, label: msg.label });
      else set({ label: msg.label });
    } else if (msg.type === "partial") set({ partial: msg.text ?? "" });
    else if (msg.type === "heard") {
      // what they said stays up while it thinks, until its answer starts
      set({ partial: "", heard: msg.text ?? "", caption: "", captionFrom: 0, turn: state.turn + 1 });
      clearTimeout(heardTimer);
      heardTimer = setTimeout(() => set({ heard: "" }), 8000);
    } else if (msg.type === "caption") {
      // shown when its sound reaches the speaker, not when it arrives
      const text = msg.text ?? "";
      const wait = Math.max(0, (e.until - ctx.currentTime) * 1000);
      clearTimeout(captionTimer);
      // a reply's pieces add up into one caption, so its first sentence stays while the next comes in
      showTimer = setTimeout(() => {
        clearTimeout(captionTimer);
        if (engine !== e) return;
        const before = state.caption ? state.caption + " " : "";
        set({ caption: before + text, captionFrom: before.length, heard: "" });
      }, wait);
    } else if (msg.type === "pause") pause(e);
    else if (msg.type === "resume") resume(e);
    else if (msg.type === "stop") {
      hush(e);
      clearTimeout(captionTimer);
      clearTimeout(showTimer);
      set({ phase: "listening", caption: "" });
    } else if (msg.type === "sound" && msg.name) play(msg.name);
    else if (msg.type === "turn") console.debug("voice call turn (ms after they stopped):", msg.ms);
    else if (msg.type === "error") {
      if (msg.fatal) endCall(msg.message);
      else set({ error: msg.message });
    }
  };
  ws.onclose = () => engine === e && endCall(state.status === "connecting" ? "Couldn't reach Emplio. Try again." : undefined);
  e.cleanup = () => {
    if (e.ringing) clearInterval(e.ringing);
    node?.port.close();
    for (const t of mic.getTracks()) t.stop();
    if (ws.readyState <= WebSocket.OPEN) ws.close();
    // the hang-up sound plays out first
    setTimeout(() => {
      unloop();
      void ctx.close();
    }, 700);
  };
}

export function endCall(error?: string) {
  const e = engine;
  if (!e) return;
  hush(e);
  play("end", true);
  engine = null;
  e.cleanup();
  clearTimeout(captionTimer);
  clearTimeout(showTimer);
  clearTimeout(heardTimer);
  set({ status: "ended", error, partial: "", caption: "", heard: "" });
  // the bar says "Call ended" for a moment, then goes
  setTimeout(() => state.status === "ended" && set(IDLE), error ? 6000 : 1800);
}

export function setMuted(muted: boolean) {
  const e = engine;
  if (!e) return;
  for (const t of e.mic.getAudioTracks()) t.enabled = !muted;
  send({ type: "mute", on: muted });
  play(muted ? "mute" : "unmute", true);
  set({ muted });
}

// they typed in the chat during the call: the reply that comes is theirs, not Emplio coming back by itself
export const typedOnCall = () => send({ type: "typed" });

// tapped while Emplio talks: it stops and listens
export function interrupt() {
  const e = engine;
  if (!e || !e.playing.size) return;
  hush(e);
  send({ type: "interrupt" });
  clearTimeout(captionTimer);
  clearTimeout(showTimer);
  set({ phase: "listening", caption: "" });
}

// --- what it looks like ---

// how loud right now, 0 to 1: Emplio's voice while it speaks, theirs otherwise
function level() {
  const e = engine;
  if (!e) return 0;
  if (e.playing.size) {
    const data = new Uint8Array(e.meter.fftSize);
    e.meter.getByteTimeDomainData(data);
    let sq = 0;
    for (const v of data) sq += ((v - 128) / 128) ** 2;
    return Math.min(1, Math.sqrt(sq / data.length) * 5);
  }
  return Math.min(1, e.micLevel * 7);
}

type Look = Phase | "connecting" | "ended";
const lookOf = (c: CallState): Look => (c.status === "connecting" ? "connecting" : c.status === "ended" ? "ended" : c.phase);

// The orb's insides, moved by hand each frame (no React redraws): bars that follow whoever is talking, or a slow
// ripple of dots while it thinks or works
const BARS = [0.45, 0.7, 1, 0.8, 1, 0.65, 0.4];
// active: only while it's on screen; no frame loop otherwise
function useOrbMotion<T extends HTMLElement = HTMLDivElement>(look: Look, active: boolean) {
  const ref = useRef<T>(null);
  const lookRef = useRef(look);
  lookRef.current = look;
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let shown = 0;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (now: number) => {
      const el = ref.current;
      const t = now / 1000;
      const l = lookRef.current;
      const talking = l === "listening" || l === "speaking";
      shown += ((talking ? level() : 0) - shown) * 0.3;
      if (el) {
        el.style.setProperty("--lvl", shown.toFixed(3));
        BARS.forEach((w, i) => {
          let h: number;
          if (still) h = 0.35;
          else if (talking) h = 0.22 + shown * w * (0.75 + 0.25 * Math.sin(t * 9 + i * 1.7));
          else if (l === "thinking" || l === "working" || l === "connecting") h = 0.18 + 0.2 * Math.max(0, Math.sin(t * (l === "working" ? 3 : 4.5) - i * 0.55));
          else h = 0.2;
          el.style.setProperty(`--b${i}`, Math.min(1, h).toFixed(3));
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return ref;
}

function Bars({ className }: { className?: string }) {
  return (
    <span className={cn("flex h-[42%] w-[48%] items-center justify-center gap-[6%]", className)} aria-hidden>
      {BARS.map((_, i) => (
        <span key={i} className="h-full w-[9%] shrink-0 rounded-full bg-neutral-900" style={{ transform: `scaleY(var(--b${i}, 0.2))` }} />
      ))}
    </span>
  );
}

const PHASE_TEXT: Record<Phase, string> = { listening: "Listening", thinking: "Thinking", working: "Working on it", speaking: "Speaking" };
function statusOf(c: CallState) {
  if (c.status === "connecting") return "Connecting";
  if (c.status === "ended") return c.error ? "Call dropped" : "Call ended";
  if (c.muted && c.phase === "listening") return "Muted";
  return c.phase === "working" && c.label ? c.label : PHASE_TEXT[c.phase];
}

function useClock(from: number, on: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!on) return;
    const draw = () => {
      const s = Math.max(0, Math.floor((Date.now() - from) / 1000));
      if (ref.current) ref.current.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };
    draw();
    const t = setInterval(draw, 1000);
    return () => clearInterval(t);
  }, [from, on]);
  return ref;
}

export const expandCall = () => state.status !== "idle" && set({ expanded: true });
export const minimizeCall = () => set({ expanded: false });

// a few faint specks in the dark, fixed in place (seeded, so they don't jump between visits)
const SPECKS = Array.from({ length: 12 }, (_, i) => {
  const r = (n: number) => ((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1 + 1) % 1;
  return { left: `${6 + r(1) * 88}%`, top: `${6 + r(2) * 80}%`, size: 1.5 + r(3) * 2, delay: `${(r(4) * 4).toFixed(1)}s` };
});

// The call, full screen: Emplio as an orb, what's being said under it in big type, and the three controls. The whole
// conversation still goes into the chat as text; this only shows the moment.
export function CallOverlay() {
  const c = useCall();
  const look = lookOf(c);
  const open = c.expanded && c.status !== "idle";
  const orb = useOrbMotion(look, open);
  const clock = useClock(c.startedAt, c.status === "live");
  // the chat's waiting Allow cards: the call covers the chat, so the one waiting shows here too (same query as the
  // chat's, so answering it in either place, or by saying yes or no, clears both)
  const { data: cards } = useQuery({
    queryKey: [...approvalsQueryKey, c.chatId],
    queryFn: () => api<Approval[]>(`/conversations/${c.chatId}/approvals`),
    enabled: open && !!c.chatId,
  });
  const ask = (cards ?? []).find(stillWaiting);
  const asking = !!ask && c.status === "live";
  useEffect(() => {
    if (!open) return;
    // an Escape in the card's own dialogs (Always allow, Edit) closes that dialog, not the call
    const key = (e: KeyboardEvent) =>
      e.key === "Escape" && !(e.target instanceof Element && e.target.closest('[data-slot$="dialog-content"]')) && minimizeCall();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [open]);
  if (!open) return null;

  const live = c.status === "live";
  // what's being said right now: Emplio's words while it talks, theirs as they come, then theirs as heard
  const line = c.status === "ended" ? (c.error ?? "") : c.caption ? { who: "emplio", text: c.caption, from: c.captionFrom, turn: c.turn } : c.partial && !c.muted ? { who: "you", text: c.partial } : c.heard ? { who: "heard", text: c.heard } : null;
  const caption = typeof line === "string" ? { who: "error", text: line } : line;
  const busy = look === "thinking" || look === "working" || look === "connecting";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Call with Emplio"
      className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-neutral-950 text-white animate-in fade-in duration-300"
      style={{ paddingTop: "var(--safe-top, 0px)", paddingBottom: "var(--safe-bottom, 0px)" }}
    >
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_38%,rgba(255,255,255,0.09),transparent_55%)]" />
      {SPECKS.map((s, i) => (
        <span
          key={i}
          aria-hidden
          className="pointer-events-none absolute rounded-full bg-white/40 motion-safe:animate-pulse"
          style={{ left: s.left, top: s.top, width: s.size, height: s.size, animationDelay: s.delay, animationDuration: "4s" }}
        />
      ))}

      <header className="relative flex items-center gap-3 px-4 pt-4 sm:px-6">
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="text-sm font-medium">Emplio</span>
          <span ref={clock} className="text-xs tabular-nums text-white/50">
            {live ? "" : c.status === "connecting" ? "Calling…" : ""}
          </span>
        </div>
        <button
          type="button"
          onClick={minimizeCall}
          className="ml-auto flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white/80 transition hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-white/50 focus-visible:outline-none"
        >
          <ChevronDownIcon className="size-4" />
          Show chat
        </button>
      </header>

      {/* min-h-0 and a smaller orb while a card waits: this part gives up room so the card's buttons and the call's stay on screen */}
      <main className={cn("relative flex min-h-0 flex-1 flex-col items-center justify-center gap-8 overflow-hidden px-6", asking && "gap-4")}>
        <div ref={orb} className={cn("relative grid size-56 shrink-0 place-items-center sm:size-64", asking && "size-32 sm:size-36")}>
          <span
            aria-hidden
            className="absolute inset-0 rounded-full border border-white/10"
            style={{ transform: "scale(calc(1.15 + var(--lvl, 0) * 0.35))" }}
          />
          <span
            aria-hidden
            className={cn("absolute inset-[9%] rounded-full border border-white/15", busy && "motion-safe:animate-pulse")}
            style={{ transform: "scale(calc(1 + var(--lvl, 0) * 0.2))" }}
          />
          <span aria-hidden className="absolute inset-[5%] rounded-full bg-[radial-gradient(circle,rgba(255,255,255,0.22)_30%,transparent_68%)]" />
          <button
            type="button"
            onClick={interrupt}
            disabled={look !== "speaking"}
            aria-label={look === "speaking" ? "Stop Emplio talking" : "Emplio"}
            className={cn(
              "relative grid size-[62%] place-items-center rounded-full bg-gradient-to-b from-white to-neutral-300 shadow-[0_0_80px_rgba(255,255,255,0.22)] transition-opacity outline-none focus-visible:ring-4 focus-visible:ring-white/40 disabled:cursor-default motion-reduce:transition-none",
              look === "ended" && "opacity-40",
            )}
            style={{ transform: "scale(calc(1 + var(--lvl, 0) * 0.07))" }}
          >
            <Bars />
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] px-3.5 py-1.5 text-sm">
          <span
            aria-hidden
            className={cn(
              "size-2 rounded-full",
              look === "listening" && !c.muted ? "bg-emerald-400 motion-safe:animate-pulse" : look === "speaking" ? "bg-white" : look === "ended" ? "bg-red-400" : c.muted ? "bg-white/40" : "bg-amber-300 motion-safe:animate-pulse",
            )}
          />
          <span className="max-w-[60vw] truncate">{statusOf(c)}</span>
        </div>

        <Caption line={caption} />
      </main>

      {asking && (
        // the chat's own card (answer-bar.tsx), its Change going to the chat to type; the chat's bar sits out while the call is up
        <div className="relative mx-auto flex max-h-[45dvh] w-full max-w-md shrink-0 flex-col px-4 pb-2 text-foreground [&_[data-slot=card]]:max-h-[45dvh]">
          <AnswerBar
            items={[{ kind: "approval", key: ask.id, approval: ask }]}
            send={() => {}}
            onNext={() => {}}
            onCloseNext={() => {}}
            onRoom={() => {}}
            onChange={(a) => {
              changeFirst.key = a.id;
              minimizeCall();
            }}
            above="z-[70]"
            className="w-full"
          />
        </div>
      )}

      <footer className={cn("relative flex items-start justify-center gap-6 px-6 pt-2 pb-8 transition-opacity sm:gap-8 sm:pb-10", c.status === "ended" && "pointer-events-none opacity-0")}>
        <RoundButton label="Type instead" onClick={minimizeCall}>
          <KeyboardIcon />
        </RoundButton>
        <RoundButton label={c.muted ? "Unmute" : "Mute"} pressed={c.muted} disabled={!live} onClick={() => setMuted(!c.muted)}>
          {c.muted ? <MicOffIcon /> : <MicIcon />}
        </RoundButton>
        <RoundButton label="End call" danger onClick={() => endCall()}>
          <PhoneOffIcon />
        </RoundButton>
      </footer>
    </div>
  );
}

// about how fast its voice reads (bulbul v3 at pace 1, pauses included): the words come up as they're said
const SPOKEN_CHARS_PER_SECOND = 17;

// The words under the orb, like live subtitles: each word drifts up and fades in (opacity and movement only: cheap to draw), Emplio's in step with its
// voice, theirs as they're heard; long ones roll up, the oldest line fading out at the top
function Caption({ line }: { line: { who: string; text: string; from?: number; turn?: number } | null }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    // keep the newest words in view as they come
    const follow = () => el.scrollHeight > el.clientHeight + el.scrollTop + 2 && el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    const t = setInterval(follow, 250);
    follow();
    return () => clearInterval(t);
  }, [line?.text]);
  const spoken = line?.who === "emplio";
  let at = 0;
  return (
    <div
      ref={box}
      aria-live="polite"
      className="h-[8.25rem] w-full max-w-2xl overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_28%)] sm:h-[9rem]"
    >
      {line && (
        <p
          // what they said stays the same element from the first word heard to the last: only its colour settles
          key={line.who === "you" || line.who === "heard" ? "you" : line.who === "emplio" ? `emplio-${line.turn}` : line.who + line.text}
          className={cn(
            "pt-[2.4rem] pb-1 text-center text-[1.35rem] leading-[1.35] font-medium tracking-[-0.01em] text-balance sm:text-[1.6rem]",
            line.who === "emplio" && "text-white",
            line.who === "you" && "text-white/90",
            line.who === "heard" && "text-white/55 transition-colors duration-500",
            line.who === "error" && "text-base text-red-300 sm:text-lg",
          )}
        >
          {line.text.split(/(\s+)/).map((w, i) => {
            if (!w.trim()) return w;
            // already up from an earlier piece: no delay (and, keyed the same, it doesn't play again)
            const delay = spoken ? Math.max(0, at - (line.from ?? 0)) / SPOKEN_CHARS_PER_SECOND : 0;
            at += w.length + 1;
            return (
              <span key={i + w} className="caption-word" style={{ animationDelay: `${delay.toFixed(2)}s` }}>
                {w}
              </span>
            );
          })}
        </p>
      )}
      <style>{`
        @keyframes caption-word-in { from { opacity: 0; transform: translateY(0.35em) } to { opacity: 1; transform: none } }
        .caption-word { display: inline-block; opacity: 0; animation: caption-word-in 0.45s cubic-bezier(0.2, 0.7, 0.2, 1) forwards }
        @media (prefers-reduced-motion: reduce) { .caption-word { animation: none; opacity: 1 } }
      `}</style>
    </div>
  );
}

function RoundButton({ label, onClick, children, pressed, disabled, danger }: { label: string; onClick: () => void; children: React.ReactNode; pressed?: boolean; disabled?: boolean; danger?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        disabled={disabled}
        onClick={onClick}
        className={cn(
          "grid place-items-center rounded-full transition outline-none focus-visible:ring-4 focus-visible:ring-white/40 disabled:opacity-40 [&_svg]:size-6",
          "size-14",
          danger ? "bg-red-500 text-white hover:bg-red-600" : pressed ? "bg-white text-neutral-900 hover:bg-white/90" : "bg-white/10 text-white hover:bg-white/15",
        )}
      >
        {children}
      </button>
      <span className="text-xs text-white/50">{label}</span>
    </div>
  );
}

// Where the small call sits: fractions (0..1) of the room it can move in each way, so it lands in the same place after
// the window or phone turns. Remembered per device; none yet = top centre (on phones, under the top bar).
const PILL_SPOT = "call-pill-pos";
type Spot = { x: number; y: number };
const unit = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 1;
function savedSpot(): Spot | null {
  try {
    const s = JSON.parse(localStorage.getItem(PILL_SPOT) ?? "null");
    return s && unit(s.x) && unit(s.y) ? { x: s.x, y: s.y } : null;
  } catch {
    return null;
  }
}
const STEP: Record<string, [number, number]> = { ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] };

// The pill drags by any part of it, anywhere inside `room` (the app's frame less its safe edges; the frame already
// shrinks above the keyboard). Moved under 5px it's a tap and the button under the finger works; further, it's a drag,
// and the click that follows is swallowed, so letting go over "End call" doesn't hang up. Alt+arrows move it too.
function usePillDrag(shown: boolean) {
  const room = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const spot = useRef<Spot | null>(null);
  const at = useRef({ x: 0, y: 0 });
  const drag = useRef<{ id: number; sx: number; sy: number; x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);

  // the px it can move each way
  const free = () => ({
    w: Math.max(0, room.current!.clientWidth - pill.current!.offsetWidth),
    h: Math.max(0, room.current!.clientHeight - pill.current!.offsetHeight),
  });
  const put = (x: number, y: number) => {
    at.current = { x, y };
    pill.current!.style.translate = `${x}px ${y}px`;
  };
  const moveTo = (x: number, y: number) => {
    const { w, h } = free();
    put(Math.min(w, Math.max(0, x)), Math.min(h, Math.max(0, y)));
  };
  const keep = () => {
    const { w, h } = free();
    spot.current = { x: w ? at.current.x / w : 0.5, y: h ? at.current.y / h : 0 };
    try {
      localStorage.setItem(PILL_SPOT, JSON.stringify(spot.current));
    } catch {}
  };

  // placed before it's painted, and again whenever the screen, the keyboard or the pill itself (">") changes size
  useLayoutEffect(() => {
    if (!shown || !room.current || !pill.current) return;
    spot.current = savedSpot();
    const place = () => {
      if (drag.current?.moved) return;
      const { w, h } = free();
      const s = spot.current;
      put(s ? s.x * w : w / 2, s ? s.y * h : matchMedia("(max-width: 767px)").matches ? Math.min(50, h) : 0);
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(room.current);
    watch.observe(pill.current);
    return () => watch.disconnect();
  }, [shown]);

  const end = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    if (d.moved) (dragged.current = true), keep();
  };
  const handlers = {
    onPointerDown: (e: React.PointerEvent) => {
      dragged.current = false;
      if (e.button === 0) drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ...at.current, moved: false };
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (!d.moved) {
        if (Math.hypot(dx, dy) < 5) return;
        // captured only now: from the press, it would take the click away from the button under the finger
        d.moved = true;
        e.currentTarget.setPointerCapture(d.id);
      }
      moveTo(d.x + dx, d.y + dy);
    },
    onPointerUp: end,
    onPointerCancel: end,
    // detail 0 is Enter or Space on a button, never the end of a drag
    onClickCapture: (e: React.MouseEvent) => {
      if (dragged.current && e.detail) e.preventDefault(), e.stopPropagation();
      dragged.current = false;
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      const step = STEP[e.key];
      if (!e.altKey || !step) return;
      e.preventDefault();
      moveTo(at.current.x + step[0], at.current.y + step[1]);
      keep();
    },
  };
  return { room, pill, handlers };
}

// The call made small (the chat in view, or another page): a pill that can be dragged anywhere. Tap it to open the
// call again. On phones it's only the orb and ">", which brings out the time, mute and end call.
export function CallPill() {
  const c = useCall();
  const router = useRouter();
  const path = usePathname();
  const look = lookOf(c);
  const shown = !c.expanded && (c.status === "live" || c.status === "connecting");
  const orb = useOrbMotion<HTMLButtonElement>(look, shown);
  const clock = useClock(c.startedAt, c.status === "live");
  const { room, pill, handlers } = usePillDrag(shown);
  const [more, setMore] = useState(false);
  if (!shown) return null;
  // hidden on phones until ">" is tapped
  const extra = !more && "max-md:hidden";
  return (
    <div ref={room} className="pointer-events-none fixed inset-x-2 top-[calc(var(--safe-top,0px)+0.5rem)] bottom-[calc(var(--safe-bottom,0px)+0.5rem)] z-50">
      <div
        ref={pill}
        role="region"
        aria-label="Call with Emplio. Drag it, or Alt and the arrow keys, to move it"
        {...handlers}
        // no-drag: over the desktop app's top row, the window would take the drag instead
        className="pointer-events-auto absolute top-0 left-0 flex h-10 cursor-grab touch-none items-center gap-1 rounded-full bg-neutral-950 p-1 text-white shadow-lg ring-1 ring-white/10 select-none [-webkit-app-region:no-drag] active:cursor-grabbing animate-in fade-in zoom-in-95 duration-200"
      >
        <button
          ref={orb}
          type="button"
          onClick={() => {
            if (c.chatId && path !== `/chat/${c.chatId}`) router.push(`/chat/${c.chatId}`);
            expandCall();
          }}
          className={cn("flex h-8 items-center gap-2 rounded-full pl-1 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50", more ? "pr-2.5" : "pr-1 md:pr-2.5")}
          aria-label="Open the call"
        >
          {/* a red ring when muted: on a phone the mute button is tucked away */}
          <span
            className={cn("grid size-7 place-items-center rounded-full bg-gradient-to-b from-white to-neutral-300", c.muted && "ring-2 ring-red-500")}
            style={{ transform: "scale(calc(1 + var(--lvl, 0) * 0.12))" }}
          >
            <Bars className="h-[52%] w-[60%]" />
          </span>
          <span className={cn("max-w-32 truncate text-xs font-medium", extra)}>{c.muted ? "Muted" : statusOf(c)}</span>
          <span ref={clock} className={cn("text-xs tabular-nums text-white/50", extra)} />
          <Maximize2Icon className="size-3.5 text-white/50 max-md:hidden" />
        </button>
        <button
          type="button"
          aria-label={c.muted ? "Unmute" : "Mute"}
          aria-pressed={c.muted}
          onClick={() => setMuted(!c.muted)}
          className={cn("grid size-8 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/50 [&_svg]:size-4", c.muted ? "bg-white text-neutral-900" : "hover:bg-white/10", extra)}
        >
          {c.muted ? <MicOffIcon /> : <MicIcon />}
        </button>
        <button
          type="button"
          aria-label="End call"
          onClick={() => endCall()}
          className={cn("grid size-8 place-items-center rounded-full bg-red-500 outline-none hover:bg-red-600 focus-visible:ring-2 focus-visible:ring-white/50 [&_svg]:size-4", extra)}
        >
          <PhoneOffIcon />
        </button>
        <button
          type="button"
          aria-label={more ? "Fewer call options" : "More call options"}
          aria-expanded={more}
          onClick={() => setMore(!more)}
          className="grid size-8 place-items-center rounded-full text-white/70 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/50 md:hidden [&_svg]:size-4"
        >
          {more ? <ChevronLeftIcon /> : <ChevronRightIcon />}
        </button>
      </div>
    </div>
  );
}
