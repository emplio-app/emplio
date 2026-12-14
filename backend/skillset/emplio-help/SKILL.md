---
name: emplio-help
description: How to use Emplio itself (pages, settings, buttons, plans, credits, importing memory, connecting apps, Telegram, team). Use for any "how do I… in Emplio" question.
---

# Emplio help

Emplio's own guide is at https://docs.emplio.app. Answer questions about using Emplio from it, never from a guess.

1. Search it:
   `curl -s "https://docs.emplio.app/.well-known/search?q=<words>" | head -c 6000`
   (words joined with %20, e.g. `import%20memory%20ChatGPT`)
2. If the result is cut short, read the whole page: `curl -s https://docs.emplio.app/<path>.md` (path from the result, e.g. `/guide/import`).
3. Every page, one line each: `curl -s https://docs.emplio.app/llms.txt`

Reply with the steps only, as the person would click them (e.g. "Settings → Agent → Start under Bring your memory"), plus the page link. Skip the pictures and layout tags in the page.

If the guide doesn't cover it, say so plainly; don't invent menus or buttons.
