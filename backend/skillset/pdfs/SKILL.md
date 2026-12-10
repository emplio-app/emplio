---
name: pdfs
description: Work with PDF files - read text and tables, merge, split, rotate, delete or reorder pages, fill PDF forms, stamp DRAFT, add a signature image, turn photos into a PDF. Use whenever a PDF is read or changed.
---

# PDFs

One tool for all of it: `python3 /work/emplio/skillset/pdfs/pdftool.py <command> ...` (no command: the full list). It never changes the original: give `--out` a new name in /work/out/.

| To | Run |
|---|---|
| see what it is (pages, scanned or not, form fields) | `info file.pdf` - always first |
| read it | `text file.pdf --pages 2-4` |
| tables | `tables file.pdf` (ruled tables; otherwise `text` keeps columns lined up) |
| join (PDFs and photos, in order) | `merge /work/out/all.pdf a.pdf scan.jpg b.pdf` |
| take some pages | `split file.pdf --pages 1-3,7 --out part.pdf` |
| one file per page | `burst file.pdf --out /work/out/pages` |
| turn, remove, reorder pages | `rotate --pages 2 --angle 90`, `delete --pages 4`, `reorder --order 3,1,2` (each with --out) |
| fill a form | `fields form.pdf` → write /work/tmp/values.json with those exact names → `fill form.pdf /work/tmp/values.json --out filled.pdf` |
| mark it | `stamp file.pdf --text DRAFT --out draft.pdf` |
| put a signature on it | `sign file.pdf --image sign.png --page last --at 380,90 --width 140 --out signed.pdf` |
| look at pages | `pictures file.pdf --out /work/tmp/pages` then `emplio view` |
| smaller file | `compress file.pdf --out smaller.pdf` |
| remove a password they gave you | `unlock file.pdf --password ... --out open.pdf` |

- Scanned pages have no text: look at them (`emplio view`) and read what you see.
- Checkboxes take the value `fields` lists (often "/Yes"). Add `--flatten` when the filled form goes to someone who shouldn't change it.
- Signing: only with a signature image the person gave you for this, and only where they said. Look at the page first to find the spot (--at is in points from the bottom-left; A4 is 595 x 842).
- Check the result with `emplio view` before sending.
- Making a new PDF (a report, letter, deck)? Use the documents or slides skill instead.
