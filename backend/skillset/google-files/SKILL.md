---
name: google-files
description: Make a Google Doc, Google Sheet or Google Slides file in the person's Google Drive (designed, in their brand), or update one Emplio made. Use when they ask for a Google Doc/Sheet/Slides or work in Google.
---

# Google Docs, Sheets and Slides

Design it with Emplio's own skills, then turn the file into a Google one in their Drive. Never lay a Google Doc out by hand through the API: it comes out plain.

## 1. Google connected?

`emplio.apps.list()`: Google Docs or Google Sheets connected (either one can make all three kinds).
Neither: `emplio.apps.add("googledocs")` puts a Connect button in the chat. Meanwhile make the file (step 2) and send it as a PDF, so they're not waiting.

## 2. Make the file with the matching skill

| They want | Make | Skill |
|---|---|---|
| Google Doc | `.docx` | documents (`--formats docx,pdf`) |
| Google Sheet | `.xlsx` (or `.csv` for a plain list) | spreadsheets |
| Google Slides | `.pptx` | slides |

Charts go in as pictures (charts skill) in Docs and Slides; in a Sheet use the spreadsheet's own chart (`b.chart`), which Google keeps as a live chart.

## 3. Turn it into a Google file

```js
const f = await emplio.apps.run("googledocs.upload_drive_file", { file: { file: "/work/out/proposal-northwind.docx" }, convert: true });
console.log(f.name, f.webViewLink);
```
- Only Sheets connected: `googlesheets.upload_drive_file`, the same input.
- `name` to call it something else (default: the file's name without .docx). `folderId` for a folder Emplio made (`googledocs.create_drive_file`).
- Up to 5 MB. A bigger deck: fewer or smaller pictures.

## 4. Check it in Google, not on your computer

Google redraws the file, so look at its version: `googledocs.export_document_as_pdf` (a Doc) or `googlesheets.export_sheet_as_pdf` (a Sheet), then `emplio view` the PDF. Slides are pictures of your slides, so the slide pictures you already checked are what they'll see.
- Doc: headings, tables and pictures in place, one page still one page? A table that spilled: fewer columns, build again.
- Sheet: read a few cells back (`googlesheets.read_rows`): numbers are numbers, totals are formulas, ₹ shows.
- Fix the source file and upload again; delete nothing of theirs.

## 5. Tell them

One line with the link (`webViewLink`): "Your proposal is in your Google Drive: <link>". It's private to the Google account that connected; they share it from Google.
- Slides: each slide is a picture of the designed slide, with your speaker notes. Say so: text changes are made by asking you, not typed in Google Slides.
- Docs and Sheets are fully editable.

## Changing one later

Emplio can only see Google files it made (Google's rule for this connection), plus any whose link they send.
- A Doc: small edits with `googledocs.replace_all_text` / `googledocs.update_document_markdown`; a redesign: build the .docx again and upload as a new version, then tell them which link is the new one.
- A Sheet: `googlesheets.append_rows`, `googlesheets.upsert_rows`, `googlesheets.batch_update` change it in place, so their link and edits stay.
- Find it: `googledocs.search_documents` / `googlesheets.search_spreadsheets` by name.
