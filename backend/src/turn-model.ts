// Has the person finished what they're saying, or only paused? Smart Turn v3.2 (pipecat-ai/smart-turn, BSD 2-clause,
// smart_turn_v3.onnx = smart-turn-v3.2-cpu.onnx from huggingface.co/pipecat-ai/smart-turn-v3, 8 MB, int8): a model that
// hears it in the voice itself (the tone falling at the end of a thought, a held "umm"), trained on 23 languages
// including Hindi and Marathi. Dograh and Pipecat run it the same way: a short pause ends a stretch of speech, this
// says whether the turn is over. ~10-60 ms on the server's CPU.
//
// Its input is Whisper's: the last 8 s of their speech as an 80-band log-mel picture, built here as Hugging Face's
// WhisperFeatureExtractor builds it (checked against it: turn-model.test.ts).
import * as ort from "onnxruntime-node";

const RATE = 16000;
const N_FFT = 400;
const HOP = 160;
const BINS = N_FFT / 2 + 1; // 201
const MELS = 80;
const SAMPLES = 8 * RATE;
const FRAMES = SAMPLES / HOP; // 800

let model: Promise<ort.InferenceSession> | null = null;
const session = () =>
  (model ??= ort.InferenceSession.create(new URL("./smart_turn_v3.onnx", import.meta.url).pathname, { intraOpNumThreads: 1, interOpNumThreads: 1 }));

// Slaney mel scale and filters (librosa's, as Whisper uses)
const mel = (hz: number) => (hz < 1000 ? (3 * hz) / 200 : 15 + (Math.log(hz / 1000) * 27) / Math.log(6.4));
const hz = (m: number) => (m < 15 ? (200 * m) / 3 : 1000 * Math.exp(((m - 15) * Math.log(6.4)) / 27));
const filters = (() => {
  const top = mel(RATE / 2);
  const points = Array.from({ length: MELS + 2 }, (_, i) => hz((top * i) / (MELS + 1)));
  const f = new Float64Array(MELS * BINS);
  for (let m = 0; m < MELS; m++) {
    const [lo, mid, hi] = [points[m]!, points[m + 1]!, points[m + 2]!];
    const norm = 2 / (hi - lo);
    for (let b = 0; b < BINS; b++) {
      const freq = (b * RATE) / N_FFT;
      const w = Math.max(0, Math.min((freq - lo) / (mid - lo), (hi - freq) / (hi - mid)));
      f[m * BINS + b] = w * norm;
    }
  }
  return f;
})();
const window = Float64Array.from({ length: N_FFT }, (_, n) => 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N_FFT));
const cos = new Float64Array(BINS * N_FFT);
const sin = new Float64Array(BINS * N_FFT);
for (let k = 0; k < BINS; k++)
  for (let n = 0; n < N_FFT; n++) {
    cos[k * N_FFT + n] = Math.cos((2 * Math.PI * k * n) / N_FFT);
    sin[k * N_FFT + n] = Math.sin((2 * Math.PI * k * n) / N_FFT);
  }

// 16 kHz 16-bit mono (their speech this turn) to the model's input, [80 × 800]
export function features(pcm: Int16Array): Float32Array {
  const n = Math.min(pcm.length, SAMPLES);
  const start = pcm.length - n;
  // the last 8 s, scaled to zero mean and unit spread (over the speech only), then silence after
  let mean = 0;
  for (let i = 0; i < n; i++) mean += pcm[start + i]! / 32768;
  mean /= n || 1;
  let v = 0;
  for (let i = 0; i < n; i++) v += (pcm[start + i]! / 32768 - mean) ** 2;
  const scale = 1 / Math.sqrt(v / (n || 1) + 1e-7);
  const x = new Float64Array(SAMPLES);
  for (let i = 0; i < n; i++) x[i] = (pcm[start + i]! / 32768 - mean) * scale;
  // centred frames: the signal mirrored at each end
  const pad = N_FFT / 2;
  const at = (i: number) => x[i < 0 ? -i : i >= SAMPLES ? 2 * SAMPLES - 2 - i : i]!;
  const out = new Float64Array(MELS * FRAMES);
  const frame = new Float64Array(N_FFT);
  const power = new Float64Array(BINS);
  for (let t = 0; t < FRAMES; t++) {
    const from = t * HOP - pad;
    // ponytail: a plain DFT, only over frames that reach their speech (the rest is silence, power 0); a real FFT if
    // this shows in a profile
    if (from > n) {
      power.fill(0);
    } else {
      for (let i = 0; i < N_FFT; i++) frame[i] = at(from + i) * window[i]!;
      for (let k = 0; k < BINS; k++) {
        let re = 0;
        let im = 0;
        const row = k * N_FFT;
        for (let i = 0; i < N_FFT; i++) {
          re += frame[i]! * cos[row + i]!;
          im -= frame[i]! * sin[row + i]!;
        }
        power[k] = re * re + im * im;
      }
    }
    for (let m = 0; m < MELS; m++) {
      let s = 0;
      const row = m * BINS;
      for (let k = 0; k < BINS; k++) s += filters[row + k]! * power[k]!;
      out[m * FRAMES + t] = Math.log10(Math.max(s, 1e-10));
    }
  }
  let max = -Infinity;
  for (const value of out) if (value > max) max = value;
  const result = new Float32Array(MELS * FRAMES);
  for (let i = 0; i < out.length; i++) result[i] = (Math.max(out[i]!, max - 8) + 4) / 4;
  return result;
}

// how sure it is they've finished (0-1); over 0.5 means done
export async function turnOver(pcm: Int16Array): Promise<number> {
  const s = await session();
  const r = await s.run({ input_features: new ort.Tensor("float32", features(pcm), [1, MELS, FRAMES]) });
  return (r[s.outputNames[0]!]!.data as Float32Array)[0]!;
}
