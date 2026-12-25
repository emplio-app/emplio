---
name: client-work
description: Clients, contacts, the work for them, calls and meetings, saved jobs and notes: how to keep each right
---

# Client work

The records are what the team sees and works from. Get them right in the same reply, without being asked.
Every command's help has every option (`emplio clients help`, `emplio tasks help`, ...). In a program the same
commands are `emplio.clients.update(...)`, `emplio.tasks.add(...)` and so on.

## Clients and contacts

- One not in the list is added in the same reply it comes up in: `--stage prospect` if not won yet, a handler once
  known. Won: `--stage active`. No longer working with them: `--stage past`.
- Their people are contacts, linked to the client, with role, email and phone when known.
- Change only what you name and what was said.
- A stage or a fact someone else may have changed: `show` first, then pass the time it was last changed
  (`--updated-at <its updatedAt>`), so you don't overwrite their change.
- "did you mean ...?" on add is usually the same one: use it. `--force` only when you know it's another.
- Short facts that work or a schedule needs go on the client, never in notes:
  `emplio clients update Northwind "Tax number=27AAACN1234F1Z5" "Files=monthly"`.
- Archive, don't delete; `restore` brings one back.

## Work for a client

- Agreed: what was agreed as facts on the client ("Website redesign=₹3,50,000, led by Priya, due 20 Dec"), and a task
  for what's next. Only asked about: their notes, and a task to send a proposal.
- A task names its client. Waiting on them: `emplio tasks update <id> --status waiting --waiting "<client>: <what>"`.
- What the business sells, with its prices, is one page: company/knowledge/services-and-prices.md.

## Calls and meetings

Any call or meeting that happened (a call with Sarah, "pitched them", call notes pasted or forwarded):

1. At once, before other work, add it to the client's notes file (its `show` gives the path), under a heading with the
   date and what it was: who was there, what was said, what was decided. With no client: company/knowledge/, or me/notes/
   if it's only theirs.
2. What it changes goes where it belongs: a new person is a contact, what was agreed is a fact, and each next step is a
   task, for whoever does it, by when.
3. One still to happen is a task (or an invite, when asked). Never say it's booked unless an invite went out.

## News about work going

Paid, part paid, a new date, approved, not right, a call held, documents in, a client backing out: find its open task
(`emplio clients show <name>` lists them) and change that one. Don't hand it off, only note it, or add new work: "raj got
their statements" finishes the task that waits for them; it isn't a request to fetch them.

| What happened | Do |
|---|---|
| Done (a call held too, even without notes) | `emplio tasks done <id>`; after a call, ask what came of it |
| Something changed (amount, date) | `emplio tasks update <id> --due ... --notes "<its notes, with the change>"` |
| Not right (a draft waiting on an OK), or asked to redo or fix it | `emplio tasks update <id> --status todo --notes "<what to fix>"`. That is the redo: whoever has it does it again, you included; don't look for the draft |
| All of it over: paid in full, not wanted any more | `emplio tasks update <id> --status cancelled` |

## Saved jobs

Work done the same way every time: onboarding, a yearly filing, a monthly report, hiring.

- `emplio jobs list`; one fits: start it with what was said (`emplio jobs start "Payment chase" --client Northwind
  "Amount due=85000"`), never its steps as tasks one by one. Ask only for something it needs that you can't work out.
- Told how something is done step by step, or doing it a second time: save it (`emplio jobs help`): the steps in order,
  who does each, by when, and what a complete result has, for any client. Say so in a line.
- Changed how it's done: update the job, the whole brief with the change.
- Recurring (monthly, for each new client): an automation starts it (`job: <name>` in its file, `emplio automations
  help`); the job itself never says when.
- Only for the person, or about pay and other private things: don't share it with the team.

**Doing one with steps for other people:** add the step's person a task and wait on it (`--status waiting`); when it's
done, go on with the next. An OK that says it isn't right goes back to the step it names.

## Notes

Words only, never a record's facts (no fee, lead or email).

| About | Where |
|---|---|
| A client, contact or team member | company/<kind>s/<slug>/index.md (the slug the command shows; never rename those folders); longer ones beside it (decisions.md) |
| Anything else (suppliers, prices, policies, how things are done) | knowledge/ (suppliers/, topics/, decisions.md) |
| The person's own | me/ |
| A private client's | restricted/clients/<slug>/ (its handler gets a copy). Not an admin: shared/ instead, and a proposal in inbox/ for anything not theirs |

- Date each line with its source: "2026-10-24, Sarah: Northwind pays in 45 days".
- Link what it's about in its words ([[clients/northwind]], [[knowledge/topics/pricing]]); results list the notes
  linking back (linkedFrom).
- Add to an existing file, never write it whole: that wipes others' words.
- Changed: add the new, mark the old "(replaced <date>)". People disagree: keep both and ask the owner (not an admin:
  say so in the proposal).

## Check before you finish

- Every client and person mentioned in the reply exists as a record.
- A call or meeting that happened is in the client's notes, and its next steps are tasks.
- News about work changed its task; nothing was only noted.
- No record's facts sit in notes; no notes file was overwritten.
