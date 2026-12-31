// What came of a job, as its card on Home shows it: the first line is its heading, then a line for each thing. Its lines are
// kept (they were run together and cut at 300 letters once: a day's five meetings read as one grey block, Dec 30), its
// markdown isn't, and it's only ever cut between words.
const MOST = 1000;
const RULE = /^[\s|:*_-]*$/;

export function cardText(markdown: string): string {
  const all = markdown.replace(/^\s*```.*$/gm, "").split("\n");
  const lines = all.flatMap((raw, i) => {
    // a table's line of dashes, and its column names just above
    if (RULE.test(raw) || (raw.trim().startsWith("|") && /^\s*\|[\s|:-]*-[\s|:-]*$/.test(all[i + 1] ?? ""))) return [];
    const row = raw.trim();
    const cells = /^\|.*\|$/.test(row) ? row.slice(1, -1).split("|").map((c) => c.trim()).filter(Boolean).join(" · ") : row;
    const text = cells
      .replace(/^(?:#{1,6}|>|[-*+•·]|\d{1,2}[.)])\s+/, "")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/(\*\*|__)(.+?)\1/g, "$2")
      .replace(/(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/g, "$1")
      .replace(/`/g, "")
      .replace(/\s+/g, " ")
      .trim();
    return text ? [text] : [];
  });
  const text = lines.join("\n");
  if (text.length <= MOST) return text;
  const cut = text.slice(0, MOST);
  return `${cut.slice(0, Math.max(cut.search(/\s\S*$/), MOST / 2)).trimEnd()}…`;
}
