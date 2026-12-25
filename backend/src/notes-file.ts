// A notes file's lines, each able to stand by itself: its header block, titles, empty lines and [[links]]' brackets left
// out, a heading put in front of what's under it ("Billing: pays on the 5th"). Tables and code aren't lines
export function linesOf(text: string) {
  const out: string[] = [];
  let under = "";
  let code = false;
  for (const raw of text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").split(/\r?\n/)) {
    if (/^\s*```/.test(raw)) code = !code;
    if (code || /^\s*(```|\||[-=*_]{3,}\s*$)/.test(raw)) continue;
    const heading = /^(#+)\s+(.*)$/.exec(raw);
    if (heading) {
      // the file's own title says nothing the client's name doesn't
      under = heading[1]!.length === 1 ? "" : heading[2]!.replace(/[*_`]/g, "").trim();
      continue;
    }
    const line = raw.replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim();
    if (!/\p{L}{2}/u.test(line) || /:$/.test(line)) continue;
    out.push(under && !/^(notes?|about|overview|general)$/i.test(under) ? `${under}: ${line}` : line);
  }
  return out;
}
