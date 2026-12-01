// Voice calls with Emplio (the Call button in a chat). The app streams the mic here; Sarvam turns it into words as
// they speak (saaras streaming), each finished sentence goes into the chat as their message, and Emplio's reply,
// whoever started it, is read aloud as it's written (bulbul streaming) and played in the app. So a call is the
// same chat, the same brain (the business's Quality choice), the same tools and OK cards; only the way in and out
// changes. chat.ts adds the call's rules to the prompt while one is open (callNote).
//
// The app's socket, GET /voice/ws?chat=<id>:
//   in:  binary = mic audio, 16 kHz 16-bit mono; JSON {type: "mute", on} | {type: "typed"} | {type: "drained"} |
//        {type: "interrupt"} (tapped while it talks)
//   out: binary = Emplio's voice, 24 kHz 16-bit mono; JSON, see Out below
import { generateId, type UIMessageChunk } from "ai";
import type { WebSocket as AppSocket } from "@fastify/websocket";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { decide, openCardsIn } from "./approvals";
import { contextOf, type Ctx } from "./auth";
import { authorize, findConversation, generateTitle, startReply, steer } from "./chat";
import { eq } from "drizzle-orm";
import { db } from "./db";
import { conversations } from "./db/schema";
import { cloud } from "./cloud";
import { callStarted, isReplying, tap } from "./live";

const STT_URL = "wss://api.sarvam.ai/speech-to-text-realtime/ws";
const TTS_URL = "wss://api.sarvam.ai/text-to-speech/ws";
// end of a turn: this much quiet (a sentence break is ~300 ms). Their words arrive ~350 ms after it
const SILENCE_MS = 500;
// v4-flash's Hindi-English voice: the same voice reads English, Hindi and a mix of the two
// male, English and Hindi. Measured Dec 2026 against the newer bulbul:v4-flash persona voices: v3 voices jump in
// pitch about a third as much from one sentence to the next (~1 vs ~2.8 semitones), swing less in volume, and start
// sooner (~200 ms vs 300-550 ms). Of the v3 male voices, shubh kept the most even speed from sentence to sentence
// (~6% vs 13-19%). Temperature barely changed anything; kept low anyway
const TTS_MODEL = "bulbul:v3";
const VOICE = "shubh";
// after the first piece, sentences are joined up to about this long: each piece is voiced on its own, so every
// boundary is a chance for the tone to shift
const PIECE = 160;
const BARGE_IN_WORDS = 3;
const OUT_RATE = 24000;
// ponytail: priced like the voice note endpoint (₹30 an hour of audio) and ₹30 per 10,000 characters spoken;
// check Sarvam's bill after the first month of calls
const LISTEN_USD_PER_SECOND = 0.36 / 3600;
const SPEAK_USD_PER_CHAR = 0.36 / 10_000;

export type Out =
  | { type: "ready" }
  | { type: "state"; state: "listening" | "thinking" | "working"; label?: string }
  | { type: "partial"; text: string }
  | { type: "heard"; text: string }
  // the words of the piece whose sound starts now (the app's caption)
  | { type: "caption"; text: string }
  | { type: "stop" }
  | { type: "sound"; name: "start" | "done" | "ask" | "lost" }
  | { type: "turn"; ms: { heard: number; firstWords?: number; firstAudio?: number } }
  | { type: "error"; message: string; fatal?: boolean };

// --- words to speech: pure helpers (voice.test.ts) ---

// What a line of chat text sounds like read aloud: no markdown, links or emoji
export function speakable(s: string) {
  return s
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "the link")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+•]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(\S(?:.*?\S)?)\1/g, "$2")
    .replace(/[|*#>]/g, " ")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

// A reply as it streams in, cut into pieces to speak: whole sentences (the first can stop at a comma, so the voice
// starts sooner), never inside a code block
export class Sentences {
  private buf = "";
  private fence = false;
  private first = true;
  private held = "";
  push(delta: string) {
    this.buf += delta;
    return this.take(false);
  }
  end() {
    const out = this.take(true);
    this.first = true;
    return out;
  }
  // the first piece goes at once (it's what they wait for); the rest in bigger runs
  private add(out: string[], piece: string) {
    if (this.first) {
      out.push(piece);
      this.first = false;
      return;
    }
    this.held += piece;
    if (this.held.length >= PIECE) {
      out.push(this.held);
      this.held = "";
    }
  }
  private take(all: boolean) {
    const out: string[] = [];
    for (;;) {
      if (this.fence) {
        const close = this.buf.indexOf("```");
        if (close < 0) {
          if (all) this.buf = "";
          break;
        }
        this.buf = this.buf.slice(close + 3);
        this.fence = false;
        continue;
      }
      const open = this.buf.indexOf("```");
      const region = open < 0 ? this.buf : this.buf.slice(0, open);
      const end = boundary(region, this.first);
      if (end > 0) {
        this.add(out, region.slice(0, end));
        this.buf = this.buf.slice(end);
        continue;
      }
      if (open >= 0) {
        this.add(out, region);
        this.buf = this.buf.slice(open + 3);
        this.fence = true;
        continue;
      }
      if (all) {
        this.held += this.buf;
        this.buf = "";
        if (this.held.trim()) out.push(this.held);
        this.held = "";
      } else if (region.length > 220) {
        const cut = region.lastIndexOf(" ", 200);
        this.add(out, region.slice(0, cut > 0 ? cut : 200));
        this.buf = this.buf.slice(cut > 0 ? cut : 200);
      }
      break;
    }
    return out.map(speakable).filter((s) => /[\p{L}\p{N}]/u.test(s));
  }
}
// where the first piece in `s` ends (after its punctuation and space), or 0 when it hasn't yet
function boundary(s: string, first: boolean) {
  const sentence = /[.!?।]+["')\]]*\s|\n+/.exec(s);
  let end = sentence && sentence.index > 0 ? sentence.index + sentence[0].length : 0;
  if (first) {
    const comma = /[,;:]\s/g;
    for (let m = comma.exec(s); m && (!end || m.index < end); m = comma.exec(s))
      if (m.index >= 15) {
        end = m.index + m[0].length;
        break;
      }
  }
  return end;
}

// a word or two heard while Emplio's voice is on: not a turn of theirs
export const offTurn = (heard: string, voiceOn: boolean) => voiceOn && words(heard).length < BARGE_IN_WORDS;
const words = (s: string) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
// Emplio's own voice coming back through their mic (speakers, no headphones): most of what was heard is what it just
// said. The browser's echo cancelling catches most of it; this catches the rest.
export function isEcho(heard: string, said: string) {
  const h = words(heard);
  // short answers ("yes, send them") often repeat its words: those are theirs
  if (h.length < 3) return false;
  const s = new Set(words(said));
  return h.filter((w) => s.has(w)).length / h.length >= 0.75;
}

// A short spoken answer to an OK card: allow once, deny, or null when it's something else (then it's a message)
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|send it|send|allow|approve|approved|haan|han|ha|haa|theek hai|thik hai|kar do|bhej do|हाँ|हां|हा|ठीक है|कर दो|भेज दो)(?=[\s,.!]|$)/;
const NO = /^(no|nope|don't|do not|dont|cancel|stop|deny|nahi|nahin|mat|मत|नहीं|नही|ना)(?=[\s,.!]|$)/;
export function yesNo(text: string): "once" | "deny" | null {
  const t = text.toLowerCase().trim();
  if (t.split(/\s+/).length > 6) return null;
  return YES.test(t) ? "once" : NO.test(t) ? "deny" : null;
}

const language = (s: string) => (/[\u0900-\u097F]/.test(s) ? "hi-IN" : "en-IN");

// --- one call ---

class Call {
  private stt: WebSocket | null = null;
  private tts: WebSocket | null = null;
  private ttsLanguage = "";
  private sentences = new Sentences();
  private untap: () => void = () => {};
  private endCall: () => void = () => {};
  private closed = false;
  private muted = false;
  // audio sent that the app hasn't finished playing, and what it said (for telling an echo from them)
  private speaking = false;
  private said: { at: number; text: string }[] = [];
  // the rest of this reply isn't read (they talked over it)
  private hushed = false;
  // the next reply answers them (a sentence they said or typed); one that doesn't is Emplio coming back by itself
  private expecting = false;
  private replying = false;
  private toolSounded = false;
  // pieces sent to be spoken whose audio hasn't all come back yet, and whether this reply has said anything yet
  private pending = 0;
  private quietSince = 0;
  // the next sound from Sarvam starts a new piece: its words go to the app as the caption
  private newPiece = true;
  // what's been sent to be voiced and not finished yet: sent again on a fresh socket if Sarvam stalls or drops
  private unvoiced: string[] = [];
  private stall: ReturnType<typeof setTimeout> | null = null;
  private saidThisReply = false;
  private fillers = 0;
  private lastHeard = "";
  private announced = new Set<string>();
  private heardAt = 0;
  private firstWordsAt = 0;
  private firstAudioAt = 0;
  private listenedBytes = 0;
  private spokenChars = 0;
  private pings: ReturnType<typeof setInterval> | null = null;

  constructor(
    private socket: AppSocket,
    private ctx: Ctx,
    private chatId: string,
    private log: FastifyRequest["log"],
    // a call from a new chat's screen made this chat: it's named after the first thing they say
    private fresh = false,
  ) {}

  private out(m: Out) {
    if (this.socket.readyState === this.socket.OPEN) this.socket.send(JSON.stringify(m));
  }

  async start() {
    this.endCall = callStarted(this.chatId);
    this.untap = tap(this.chatId, (chunk) => this.onChunk(chunk));
    this.socket.on("message", (data: Buffer, binary: boolean) => (binary ? this.listen(data) : this.control(data)));
    this.socket.on("close", () => this.close());
    try {
      await Promise.all([this.openStt(), this.openTts()]);
    } catch (error) {
      this.log.error(error, "voice call: couldn't reach Sarvam");
      this.out({ type: "error", message: "Couldn't connect the call. Try again in a moment.", fatal: true });
      this.socket.close();
      return this.close();
    }
    // they hung up while it connected
    if (this.socket.readyState !== this.socket.OPEN) return this.close();
    // both sockets close after 60 s with nothing sent; the mic streams all the time, the voice doesn't
    this.pings = setInterval(() => this.tts?.readyState === WebSocket.OPEN && this.tts.send(JSON.stringify({ type: "ping" })), 30_000);
    this.out({ type: "ready" });
    this.out({ type: "state", state: isReplying(this.chatId) ? "thinking" : "listening" });
    const first = this.ctx.userName?.split(" ")[0];
    if (!isReplying(this.chatId)) this.speak(first ? `Hi ${first}, what can I do for you?` : "Hi, what can I do for you?");
  }

  private sarvam(url: string) {
    return new WebSocket(url, { headers: { "Api-Subscription-Key": process.env.SARVAM_API_KEY ?? "" } } as unknown as string[]);
  }
  private opened(ws: WebSocket) {
    return new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("Sarvam socket failed")), { once: true });
      setTimeout(() => reject(new Error("Sarvam socket timed out")), 8000);
    });
  }

  private async openStt() {
    const q = new URLSearchParams({ language_code: "auto", model: "saaras:v4", stream_type: "fast", silence_duration_ms: String(SILENCE_MS) });
    const ws = this.sarvam(`${STT_URL}?${q}`);
    this.stt = ws;
    ws.addEventListener("message", (e) => this.onStt(JSON.parse(String(e.data))));
    ws.addEventListener("close", () => {
      if (this.closed || this.stt !== ws) return;
      // dropped mid-call (Sarvam's side, or the network): say so with a sound, and reconnect
      this.out({ type: "sound", name: "lost" });
      setTimeout(() => !this.closed && this.openStt().catch((error) => this.fail(error)), 500);
    });
    await this.opened(ws);
  }

  private async openTts() {
    const ws = this.sarvam(`${TTS_URL}?model=${TTS_MODEL}&send_completion_event=true`);
    this.tts = ws;
    this.ttsLanguage = "";
    ws.binaryType = "arraybuffer";
    ws.addEventListener("message", (e) => {
      if (this.tts !== ws) return;
      const m = JSON.parse(String(e.data)) as { type: string; data?: { audio?: string; message?: string } };
      if (m.type === "audio" && m.data?.audio) {
        this.watch();
        if (this.newPiece && this.unvoiced[0]) this.out({ type: "caption", text: this.unvoiced[0] });
        this.newPiece = false;
        if (!this.firstAudioAt && this.heardAt) {
          this.firstAudioAt = Date.now();
          this.report();
        }
        this.speaking = true;
        if (this.socket.readyState === this.socket.OPEN) this.socket.send(Buffer.from(m.data.audio, "base64"));
      } else if (m.type === "event" || m.type === "error") {
        this.newPiece = true;
        if (m.type === "error") this.log.warn({ error: m.data }, "voice call: Sarvam speech error");
        this.unvoiced.shift();
        this.pending = Math.max(0, this.pending - 1);
        this.watch();
        this.maybeListening();
      }
    });
    ws.addEventListener("close", () => this.tts === ws && (this.tts = null));
    await this.opened(ws);
  }

  private fail(error: unknown) {
    this.log.error(error, "voice call: reconnecting failed");
    this.out({ type: "error", message: "The call dropped. Call again.", fatal: true });
    this.socket.close();
  }

  // --- their side ---

  private listen(pcm: Buffer) {
    if (this.stt?.readyState !== WebSocket.OPEN) return;
    this.listenedBytes += pcm.length;
    // muted: the app sends silence (keeps Sarvam's socket open) and it's sent as silence
    this.stt.send(JSON.stringify({ event: "audio_input", audio: (this.muted ? Buffer.alloc(pcm.length) : pcm).toString("base64") }));
  }

  private control(data: Buffer) {
    let m: { type?: unknown; on?: unknown };
    try {
      m = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (m.type === "mute") this.muted = !!m.on;
    else if (m.type === "typed") this.expecting = true;
    else if (m.type === "interrupt") {
      if (this.speaking || this.pending) this.hush();
      this.maybeListening();
    }
    else if (m.type === "drained") {
      this.speaking = false;
      this.quietSince = Date.now();
      this.maybeListening();
    }
  }

  // their turn: nothing being worked on, said, or still to come back from Sarvam
  private maybeListening() {
    if (!this.replying && !this.speaking && !this.pending) this.out({ type: "state", state: "listening" });
  }

  private recentlySaid() {
    const now = Date.now();
    this.said = this.said.filter((s) => now - s.at < 15_000);
    return this.said.map((s) => s.text).join(" ");
  }

  private onStt(m: { event?: string; text?: string; message?: string; is_fatal?: boolean }) {
    if (m.event === "transcript.partial" && m.text) {
      // talking over Emplio: it stops (three words or more: a cough or an "okay" doesn't, and not its own voice coming back)
      if (this.speaking && words(m.text).length >= BARGE_IN_WORDS && !isEcho(m.text, this.recentlySaid())) this.hush();
      if (!this.speaking) this.out({ type: "partial", text: m.text });
    } else if (m.event === "transcript.final") {
      const text = (m.text ?? "").trim();
      if (!text) return;
      if (this.speaking && isEcho(text, this.recentlySaid())) return;
      // while it talks, a word or two ("yeah yeah", "okay", "I") is them going along, its own voice leaking back into
      // the mic, or noise heard as a word: not a turn. Seen on real calls, each one cut it off and got a reply
      if (offTurn(text, this.voiceOn())) return void this.log.info({ text }, "voice call: ignored a word or two while speaking");
      void this.heard(text);
    } else if (m.event === "error") this.log.warn({ m }, "voice call: Sarvam listening error");
  }

  // its voice is playing, still to come, or just ended (the room's echo, and the mic catching up)
  private voiceOn() {
    return this.speaking || this.pending > 0 || Date.now() - this.quietSince < 1000;
  }

  private hush() {
    this.hushed = true;
    this.speaking = false;
    this.pending = 0;
    this.unvoiced = [];
    this.newPiece = true;
    this.watch();
    this.sentences = new Sentences();
    this.out({ type: "stop" });
    // what was already sent to be spoken would still come: a fresh socket instead
    const old = this.tts;
    this.tts = null;
    old?.close();
    this.openTts().catch((error) => this.log.warn(error, "voice call: reopening speech failed"));
  }

  private async heard(text: string) {
    if (this.speaking) this.hush();
    this.out({ type: "heard", text });
    this.lastHeard = text;
    if (this.fresh) {
      this.fresh = false;
      void generateTitle({ workspaceId: this.ctx.workspaceId, userId: this.ctx.userId, conversationId: this.chatId }, text);
    }
    // an OK card waiting: "yes" / "no" answers it
    const cards = openCardsIn(this.chatId);
    const answer = cards.length ? yesNo(text) : null;
    if (answer) {
      const card = cards[0]!;
      const ok = await decide(card.id, card.workspaceId, card.userId, answer).catch(() => false);
      if (ok) return this.speak(answer === "deny" ? "Okay, I won't." : "Okay, doing it.");
    }
    this.heardAt = Date.now();
    this.firstWordsAt = this.firstAudioAt = 0;
    this.expecting = true;
    // a reply already running wraps up after its current step, and this goes in next (the chat's queue does the same)
    if (isReplying(this.chatId)) steer(this.chatId);
    const error = await startReply(this.ctx, this.chatId, { id: generateId(), role: "user", parts: [{ type: "text", text }, { type: "data-voice", data: {} }] }, this.log).catch((e) => {
      this.log.error(e, "voice call: reply failed to start");
      return "Something went wrong.";
    });
    if (error) {
      this.out({ type: "error", message: error });
      this.speak(error);
    }
  }

  // --- Emplio's side ---

  private onChunk(chunk: UIMessageChunk | null) {
    if (this.closed) return;
    if (!chunk) {
      if (!this.hushed) for (const s of this.sentences.end()) this.speak(s);
      this.replying = false;
      this.maybeListening();
      return;
    }
    if (chunk.type === "start") {
      this.replying = true;
      this.hushed = false;
      this.toolSounded = false;
      this.saidThisReply = false;
      this.sentences = new Sentences();
      // not an answer to them: a report or a job coming back by itself
      if (!this.expecting) this.out({ type: "sound", name: "done" });
      this.expecting = false;
      this.out({ type: "state", state: "thinking" });
    } else if (chunk.type === "text-delta") {
      if (this.hushed) return;
      if (!this.firstWordsAt && this.heardAt) this.firstWordsAt = Date.now();
      for (const s of this.sentences.push(chunk.delta)) this.speak(s);
    } else if (chunk.type === "text-end") {
      if (!this.hushed) for (const s of this.sentences.end()) this.speak(s);
    } else if (chunk.type === "tool-input-start") {
      if (!this.toolSounded) this.out({ type: "sound", name: "start" });
      this.toolSounded = true;
      // work before a word: a line so the call isn't silent (it's asked to say it's on it, and mostly doesn't)
      if (!this.saidThisReply && !this.hushed) this.speak(this.filler());
      this.out({ type: "state", state: "working" });
    } else if (chunk.type === "tool-input-available") {
      const input = (chunk.input ?? {}) as { label?: unknown; description?: unknown };
      const label = typeof input.label === "string" ? input.label : typeof input.description === "string" ? input.description : undefined;
      this.out({ type: "state", state: "working", ...(label && { label: label.slice(0, 120) }) });
    } else if (chunk.type === "tool-output-available") {
      // an OK card asked while the command waits: a sound, and Emplio says what it wants to do
      const cards = ((chunk.output as { approvals?: { id: string; title: string; decision?: unknown }[] } | null)?.approvals ?? []).filter((c) => !c.decision && !this.announced.has(c.id));
      for (const c of cards) {
        this.announced.add(c.id);
        this.out({ type: "sound", name: "ask" });
        this.speak(`I need your okay to ${c.title.replace(/^./, (l) => l.toLowerCase())}. Say yes or no, or tap the card.`);
      }
    }
  }

  private speak(text: string) {
    if (!text) return;
    this.unvoiced.push(text);
    this.pending++;
    this.saidThisReply = true;
    this.said.push({ at: Date.now(), text });
    this.spokenChars += text.length;
    const ws = this.tts;
    // the socket closed while idle: a fresh one, then everything not yet voiced
    if (!ws || ws.readyState !== WebSocket.OPEN) return void this.revoice();
    this.send(ws, text);
    this.watch();
  }

  private send(ws: WebSocket, text: string) {
    const lang = language(text);
    if (lang !== this.ttsLanguage) {
      this.ttsLanguage = lang;
      ws.send(JSON.stringify({ type: "config", data: { language_code: lang, speaker: VOICE, output_audio_codec: "linear16", speech_sample_rate: String(OUT_RATE), min_buffer_size: 30, enable_preprocessing: true, pace: 1, temperature: 0.3 } }));
    }
    ws.send(JSON.stringify({ type: "text", data: { text } }));
    ws.send(JSON.stringify({ type: "flush" }));
  }

  // waiting on Sarvam: no sound for 4 s means it's stuck (seen once: 20 s of nothing), so start again on a new socket
  private watch() {
    if (this.stall) clearTimeout(this.stall);
    this.stall = this.unvoiced.length ? setTimeout(() => void this.revoice(), 4000) : null;
  }

  private reopening = false;
  private async revoice() {
    if (this.reopening || this.closed) return;
    this.reopening = true;
    this.log.warn({ unvoiced: this.unvoiced.length }, "voice call: Sarvam speech stalled or closed, reopening");
    this.tts?.close();
    this.tts = null;
    this.newPiece = true;
    try {
      await this.openTts();
      for (const text of this.unvoiced) this.send(this.tts!, text);
      this.watch();
    } catch (error) {
      this.fail(error);
    } finally {
      this.reopening = false;
    }
  }

  private filler() {
    const hindi = language(this.lastHeard) === "hi-IN";
    const lines = hindi ? ["एक सेकंड।", "अभी देखता हूँ।", "बस एक मिनट।"] : ["One moment.", "On it.", "Let me check."];
    return lines[this.fillers++ % lines.length]!;
  }

  // how long they waited, from the end of what they said: to their words in the chat, Emplio's first words, its voice
  private report() {
    const from = this.heardAt;
    const ms = { heard: 0, firstWords: this.firstWordsAt ? this.firstWordsAt - from : undefined, firstAudio: this.firstAudioAt - from };
    this.log.info({ chatId: this.chatId, ...ms }, "voice call: turn");
    this.out({ type: "turn", ms });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.pings) clearInterval(this.pings);
    // called from a new chat and hung up before saying anything: no empty chat left behind
    if (this.fresh) void db.delete(conversations).where(eq(conversations.id, this.chatId)).catch(() => {});
    if (this.stall) clearTimeout(this.stall);
    this.untap();
    this.endCall();
    try {
      this.stt?.send(JSON.stringify({ event: "end" }));
    } catch {}
    this.stt?.close();
    this.tts?.close();
    const bill = { workspaceId: this.ctx.workspaceId, userId: this.ctx.userId, conversationId: this.chatId };
    const seconds = Math.ceil(this.listenedBytes / 32000);
    if (seconds) cloud.credit.chargeQuietly(bill, "ai", seconds * LISTEN_USD_PER_SECOND, `Voice call, listening ${seconds}s`);
    if (this.spokenChars) cloud.credit.chargeQuietly(bill, "ai", this.spokenChars * SPEAK_USD_PER_CHAR, `Voice call, speaking ${this.spokenChars} characters`);
  }
}

export async function voiceRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { chat?: string } }>("/voice/ws", { websocket: true, preHandler: authorize }, async (socket, req) => {
    const fail = (message: string) => {
      socket.send(JSON.stringify({ type: "error", message, fatal: true } satisfies Out));
      socket.close();
    };
    if (!process.env.SARVAM_API_KEY) return fail("Voice calls need a Sarvam key (SARVAM_API_KEY) on the server.");
    const ctx = await contextOf(req);
    if (typeof ctx === "string") return fail(ctx);
    const id = typeof req.query.chat === "string" && /^[0-9a-f-]{36}$/i.test(req.query.chat) ? req.query.chat : null;
    if (!id) return fail("Not found");
    const paused = await cloud.credit.pausedReason(ctx.workspaceId);
    if (paused) return fail(paused);
    let fresh = false;
    // called from a new chat's screen: the chat starts now, as a typed first message would start it (chat.ts startReply)
    if (!(await findConversation(id, ctx))) {
      const [created] = await db
        .insert(conversations)
        .values({ id, userId: ctx.userId, workspaceId: ctx.workspaceId, title: "Call with Emplio" })
        .onConflictDoNothing()
        .returning();
      if (!created) return fail("Not found");
      fresh = true;
    }
    await new Call(socket, ctx, id, req.log, fresh).start();
  });
}
