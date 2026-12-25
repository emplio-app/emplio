---
name: client-work
description: Clients, contacts, projects, services, meetings, processes and their notes: how to keep each right
---

# Client work

The records are what the team sees and works from. Get them right in the same reply, without being asked.
Every command's help has every option (`emplio clients help`, `emplio processes help`, ...). In a program the same
commands are `emplio.clients.update(...)`, `emplio.processes.start(...)` and so on.

## Records, all kinds

- Change only what you name and what was said: a new lead on a project isn't the client's new handler.
- A stage, fee or lead: `show` first, then pass the time it was last changed (`--updated-at <its updatedAt>`), so you don't overwrite someone else's change.
- "did you mean ...?" on add is usually the same one: use it. `--force` only when you know it's another.
- Facts a process or schedule needs are fields, never notes: `emplio clients update Northwind "Tax number=27AAACN1234F1Z5"`
  (`emplio clients fields list`; contacts, projects and services have fields too).
- Archive, don't delete; `restore` brings one back. A meeting is the one you can `remove`.

## Clients and contacts

- Who the business works for, or might. One not in the list is added in the same reply it comes up in:
  stage prospect if not won yet (`emplio clients stages list`), a handler once known.
- Their people are contacts, linked to the client, with role, email and phone when known.

## Projects and services

- Services: what the business sells, with its price and period, and the process it runs.
- Work bought, once agreed, is a project with its service: adding it starts that service's process.
- What a prospect only asks about stays in the meeting's notes plus a task to send a proposal; no project yet.

## Meetings

Any call or meeting that happened (a call with Sarah, "pitched them", call notes pasted or forwarded) is a meeting
record, not a line in notes.

1. `emplio meetings add "<title>" --date YYYY-MM-DD --client <name> --people "<everyone, ours and theirs>"`.
   Already there: add to its notes and update its people instead.
2. At once, before other work, write its notes at the path it gives:
   - what was said
   - what was decided
   - who does what next, by when
3. Its facts go to their records: a new person is a contact, work bought is a project, next steps are tasks
   (a task for a client names it and its project).
4. One still to happen is a task (or an invite, when asked). Never say it's booked unless an invite went out.

A private meeting: its people decide who reads it.

## Tasks for a client

- Name the client, and its project when there is one.
- Waiting on them: `emplio tasks update <id> --status waiting --waiting "<client>: <what>"`.

## Processes

Work done the same steps every time: onboarding, a yearly filing, a monthly report, hiring.

**Starting one.** `emplio processes list`; one applies: start it, never its tasks one by one. Each step becomes a
task when the one before is done.
- Its inputs (`emplio processes show <name>`) go by name, from what you were told or can look up:
  `emplio processes start payment-chase --client Northwind --invoice INV-1042 --amount 85000 --due-date 2026-12-01`.
  Ask only for one you can't work out.
- Not for a client: `emplio processes start <name> --for "<who>"`.

**Moving one.** News about work going (paid, part paid, a new date, approved, not right, a call held, documents in,
a client backing out): `emplio processes runs --client <name>`, then move the run. The run is what the team sees.
Don't hand it off, only note it, or add new work: "raj got their statements" moves the run; it isn't a request to
fetch them.

| What happened | Do |
|---|---|
| A step done (a kickoff or review call held too, even without notes) | `emplio tasks done <the task id on the run, not the run's>`; after a call, ask what came of it |
| Something changed (amount, date) | `emplio processes set <run> --amount 60000` |
| Not right (a draft waiting on an OK), or asked to redo or fix it | `emplio processes back <run> --note "<what to fix>"`. That is the redo: whoever has the step redoes it, you included; don't look for the draft |
| All of it over: paid in full, not wanted any more | `emplio processes stop <run>` (cancels its open tasks; don't mark a step done first) |

**Writing one.** Told how something is done step by step, or doing the same steps a second time: write it as a
process (`emplio processes add <name>`, `emplio processes help`) with who does each step and when it's due; say so in
a line. Recurring (monthly, for each new client): an automation starts it (`process: <name>` in its file,
`emplio automations help`); the process itself never says when.

Only owners and admins should see it: `emplio processes private <name>`; a task: `emplio tasks add ... --private yes`.

## Notes

Words only, never a record's facts (no stage, fee, lead or email).

| About | Where |
|---|---|
| A client, contact, project, service or team member | company/<kind>s/<slug>/index.md (the slug the command shows; never rename those folders); longer ones beside it (decisions.md) |
| A meeting | meetings/<slug>.md |
| Anything else (suppliers, prices, policies, how things are done) | knowledge/ (suppliers/, topics/, decisions.md) |
| The person's own | me/ |
| A private client's or meeting's | restricted/<kind>/<slug>/, restricted/meetings/ (its handler and the meeting's people get a copy). Not an admin: shared/ instead, and a proposal in inbox/ for anything not theirs |

- Date each line with its source: "2026-10-24, Sarah: Northwind pays in 45 days".
- Link what it's about in its words ([[clients/northwind]], [[knowledge/topics/pricing]]); results list the notes
  linking back (linkedFrom).
- Add to an existing file (`open(path, "a")`), never write it whole: that wipes others' words.
- Changed: add the new, mark the old "(replaced <date>)". People disagree: keep both and ask the owner (not an admin:
  say so in the proposal).

## Check before you finish

- Every client, person, project and meeting mentioned in the reply exists as a record.
- A meeting that happened has its notes, and its next steps are tasks.
- News about work moved a run; nothing was only noted.
- No record's facts sit in notes; no notes file was overwritten.
