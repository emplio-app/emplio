---
name: documents
description: Write a designed report, proposal, letter, memo or one-page brief as PDF and Word, in the business's brand. Use for any document, report, proposal, letter, quote write-up or handout.
---

# Documents

You write Markdown; the design is done for you (cover, letterhead, headings, tables, page numbers, brand). Don't lay out PDFs or Word files yourself.

1. Brand: `cat /work/company/knowledge/brand.md`. Missing? Follow the brand skill first.
2. Write `/work/tmp/<name>.md`:

```markdown
---
title: Compliance review, October to December
subtitle: Northwind Traders Private Limited
kind: report
to: Sarah Chen, Director
confidential: yes
---

# Summary

Two lines with the answer first. **Bold** the one thing they must notice.

::: figures
12 | filings done
₹0 | late fees
:::

> **What we need from you:** signatures from two directors by 20 December.

## What was filed

| Form | What it is | Filed on | Fee |
|---|---|---|---|
| AOC-4 | Financial statements | 28 Oct 2026 | ₹600 |
```

- kind: report or proposal (cover page), letter (letterhead, date, to, sign-off; add role:, sign off:), memo (to/from/date/subject block), brief (one page, title on top).
- Also: `from:` (defaults to the business), `date:` (defaults to today), `paper: Letter` (A4 by default), `cover: no`.
- Body: # ## ### headings, lists (indent 2 spaces for a sub-point), > callout, tables (numbers line up right by themselves), ![caption](/work/path.png), --- line, a line with only `pagebreak`.
- Lead with the answer. Short paragraphs. A table instead of a list when items share fields. Only facts you have: never placeholders like [Name] or TBD.

3. Build: `python3 /work/emplio/skillset/documents/doc.py build /work/tmp/<name>.md --out /work/out/<name>` (PDF and Word; `--formats pdf` for one).
4. Look at every page: `emplio view /work/out/<name>.pdf`. Fix what reads badly, act on every warning, build again.
5. Send the PDF. Offer the Word file when they'll edit it. They work in Google: the google-files skill makes it a Google Doc.

Charts: make them with the charts skill and put the PNG in with `![caption](/work/out/<chart>.png)`.

Changing a Word file someone sent: python-docx directly, keeping their styles; this skill is for new documents.
