---
name: skill-writing
description: Writing or fixing a SKILL.md: its shape, what goes in it, and what goes in tools instead
---

# Writing a skill

A skill is how the business does a recurring kind of job: the judgment around it. Steps that repeat exactly are
tools (`emplio.tools.save`); the skill names them and says when to use each.

## When

- A repeatable job worked out: it took tries, someone corrected you, it's the second time, or it plainly recurs.
- A skill you followed had a wrong or missing step: fix it before you finish.
- Not for one-offs, errors or facts (facts go in notes or knowledge/).

Write it for the kind of job, not this one: "Sending a client quote", not "Quote for Hotel Sai".
Improve the closest skill rather than add a near-copy.

## Shape

```
---
name: <folder name>
description: <when to use it, under 100 characters>
---

# <Title>

When to use it, and when not.
What it needs (inputs, accounts, files).
The steps, numbered; each names the tool or command it uses.
What goes wrong, and what to do then.
How to check the result before calling it done.
```

- Under 200 lines. Short lines, plain words.
- The description is what gets it picked: say the job and the words people use for it.
- Put judgment here: when to ask first, how to word things, what to check. Put exact repeatable steps in tools.
- No customer data, passwords or keys in a skill.

## Where

- The business's: company/skillset/<name>/SKILL.md (owners and admins; others propose it in inbox/).
- One person's own: me/skillset/<name>/SKILL.md.
- Emplio's own (emplio/skillset/) are read-only.

## Check

- Read it back as someone who has never done the job: could they follow it?
- Every tool it names exists (`emplio.tools.search`).
