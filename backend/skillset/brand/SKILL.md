---
name: brand
description: Find and save the business's logo, colours and fonts (from its website, a logo file or a document), so every deck, document and sheet Emplio makes looks like theirs. Use before the first deck or document, or when asked about the brand.
---

# Brand

Saved once in `/work/company/knowledge/brand.md` (+ the logo in company/knowledge/brand/); the slides, documents and spreadsheets skills read it by themselves.

1. What's saved now: `python3 /work/emplio/skillset/brand/brand.py show`. Already right? Stop.
2. Find it. The website is usually in company/README.md or the person's email domain.
   - `python3 /work/emplio/skillset/brand/brand.py from-site <website>` prints colours, fonts, a suggested main colour, and saves logo candidates.
   - Look at the candidates picture it names (`emplio view ...`). Pick the full logo (name + mark), not a small square icon and not another company's logo. Clear background is best.
   - No good candidate, or its colours look wrong (a logo drawn by the site's code can lose its colours)? Open the site in the browser, take a screenshot, crop the logo with Pillow, save it as PNG in /work/tmp/brand/. Or ask the person for the logo file.
   - From a logo file or a letterhead: `brand.py from-file <picture>` gives its colours.
3. Choose:
   - Primary: the main colour of the logo or the site's buttons, not a library default blue and not a grey.
   - Accent (optional): a second brand colour, only if the brand clearly has one.
   - Background and text: only if the brand uses an off-white or a dark look; otherwise leave them.
   - Fonts: the site's own heading/body fonts if listed (Google Fonts names work); else leave them.
4. Save:
   `python3 /work/emplio/skillset/brand/brand.py save --name "Northwind" --website northwind.example --primary "#1A613F" --logo /work/tmp/brand/candidate-1.png`
   Add `--logo-on-dark <file>` if they have a white version for dark backgrounds.
   company/knowledge/ is changed by the owner or an admin. If you can't write there, save with `--to /work/me/notes/brand.md` and tell them it is ready for an admin to move.
5. Check it: build one slide (slides skill) and look at it. Logo crisp and the colour right? Done. Tell the person in one line what you saved.
