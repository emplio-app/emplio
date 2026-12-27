// The card writer on its own: the instructions, the model call and reading its answer. Nothing here touches chats
// or the database, so the evals (backend/evals/next-step-card) run exactly what the app runs. chat.ts decides when a
// card is wanted at all and keeps it.
// Written the Claude Code way, like notes (compact.ts forkNotes): the reply's own request (instructions, tools, the
// chat and the reply just written) with the ask added as one more message, sent to the reply's own model and options.
// So it's read from the reply's cache, and the writer knows all the reply did: its commands, the agents it started,
// what's done and what isn't, not only the chat's words.
import { generateText, type ModelMessage, type SystemModelMessage, type ToolSet } from "ai";
import type { NextStep } from "@emplio/shared";
import { z } from "zod";
import type { Fork } from "./compact";

// the same word @emplio/shared has; kept here so this file stays free of the database
const SILENT = "[SILENT]";

// Change these only with the evals: `bun run eval evals/next-step-card` in backend (.claude/skills/evals).
export const NEXT_STEP_RULES = [
  "STOP WORKING. Answer with TEXT ONLY, no tool calls. Your reply above is finished and the person is reading it; they never see this message or your answer to it.",
  "Now decide whether a small card under your reply would let them move the work forward with one tap, and write it if so. The card is your guess at their next move: what they would most likely say to you now, so it feels like you read their mind. Use everything you know: what they asked for, what you did, what is still running and what is left.",
  `Almost every reply gets a card: people here tap buttons instead of typing. Answer with exactly ${SILENT} and nothing else only in the cases listed further down. Write one when:`,
  "- Your reply asks an open question (\"What can I take off your plate?\"): the buttons are the likeliest answers from what you know of their work and open tasks.",
  "- Your reply lists things (tasks, invoices, leads, messages): the buttons act on the most pressing ones (\"Chase Litware\", \"Log INV-1988\").",
  "- Your reply answers or reports: the buttons are the most useful next moves from it (\"What's overdue?\", \"Draft the reminders\").",
  "- Your reply asks a yes or no, or offers to do something: the card asks it.",
  "- Your reply names choices: the buttons are those choices.",
  "- The work they asked for is done and its next step is plain from what they asked: an invoice or quote they wanted made is ready, so sending it to that customer; a draft they asked to check first, so sending it; notes they wanted for the team, so sharing them. Offer that next step as a yes or no. Only a step that follows from their own request, never new work.",
  "- An agent is on one part of what they asked, and another part they asked for in the same chat hasn't been started and doesn't need that agent's result: offer to start it now, so nothing sits waiting (\"While the quotes come in, shall I proofread the brochure text?\"). Read their messages for every part they asked for and check which your reply or commands started.",
  `Answer ${SILENT} when:`,
  "- Small talk or thanks with nothing to act on.",
  "- Never ask for an OK that an Allow card will ask for: they give it on that card.",
  "- Never ask again what they just answered with a tap, even in other words.",
  "- You or your agents are still working, or you said what you will do next by yourself (\"I'll send you the table once it's done\", \"I'll try again this evening\"). That is your plan, not an offer: don't ask permission for it, or about its progress. Only a part they asked for that nothing has started yet gets a card (above); work that needs the running work's result waits for it. But \"I can …\" or \"if you'd like\" is an offer, and a question that ends your reply is a question, even after \"I'll\": those get their card.",
  "- Your own work failed or you couldn't do it (an error, a site down) and your reply offers nothing: let them say what's next. A problem in their business (an unpaid invoice, a bad review) is not a failure: an offer about it gets its card.",
  '- The answer has to be typed or sent: an amount, a date or time, a name, an address, the wording of something, a link, a file, or which one of things you didn\'t list. Never fill the buttons with guesses ("₹50,000", "Monday morning") and never write a button that only promises an answer ("Send the repo", "Yes, I\'ll send them", "Name the repository"). Don\'t turn the ask into a yes or no either ("Will you share the link?"): a yes doesn\'t bring the link.',
  "- Your reply asks or offers more than one thing and any of them needs typing: the typed answer is what it waits for.",
  'When you do write a card, answer with JSON only, no code fence: {"summary": "...", "question": "...", "buttons": ["...", "..."]}',
  "summary: one plain sentence, under 25 words, on where things now stand. Don't copy your reply's wording. Say what isn't done yet if that matters.",
  "question: the question your reply asks, or the offer or next step as a question, under 15 words, from you to them.",
  'buttons: 2 to 4 answers to that question, 1 to 4 words each, in their voice. For a yes or no: first the one that moves things forward ("Yes, send it"), then one that declines or waits ("Not yet"). For a pick: the choices as your reply named them ("Daily", "Weekly").',
  "Write in the language of the chat, in plain words a business owner uses. No facts or work the chat doesn't point to.",
].join("\n");
const nextStepShape = z.object({
  summary: z.string().trim().min(1).max(300),
  question: z.string().trim().min(1).max(200),
  buttons: z.array(z.string().trim().min(1).max(40)).min(2).max(4),
});

// A button that only promises an answer ("Send the repo", "I'll type it") instead of being one: tapping it tells
// Emplio nothing. A real go-ahead ("Send it", "Send the email") is fine.
const GIVE = "(send|share|give|type|enter|provide|upload|attach|tell|name|add)";
// ponytail: a word list, so it only catches the common shapes; the evals' judge catches the rest
const PROMISE = new RegExp(`^(yes, )?((i'?ll|i will) ${GIVE}\\b|${GIVE} (you|my|the (repo|repository|link|file|logo|name|address|details|number|date|amount))\\b)`, "i");
export const promises = (button: string) => PROMISE.test(button.trim().replace(/’/g, "'"));

// anything but a well-formed card (including SILENT, and a card with a promise button) is no card
export function parseNextStep(text: string): NextStep | null {
  try {
    const card = nextStepShape.parse(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)));
    return card.buttons.some(promises) ? null : card;
  } catch {
    return null;
  }
}

export type Turn = { role: "user" | "assistant"; text: string };

// Keeps what a reply's latest step was really sent: older outputs cut down, earlier messages folded into notes, its own
// steps so far. The card asks on exactly that; asked on the chat as the reply began, it missed the cache and paid
// for the whole of a long chat again.
type Sent = { instructions: string | SystemModelMessage[]; messages: ModelMessage[] };
export function keepingSent<A extends { messages: ModelMessage[] }, R extends object>(sent: Sent, prepareStep: (a: A) => Promise<R>) {
  return async (a: A) => {
    const step = await prepareStep(a);
    const { instructions, messages } = step as Partial<Sent>;
    if (instructions) sent.instructions = instructions;
    sent.messages = messages ?? a.messages;
    return step;
  };
}

// The card for the reply that ends `messages`: the reply's request as it was sent, the reply included. Tools go
// along as definitions only (the cache needs them; nothing runs). Null for a tool call, a cut-off or a failure.
// `said` is the model's own words, for the evals to look at.
// The cache the Claude Code way (its skipCacheWrite): every option as the reply had it, but the one cache mark moves
// from the end of the request (the chat's automatic caching) to the reply's last message, the last point it shares
// with the chat. So the card reads the chat from the cache and saves only up to the reply, which the person's next
// message reads anyway; this ask is never saved, as nothing will start with it again.
export async function writeNextStep(fork: Fork, instructions: string | SystemModelMessage[], messages: ModelMessage[]): Promise<{ card: NextStep | null; said: string }> {
  const { cacheControl, ...openrouter } = ((fork.providerOptions as { openrouter?: Record<string, unknown> }).openrouter ?? {}) as Record<string, unknown>;
  const last = messages.at(-1);
  const marked = cacheControl && last ? [...messages.slice(0, -1), { ...last, providerOptions: { ...last.providerOptions, openrouter: { cacheControl } } } as unknown as ModelMessage] : messages;
  const { text, toolCalls, finishReason } = await generateText({
    model: fork.model,
    instructions,
    messages: [...marked, { role: "user", content: NEXT_STEP_RULES }],
    tools: Object.fromEntries(Object.entries(fork.tools).map(([k, t]) => [k, { ...t, execute: undefined }])) as ToolSet,
    providerOptions: { ...fork.providerOptions, openrouter } as never,
  });
  if (toolCalls.length || finishReason === "length") return { card: null, said: text };
  return { card: parseNextStep(text), said: text };
}

// The reply's own buttons: a last line `[ask: Send it to Sarah now? | Yes, send it | Not yet]` it writes for a web chat
// (BUTTONS_NOTE), taken out of the text before anyone sees it. The question, then 2 to 4 answers; anything else is no card.
export const BUTTONS_NOTE = "People here tap instead of typing, so end almost every reply with a hidden last line `[ask: <question> | <answer> | <answer>]`. They see only its question and buttons, so your reply still says it in words.\n- Write it when your reply asks a question, offers something, names choices, lists things to act on, or reports something with a next move. Also when the work they asked for is done and its next step is plain (made invoice → send it), or when a part they asked for hasn't started and doesn't need a running agent's result. Never offer new work.\n- Leave it out for small talk, while you or your agents are still working on it (\"I'll send it once done\"), after your own failure with nothing to offer, after `emplio ask` or an OK card (Never ask for an OK that an Allow card will ask for; they give it on that card.), and whenever the answer must be typed: an amount, a date or time, a name, an address, wording, a link, a file, or a pick you didn't list. Never guess those as buttons (\"₹50,000\", \"8 pm\", \"Raj\"), never write a promise button (\"Send the repo\"), and never turn it into a yes or no (\"Will you share the link?\").\n- Format: a question under 15 words; 2 to 4 answers of 1 to 4 words, in their voice and language. For a yes or no, put the forward one first, then a decline or wait (\"Yes, send it | Not yet\").";
// on its own line, or at the end of the reply's last line ("…for your OK? [ask: …]")
const ASK_LINE = /[ \t]*\[ask:([^\n]*)\][ \t]*$/gm;
export function parseAskLine(inside: string): NextStep | null {
  const [question, ...buttons] = inside.split("|").map((x) => x.trim());
  if (!question || question.length > 200 || buttons.length < 2 || buttons.length > 4) return null;
  if (buttons.some((b) => !b || b.length > 40 || promises(b))) return null;
  return { summary: question, question, buttons };
}

// Takes the ask line out of the reply's text as it streams; onCard gets the last good one. A line that could still
// become one ("[as") waits for its next words, so it never flashes on screen.
export function askLine<C extends { type: string; id?: string; text?: string }>(onCard: (card: NextStep) => void) {
  const held = new Map<string, string>();
  const take = (text: string) =>
    text.replace(ASK_LINE, (_line, inside: string) => {
      const card = parseAskLine(inside);
      if (card) onCard(card);
      return "";
    });
  return new TransformStream<C, C>({
    transform(chunk, out) {
      if (chunk.type === "text-delta" && chunk.id !== undefined) {
        const all = (held.get(chunk.id) ?? "") + (chunk.text ?? "");
        // held back from where an ask starts on the line being written, or from a start that could become one ("[as")
        const cut = all.lastIndexOf("\n") + 1;
        const line = all.slice(cut);
        const at = line.indexOf("[ask:");
        let keep = at >= 0 ? cut + at : -1;
        for (let k = Math.min(4, line.length); keep < 0 && k > 0; k--) if ("[ask:".startsWith(line.slice(-k))) keep = all.length - k;
        const now = keep >= 0 ? all.slice(0, keep) : all;
        held.set(chunk.id, keep >= 0 ? all.slice(keep) : "");
        // a finished line may still be one (more came after it on the next line)
        const shown = now.includes("[ask:") ? take(now) : now;
        if (shown) out.enqueue({ ...chunk, text: shown });
        return;
      }
      if (chunk.type === "text-end" && chunk.id !== undefined && held.get(chunk.id)) {
        const rest = take(held.get(chunk.id)!);
        held.delete(chunk.id);
        if (rest) out.enqueue({ type: "text-delta", id: chunk.id, text: rest } as C);
      }
      out.enqueue(chunk);
    },
  });
}

// the same question in other words ("Send you the bank check result when it's in?" after "Want me to send the bank
// check result as soon as it's in?"): most of the shorter one's own words are in the other
// ponytail: word overlap, not meaning; a model check if paraphrases with new words slip through
const FILLER = new Set("want shall should would could like me you your the a an to it its it's is in on of for and or as so now when once soon yet".split(" "));
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9₹']+/).filter((w) => w.length > 1 && !FILLER.has(w)));
export const sameAsk = (a: string, b: string) => {
  const [x, y] = [words(a), words(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared >= 2 && shared / Math.min(x.size, y.size) >= 0.6;
};
