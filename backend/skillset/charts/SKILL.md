---
name: charts
description: Make a chart or graph as a picture for a document, a deck or the chat. Use for any chart, graph or trend.
---

# Charts

You design the chart; nothing is preset. Matplotlib to a PNG at 200 dpi or more, or inline SVG when it goes in a page you're writing in HTML.

1. What does it have to say? One sentence. That sentence is the title ("Fees doubled after March"), and the chart is the simplest one that shows it. A number or a small table that says it better: use that instead.
2. Pick the form by the question: change over time, a line; comparing things, bars sorted by size; parts of a whole, one stacked bar or a donut with up to five parts; two measures against each other, a scatter. Two scales on one chart mislead: make two charts.
3. Draw attention with one strong colour on what matters and quiet ones for the rest. Colours and fonts are those of the page it goes on (the sample's, the client's or the business's brand).
4. Label directly on the lines and bars, not in a legend, when there's room. Units on it. Take away grid lines, borders and ticks nobody reads. Bars start at zero.
5. Numbers as the reader writes them: ₹1,23,456, lakh and crore for India. The font must have the ₹ sign: DM Sans and Noto Sans in /work/emplio/skillset/_kit/fonts/ do (`matplotlib.font_manager.fontManager.addfont(path)`).
6. Every value from the data, worked out in code. Check two of them against the source.
7. `emplio view` it at the size it will be used: overlapping labels, cut words, colours that look the same in grey. Fix and look again.

In an Excel file, use a real Excel chart instead (spreadsheets skill), so it changes with the numbers.
