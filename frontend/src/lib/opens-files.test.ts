import { expect, test } from "bun:test";
import { endsWantingFiles, opensFiles, wantsFiles } from "./opens-files";

test("a button that promises a file opens the picker", () => {
  for (const b of ["Attaching it now", "Attaching them now", "Uploading now", "I'll attach it", "I’ll upload them", "Sending them now", "Sending the files", "Attach a file", "Upload the sheet", "Upload them now", "Attach now"]) expect(opensFiles(b)).toBe(true);
});

test("a go-ahead for Emplio, or anything else, is sent", () => {
  for (const b of ["Yes, attach it", "Attach it to the email", "Attach invoice to email", "Yes, send it", "Send them", "Sending was fine", "Later", "Not yet", "Pick a date"]) expect(opensFiles(b)).toBe(false);
});

test("a question that files answer gets Attach; one about sending something out doesn't", () => {
  for (const q of ["Send me one of your clients' purchase registers with their GSTR‑2B file", "Send your client list: an Excel, a photo, or just the names", "Please upload November's sales file", "Which of your clients' files should I match next?", "Can't read it. Share the bank statement again?"]) expect(wantsFiles(q)).toBe(true);
  for (const q of ["Should I send the file to Acme?", "Send this to Suresh?", "Shall I share the sheet with your team?", "Which client is it?", "Send the files to them?"]) expect(wantsFiles(q)).toBe(false);
});

test("a reply that ends asking for files gets Attach; one that only mentions them doesn't", () => {
  for (const r of ["₹38,106 at risk. Nothing saved.\n\nNow send me one of your own clients' purchase register and GSTR-2B files, attached here.", "Nothing saved. Send me the sales file when you're ready."]) expect(endsWantingFiles(r)).toBe(true);
  for (const r of ["Send me the file.\n\nDone, it's filed.", "I'll share the file once it's ready.", "You can send the file to Suresh.", ""]) expect(endsWantingFiles(r)).toBe(false);
});
