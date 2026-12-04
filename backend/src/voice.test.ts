import { expect, test } from "bun:test";
import { SpeechGate } from "./speech-gate";
import { isEcho, Sentences, speakable, spokenAnswer, yesNo, offTurn, endsTurn, noiseOnly } from "./voice";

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
  // #433: a spoken yes never allows a card, it's told to tap; a spoken no still denies
  expect(spokenAnswer("go ahead")).toBe("tap");
  expect(spokenAnswer("haan bhej do")).toBe("tap");
  expect(spokenAnswer("No.")).toBe("deny");
  expect(spokenAnswer("send it to Rahul instead, and add the price")).toBe(null);
});

test("a word or two while it talks isn't a turn; the same when it's quiet is", () => {
  expect(offTurn("Yeah. Yeah.", true)).toBe(true);
  expect(offTurn("I", true)).toBe(true);
  expect(offTurn("wait, stop there", true)).toBe(false);
  expect(offTurn("Yeah.", false)).toBe(false);
});

test("endsTurn: a finished thought ends the turn, one cut off mid-way waits", () => {
  for (const s of ["What is the capital of Japan?", "Book a meeting with Rahul tomorrow at five", "Yes", "Kal paanch baje meeting rakh do", "ठीक है।"]) expect(endsTurn(s)).toBe(true);
  for (const s of ["I want to book a meeting with", "Send the invoice and", "So um", "Check my email,", "Rahul ko bolo ki", "मुझे बताओ कि", "Let me think..."]) expect(endsTurn(s)).toBe(false);
});


test("noiseOnly: a lone sound isn't a turn, a real short answer is", () => {
  for (const s of ["I", "Huh?", "hmm", "Uh, um.", "I.", "Oh"]) expect(noiseOnly(s)).toBe(true);
  for (const s of ["Yes", "No", "Okay", "Rahul", "I do", "Hello?", "haan"]) expect(noiseOnly(s)).toBe(false);
});

test("SpeechGate: their speech starts and ends; noise, quiet voices and a blip don't", () => {
  const run = (g: SpeechGate, slices: [p: number, rms: number][], voiceOn = false) => slices.map(([p, r]) => g.push(p, r, voiceOn)).filter(Boolean);
  const room = (n: number, rms = 150): [number, number][] => Array(n).fill([0.02, rms]);
  const speech = (n: number, rms = 3000): [number, number][] => Array(n).fill([0.95, rms]);
  // they speak, then stop
  expect(run(new SpeechGate(), [...room(30), ...speech(20), ...room(12)])).toEqual(["start", "end"]);
  // a cough or click: too short to start
  expect(run(new SpeechGate(), [...room(30), ...speech(3), ...room(12)])).toEqual([]);
  // a café: voices that are speech, but quiet next to the room (no start), until they speak up close
  const cafe = new SpeechGate();
  expect(run(cafe, Array(300).fill([0.8, 600]))).toEqual([]);
  expect(run(cafe, [...speech(20, 4000), ...room(12, 600)])).toEqual(["start", "end"]);
  // while Emplio talks, a short burst doesn't start (its voice leaking back); a real attempt to cut in does
  expect(run(new SpeechGate(), [...room(30), ...speech(7), ...room(12)], true)).toEqual([]);
  expect(run(new SpeechGate(), [...room(30), ...speech(14), ...room(12)], true)).toEqual(["start", "end"]);
  // once their voice is known, someone talking nearby (speech, over the room, but well under them) doesn't start
  const known = new SpeechGate();
  for (let i = 0; i < 2; i++) { expect(run(known, [...room(30), ...speech(20, 3000), ...room(12)])).toEqual(["start", "end"]); known.learn(); }
  expect(run(known, [...room(30), ...speech(30, 1200), ...room(12)])).toEqual([]);
  expect(run(known, [...room(30), ...speech(20, 2600), ...room(12)])).toEqual(["start", "end"]);
  // a short pause inside a sentence doesn't end it
  expect(run(new SpeechGate(), [...room(30), ...speech(10), ...room(5), ...speech(10), ...room(12)])).toEqual(["start", "end"]);
});

test("what nobody says out loud isn't read: ids, hashes, file names, a link cut mid-way; slugs as words", () => {
  const say = (x: string) => { const s = new Sentences(); return [...s.push(x), ...s.end()].join(" "); };
  const zoom = "Found the link for today's class: https://us02web.zoom.us/w/86464458252?tk=" + "a".repeat(260) + "&pwd=Txa2hpai4ZUSRon2yxQoxMzrGYki9V.1 It's your personal link.";
  expect(say(zoom)).toBe("Found the link for today's class: the link It's your personal link.");
  expect(speakable("The welcome check is task e900e868 (a049086f-0269-4c83-8519-a50d61504079).")).toBe("The welcome check is task.");
  expect(speakable("It's in emplio-plan-question-draft.md now.")).toBe("It's in the file now.");
  expect(speakable("The check-new-emplio-sign-ups automation failed.")).toBe("The check new emplio sign ups automation failed.");
  // what people do say stays: card endings, amounts, issue numbers, years
  expect(speakable("Cards ending 5347 and 0945, ₹2,95,000, issue 433, in 2026.")).toBe("Cards ending 5347 and 0945, ₹2,95,000, issue 433, in 2026.");
  expect(say("The link's in the chat.\n```\nhttps://zoom.us/j/123\n```")).toBe("The link's in the chat.");
});
