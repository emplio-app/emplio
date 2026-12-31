// What a person typed in a chat, word for word: a job hears it from them, not only as the chat retold it (Dec 30: "8 steps"
// in a brief lost the checkout they'd asked for), and what they corrected decides what's kept for next time.
import { isHidden } from "@emplio/shared";
import type { UIMessage } from "ai";
import { loadMessages } from "./chat";

const EACH = 1500;
const ALL = 6000;
// ours, on their side of the chat: "[Task] …", "[Card answered] …"
const OURS = /^\[[A-Z][A-Za-z -]{2,30}[\].]/;
const textIn = (m: UIMessage) => m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim();
export const isTheirs = (m: UIMessage) => m.role === "user" && !isHidden(m) && !OURS.test(textIn(m));

// Oldest first; the newest are kept when it's too much. Only the version of the chat shown now: not a message as it was before they changed it
export async function theirWords(chatId: string, o: { before?: Date; after?: Date; most?: number } = {}): Promise<string[]> {
  const out: string[] = [];
  let size = 0;
  for (const m of (await loadMessages(chatId)).filter(isTheirs).reverse()) {
    const at = new Date((m.metadata as { createdAt: string | Date }).createdAt);
    if (o.before && at > o.before) continue;
    if ((o.after && at <= o.after) || out.length >= (o.most ?? 12)) break;
    const files = m.parts.flatMap((p) => (p.type === "file" ? [`[attached: ${p.filename ?? "a file"}]`] : []));
    const said = [textIn(m).slice(0, EACH), ...files].filter(Boolean).join(" ");
    if (!said) continue;
    if ((size += said.length) > ALL) break;
    out.unshift(said);
  }
  return out;
}
export const quoted = (said: string[]) => said.map((s) => `- "${s.replace(/\s+/g, " ")}"`);
