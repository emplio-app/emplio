---
name: spreadsheets
description: Read messy Excel or CSV files safely, and make clean, formatted spreadsheets with real formulas and charts. Use for any Excel, sheet, CSV, tracker, list or table work.
---

# Spreadsheets

## Reading one

Always look before you touch it: `python3 /work/emplio/skillset/spreadsheets/sheet.py inspect <file>` shows each sheet, the real header row (often not row 1), column types, formulas, merged cells and errors.
Then read in `python(...)` with pandas using that header row (`header=<row - 1>`), or `from sheet import read; rows = read(path)` for dicts.
- Indian numbers like "1,23,456" and "₹" are text until cleaned; dates may be text or Excel numbers. Check a few values before adding up.
- Say which sheet and rows you used in your answer.

## Making one

```js
await python(`
import sys; sys.path.insert(0, "/work/emplio/skillset/spreadsheets")
from sheet import Book
b = Book()   # header colour from the brand
b.table("Fees", ["Client", "Form", "Due", "Fee"], rows, formats={"Due": "date", "Fee": "inr"}, total=["Fee"])
b.chart("Fees", "bar", x="Client", y="Fee", title="Fee by client")
b.save("/work/out/fees.xlsx")
`, { data: { rows } })
```
- rows: lists or dicts. Text like "₹1,23,456" or "2026-12-20" becomes a real number or date.
- formats: text, int, number, money, inr (1,23,456 grouping), usd, eur, gbp, pct (0.25 shows 25%), date, datetime.
- Totals are live formulas (they ignore filtered-out rows). Any other calculation: write it as a formula ("=C2*D2"), never a number you worked out, so the sheet stays right when someone edits it.
- One table per sheet, header in one row, no merged cells, no blank rows inside: it filters, sorts and imports cleanly.

## Changing someone's sheet

Keep their layout: openpyxl in `python(...)`, `load_workbook(path)` (not data_only, which drops formulas), change only the cells needed, save as a new file in /work/out/.

## Before sending

`python3 /work/emplio/skillset/spreadsheets/sheet.py check <file>` recalculates and lists every #REF!, #DIV/0!, #NAME?. Fix all of them. Then send.
