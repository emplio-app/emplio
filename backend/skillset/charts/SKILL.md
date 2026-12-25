---
name: charts
description: Make clean, on-brand charts (column, bar, line, area, stacked, donut) as PNG and SVG, for chat, slides, documents and reports. Use for any chart, graph or plot.
---

# Charts

One call makes a chart in the business's brand colours and fonts (from brand.md), as a PNG to show or put in a deck or document, and an SVG.

```js
await python(`
import sys; sys.path.insert(0, "/work/emplio/skillset/charts")
from chart import chart
r = chart("column", ["Apr", "May", "Jun", "Jul"], {"Fees": [120000, 145000, 98000, 160000]},
          title="July fees are the best month yet", unit="inr", highlight="Jul", source="Zoho Books", out="/work/out/fees-by-month")
print(r["problems"])
`)
```
Or write the same fields to a JSON file: `python3 /work/emplio/skillset/charts/chart.py spec.json`.

## 1. Pick the chart by the question

| The question | kind |
|---|---|
| How does it change over time? (6+ points) | `line` (`area` for one total) |
| Compare a few months or periods | `column` |
| Compare categories, rank them, long names | `bar` (sorted biggest first by itself) |
| Parts of a total, over periods | `stacked` |
| Parts of one total, 2-6 parts | `donut` (more parts: bar, or group the small ones as "Other") |

Never 3D, never two y-axes, never a pie of more than 6.

## 2. Say one thing

- **title** is the message, in under 70 characters: "Renewals carry the year", not "Revenue by type".
- **highlight** the one bar, slice or line the title is about; the rest go grey. Use it whenever the title points at one thing.
- **unit**: `inr` (₹45 L, ₹1.2 Cr, Indian grouping), `usd`, `eur`, `gbp`, `pct` (0.25 is 25%), or leave it out for counts.
- **source**: where the numbers came from (the file, the app, "Our records, Apr-Jul"). Always for client-facing charts.
- **subtitle**: the period or the unit when the title doesn't say it.
- Up to 4 series side by side, up to 5 lines. More: split into small charts, or highlight one.
- Numbers only from data you have. Never fill a gap with a guess; leave the point out (None).

## 3. Check it

It prints PROBLEM lines (no title, too many slices, wrong kind for the data): fix them and make it again.
Then look: `emplio view /work/out/<name>.png`. Can you read the message in 5 seconds? Labels overlap? Fix and make it again.

## 4. Use it

- In chat: show the PNG.
- In a deck (slides skill): `<img class="shot" src="/work/out/<name>.png">`. Make it with `size=(1600, 900)` (the default) for a full slide, `(1200, 900)` beside text. On a dark slide: `dark=True`.
- In a document (documents skill): `![Fees by month](/work/out/<name>.png)`.
- In an Excel file: a native Excel chart is better there (spreadsheets skill, `b.chart(...)`), so it updates with the numbers.
