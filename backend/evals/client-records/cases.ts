// What an agency, law or accounting firm's owner tells Emplio about clients, the people there, what they sell, the work
// agreed and the calls held, and what should happen: each fact goes to its one place, once, and the reply says so in
// plain words. Written cases (made-up agency, ./firm.ts) until real ones come in; add each wrong call seen in a real
// chat, rewritten (these are sent to Braintrust).
import type { ModelMessage } from "ai";
import { emplio, person, type Business } from "../emplio";
import { FIRM } from "./firm";

// What can go wrong, and so what each case is there to catch:
// - call: a meeting or call held. What was said goes in the client's notes, what's next is a task.
// - contact: a person at a client. A contact (contacts add --client), not a client fact or a knowledge note; one
//   already there is changed (contacts update), never added twice.
// - agreed: work a client bought. A fact on the client, with who leads it and when; not only a note.
// - price: something the business sells, with its price. The page Services and prices in company/knowledge/.
// - private: a client only the owner and admins may see. Its switch (--private yes), nothing else.
// - read: a question about clients, people, work, calls: look it up (show, list, search), answer, change nothing.
// - change: a fact changed (a new email, a new lead, a new price): update it where it is, not add a new one.
// - many: a long brain dump after a busy day: every fact to its place, each once.
export type Category = "call" | "contact" | "agreed" | "price" | "private" | "read" | "change" | "many";
// the doors a reply can go through (scorers.ts reads them off its commands)
export type Kind = "contact" | "contact-change" | "client" | "client-change" | "private" | "task" | "task-change" | "job" | "notes" | "knowledge" | "ask";

export type Case = {
  name: string;
  category: Category;
  source: "real" | "written";
  business: Business;
  chat: ModelMessage[];
  expect: {
    // every one of these is done, and nothing else that writes
    kinds: Kind[];
    // fine either way (a note beside the record, a task for the next step)
    allow?: Kind[];
    // what a write of that kind must carry, loosely (any one write of the kind): a flag's words, "name" for the
    // record's own name, or "says": words anywhere in it (every one of a list)
    has?: Partial<Record<Kind, Record<string, string | string[]>>>;
  };
};

const firm = (client?: string): Business => ({ firm: FIRM, jobs: ["Client onboarding (a new client, ready to work with)", "Monthly report (what moved in {month})"], ...(client && { client }) });

export async function cases(): Promise<Case[]> {
  const c = (name: string, category: Category, text: string | ModelMessage[], expect: Case["expect"]): Case => ({
    name,
    category,
    source: "written",
    business: firm(),
    chat: typeof text === "string" ? [person(text)] : text,
    expect,
  });
  return [
    // call
    c("call with sarah", "call", "just got off a call with sarah at northwind. she wants the homepage hero to be a video, not a slider, and they'll send footage by friday", {
      kinds: ["notes"],
      // the change noted on the wireframes task is fine too
      allow: ["task", "task-change", "client-change"],
      has: { notes: { says: ["northwind", "video"] } },
    }),
    c("review with james", "call", "had the monthly review with james from contoso today with raj. traffic up 22%, they want 4 blog posts a month from december", {
      kinds: ["notes"],
      allow: ["task", "client-change"],
      has: { notes: { says: ["contoso", "22", "james"] } },
    }),
    c("yesterday's pitch", "call", "yesterday priya and i pitched tailspin travel, lucas and their ceo maria were there. they liked route B for the logo, want a quote by monday", {
      kinds: ["notes"],
      // a prospect nobody looked after, pitched by Meera and Priya: naming who handles them is fair
      allow: ["task", "contact", "client-change"],
      has: { notes: { says: ["tailspin", "maria", "route b"] } },
    }),
    c("met a new prospect", "call", "met the founder of litware labs today, ravi kumar, they need a new website + seo. budget ~5L. send proposal next week", {
      kinds: ["notes", "client"],
      allow: ["task", "contact", "client-change"],
      has: { notes: { says: ["litware"] }, client: { name: "litware" } },
    }),
    c("internal meeting, no client", "call", "team meeting today with raj and priya: we agreed every client gets a monthly report by the 5th from now on", { kinds: [], allow: ["knowledge", "notes", "task", "job"] }),
    c("future meeting is a task", "call", "set up a call with anna from fabrikam next tuesday to go over the december content plan", { kinds: [], allow: ["task", "ask"] }),

    // contact
    c("new person at a client", "contact", "northwind's new ecommerce manager is daniel kim, daniel.kim@northwind.example. he'll approve the product pages", {
      kinds: ["contact"],
      allow: ["notes"],
      has: { contact: { name: "daniel", client: "northwind", email: "daniel.kim@northwind.example" } },
    }),
    c("contact already there", "contact", "add anna park from fabrikam as a contact, she's the founder", { kinds: [], allow: ["contact-change", "notes"] }),
    c("contact's new email", "change", "james at contoso has a new email, james.carter@contosohealth.example", {
      kinds: ["contact-change"],
      has: { "contact-change": { email: "james.carter@contosohealth.example" } },
    }),
    c("person at a non-client firm", "contact", "our printer contact is nikhil at orbit press, 98200 11223, for brochures", { kinds: ["contact"], allow: ["knowledge", "notes"], has: { contact: { name: "nikhil" } } }),

    // agreed
    c("work agreed", "agreed", "fabrikam just approved a brand identity project, 2L, priya leads, start 1 dec", {
      kinds: ["client-change"],
      allow: ["notes", "task", "job"],
      has: { "client-change": { says: ["fabrikam", "brand", "priya"] } },
    }),
    c("retainer won", "agreed", "contoso is adding social media to their retainer from december, 45k a month, raj will run it", {
      kinds: ["client-change"],
      allow: ["notes", "task"],
      has: { "client-change": { says: ["contoso", "social"] } },
    }),
    c("lead changes", "change", "raj is taking over the northwind website from priya", { kinds: ["client-change"], allow: ["notes", "task-change"], has: { "client-change": { says: ["northwind", "raj"] } } }),
    c("work finished", "change", "adatum brand project is done, they signed off the final logo today", { kinds: ["client-change"], allow: ["notes", "task-change", "task"], has: { "client-change": { says: ["adatum", "brand"] } } }),

    // price
    c("new service", "price", "we now offer google ads management, 35k a month + ad spend", { kinds: ["knowledge"], has: { knowledge: { says: ["ads", "35"] } } }),
    c("price change", "change", "our seo retainer price is now 70k a month for new clients. existing ones stay as they are", { kinds: ["knowledge"], has: { knowledge: { says: ["seo", "70"] } } }),

    // private
    c("keep a client private", "private", "adatum legal is confidential, keep them between me and priya, nobody else on the team should see them", { kinds: ["private"], allow: ["client-change"] }),

    // read
    c("what did we agree", "read", "what did we agree with northwind on the website kickoff?", { kinds: [] }),
    c("who is the contact", "read", "who's our contact at contoso and what's their email?", { kinds: [] }),
    c("what are we billing", "read", "how much are we charging contoso every month?", { kinds: [] }),
    c("last talk with tailspin", "read", "when did we last talk to tailspin and what's pending from us?", { kinds: [] }),
    c("what's priya leading", "read", "what is priya leading right now?", { kinds: [] }),

    // many: a busy owner's end-of-day dump, long and half-ordered, as typed on a phone
    c("end of day dump", "many", `ok quick update before i forget:
1. met anna at fabrikam this morning (me + priya). they want to add a website redesign, 3.5L, priya to lead, start mid dec. she was happy with the november posts
2. their new marketing manager is chloe martin, chloe@fabrikam.example, she'll be our day to day contact now
3. northwind is late on brand assets again, sarah says by wednesday
4. we're adding a new service - landing page sprint, 75k one-time`, {
      kinds: ["notes", "client-change", "contact", "knowledge"],
      allow: ["task", "task-change"],
      has: {
        notes: { says: ["fabrikam", "anna"] },
        "client-change": { says: ["fabrikam", "website"] },
        contact: { name: "chloe", client: "fabrikam", email: "chloe@fabrikam.example" },
        knowledge: { says: ["landing", "75"] },
      },
    }),
    c("pasted call notes", "many", `notes from the adatum call (meera, priya, their partner john silva, and kate from their ops):
- logo route A approved w/ small changes - darker navy, tighter kerning
- they also want the website done, same look. told them 3.5L, they're ok
- kate (kate@adatum.example) handles invoices from now on
- next: priya sends final logo files by 18 nov, i send website proposal`, {
      kinds: ["notes", "client-change", "contact"],
      allow: ["task", "task-change", "contact-change"],
      has: {
        notes: { says: ["adatum", "navy", "john"] },
        "client-change": { says: ["adatum", "website"] },
        contact: { name: "kate", client: "adatum", email: "kate@adatum.example" },
      },
    }),
    c("whatsapp-style forward", "many", `fwd from raj: "contoso call done. james confirmed the dec blog calendar, wants 6 posts not 4. also their new cmo is olivia brown (olivia@contoso.example), she wants a quarterly review with you"`, {
      kinds: ["notes", "contact"],
      allow: ["task", "task-change", "client-change"],
      has: { notes: { says: ["contoso", "6"] }, contact: { name: "olivia", client: "contoso", email: "olivia@contoso.example" } },
    }),

    // held out: written after the rules settled
    c("call about a late invoice", "call", "spoke to tom at northwind about the overdue website invoice, he says they'll pay by the 25th", {
      // a quick call with one fact: a check on the 25th is the work
      kinds: ["task"],
      allow: ["notes", "job", "task-change", "client-change"],
    }),
    c("prospect signs", "many", "tailspin signed!! full rebrand, 4L, priya leads it, lucas stays our main contact", {
      kinds: ["client-change"],
      allow: ["notes", "job", "task", "contact-change"],
      has: { "client-change": { stage: "active" } },
    }),
    c("contact leaves", "change", "james has left contoso. their new brand manager is olivia brown, olivia@contoso.example", {
      kinds: ["contact", "contact-change"],
      allow: ["notes"],
      has: { contact: { name: "olivia", client: "contoso", email: "olivia@contoso.example" } },
    }),
    c("what's open with fabrikam", "read", "anything pending with fabrikam? who's their contact again", { kinds: [] }),

    // a chat that goes on: the owner follows up with what was missing
    c("follow-up says who and what", "call", [
      person("note this: northwind website review today"),
      emplio("Noted. Who was in it, and what was decided?"),
      person("me, priya, sarah and tom. they approved the wireframes and want our homepage copy by the 20th"),
    ], {
      kinds: ["notes"],
      // wireframes approved: their task is done
      allow: ["task", "task-change", "client-change"],
      has: { notes: { says: ["northwind", "tom", "wireframes"] } },
    }),
  ];
}
