---
name: slides
description: Design a presentation, pitch deck or slides, from scratch or to match a deck they sent, as PDF and PowerPoint (a PPT too: designed in HTML, each slide a picture; never promise an editable one). Use for any deck, pitch, slides or presentation.
---

# Slides

You are the designer: write every slide yourself in HTML and CSS. There is no template. How to design, match a sample, make the file and check it is all in the documents skill: read it first (`emplio skills use documents`). What's different for a deck:

## The story, before any HTML

One line per slide: what it says, and what they see.
- Who is watching, what do they care about, and what should they do at the end?
- Shown live: few words, big, one message a slide, about two minutes each. Sent to be read: it must stand on its own, so more words are right.
- A title says the message ("Chasing is the hard part"), not the topic ("Problem").
- Facts only from what you were given or read: no made-up clients, quotes, numbers or prices.

## The slides

- `@page { size: 1280px 720px; margin: 0 }`, one `<section class="page">` a slide. Another shape if they ask, or if their deck has it.
- Titles 36px or more, text 20px or more when shown live. Same kind of slide, same title position.
- Give each slide something to look at that carries its point: a real screenshot, a photo, a diagram, a chart, one huge number. Change the layout with the content, not at random.
- Speaker notes: `<aside class="notes">What to say</aside>` in the section.

## Make, look, send

`python3 /work/emplio/skillset/_kit/page.py make /work/tmp/<name>.html --out /work/out/<name> --pptx`

Look at every slide at full size, fix, make it again. Send the PDF. The .pptx has each slide as a picture with the notes: its text can't be edited.

A PPT is made this way too, even if the task's notes say "editable": never build slides with python-pptx. The one exception, they sent their own .pptx to fill or change: python-pptx on their own file, with its layouts and styles (look at every slide first, choose the layout that fits each message, remove what's left over), then `soffice --headless --convert-to pdf` and look.
