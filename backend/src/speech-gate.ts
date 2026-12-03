// Since Dec 2026 this only decides when they cut in over Emplio's voice (and so when the mic's sound, not silence, goes
// to Scribe while it talks); Scribe itself hears the whole call and says when their turn is over (voice.ts).
// Is the person on the call speaking to Emplio right now? Decided here, not by the speech-to-text service: fed
// everything, its own voice detector (tuned sensitive) turned room noise, a café's chatter and Emplio's own voice
// leaking back into the mic into words ("I", "huh", "so") that became turns, and it ended turns on any pause.
//
// Each 32 ms of mic audio gets two checks:
//   1. is it speech at all: Silero VAD (silero_vad.onnx, v5, MIT, github.com/snakers4/silero-vad), a small neural
//      model that tells a voice from noise, music, clatter; ~1 ms a slice on the server's CPU
//   2. is it them: speech close to the mic is far louder than the room, so it must stand well over the room's level,
//      which is followed all call long (voices across a café are speech, but quiet), and once their own voice is
//      known (from what they've said on this call), not far under it: someone talking nearby is quieter than them
// Their speech starts after ~200 ms of both (a cough or a click is shorter), and harder while Emplio is talking,
// so only a real attempt to cut in counts, not its own voice leaking back. It ends after ~290 ms without.
import * as ort from "onnxruntime-node";

export const RATE = 16000;
const WINDOW = 512; // 32 ms
const CONTEXT = 64; // Silero v5 reads the last 64 samples of the slice before with each one

let model: Promise<ort.InferenceSession> | null = null;
const session = () => (model ??= ort.InferenceSession.create(new URL("./silero_vad.onnx", import.meta.url).pathname, {
    // one thread: a tiny model, where spreading over cores costs more than it saves (and calls share the CPU)
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
  }));

// Silero over a stream of 16 kHz 16-bit mono: the speech probability and loudness of each 32 ms slice
export class SpeechDetector {
  private state: ort.Tensor = new ort.Tensor("float32", new Float32Array(2 * 128), [2, 1, 128]);
  private context = new Float32Array(CONTEXT);
  private rest = new Int16Array(0);
  private sr = new ort.Tensor("int64", BigInt64Array.from([BigInt(RATE)]), []);

  async push(pcm: Int16Array): Promise<{ p: number; rms: number }[]> {
    const s = await session();
    const all = new Int16Array(this.rest.length + pcm.length);
    all.set(this.rest);
    all.set(pcm, this.rest.length);
    const out: { p: number; rms: number }[] = [];
    let i = 0;
    for (; i + WINDOW <= all.length; i += WINDOW) {
      const x = new Float32Array(CONTEXT + WINDOW);
      x.set(this.context);
      let sum = 0;
      for (let j = 0; j < WINDOW; j++) {
        const v = all[i + j]!;
        x[CONTEXT + j] = v / 32768;
        sum += v * v;
      }
      this.context = x.slice(WINDOW);
      const r = await s.run({ input: new ort.Tensor("float32", x, [1, CONTEXT + WINDOW]), state: this.state, sr: this.sr });
      this.state = r.stateN as ort.Tensor;
      out.push({ p: (r.output.data as Float32Array)[0]!, rms: Math.sqrt(sum / WINDOW) });
    }
    this.rest = all.slice(i);
    return out;
  }
}

// counts in 32 ms slices
const START = { need: 6, of: 9, p: 0.5 }; // ~190 ms of the last ~290 ms
const START_OVER_VOICE = { need: 10, of: 12, p: 0.7 }; // Emplio talking: ~320 ms, surer
const END = 9; // ~290 ms without
const MAX = Math.round(30_000 / 32); // one stretch is at most 30 s
const MIN_LEVEL = 300; // ~-40 dBFS
const OVER_ROOM = 2.5; // to start: this far over the room
const STILL_OVER_ROOM = 1.5; // to carry on: quieter syllables and word ends
const ROOM_SLICES = 160; // the room's level is read over the last ~5 s
const ROOM_SHARE = 0.2; // as its quietest fifth: the gaps between words, or a café's steady chatter
const UNDER_THEIR_VOICE = 0.5; // to start: at least half as loud as they usually are (measured: three people talking
// nearby at once came in at ~0.4 of a speaker's level; the speaker's own quieter syllables at ~0.4 too, but most of
// a sentence sits well above, and a start needs most of ~290 ms)
const VOICE_STRETCHES = 5; // their level: the middle of their last few stretches of words

// The decision, from each slice's probability and loudness: "start" and "end" of their speech. Pure (voice.test.ts).
export class SpeechGate {
  talking = false;
  private recent: boolean[] = [];
  private levels: number[] = [];
  private stretch: number[] = [];
  private voices: number[] = [];
  // the stretch that just ended: how loud they were (learn() takes it once its words turn out to be words)
  last = 0;
  private quiet = 0;
  private length = 0;

  // the room's level: the quietest fifth of the last ~5 s. Their own speech has gaps between words, so it barely
  // moves it; a café that never goes quiet sets it, from the call's first moments
  get floor() {
    if (!this.levels.length) return 0;
    const sorted = [...this.levels].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length * ROOM_SHARE)]!;
  }

  // how loud they speak, once they've said something real on this call (0 until then)
  get voice() {
    if (this.voices.length < 2) return 0;
    const sorted = [...this.voices].sort((a, b) => a - b);
    return sorted[sorted.length >> 1]!;
  }

  // the last stretch was them saying something (voice.ts, when its words come back as words)
  learn() {
    if (!this.last) return;
    this.voices.push(this.last);
    if (this.voices.length > VOICE_STRETCHES) this.voices.shift();
    this.last = 0;
  }

  // voiceOn: Emplio is talking (or just stopped): starting takes longer and surer speech
  push(p: number, rms: number, voiceOn = false): "start" | "end" | null {
    this.levels.push(rms);
    if (this.levels.length > ROOM_SLICES) this.levels.shift();
    const floor = this.floor;
    if (!this.talking) {
      const rule = voiceOn ? START_OVER_VOICE : START;
      this.recent.push(p >= rule.p && rms > Math.max(MIN_LEVEL, floor * OVER_ROOM, this.voice * UNDER_THEIR_VOICE));
      if (this.recent.length > rule.of) this.recent.splice(0, this.recent.length - rule.of);
      if (this.recent.filter(Boolean).length < rule.need) return null;
      this.talking = true;
      this.recent = [];
      this.stretch = [];
      this.quiet = 0;
      this.length = 0;
      return "start";
    }
    this.length++;
    // still them: speech-like and over the room (other voices carrying on around them don't keep it open)
    const still = p >= 0.35 && rms > Math.max(MIN_LEVEL, floor * STILL_OVER_ROOM);
    this.quiet = still ? 0 : this.quiet + 1;
    if (p >= 0.5) this.stretch.push(rms);
    if (this.quiet < END && this.length < MAX) return null;
    this.talking = false;
    const sorted = this.stretch.sort((a, b) => a - b);
    this.last = sorted.length >= 8 ? sorted[sorted.length >> 1]! : 0;
    return "end";
  }
}
