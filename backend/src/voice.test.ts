import { expect, test } from "bun:test";
import { isEcho, Sentences, speakable, yesNo, offTurn } from "./voice";

test("speakable drops markdown, links and emoji", () => {
  expect(speakable("**Three** clients are late: see [the list](https://x.y/z) 🎉")).toBe("Three clients are late: see the list");
  expect(speakable("- Mehta Traders\n- Sunrise Labs")).toBe("Mehta Traders Sunrise Labs");
  expect(speakable("Open https://emplio.app/x now")).toBe("Open the link now");
  expect(speakable("## Done")).toBe("Done");
  expect(speakable("Run `ls` there")).toBe("Run ls there");
});

test("sentences come out as they finish, the first can stop at a comma", () => {
  const s = new Sentences();
  expect(s.push("Sure, ")).toEqual([]);
  expect(s.push("I checked all of your invoices, three are late. Want")).toEqual(["Sure, I checked all of your invoices,"]);
  expect(s.push(" me to send reminders?")).toEqual([]);
  // after the first, sentences go together: fewer places for the voice's tone to shift
  expect(s.end()).toEqual(["three are late. Want me to send reminders?"]);
});

test("after the first piece, sentences are joined into runs of about 160 characters", () => {
  const s = new Sentences();
  const line = "This sentence is about forty characters. ";
  expect(s.push(line)).toEqual([line.trim()]);
  expect(s.push(line + line + line)).toEqual([]);
  const out = s.push(line + line);
  expect(out.length).toBe(1);
  expect(out[0]!.length).toBeGreaterThanOrEqual(160);
});

test("decimals and amounts don't cut a sentence", () => {
  const s = new Sentences();
  expect(s.push("It went up 3.5 percent to ₹42,000 this month. ")).toEqual(["It went up 3.5 percent to ₹42,000 this month."]);
});

test("code blocks are never read", () => {
  const s = new Sentences();
  expect(s.push("Here it is.\n```js\nconst a = 1;\n")).toEqual(["Here it is."]);
  expect(s.push("```\nThat's all.")).toEqual([]);
  expect(s.end()).toEqual(["That's all."]);
});

test("a long run without punctuation is cut at a space", () => {
  const s = new Sentences();
  const out = s.push("word ".repeat(60));
  expect(out.length).toBe(1);
  expect(out[0]!.length).toBeLessThanOrEqual(200);
});

test("Hindi sentences end at the danda", () => {
  const s = new Sentences();
  expect(s.push("हाँ, मैंने देख लिया। तीन क्लाइंट्स")).toEqual(["हाँ, मैंने देख लिया।"]);
});

test("its own voice coming back is an echo; their short answer isn't", () => {
  const said = "Three clients haven't paid this month. Want me to send them a reminder?";
  expect(isEcho("want me to send them a reminder", said)).toBe(true);
  expect(isEcho("yes send them", said)).toBe(false);
  expect(isEcho("what about last month's invoices then", said)).toBe(false);
});

test("yes and no to a card, in English and Hindi", () => {
  expect(yesNo("Yes, send it.")).toBe("once");
  expect(yesNo("haan bhej do")).toBe("once");
  expect(yesNo("हाँ")).toBe("once");
  expect(yesNo("No.")).toBe("deny");
  expect(yesNo("nahi rehne do")).toBe("deny");
  expect(yesNo("yes but first change the second message to say Monday instead")).toBe(null);
  expect(yesNo("not now")).toBe(null);
});

test("a word or two while it talks isn't a turn; the same when it's quiet is", () => {
  expect(offTurn("Yeah. Yeah.", true)).toBe(true);
  expect(offTurn("I", true)).toBe(true);
  expect(offTurn("wait, stop there", true)).toBe(false);
  expect(offTurn("Yeah.", false)).toBe(false);
});
