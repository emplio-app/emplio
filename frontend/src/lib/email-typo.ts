// "name@gmail", "name@gmial.com": the address they most likely meant, to offer with one tap, or null
const COMMON = ["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "rediffmail.com", "yahoo.co.in"];

// edits (add, drop, change a letter) from one to the other
export function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

export function emailTypo(email: string) {
  const m = email.trim().toLowerCase().match(/^([^@\s]+)@([^@\s]+)$/);
  if (!m) return null;
  const [, user, domain] = m as unknown as [string, string, string];
  if (COMMON.includes(domain)) return null;
  // ponytail: two edits catches swapped letters (gmial); a real domain two letters from gmail.com gets a wrong offer, one tap to ignore
  const fix = COMMON.find((d) => d.split(".")[0] === domain) ?? (domain.length >= 5 ? COMMON.find((d) => distance(domain, d) <= 2) : undefined);
  return fix ? `${user}@${fix}` : null;
}
