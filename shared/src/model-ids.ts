// Every AI model Emplio runs: change one here and it changes everywhere in the code.
// Not here: Silero VAD, which is a file (backend/src/silero_vad.onnx), and the docs.
export const MODEL_IDS = {
  // OpenRouter. haiku, sonnet, opus: MODEL_SETS (index.ts) says which Quality runs which
  haiku: "anthropic/claude-haiku-5.5",
  sonnet: "anthropic/claude-sonnet-5.6",
  // not 5.6: it needs what we send kept for 30 days, and our privacy page says AI providers don't keep it
  opus: "anthropic/claude-opus-5.5",
  free: "openrouter/free",
  image: "google/gemini-nano-banana-2.1",
  // chat titles, placing notes, finding clients in text
  naming: "openai/gpt-5.6-luna",
  // long-chat notes when the first model is down
  notesBackup: "deepseek/deepseek-v4-flash",
  // ElevenLabs: the voice on calls, speech to text as they talk, and from a recording
  voice: "eleven_flash_v2_5",
  liveSpeech: "scribe_v3_live",
  recordedSpeech: "scribe_v2",
} as const;
