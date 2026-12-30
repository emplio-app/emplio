// Speech to text, all of it with ElevenLabs Scribe: live on calls (voice.ts) and while typing by voice (dictate.ts),
// and whole recordings (voice notes from the app or Telegram, files.ts). Measured Dec 2026 against Sarvam on the
// same clips: names come out right more often ("Northwind", not "Mountwind"), Hindi in Devanagari with English words
// left in English; a live stretch's words come back ~0.6 s after it ends (Sarvam ~0.3 s).

import { MODEL_IDS } from "@emplio/shared";

// ponytail: list price as we read it (Scribe, ~$0.40 an hour), by the second; check against the first month's bill
export const LISTEN_USD_PER_SECOND = 0.4 / 3600;

const REALTIME_URL = "wss://api.elevenlabs.io/v1/speech-to-text/realtime";
// Scribe v3 Live: turn prediction and keyterms. English with Hindi and Marathi: left to guess, it picked the language
// per short stretch and wrote Russian for Indian English (seen on real calls, Dec 2026).
// ponytail: fixed languages; the business's own language when one asks for another
const LANGUAGES = ["language_code=en", "secondary_languages=hi", "secondary_languages=mr"];

// turn: on Scribe v3 Live, how sure it is that they've finished their turn (0-1)
export type Heard = { partial: string; turn?: number } | { final: string } | { error: string };

// A live session: 16 kHz 16-bit mono in, words out as they're said (partial) and per stretch (final).
// turn: Scribe commits when it predicts their turn is over, or after 2 s of quiet (calls); vad: on a pause (typing by
// voice). keyterms: names it should spell right
export function liveScribe(strategy: "turn" | "vad", onHeard: (h: Heard) => void, keyterms: string[] = []) {
  const q = new URLSearchParams({ model_id: MODEL_IDS.liveSpeech, audio_format: "pcm_16000" });
  q.set("commit_strategy", strategy === "turn" ? "turn_prediction" : "vad");
  q.set("vad_silence_threshold_secs", strategy === "turn" ? "2" : "0.8");
  for (const t of new Set(keyterms.map((t) => t?.trim().slice(0, 50)).filter(Boolean))) q.append("keyterms", t);
  const ws = new WebSocket(`${REALTIME_URL}?${q}&${LANGUAGES.join("&")}`, { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "" } } as unknown as string[]);
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as { message_type?: string; text?: string; error?: string; message?: string; turn_probability?: number };
    if (m.message_type === "partial_transcript") onHeard({ partial: m.text ?? "", turn: m.turn_probability });
    else if (m.message_type === "committed_transcript") onHeard({ final: (m.text ?? "").trim() });
    else if (m.message_type?.includes("error")) onHeard({ error: `${m.message_type}: ${m.error ?? m.message ?? ""}` });
  });
  const chunk = (pcm: Buffer, commit: boolean) =>
    ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ message_type: "input_audio_chunk", audio_base_64: pcm.toString("base64"), commit, sample_rate: 16000 }));
  const opened = new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("ElevenLabs listening socket failed")), { once: true });
    setTimeout(() => reject(new Error("ElevenLabs listening socket timed out")), 8000);
  });
  return { ws, opened, send: (pcm: Buffer) => chunk(pcm, false), commit: () => chunk(Buffer.alloc(0), true) };
}

// A whole recording (any common format, any length) to text
export async function transcribeFile(bytes: Uint8Array, type: string) {
  const form = new FormData();
  form.append("model_id", MODEL_IDS.recordedSpeech);
  form.append("tag_audio_events", "false");
  form.append("file", new Blob([new Uint8Array(bytes)], { type }), `voice.${type.split("/")[1]}`);
  const res = await fetch("https://api.elevenlabs.io/v1/speech-to-text", { method: "POST", headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "" }, body: form });
  if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return ((await res.json()) as { text?: string }).text?.trim() ?? "";
}
