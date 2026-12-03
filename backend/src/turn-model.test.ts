import { expect, test } from "bun:test";
import { features } from "./turn-model";

// a 3 s sweep with a faint high tone: the same input through Hugging Face's WhisperFeatureExtractor(chunk_length=8)
// gave these values (rows are bands, columns 10 ms frames); speech in the voice-call sense isn't needed to check the maths
const sweep = () => {
  const pcm = new Int16Array(3 * 16000);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / 16000;
    pcm[i] = Math.round((0.3 * Math.sin(2 * Math.PI * (200 + 300 * t) * t) + 0.05 * Math.sin(2 * Math.PI * 3000 * t)) * 32767);
  }
  return pcm;
};

test("the turn model's input matches Whisper's", () => {
  const x = features(sweep());
  const at = (band: number, frame: number) => x[band * 800 + frame]!;
  const want: [number, number, number][] = [[0, 0, 1.3947058], [10, 50, 1.1231729], [40, 150, -0.3248909], [79, 299, -0.1277672], [20, 400, -0.3248909], [60, 799, -0.3248909]];
  for (const [band, frame, value] of want) expect(at(band, frame)).toBeCloseTo(value, 3);
});

