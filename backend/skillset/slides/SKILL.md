---
name: slides
description: Make a presentation, pitch deck or slides that look professionally designed, in the business's own brand, as PDF (and PowerPoint). Use for any deck, pitch, slides or presentation.
---

# Slides

You write the deck as one HTML page, one `<section class="slide">` per slide (1280×720). A ready design kit is loaded for you: brand colours, fonts, logo, page numbers, cards, steps, pricing, phone and window mockups, 1,500 icons. `render.py` turns the page into a PDF, slide pictures and a PowerPoint, and checks every slide.

## 1. Brand first

`cat /work/company/knowledge/brand.md`. Missing? Follow the brand skill first (`emplio skills use brand`). Without it the deck has no logo and default colours.

## 2. Plan the story before any HTML

Write one line per slide: the one thing that slide says, and what the audience sees (a mockup, numbers, icons, a screenshot).
- **Who is watching, and what do they care about?** Speak to that. Leave out what matters only to you or to engineers (licences, tech stack, GitHub) unless the audience is technical.
- A pitch, 8-12 slides: cover with the promise → the pain they feel → what it is (show it: a phone chat or app window) → what it does for them (2-3 slides) → how it works → proof (real numbers, a quote) → trust → price → the ask.
- Titles say the message ("The chasing is the hard part"), never the topic ("Problem").
- **Facts:** use only what you were given or read. Never invent clients, quotes, numbers or prices. Prices in the audience's currency (₹ for India): no local price? Ask, or leave pricing out. **Never put notes to yourself on a slide** ("to be confirmed", "TBD").
- Few words: a slide is read in 5 seconds. Card: 2-4 word title + one short sentence. Under 50 words a slide.
- **Every slide shows something**: an icon in each card, a mockup, a big number, a picture. Never a slide of only text.
- Vary the layout; a dark or soft slide every 3-4 slides gives rhythm.

## 3. Write the page

Copy the example and change it, slide by slide: `cp /work/emplio/skillset/slides/example.html /work/tmp/<name>.html`. Read it first: every pattern is in it.

| Pattern | HTML |
|---|---|
| title | `<div class="eyebrow">For CS firms</div><h1>Every filing on time, <span class="hl">for every client.</span></h1>` |
| body (centres the content under the title, so no empty bottom) | `<div class="body"> ... </div>` |
| cards (2-6) | `<div class="cards" style="--n:3"><div class="card"><div class="ic"><i data-icon="calendar-check"></i></div><h3>..</h3><p>..</p></div>..</div>`; also `card tint`, `card fill`, `card ruled` |
| text + visual | `<div class="split"> <div class="stack">..</div> <div class="phone">..</div> </div>` (`split wide-left` / `wide-right`) |
| phone chat mockup | `.phone > .screen` with `.top`, `.msg`, `.msg.me`, `.btns` |
| app window mockup | `.window` with `.bar` and `.in`; inside: `.tasks > .task` (`.task.done`) and `.pill ok/wait/late/brand` |
| steps | `<div class="steps" style="--n:5"><div class="step on"><div class="dot">1</div><div class="who">Emplio</div><h3>..</h3><p>..</p></div>..</div>` |
| big numbers | `<div class="stats" style="--n:3"><div class="stat"><div class="v">38</div><div class="l">clients each</div><p>up from 22</p></div></div>` |
| pricing | `<div class="plans" style="--n:3"><div class="plan featured"><span class="badge">Most picked</span><div class="name">Growth</div><div class="price">₹5,000<small>/ month</small></div><p>..</p></div></div>` |
| before / after | `<div class="compare"><div class="before"><h3>Today</h3><ul><li>..</li></ul></div><div class="after">..</div></div>` |
| list | `<ul class="list ticks"><li>..</li></ul>` |
| chips (apps, places) | `<div class="chips"><span class="chip"><i data-icon="mail"></i>Gmail</span><span class="chip on">..</span></div>` |
| quote | `<div class="quote">..</div><div class="who">Name, role, company</div>` |
| table | `<table class="t">` (`th.n`/`td.n` right-align numbers, `tr.on` highlights) |
| timeline | `<div class="timeline" style="--n:4"><div><div class="when">Week 1</div><h3>..</h3><p>..</p></div></div>` |
| screenshot / photo | `<img class="shot" src="/work/tmp/shot.png">` |
| chart | make it with the charts skill (`dark=True` on a dark slide), then `<img class="shot" src="/work/out/<chart>.png">` |
| logo | `<img class="logo">` on every slide (top right); `<img class="logo big">` on cover and closing. Leave out src: the right one is filled in. |
| speaker notes | `<aside class="notes">What to say</aside>` inside the slide |

Slide classes: `cover`, `statement` (one big sentence), `closing`; tones `dark`, `brand` (filled with the brand colour), `soft` (a tint). Footer text: `<body data-footer="northwind.example">` (default: the website from brand.md).
Icons: `<i data-icon="name">`, Lucide names. Find one: `python3 /work/emplio/skillset/slides/render.py icons calendar`.
Your own CSS in a `<style>` in the head is fine for small touches; use the kit's colour variables (`var(--brand)`, `var(--muted)`), never fixed colours.

## 4. Render

`python3 /work/emplio/skillset/slides/render.py /work/tmp/<name>.html --out /work/out/<name>`

It prints problems per slide: **fix every ERROR** (text off the slide, placeholders, missing pictures) and act on the warnings (empty space, text-only slides, too many words, same layout three times). Render again until clean.

## 5. Look at every slide

`emplio view /work/tmp/slides-<name>/all-slides.png`, then each slide at full size (`slide-01.png`, `02` ...). Ask of each: would a designer be proud of it? Is it one message, with something to look at? Anything cramped, lonely or empty? Fix and render again.

## 6. Send

Send the PDF: it looks exactly right everywhere and is what to screen-share. The .pptx has each slide as a picture with the speaker notes, for people who must present from PowerPoint; its text can't be edited there.
