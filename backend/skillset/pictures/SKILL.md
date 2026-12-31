---
name: pictures
description: Making or editing a picture: posts, banners, product shots, logos in a picture
---

# Pictures

A picture asked for (a post, a banner, a product shot) is made with `emplio image`, never drawn in code (Pillow, SVG, HTML screenshots).
Not these: charts (charts skill); diagrams, and real screenshots with numbers or boxes on them, which are part of a page you design in HTML (documents skill).

## Make one

`emplio image "<full description>" [--from <image>] [--ratio <w:h>] [--out /work/out/<name>.png]`
(in a program: `emplio.image("<description>", { from: "<image>", ratio: "16:9" })`). It lands in /work/out/, you see it, and it
shows in the chat by itself. `emplio image help` has every option.

## Describe it fully

The model only knows what you write. Say:
- what it's for and where it goes (an Instagram post, a website banner, a slide)
- the subject, what's happening, the setting
- style and mood (photo, flat illustration, 3D; warm, premium, playful), colours (the business's brand colours if known)
- any words that must appear, exactly, in quotes, and kept short
- what to leave out

Weak: "a banner for our sale". Strong: "A wide website banner for a curtain shop's winter sale: a cosy living
room with heavy cream linen curtains, soft morning light, warm beige and deep green tones, photo style. Large text
'Winter Sale, up to 30% off' on the left, clean sans-serif. No people."

## A real logo or photo

To include or edit one, pass it with `--from` (several allowed): the business's logo, a product photo, the picture
to change. Say in the description what to do with it ("put this logo bottom right, small"; "same photo, but the sofa
in navy"). Never redraw a logo from memory.

## Shape

`--ratio`: 1:1 (feed post), 4:5 (tall feed post), 9:16 (story, reel), 16:9 (banner, slide), 21:9 (wide header),
4:3, 3:4, 3:2, 2:3, 5:4. None: the model picks.

## Check and redo

Look at it before calling it done: the words spelt right, the logo intact, nothing odd (extra fingers, warped
text). Not right: make it again with a better description that says what to fix; don't patch it in code.
