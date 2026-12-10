"use client";

import { MicIcon, SquareIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MIC_WORKLET } from "@/components/chat/voice-call";
import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { Spinner } from "@/components/ui/spinner";
import { API_URL } from "@/lib/api";
import { cn } from "@/lib/utils";

// Typing by voice: the mic streams to the server (GET /dictate/ws, voice.ts), and the words show in the box as
// they're said, firmed up at each pause, until they stop. A recording (the browser panel) still goes whole to
// /transcribe.
const MAX_SECONDS = 300;
const BARS = 28;

// seconds: how long the recording is, which is what it's charged by
export async function transcribe(audio: Blob, seconds: number): Promise<string> {
  const res = await fetch(`${API_URL}/transcribe`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/octet-stream", "x-file-type": audio.type, "x-audio-seconds": String(Math.ceil(seconds)) },
    body: audio,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data.text;
}

type State = "idle" | "starting" | "recording" | "finishing";

// A reply note (quote.tsx) the cursor was in when recording started: the words go there, not the main box. It's a
// React-controlled field, so the value is set the way typing sets it, and its own onChange picks it up.
const noteInFocus = () => {
  const el = document.activeElement;
  return el instanceof HTMLTextAreaElement && el.dataset.quoteNote !== undefined ? el : null;
};
function typeInto(el: HTMLTextAreaElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, [el.value.trim(), text].filter(Boolean).join(" "));
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.focus();
}

// a stretch the listener cut at a pause can end "with..." or "with-": the next one carries on the sentence
const join = (parts: string[]) => parts.map((p, i) => (i < parts.length - 1 ? p.replace(/(\.\.\.|…|-)$/, "") : p)).filter(Boolean).join(" ");

// onLive: the words so far, as they're said ("" when it starts); onText: all of it, once it's done
// what the voice part is showing, for the composer to lay out (composer.tsx)
export type VoiceLine = "recording" | "error" | null;

export function VoiceInput({ onText, onLive, onVoiceLine }: { onText: (text: string) => void; onLive?: (text: string) => void; onVoiceLine?: (line: VoiceLine) => void }) {
  const [state, setState] = useState<State>("idle");
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const props = useRef({ onText, onLive, onVoiceLine });
  props.current = { onText, onLive, onVoiceLine };

  // the composer gives this its own line, under the text, while it shows its bar or an error (composer.tsx)
  const active = state === "recording" || state === "finishing";
  useEffect(() => props.current.onVoiceLine?.(active ? "recording" : error ? "error" : null), [active, error]);
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 4000);
    return () => clearTimeout(t);
  }, [error]);

  useEffect(() => {
    if (state !== "recording") return;
    const started = Date.now();
    const timer = setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS) stopRef.current?.();
    }, 250);
    return () => clearInterval(timer);
  }, [state]);

  // the composer went away mid-recording: stop, keep nothing
  useEffect(() => () => cancelRef.current?.(), []);

  async function start() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      // browsers hide the mic on plain http pages (a phone on the wifi); otherwise the browser or app has no mic access
      setError(
        window.isSecureContext
          ? "Voice can't start here. Update the Emplio app, or try Chrome or Safari"
          : "Voice needs a secure (https) page. Open Emplio from its https address",
      );
      return;
    }
    setState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch {
      setState("idle");
      setError("Microphone access was blocked");
      return;
    }
    const note = noteInFocus();
    const live = note ? undefined : props.current.onLive;
    const ctx = new AudioContext({ latencyHint: "interactive" });
    const ws = new WebSocket(`${API_URL.replace(/^http/, "ws")}/dictate/ws`);
    ws.binaryType = "arraybuffer";
    const finals: string[] = [];
    let partial = "";
    let closed = false;
    const show = () => live?.(join([...finals, partial]));

    const end = (keep: boolean) => {
      if (closed) return;
      closed = true;
      stopRef.current = cancelRef.current = null;
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
      if (ws.readyState <= WebSocket.OPEN) ws.close();
      setState("idle");
      setLevels(Array(BARS).fill(0));
      if (!keep) return;
      const text = join(partial ? [...finals, partial] : finals);
      if (text && note?.isConnected) typeInto(note, text);
      else if (text) props.current.onText(text);
      else {
        live?.("");
        setError((e) => e ?? "Didn't catch anything, try again");
      }
    };
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data as string) as { type: string; text?: string; message?: string };
      if (msg.type === "partial") partial = msg.text ?? "";
      else if (msg.type === "final") {
        finals.push(msg.text ?? "");
        partial = "";
      } else if (msg.type === "error") setError(msg.message ?? "Couldn't hear that, try again");
      else if (msg.type === "done") return end(true);
      show();
    };
    ws.onclose = () => end(true);

    try {
      const url = URL.createObjectURL(new Blob([MIC_WORKLET], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, "emplio-mic");
      ctx.createMediaStreamSource(stream).connect(node);
      // a worklet only runs when connected onward; silent so the mic isn't played back
      const sink = ctx.createGain();
      sink.gain.value = 0;
      node.connect(sink).connect(ctx.destination);
      node.port.onmessage = (m: MessageEvent<{ pcm: ArrayBuffer; level: number }>) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(m.data.pcm);
        // the waveform: newest on the right, loudness on a curve so speech fills it and room noise stays low
        setLevels((l) => [...l.slice(1), Math.min(1, Math.sqrt(m.data.level) * 2.2)]);
      };
    } catch {
      end(false);
      setError("The microphone didn't start");
      return;
    }
    // stop: the last words come back, then it's done (or the server's gone: what came is kept)
    stopRef.current = () => {
      stopRef.current = null;
      setState("finishing");
      stream.getTracks().forEach((t) => t.stop());
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "stop" }));
      else end(true);
      setTimeout(() => end(true), 6000);
    };
    cancelRef.current = () => end(false);
    live?.("");
    setSeconds(0);
    setState("recording");
  }

  if (active)
    return (
      <div className="flex h-8 min-w-0 items-center gap-2 rounded-full bg-muted pr-0.5 pl-3 motion-safe:animate-[reveal-left_220ms_ease-out] pointer-coarse:flex-1">
        {/* the waveform, in the box: how loud they are, the last ~3 seconds */}
        <div aria-hidden className="flex h-5 items-center gap-[2px] pointer-coarse:min-w-0 pointer-coarse:flex-1 pointer-coarse:justify-between">
          {levels.map((l, i) => (
            <span
              key={i}
              className={cn("w-[3px] rounded-full bg-foreground/70 transition-[height] duration-100", state === "finishing" && "bg-foreground/30")}
              style={{ height: `${Math.max(12, l * 100)}%` }}
            />
          ))}
        </div>
        <span className="text-xs tabular-nums text-muted-foreground">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>
        <PromptInputButton
          tooltip="Stop"
          aria-label="Stop recording"
          disabled={state === "finishing"}
          onClick={() => stopRef.current?.()}
          className="size-7 rounded-full bg-foreground text-background hover:bg-foreground/85 hover:text-background"
        >
          {state === "finishing" ? <Spinner className="size-3.5" /> : <SquareIcon className="size-3 fill-current" />}
        </PromptInputButton>
      </div>
    );

  return (
    <>
      <PromptInputButton
        tooltip="Speak your message"
        aria-label="Record voice message"
        aria-disabled={state === "starting"}
        onClick={() => state === "idle" && start()}
        className="rounded-full text-muted-foreground"
      >
        {state === "starting" ? <Spinner className="size-4" /> : <MicIcon className="size-4" />}
      </PromptInputButton>
      {error && <span className="pl-1 text-xs text-destructive">{error}</span>}
    </>
  );
}
