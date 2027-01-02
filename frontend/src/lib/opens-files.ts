// A card's button where they promise a file ("Attaching it now", "I'll upload them"): tapping it opens the file picker.
// Sent as words it told Emplio nothing, and the reply was that no file had come. "Yes, attach it" is a go-ahead for
// Emplio, so it's sent as any other.
const FILE = "(files?|photos?|pictures?|sheets?|excel|pdfs?|documents?|registers?|bills?)";
const ATTACHING = new RegExp(`^((attach|upload)ing\\b|(sending|sharing) (it|them|(the |my )?${FILE})\\b|(i'?ll|i will|let me) (attach|upload)\\b|(attach|upload|choose|pick) ((a|an|the|my) )?${FILE}( now)?$|(attach|upload) ((it|them) )?now$)`, "i");
export const opensFiles = (button: string) => ATTACHING.test(button.trim().replace(/’/g, "'"));

// An open question about files ("Which of your clients' files next?", "Send me the purchase register"): it gets an
// Attach button. Said in many ways, so any mention counts: one button too many does no harm, a missing one is a dead end
const WANTS = new RegExp(`\\b(attach|upload|${FILE}|statements?|spreadsheets?|csv)\\b`, "i");
const GOING_OUT = /^(should|shall|can(?!['’])|may|do you want|want|ok|okay|is it)\b|\bsend (this|it|them)\b|\bto (them|him|her|the client|your client)\b/i;
export const wantsFiles = (question: string) => WANTS.test(question) && !GOING_OUT.test(question.trim());
// A reply that ends by asking for files in its own words, with no card: "Now send me your client's purchase register."
export const endsWantingFiles = (reply: string) =>
  (reply.trim().split(/\n+/).at(-1) ?? "").split(/(?<=[.!?])\s+/).some((s) => /^((now|next|then|please|just|to start),? )*(send|share|attach|upload)\b/i.test(s) && wantsFiles(s));

// The chat box's own file picker (composer.tsx). False where there's no box (Home, a Telegram chat)
export function pickFiles() {
  const input = document.querySelector<HTMLInputElement>("input[data-attach]");
  input?.click();
  return !!input;
}
