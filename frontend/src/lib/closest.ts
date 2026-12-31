import { distance } from "./email-typo";

const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}\p{M}]+/u).filter(Boolean);

// a word or two letters out ("clinet"), the first one right
function near(w: string, word: string) {
  const edits = w.length >= 6 ? 2 : w.length >= 4 ? 1 : 0;
  return edits > 0 && w[0] === word[0] && Math.min(distance(w, word), distance(w, word.slice(0, w.length))) <= edits;
}

// How close something is to what was typed, 0 (not it) to 100 (its very name), the same for every kind of thing, so they
// can be listed together. Every word typed has to be in its name, or in what else is said about it, which counts for less.
export function closeness(typed: string, name: string, about = "") {
  const typedWords = wordsOf(typed);
  if (!typedWords.length) return 0;
  const q = typedWords.join(" ");
  const names = wordsOf(name);
  const n = names.join(" ");
  if (n === q) return 100;
  // of two as close, the shorter name
  const longer = Math.min(5, (n.length - q.length) / 10);
  if (n.startsWith(q)) return 90 - Math.max(0, longer);
  const abouts = wordsOf(about);
  let sum = 0;
  let named = false;
  for (const w of typedWords) {
    const s = names.includes(w)
      ? 80
      : names.some((x) => x.startsWith(w))
        ? 70
        : w.length > 1 && n.includes(w)
          ? 50
          : abouts.includes(w)
            ? 40
            : abouts.some((x) => x.startsWith(w))
              ? 30
              : names.some((x) => near(w, x))
                ? 25
                : 0;
    if (!s) return 0;
    if (s >= 50) named = true;
    sum += s;
  }
  return sum / typedWords.length - (named ? Math.max(0, longer) : 0);
}
