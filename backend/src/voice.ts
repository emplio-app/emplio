// Voice calls with Emplio (the Call button in a chat). The app streams the mic here; ElevenLabs turns it into words as
// they speak (scribe.ts), each finished sentence goes into the chat as their message, and Emplio's reply,
// whoever started it, is read aloud as it's written (ElevenLabs, one streamed request per piece) and played in the app. So a call is the
// same chat, the same brain (the business's Quality choice), the same tools and OK cards; only the way in and out
// changes. chat.ts adds the call's rules to the prompt while one is open (callNote).
//
// The app's socket, GET /voice/ws?chat=<id>:
//   in:  binary = mic audio, 16 kHz 16-bit mono; JSON {type: "mute", on} | {type: "typed"} | {type: "drained"} |
//        {type: "interrupt"} (tapped while it talks)
//   out: binary = Emplio's voice, 24 kHz 16-bit mono; JSON, see Out below
import { MODEL_IDS } from "@emplio/shared";
import { generateId, type UIMessageChunk } from "ai";
import type { WebSocket as AppSocket } from "@fastify/websocket";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { decide, openCardsIn } from "./approvals";
import { contextOf, type Ctx } from "./auth";
import { authorize, findConversation, generateTitle, startReply, steer, stopReply } from "./chat";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { conversations, messages } from "./db/schema";
import { cloud } from "./cloud";
import { callStarted, isReplying, tap } from "./live";
import { SpeechDetector, SpeechGate } from "./speech-gate";
import { type Heard, LISTEN_USD_PER_SECOND, liveScribe } from "./scribe";

// Listening: the whole call's audio goes to ElevenLabs Scribe v3 Live as one stream (scribe.ts), and Scribe says when
// their turn is over: its turn prediction (what they said so far, in context) or 2 s of quiet, whichever first. A
// breath between "check the invoices…" and "for last month" stays one turn. Before (Dec 2026): only the stretches
// speech-gate.ts thought were them were sent, each committed after ~290 ms of quiet, so Scribe heard 1-2 s scraps
// with the gaps cut out and no context (it guessed the language per scrap: Russian; "Emplio" came out "MPO"), and
// every breath ended the turn. Scribe ends a turn by itself only when it's 90% sure, which a finished sentence rarely
// reaches (measured: 0.75-0.88), so most turns waited out its 2 s of quiet. So it's ended here too: Scribe 70% sure
// (SURE), the words not stopped on "and"/"with"/"aur", and QUIET_MS without speech (~0.7 s after the last word with
// the gate's own ~290 ms): ~0.9 s from the end of a question to its words going in, measured. Not that sure ("Okay."
// sits at ~0.6): Scribe's 2 s of quiet. Stopped on a joining word: HOLD_MS more after that.
const HOLD_MS = 1000;
const SURE = 0.7;
const QUIET_MS = 400;
// they carry on within this long of what they said being sent (and before it starts any work): it's one message, not
// two. The reply to the first half stops, and the two halves go in again together (as RealtimeVoiceChat and Bolna do)
const MERGE_MS = 3000;
const SHORT_HOLD_MS = 800;
// their speech from just before the gate was sure it started (its first syllable)
const PREROLL_FRAMES = 4;
const HOLD_MAX_MS = 6000;
// ElevenLabs Flash v2.5: one voice reads English, Hindi and a mix; first sound ~200-500 ms after the request (measured
// Dec 2026). Chris: a relaxed, upbeat male voice (premade, so every account has it). Swap the id for another voice
const TTS_URL = "https://api.elevenlabs.io/v1/text-to-speech";
const TTS_MODEL = MODEL_IDS.voice;
const VOICE = "iP95p4xoKVk53GoZ742B";
const VOICE_SETTINGS = { stability: 0.5, similarity_boost: 0.75, speed: 1.05 };
// a piece whose sound hasn't finished by then is given up on (the next one still plays)
const PIECE_TIMEOUT_MS = 20_000;
// after the first piece, sentences are joined up to about this long: each piece is voiced on its own, so every
// boundary is a chance for the tone to shift (previous_text carries the tone over)
const PIECE = 160;
const BARGE_IN_WORDS = 3;
const OUT_RATE = 24000;
// speaking: what ElevenLabs says each piece used (its character-cost header, in credits: measured ~0.11 a character
// on Flash v2.5, Dec 2026), at the price of a credit on our plan (Creator $22 for 100k = $0.22 per 1,000; set
// ELEVENLABS_USD_PER_1K_CREDITS when the plan changes)
const SPEAK_USD_PER_CREDIT = Number(process.env.ELEVENLABS_USD_PER_1K_CREDITS || 0.22) / 1000;
// a piece whose reply had no header: charged as if a credit a character (Flash's list rate is 0.5; erring high)
const CREDITS_PER_CHAR_FALLBACK = 1;

export type Out =
  | { type: "ready" }
  | { type: "state"; state: "listening" | "thinking" | "working"; label?: string }
  | { type: "partial"; text: string }
  | { type: "heard"; text: string }
  // they started talking: hold its voice where it is; then resume from there, or stop (they said something)
  | { type: "pause" }
  | { type: "resume" }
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
    // what nobody says out loud: ids and hashes (a049086f-0269-…, e900e868) go; a file's name is "the file"; a slug
    // (check-new-sign-ups) is read as its words. Emplio is asked to put these in a block that isn't read (chat.ts
    // callNote); this is for the ones that slip into a sentence
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, "")
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,}\b/gi, "")
    .replace(/\b[\w-]+\.(?:md|pdf|docx?|xlsx?|csv|json|txt|pem|png|jpe?g|webp|py|ts|js|html|zip)\b/gi, "the file")
    .replace(/\b[a-z0-9]+(?:[-_][a-z0-9]+){2,}\b/g, (m) => (/[a-z]/.test(m) ? m.replace(/[-_]/g, " ") : m))
    .replace(/\(\s*\)/g, "")
    .replace(/\s+(?=[,.;:!?])/g, "")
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
        // at a space: cutting inside a word (a long link) would read its tail as words
        let cut = region.lastIndexOf(" ", 200);
        if (cut <= 0) cut = region.indexOf(" ", 200);
        if (cut <= 0) break;
        this.add(out, region.slice(0, cut));
        this.buf = this.buf.slice(cut);
        continue;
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

// A short spoken answer to an OK card: allow once, deny, or null when it's something else (then it's a message).
// Only "deny" is acted on: a spoken yes never allows a risky action (#433), it takes a tap on the card (spokenAnswer).
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|send it|send|allow|approve|approved|haan|han|ha|haa|theek hai|thik hai|kar do|bhej do|हाँ|हां|हा|ठीक है|कर दो|भेज दो)(?=[\s,.!]|$)/;
const NO = /^(no|nope|don't|do not|dont|cancel|stop|deny|nahi|nahin|mat|मत|नहीं|नही|ना)(?=[\s,.!]|$)/;
export function yesNo(text: string): "once" | "deny" | null {
  const t = text.toLowerCase().trim();
  if (t.split(/\s+/).length > 6) return null;
  return YES.test(t) ? "once" : NO.test(t) ? "deny" : null;
}
// What a call does with a short answer while an OK card waits: a no denies it, a yes is told to tap Allow (the card
// stays up, so it isn't skipped as a message would), anything else goes in as a message.
export function spokenAnswer(text: string): "tap" | "deny" | null {
  const answer = yesNo(text);
  return answer === "once" ? "tap" : answer;
}

// Did they finish their thought, or pause in the middle of it? From the words alone: a sentence ending on a joining
// word, a filler or a comma is mid-thought.
// ponytail: words only; an audio turn model (Pipecat Smart Turn, on the voice's rise and fall) if words aren't enough
const HANGING = new Set(("and but or so because like the a an to of for with in on at from about my your our their this that " +
  "which who if then um uh uhh hmm er also plus maybe actually basically " +
  "aur ya ki ke ka ko se mein par toh matlab yaani jaise ki lekin phir bhi " +
  "और या कि के का को से में पर तो मतलब यानी जैसे लेकिन फिर भी").split(" "));
export function endsTurn(text: string) {
  const t = text.trim();
  if (!t || /[,;:\-–—]$|\.\.\.$|…$/.test(t)) return false;
  const last = t.toLowerCase().replace(/[.!?।]+$/, "").split(/\s+/).at(-1) ?? "";
  if (/[?!।]$/.test(t)) return true;
  return !HANGING.has(last);
}

// A turn that's only a sound, not words: a lone "I", "huh", "hmm" is what noise, a cough or Emplio's own voice
// coming back gets written down as. Seen on real calls; each one got a reply. Real one-word answers (yes, no, okay,
// a name) aren't in the list.
const NOISE_WORDS = new Set("i huh hmm hm hmmm uh uhh um umm ah ahh oh eh mm mmm mhm the a an and so it ha haa".split(" "));
export function noiseOnly(text: string) {
  const w = text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").split(/\s+/).filter(Boolean);
  return w.length <= 2 && w.every((x) => NOISE_WORDS.has(x));
}

const language = (s: string) => (/[\u0900-\u097F]/.test(s) ? "hi-IN" : "en-IN");

// --- one call ---

class Call {
  private stt: ReturnType<typeof liveScribe> | null = null;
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
  // its voice paused in the app because they started talking: picked up where it left off if what they said turns
  // out to be nothing (a cough, "mm", its own echo), stopped for good if it was words for it
  private held = false;
  // the next reply answers them (a sentence they said or typed); one that doesn't is Emplio coming back by itself
  private expecting = false;
  private replying = false;
  private toolSounded = false;
  // pieces sent to be spoken whose audio hasn't all come back yet, and whether this reply has said anything yet
  private pending = 0;
  private quietSince = 0;
  // what's been sent to be voiced and not finished playing yet, in order (unvoiced[0] is the piece being heard)
  private unvoiced: string[] = [];
  // pieces play one after another: each request starts at once, its sound waits for the one before
  private voicing: Promise<void> = Promise.resolve();
  private requests = new Set<AbortController>();
  // bumped when they talk over it: sound from before is dropped
  private generation = 0;
  private lastVoiced = "";
  private saidThisReply = false;
  private fillers = 0;
  private lastHeard = "";
  private announced = new Set<string>();
  // what they've said this turn so far, and the wait for more when it stopped mid-thought
  private turn = "";
  private turnWait: ReturnType<typeof setTimeout> | null = null;
  private turnSince = 0;
  // this turn started while its voice was playing: a word or two is them going along, not a turn (offTurn)
  private overVoice = false;
  // when they last started speaking, and what they last said (to join on if they carry on: MERGE_MS)
  private spokeAt = 0;
  private lastAsk: { id: string; text: string; at: number; worked: boolean; sent: Promise<unknown> } | null = null;
  // they started again soon after (continuing): its reply to what they'd said was stopped as they did, to be asked
  // again with what they add (or as it was, if that comes to nothing)
  private joining: Call["lastAsk"] = null;
  // is it them speaking over its voice (speech-gate.ts), and the last few frames for the start of it
  private detector = new SpeechDetector();
  private gate = new SpeechGate();
  private preroll: Buffer[] = [];
  // words Scribe has heard and not committed yet: more of this turn is on its way
  private partial = "";
  // how sure Scribe is that the turn is over, when the gate last heard them stop, and a commit asked for this turn
  private turnSure = 0;
  private stoppedAt = 0;
  private partialSince = 0;
  private committing = false;
  private hearing: Promise<void> = Promise.resolve();
  private heardAt = 0;
  private firstWordsAt = 0;
  private firstAudioAt = 0;
  private listenedBytes = 0;
  private spokenChars = 0;
  private spokenCredits = 0;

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
      await this.openStt();
    } catch (error) {
      this.log.error(error, "voice call: couldn't reach speech to text");
      this.out({ type: "error", message: "Couldn't connect the call. Try again in a moment.", fatal: true });
      this.socket.close();
      return this.close();
    }
    // they hung up while it connected
    if (this.socket.readyState !== this.socket.OPEN) return this.close();
    this.out({ type: "ready" });
    this.out({ type: "state", state: isReplying(this.chatId) ? "thinking" : "listening" });
    const first = this.ctx.userName?.split(" ")[0];
    if (!isReplying(this.chatId)) this.speak(first ? `Hi ${first}, what can I do for you?` : "Hi, what can I do for you?");
  }

  private async openStt() {
    // names it should spell right: the product, the business, them
    const terms = ["Emplio", "emplio.app", this.ctx.workspaceName, this.ctx.userName];
    const stt = liveScribe("turn", (h) => this.stt === stt && this.onStt(h), terms);
    this.stt = stt;
    stt.ws.addEventListener("close", (e) => {
      if (this.closed || this.stt !== stt) return;
      this.log.warn({ code: e.code, reason: e.reason }, "voice call: listening socket closed, reconnecting");
      // dropped mid-call (their side, or the network): say so with a sound, and reconnect
      this.out({ type: "sound", name: "lost" });
      this.partial = "";
      this.committing = false;
      setTimeout(() => !this.closed && this.openStt().catch((error) => this.fail(error)), 500);
    });
    await stt.opened;
  }

  private fail(error: unknown) {
    this.log.error(error, "voice call: reconnecting failed");
    this.out({ type: "error", message: "The call dropped. Call again.", fatal: true });
    this.socket.close();
  }

  // --- their side ---

  // each mic frame (100 ms), in order: is it them speaking? Only their speech is sent to be heard
  private listen(pcm: Buffer) {
    // muted: the app sends silence; it's heard as silence
    const frame = this.muted ? Buffer.alloc(pcm.length) : Buffer.from(pcm);
    this.hearing = this.hearing.then(() => this.hear(frame)).catch((error) => this.log.warn({ error: String(error) }, "voice call: speech check failed"));
  }

  private async hear(frame: Buffer) {
    if (this.closed) return;
    const slices = await this.detector.push(new Int16Array(frame.buffer, frame.byteOffset, frame.length >> 1));
    // its voice paused for them isn't playing: their next words start as easily as any
    const playing = (this.speaking || this.pending > 0) && !this.held;
    let started = false;
    for (const s of slices) {
      const e = this.gate.push(s.p, s.rms, playing);
      if (e === "start") started = true;
      else if (e === "end") this.stoppedAt = Date.now();
    }
    const stt = this.stt?.ws.readyState === WebSocket.OPEN ? this.stt : null;
    const send = (b: Buffer) => {
      this.listenedBytes += b.length;
      stt?.send(b);
    };
    if (started) {
      this.spokeAt = Date.now();
      if (!this.turn && !this.partial) this.overVoice = playing;
      // more of what they just said: the reply to it stops now, before it gets to work on half the request
      if (!this.joining && this.continuing()) {
        this.joining = this.lastAsk;
        if (this.speaking || this.pending || this.replying) this.hush();
        stopReply(this.chatId);
      }
      // they're talking: its voice waits (playing or about to), so it never talks over them
      if (!this.held && (this.voiceOn() || this.replying)) {
        this.held = true;
        this.out({ type: "pause" });
      }
      // they're talking: a held turn waits for these words too
      if (this.turnWait) this.waitForMore(HOLD_MS);
    }
    // Scribe hears the whole call as one stream (its silences too: that's how it knows a turn is over). While its own
    // voice is on and they aren't cutting in, it gets silence in place of the mic, so its echo isn't heard as them
    if (this.held || !this.voiceOn() || this.gate.talking) {
      for (const b of this.preroll) send(b);
      this.preroll = [];
      send(frame);
      this.maybeCommit();
    } else {
      send(Buffer.alloc(frame.length));
      this.preroll.push(frame);
      if (this.preroll.length > PREROLL_FRAMES) this.preroll.shift();
    }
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

  // their turn: nothing being worked on, said, or still to come back as words
  private maybeListening() {
    if (!this.replying && !this.speaking && !this.pending) this.out({ type: "state", state: "listening" });
  }

  private recentlySaid() {
    const now = Date.now();
    this.said = this.said.filter((s) => now - s.at < 15_000);
    return this.said.map((s) => s.text).join(" ");
  }

  private onStt(h: Heard) {
    if ("partial" in h) {
      if (h.partial && !this.partial) this.partialSince = Date.now();
      this.partial = h.partial;
      this.turnSure = h.turn ?? 0;
      this.maybeCommit();
      if (!h.partial) return;
      // talking over Emplio: it stops (three words or more: a cough or an "okay" doesn't, and not its own voice coming back)
      if ((this.speaking || this.held) && this.gate.talking && words(h.partial).length >= BARGE_IN_WORDS && !isEcho(h.partial, this.recentlySaid())) this.hush();
      if (!this.speaking) this.out({ type: "partial", text: this.turn ? `${this.turn} ${h.partial}` : h.partial });
    } else if ("final" in h) {
      // Scribe says their turn is over (or was asked to: maybeCommit)
      this.partial = "";
      this.turnSure = 0;
      this.committing = false;
      const text = h.final;
      if (!text) {
        if (!this.turnWait) this.endTurn();
        return this.resume();
      }
      if (this.speaking && isEcho(text, this.recentlySaid())) return this.resume();
      // real words: how loud they said them is how loud they speak
      if (!noiseOnly(text)) this.gate.learn();
      if (!this.turn) this.turnSince = Date.now();
      this.turn = this.turn ? `${this.turn} ${text}` : text;
      // a word or two over its voice may be the start of more ("Actually wait, …"): a short wait to see
      // a word or two over its voice, or stopped on "and", "with", "aur…": a little longer for more
      const short = !this.continuing() && offTurn(this.turn, this.overVoice);
      if (short || !endsTurn(this.turn)) return this.waitForMore(short ? SHORT_HOLD_MS : HOLD_MS);
      this.endTurn();
    } else if ("error" in h) this.log.warn({ error: h.error }, "voice call: listening error");
  }

  // they've stopped, and Scribe is fairly sure that's the end of it: its words now, not after 2 s of quiet
  private maybeCommit() {
    if (this.committing || this.gate.talking || !this.partial || this.turnSure < SURE || !endsTurn(this.partial)) return;
    // the gate heard these words stop (its start comes ~0.5-1 s before their first words come back): a quiet voice
    // it never picked up is left to Scribe's 2 s
    if (this.stoppedAt < this.partialSince - 1500 || Date.now() - this.stoppedAt < QUIET_MS) return;
    this.committing = true;
    this.log.info({ text: this.partial, sure: this.turnSure }, "voice call: they're done, not waiting out the quiet");
    this.stt?.commit();
  }

  // still talking when the wait is up, or their words still on the way: wait on, up to HOLD_MAX_MS in all
  private waitForMore(ms: number) {
    if (this.turnWait) clearTimeout(this.turnWait);
    this.turnWait = setTimeout(() => {
      const more = (this.gate.talking || !!this.partial) && Date.now() - this.turnSince < HOLD_MAX_MS;
      if (more) this.waitForMore(200);
      else this.endTurn();
    }, ms);
  }

  private endTurn() {
    if (this.turnWait) clearTimeout(this.turnWait);
    this.turnWait = null;
    const text = this.turn;
    this.turn = "";
    if (!text) return void (this.rejoin(), this.resume());
    // while it talks, a word or two ("yeah yeah", "okay", "I") is them going along, its own voice leaking back into
    // the mic, or noise heard as a word: not a turn, it carries on. Seen on real calls, each one cut it off
    const overVoice = this.overVoice;
    this.overVoice = false;
    // an OK card's "yes" counts however short
    const answers = openCardsIn(this.chatId).length > 0 && !!yesNo(text);
    if (!this.continuing() && !answers && offTurn(text, overVoice)) return void (this.log.info({ text }, "voice call: ignored a word or two while speaking"), this.resume());
    if (noiseOnly(text)) return void (this.log.info({ text }, "voice call: ignored a sound that isn't words"), this.rejoin(), this.resume());
    void this.heard(text);
  }

  // what stopped the reply (joining) came to nothing: what they'd said is answered as it was
  private rejoin() {
    const ask = this.joining;
    if (!ask) return;
    this.joining = null;
    this.heardAt = Date.now();
    this.firstWordsAt = this.firstAudioAt = 0;
    this.expecting = true;
    void ask.sent.then(() => startReply(this.ctx, this.chatId, { id: ask.id, role: "user", parts: [{ type: "text", text: ask.text }, { type: "data-voice", data: {} }] }, this.log)).catch((e) => this.log.error(e, "voice call: reply failed to start"));
  }

  // they started again soon after what they said went in, and nothing has been done or said about it yet: it's
  // more of the same message (its voice not on yet, so it isn't an echo either)
  private continuing() {
    const last = this.lastAsk;
    return !!last && !last.worked && !this.firstAudioAt && this.spokeAt - last.at < MERGE_MS;
  }

  // its voice is playing, still to come, or just ended (the room's echo, and the mic catching up)
  private voiceOn() {
    return this.speaking || this.pending > 0 || Date.now() - this.quietSince < 1000;
  }

  // what paused its voice came to nothing: it carries on from where it stopped
  private resume() {
    if (!this.held || this.gate.talking || this.partial || this.turn) return;
    this.held = false;
    this.out({ type: "resume" });
  }

  private hush() {
    this.held = false;
    this.hushed = true;
    this.speaking = false;
    this.pending = 0;
    this.unvoiced = [];
    this.stopVoicing();
    this.sentences = new Sentences();
    this.out({ type: "stop" });
  }

  private async heard(text: string) {
    // they said something new: what it was saying or about to say answers what came before, so it's dropped (the
    // reply under way wraps up, and the next one sees both)
    // more of what they just said (MERGE_MS): see below
    const prev = this.lastAsk;
    const merge = this.joining ?? (this.continuing() && prev ? prev : null);
    this.joining = null;
    const full = merge ? `${merge.text} ${text}` : text;
    if (this.speaking || this.held || this.pending || this.replying) this.hush();
    this.out({ type: "heard", text: full });
    this.lastHeard = text;
    if (this.fresh) {
      this.fresh = false;
      void generateTitle({ workspaceId: this.ctx.workspaceId, userId: this.ctx.userId, conversationId: this.chatId }, text);
    }
    // an OK card waiting: "no" denies it; "yes" doesn't allow it, only a tap on the card does (#433)
    const cards = openCardsIn(this.chatId);
    const answer = cards.length ? spokenAnswer(text) : null;
    if (answer === "tap") return this.speak("Tap Allow on the card to go ahead.");
    if (answer === "deny") {
      const card = cards[0]!;
      const ok = await decide(card.id, card.workspaceId, card.userId, "deny").catch(() => false);
      if (ok) return this.speak("Okay, I won't.");
    }
    // more of what they just said: its reply stops, and the message is the two halves together, answered again from
    // there (the reply to the first half is dropped: chat.ts runReply drops what came after it)
    const id = merge?.id ?? generateId();
    const parts = [{ type: "text" as const, text: full }, { type: "data-voice" as const, data: {} }];
    if (merge) {
      await merge.sent;
      stopReply(this.chatId);
      await db.update(messages).set({ parts }).where(and(eq(messages.id, id), eq(messages.conversationId, this.chatId)));
      this.log.info({ text: full }, "voice call: they carried on, joined to what they'd just said");
    }
    // a reply already running wraps up after its current step, and this goes in next (the chat's queue does the same)
    else if (isReplying(this.chatId)) steer(this.chatId);
    this.heardAt = Date.now();
    this.firstWordsAt = this.firstAudioAt = 0;
    this.expecting = true;
    const sent = startReply(this.ctx, this.chatId, { id, role: "user", parts }, this.log).catch((e) => {
      this.log.error(e, "voice call: reply failed to start");
      return "Something went wrong.";
    });
    this.lastAsk = { id, text: full, at: this.heardAt, worked: false, sent };
    const error = await sent;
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
      // it's started on what they asked: carrying on is a new message from here
      if (this.lastAsk) this.lastAsk.worked = true;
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
        this.speak(`I need your okay to ${c.title.replace(/^./, (l) => l.toLowerCase())}. Tap Allow on the card, or say no.`);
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
    this.voice(text);
  }

  // one piece: its request starts now; its sound goes to the app once the piece before has all gone
  private voice(text: string) {
    const generation = this.generation;
    const abort = new AbortController();
    this.requests.add(abort);
    const previous = this.lastVoiced;
    this.lastVoiced = text;
    const lang = language(text) === "hi-IN" ? "hi" : "en";
    const response = fetch(`${TTS_URL}/${VOICE}/stream?output_format=pcm_${OUT_RATE}&optimize_streaming_latency=2`, {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "", "Content-Type": "application/json" },
      body: JSON.stringify({ text, model_id: TTS_MODEL, language_code: lang, voice_settings: VOICE_SETTINGS, ...(previous && { previous_text: previous }) }),
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(PIECE_TIMEOUT_MS)]),
    });
    response.catch(() => {});
    const before = this.voicing;
    this.voicing = (async () => {
      await before;
      if (generation !== this.generation) return;
      try {
        const res = await response;
        if (!res.ok || !res.body) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const credits = Number(res.headers.get("character-cost"));
        this.spokenCredits += Number.isFinite(credits) && res.headers.has("character-cost") ? credits : text.length * CREDITS_PER_CHAR_FALLBACK;
        let first = true;
        // 16-bit samples: an odd byte waits for the next chunk
        let odd: Buffer | null = null;
        for await (const chunk of res.body) {
          if (generation !== this.generation) return;
          let pcm: Buffer = odd ? Buffer.concat([odd, Buffer.from(chunk)]) : Buffer.from(chunk);
          odd = pcm.length % 2 ? pcm.subarray(pcm.length - 1) : null;
          if (odd) pcm = pcm.subarray(0, pcm.length - 1);
          if (!pcm.length) continue;
          if (first) {
            first = false;
            this.out({ type: "caption", text });
            if (!this.firstAudioAt && this.heardAt) {
              this.firstAudioAt = Date.now();
              this.report();
            }
          }
          this.speaking = true;
          if (this.socket.readyState === this.socket.OPEN) this.socket.send(pcm);
        }
      } catch (error) {
        if (generation === this.generation && !this.closed) this.log.warn({ error: String(error) }, "voice call: a piece wasn't voiced");
      } finally {
        this.requests.delete(abort);
      }
      if (generation !== this.generation) return;
      this.unvoiced.shift();
      this.pending = Math.max(0, this.pending - 1);
      this.maybeListening();
    })();
  }

  private stopVoicing() {
    this.generation++;
    for (const r of this.requests) r.abort();
    this.requests.clear();
    this.voicing = Promise.resolve();
    this.lastVoiced = "";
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
    // called from a new chat and hung up before saying anything: no empty chat left behind
    if (this.fresh) void db.delete(conversations).where(eq(conversations.id, this.chatId)).catch(() => {});
    if (this.turnWait) clearTimeout(this.turnWait);
    this.untap();
    this.endCall();
    try {
      this.stt?.ws.close();
    } catch {}
    this.stopVoicing();
    const bill = { workspaceId: this.ctx.workspaceId, userId: this.ctx.userId, conversationId: this.chatId };
    const seconds = Math.ceil(this.listenedBytes / 32000);
    if (seconds) cloud.credit.chargeQuietly(bill, "ai", seconds * LISTEN_USD_PER_SECOND, `Voice call, listening ${seconds}s`);
    if (this.spokenCredits) cloud.credit.chargeQuietly(bill, "ai", this.spokenCredits * SPEAK_USD_PER_CREDIT, `Voice call, speaking ${this.spokenChars} characters`);
  }
}

// Typing by voice (the mic in the message box, voice-input.tsx), GET /dictate/ws: mic audio in (16 kHz 16-bit mono),
// out {type: "partial", text} as they speak, {type: "final", text} per stretch (on a pause), and {type: "done"} once
// {type: "stop"} has had its last words back; {type: "error", message}. Charged by the second of audio.
function dictate(socket: AppSocket, ctx: Ctx, log: FastifyRequest["log"]) {
  const out = (m: object) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(m));
  let bytes = 0;
  let stopping = false;
  let ended = false;
  let last: ReturnType<typeof setTimeout> | undefined;
  const early: Buffer[] = [];
  const finish = () => {
    if (ended) return;
    ended = true;
    clearTimeout(last);
    out({ type: "done" });
    stt.ws.close();
    socket.close();
    const seconds = Math.ceil(bytes / 32000);
    if (seconds) cloud.credit.chargeQuietly({ workspaceId: ctx.workspaceId, userId: ctx.userId }, "ai", seconds * LISTEN_USD_PER_SECOND, `Voice to text, ${seconds}s`);
  };
  // stopped: the last stretch's words, then done (a beat after, in case a pause's words were still on the way too)
  const settle = (ms: number) => {
    clearTimeout(last);
    last = setTimeout(finish, ms);
  };
  const stt = liveScribe("vad", (h) => {
    if ("partial" in h) out({ type: "partial", text: h.partial });
    else if ("final" in h) {
      if (h.final) out({ type: "final", text: h.final });
      if (stopping) settle(250);
    } else {
      log.warn({ error: h.error }, "dictate: listening error");
      out({ type: "error", message: "Couldn't hear that, try again" });
    }
  }, ["Emplio", "emplio.app", ctx.workspaceName, ctx.userName]);
  socket.on("message", (data: Buffer, binary: boolean) => {
    if (binary) {
      if (stopping) return;
      bytes += data.length;
      if (stt.ws.readyState === WebSocket.OPEN) stt.send(data);
      else early.push(Buffer.from(data));
    } else if (!stopping && JSON.parse(data.toString()).type === "stop") {
      stopping = true;
      stt.commit();
      settle(4000);
    }
  });
  socket.on("close", finish);
  stt.opened.then(
    () => {
      for (const b of early.splice(0)) stt.send(b);
      if (stopping) stt.commit();
    },
    (error) => {
      log.error(error, "dictate: couldn't reach speech to text");
      out({ type: "error", message: "Voice can't start right now, try again" });
      finish();
    },
  );
}

export async function voiceRoutes(app: FastifyInstance) {
  app.get("/dictate/ws", { websocket: true, preHandler: authorize }, async (socket, req) => {
    const fail = (message: string) => {
      socket.send(JSON.stringify({ type: "error", message }));
      socket.close();
    };
    if (!process.env.ELEVENLABS_API_KEY) return fail("Voice needs an ElevenLabs key (ELEVENLABS_API_KEY) on the server.");
    const ctx = await contextOf(req);
    if (typeof ctx === "string") return fail(ctx);
    const paused = await cloud.credit.pausedReason(ctx.workspaceId);
    if (paused) return fail(paused);
    dictate(socket, ctx, req.log);
  });

  app.get<{ Querystring: { chat?: string } }>("/voice/ws", { websocket: true, preHandler: authorize }, async (socket, req) => {
    const fail = (message: string) => {
      socket.send(JSON.stringify({ type: "error", message, fatal: true } satisfies Out));
      socket.close();
    };
    if (!process.env.ELEVENLABS_API_KEY) return fail("Voice calls need an ElevenLabs key (ELEVENLABS_API_KEY) on the server.");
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
