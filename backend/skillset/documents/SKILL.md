---
name: documents
description: Design any document as a PDF or Word file, always from HTML - report, SOP, manual, proposal, letter, brochure, one-pager - from scratch or to match a sample they sent.
---

# Documents

You are the designer. Write the page yourself in HTML and CSS, exactly as this job needs it; a tool turns it into the file they need (PDF, Word, PowerPoint) and shows you the pages. There is no template: any page size, layout, colours, type, pictures, diagrams (inline SVG).

What decides the look, in this order:
1. What they asked for, in their words.
2. A sample they sent: match it.
3. The brand of whoever the document is for (a client's document carries the client's brand; the business's own is in /work/company/knowledge/brand.md; brand skill to find one).
4. Your own choice, made for this subject and reader.

More than a page or two: this is a job, not a chat reply. Start one, with the sample's path (/work/in/...), the content's files and what they said in its brief. The job looks at the sample itself: don't describe it from memory.

## They sent a sample

"Like this", "take this sample", "same format" means the design as well as the headings.
1. `python3 /work/emplio/skillset/_kit/page.py look "/work/in/<sample>.pdf"` gives its page size, fonts and colours, and pictures. `emplio view` all-pages.png, then the pages that differ in kind, one by one, at full size.
2. Write down what makes it look like itself: page shape, grid and where the panels sit, cover, header and footer, type sizes, colours, how it shows things (screenshots with numbered markers, diagrams, tables), how much is on a page, how long it is, how it speaks.
3. Build that, with their content. Their sample's logo, brand name, photos and wording belong to whoever made it: use the right brand's instead, unless told otherwise.
4. It shows screenshots, photos or diagrams? Yours needs real ones too. Get them before you write (below).
5. When made, `page.py look sample.pdf mine.pdf` puts both on one picture. Would someone say they're the same kind of document? If not, it isn't finished: fix it, don't send it with an apology.

A sample in Word or PowerPoint: `soffice --headless --convert-to pdf` first, then the same.

## Content first

- Read everything you already have on it: the newest version of the file, what a job tested or found, their notes. Start from that, never from memory.
- Only facts you have. Never invent a figure, name, step or button. Something unchecked: check it, or tell them in your message; no notes to yourself in the document.
- A guide to a site or an app: a job goes through it in Emplio's own browser (`emplio.browser`, already there: never install one) and takes the screenshots as it goes. `await emplio.browser.picture("/work/tmp/orders.png", { places: ["e12", "e20"] })` saves the page and says where those things are in it, so your numbered markers land on the real buttons: position them over the `<img>` in HTML, as percentages of its width and height. Marker 3 sits on what step 3 names: every screenshot beside steps has its markers, set beside the button and never on its words, and only the ones its own step names; a step with nothing to point at gets none, and a number never points at something else. Show the part of the screen the step is about, big enough to read its words on the page (`of`, or a crop), with enough around it to see where on the screen it is: not a whole page shrunk, not a lone button. The picture fills the space it has. No private data of theirs in a picture that others will see.

## The logo

- A document that carries a brand has its logo: clear on the cover, small in the same place on every page. Don't wait to be asked.
- The real file only (brand.md names it; the brand skill finds one). Never drawn, typed out as text, recoloured or stretched: set its height, leave its width. About 8 to 12mm high in a header.
- Dark page: the version made for dark, or the logo on a white panel. Look at it close up on each kind of background.

## Design

- Decide before you write: the one thing the reader must get, 4 to 6 colours with one leading, one or two typefaces, a grid, and one idea that makes this document its own. Then keep to it on every page.
- Size makes the order: titles clearly bigger than text, text at 10 to 12pt on paper (14px or more on wide screen pages), lines under 80 characters, generous margins, things lined up with each other.
- Show it when a picture, a diagram, a chart (charts skill) or a table says it faster. Text that must be read stays plain and readable.
- Structure carries meaning: number steps, not everything; a box only around what belongs together.
- What makes a page look machine-made: the same rounded card everywhere, a coloured stripe on every box, small capitals over every heading, gradients for decoration, everything centred, default blue. A sample or their words asking for one of these wins.

## Make it

```html
<style>
@page { size: 1280px 720px; margin: 0 }          /* any size: A4, A4 landscape, Letter, the sample's own */
.page { width: 1280px; height: 720px; position: relative; overflow: hidden; break-after: page }
</style>
<section class="page"> ... </section>
```
- Designed pages: one `<section class="page">` each, the paper's exact size, as above. Long running text (a contract, a report): no sections, `@page { size: A4; margin: 22mm 20mm }`, let it flow, `break-inside: avoid` on tables, figures and headings' company; page numbers with `@page { @bottom-right { content: counter(page) } }`.
- Pictures by full path. Fonts by name: ones on this computer and Google Fonts load by themselves. Icons if you want them: `<i data-icon="calendar"></i>`, coloured and sized like text (`page.py icons <word>`).
- Many pages: write a small program that makes the HTML from your content, so a change to the look is one edit.

`python3 /work/emplio/skillset/_kit/page.py make /work/tmp/<name>.html --out /work/out/<name>`

It says what broke (text off the page, a missing picture, a page too many). Fix all of it.

## Look, then send

The first go always has something wrong. The tool gives the line that shows every page big enough to read: run it, all of it, each time (the picture of all pages together is only for how they go with each other). Look as if someone else made it: cut or overlapping text, a marker off its button or with another step's number, a screenshot too small to read, a lonely heading at the bottom, empty halves, low contrast, one page unlike the rest. Fix, make it again, look again. Then send the PDF.

Send it once, finished. A part you can't get yet (it waits for their OK, a sign-in, a site that's down): do all the others, end your reply, and finish the document when that comes. If it never will, leave the part out and say so in your message: the document itself never says what's missing, pending or not captured.

## Word or Google Docs

They want Word, or will edit it: the same HTML, with `--docx` on the end of the make command. Out come a real Word file (text, headings, lists and tables they can edit) and its PDF.
- Plain running HTML: h1 to h3, p, ul/ol, table, img. No `.page` sections, columns, flex, grid or things placed by position: Word drops them.
- On every page: `<div title="header"><p><img src="/full/path/logo.png" height="36"></p></div>` first in the body, `<div title="footer"><p>Page <sdfield type="page"></sdfield></p></div>` last.
- A new page: `style="page-break-before: always"` on its heading. Fonts everyone has (Arial, Calibri, Georgia), unless their brand says otherwise.

A Word file they sent to fill or change: python-docx on that file, keeping its styles, then `soffice --headless --convert-to pdf` and look.
