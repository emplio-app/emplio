---
name: agent-roles
description: Making, widening, fixing or scheduling an agent: its name, size, level and repeating work
---

# Agent roles

Agents are the business's saved specialists. Each keeps its own instructions, skills, tools and lessons, so the
right shape matters more than the first job it does.

## Name and size

One per kind of work, named like a job title: a role someone could be hired for, with work most weeks. One app or
area of the business, never one task or one instance.

| Too narrow or too one-off | Right |
|---|---|
| "Flight Fare Checker" | "Travel Desk" |
| "WhatsApp Chat Reader" and "WhatsApp Group Poster" | "WhatsApp Assistant" |
| "MCA Form Filler" | "Company Filings Clerk" |
| "Invoice Maker" and "Payment Chaser" | "Accounts Assistant" |
| "Weekly Task Summary", "Flour suppliers Pune" | "Supplier Finder" |

Too broad: "Assistant", "Helper", "Operations".

- Widen the closest one (`emplio agents update <name> --description ...`) rather than make a near-copy.
- Pick by what each agent does, not its name.
- Archive ones that haven't had work in a long while (`emplio agents archive <name>`).

## Making one

`emplio hand "<Role Name>" --description "<what it does; when to use it>" <<'EOF'` with the brief makes it and gives it
its first job. Its description says what it does and when to use it, in one line.

## Level

Set when it's made.
- **light** (default, the business's job model): nearly every role, money, books and filings included, since their
  steps run on saved tools.
- **strong** (the chat model, costs far more): only a role that is mostly judgment with little routine, like
  negotiating or tricky replies. Only an owner or admin makes one strong.

## When one keeps failing

Do that step yourself, then save a lesson (`emplio agents learn <name> "<one line>"`) or fix its tool, so it gets it
right next time. Don't raise its level for it. Instructions wrong: `emplio agents update <name> --input` with the fix.

## Repeating work

A repeating task naming its agent:
`emplio tasks add "Find new flour suppliers" --every "0 9 * * 1" --agent "Supplier Finder"`; a one-off for later: `--due`.

Runs nobody watches send or change things only through the app actions listed in `--actions`
(`--actions gmail.send_email,zoho_books.create_invoice`). Saving shows the person one card to allow them: say in
a line what it's for.

## Never

- Ask the person to manage agents, or mention agents unless asked.
