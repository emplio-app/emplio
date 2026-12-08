// What changed between two versions of a draft, word by word: the words kept, added and cut, in reading order.
export type Piece = { text: string; kind: "same" | "added" | "removed" };

export function wordDiff(before: string, after: string): Piece[] {
  // each word with the space after it, so the text comes back exactly as written and a run of changed words
  // stays one run (matching the spaces alone would interleave them word by word)
  const words = (s: string) => s.match(/^\s+|\S+\s*/g) ?? [];
  const a = words(before);
  const b = words(after);
  // ponytail: the plain O(n·m) table, fine for drafts of a few hundred words; a huge one just shows as written
  if (a.length * b.length > 1_000_000) return [{ text: after, kind: "same" }];
  const n = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i]!.trim() === b[j]!.trim() ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: Piece[] = [];
  const push = (text: string, kind: Piece["kind"]) => {
    const last = out.at(-1);
    if (last?.kind === kind) last.text += text;
    else out.push({ text, kind });
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    // the same word, whatever space follows it: written as the new version has it
    if (i < n && j < m && a[i]!.trim() === b[j]!.trim()) push(b[j++]!, (i++, "same"));
    // the cut words before the ones that replace them, as an editor marks it
    else if (i < n && (j === m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) push(a[i++]!, "removed");
    else push(b[j++]!, "added");
  }
  return out;
}
