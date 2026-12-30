---
name: spreadsheets
description: Read messy Excel or CSV files safely, and make clean, formatted spreadsheets with real formulas and charts. Use for any Excel, sheet, CSV, tracker, list or table work.
---

# Spreadsheets

## Reading one

Always look before you touch it: `python3 /work/emplio/skillset/spreadsheets/sheet.py inspect <file>` shows each sheet, the real header row (often not row 1), column types, formulas, merged cells and errors.
Then read in `python(...)` with pandas using that header row (`header=<row - 1>`).
- Indian numbers like "1,23,456" and "₹" are text until cleaned; dates may be text or Excel numbers. Check a few values before adding up.
- Say which sheet and rows you used in your answer.

## Making one

Write it with openpyxl in `python(...)`, laid out for what it's for. A sample or a format they gave (their columns, a portal's layout) is followed exactly: same sheets, order, headings and look.
- Real values: numbers and dates as numbers and dates, never as text. Any calculation is a formula ("=C2*D2", "=SUBTOTAL(109,D2:D90)" for a total that respects filters), never a number you worked out. What someone may change (a rate, a date) sits in its own labelled cell.
- Number formats: `#,##0.00`; `0.0%`; `dd mmm yyyy`; rupees with lakh commas `[>=10000000]"₹"##\,##\,##\,##0;[>=100000]"₹"##\,##\,##0;"₹"#,##0`.
- A list to filter or import: one table a sheet, headings in one row, no merged cells or blank rows inside, header frozen, filter on. A report to read: lay it out as it reads best.
- Widths that show every value (`####` means too narrow). Colour with a purpose, from their brand if it has one.
- Charts: openpyxl's own, so they follow the numbers.
- Text from outside that starts with =, +, - or @ goes in as text, not as a formula.

## Changing someone's sheet

Keep their layout: `load_workbook(path)` (not data_only, which drops formulas), change only the cells needed, match how the cells around them look, save as a new file in /work/out/.

## Before sending

`python3 /work/emplio/skillset/spreadsheets/sheet.py check <file>` recalculates and lists every #REF!, #DIV/0!, #NAME?. Fix all of them. Check two totals against the source. For one that's meant to be read, look at it too: `soffice --headless --convert-to pdf`, then `emplio view`. Then send.
