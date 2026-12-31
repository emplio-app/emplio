"""Brand: the business's logo, colours and fonts, saved once so every deck, document and sheet uses them.

    python3 brand.py show                                  what is saved now
    python3 brand.py from-site https://northwind.example   read the website: colours, fonts, logo candidates (pictures to look at)
    python3 brand.py from-file logo.png                    colours from a logo or a document picture
    python3 brand.py save --name "Northwind" --primary "#1A613F" --logo /work/tmp/brand/logo-1.png [--accent ..] [--background ..]
                          [--text ..] [--heading-font "DM Sans"] [--body-font "DM Sans"] [--logo-on-dark ..] [--website ..] [--to path]

save writes company/knowledge/brand.md and copies the logo next to it (company/knowledge/brand/).
"""
from __future__ import annotations

import collections
import html as htmllib
import os
import re
import shutil
import sys
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_kit"))
import kit  # noqa: E402

UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
WORK = os.path.join(kit.ROOT, "tmp", "brand")
SYSTEM_FONTS = {"inherit", "initial", "sans-serif", "serif", "monospace", "system-ui", "-apple-system", "blinkmacsystemfont", "segoe ui", "roboto",
                "helvetica", "helvetica neue", "arial", "ui-sans-serif", "ui-serif", "ui-monospace", "apple color emoji", "segoe ui emoji",
                "segoe ui symbol", "noto color emoji", "var", "cursive", "fantasy", "emoji", "math", "courier new", "menlo", "monaco", "consolas",
                "sfmono-regular", "liberation mono", "times new roman", "georgia", "times"}


def _get(url, limit=4_000_000):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=20) as r:
        data = r.read(limit)
        return data, r.headers.get("Content-Type", ""), r.geturl()


def _grey(c):
    r, g, b = c
    return max(r, g, b) - min(r, g, b) < 18


def _hex_colors(css):
    out = []
    for m in re.finditer(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b", css):
        h = m.group(1)
        if len(h) == 3:
            h = "".join(ch * 2 for ch in h)
        out.append(kit.rgb("#" + h))
    for m in re.finditer(r"rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)", css):
        out.append(tuple(min(255, int(v)) for v in m.groups()))
    return out


def _as_shown(page, at, site, to):
    """A logo drawn in the page's own code, as the site shows it: its colours, font and shapes come from the site's styles,
    which a copy of the drawing alone loses. Everything else on the page is hidden; no script of the site runs."""
    import page as pagetool
    from PIL import Image
    hide = ("<meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'none'; frame-src 'none'; object-src 'none'\"><base href=\"%s\">" % htmllib.escape(site),
            "<style>html,body{background:none!important}*{visibility:hidden!important;animation:none!important;transition:none!important}"
            ":not([data-logo-shot] *){opacity:1!important;filter:none!important}"
            "[data-logo-shot],[data-logo-shot] *,symbol,symbol *,defs,defs *{visibility:visible!important}</style>")
    doc = page[:at + 4] + " data-logo-shot" + page[at + 4:]
    doc = re.sub(r"<script\b[\s\S]*?</script>", "", doc, flags=re.I)
    doc = re.sub(r"(<head[^>]*>)", lambda m: m.group(1) + "<meta charset='utf-8'>" + hide[0], doc, count=1, flags=re.I)
    doc = doc.replace("</body>", hide[1] + "</body>", 1) if "</body>" in doc else doc + hide[1]
    src, shot = os.path.join(WORK, "shown.html"), os.path.join(WORK, "shown.png")
    with open(src, "w", encoding="utf-8") as f:
        f.write(doc)
    if os.path.exists(shot):
        os.remove(shot)
    # web security off so the site's own fonts load from here; safe as nothing on the page can run
    pagetool.run_chrome(["--disable-web-security", "--default-background-color=00000000", "--force-device-scale-factor=5", "--virtual-time-budget=8000",
                         "--screenshot=" + shot, pagetool.url(src)], size=(1440, 700), timeout=60)
    im = Image.open(shot).convert("RGBA")
    box = im.getchannel("A").getbbox()
    if not box or box[2] - box[0] < 40:
        return ""
    im.crop(box).save(to)
    return to


def trim(path):
    """A logo file without the empty space around it: with it, the logo comes out small and off its line."""
    if path.lower().endswith(".svg"):
        return
    from PIL import Image, ImageChops
    im = Image.open(path)
    full = im.convert("RGBA")
    box = full.getchannel("A").getbbox()
    if box == (0, 0) + im.size:  # no see-through edge: a plain one, the colour of all four corners
        flat = full.convert("RGB")
        w, h = flat.size
        corners = [flat.getpixel(p) for p in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1))]
        if any(max(abs(a - b) for a, b in zip(c, corners[0])) > 8 for c in corners):
            return
        box = ImageChops.difference(flat, Image.new("RGB", flat.size, corners[0])).convert("L").point(lambda v: 255 if v > 12 else 0).getbbox()
    if box and (box[2] - box[0] < im.width * .97 or box[3] - box[1] < im.height * .97):
        im.crop(box).save(path)


def from_site(url):
    if not re.match(r"^https?://", url):
        url = "https://" + url
    os.makedirs(WORK, exist_ok=True)
    for f in os.listdir(WORK):
        if f.startswith("candidate-"):
            os.remove(os.path.join(WORK, f))
    try:
        raw, _, final = _get(url)
    except Exception as e:
        print(f"couldn't open {url}: {e}. If the site needs a real browser, open it in the computer's browser and take a screenshot, then run from-file on it.")
        return {}
    page = raw.decode("utf-8", "replace")
    found = {"website": final}
    m = re.search(r"<title[^>]*>(.*?)</title>", page, re.S | re.I)
    site_name = re.search(r'<meta[^>]+property=["\']og:site_name["\'][^>]+content=["\']([^"\']+)', page, re.I)
    found["name"] = htmllib.unescape(site_name.group(1) if site_name else (re.split(r"\s[|\-–·:]\s", m.group(1).strip())[0] if m else "")).strip()
    tc = re.search(r'<meta[^>]+name=["\']theme-color["\'][^>]+content=["\']([^"\']+)', page, re.I) or re.search(r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+name=["\']theme-color', page, re.I)
    # css: inline and up to 6 linked stylesheets
    css = "\n".join(re.findall(r"<style[^>]*>(.*?)</style>", page, re.S | re.I))
    css += "\n" + " ".join(re.findall(r'style=["\']([^"\']+)["\']', page))
    sheets = re.findall(r'<link[^>]+rel=["\']?stylesheet["\']?[^>]*>', page, re.I)
    hrefs = [re.search(r'href=["\']([^"\']+)', s) for s in sheets]
    fonts_links = []
    for h in [x.group(1) for x in hrefs if x][:6]:
        u = urllib.parse.urljoin(final, htmllib.unescape(h))
        if "fonts.googleapis.com" in u:
            fonts_links.append(u)
            continue
        try:
            css += "\n" + _get(u, 3_000_000)[0].decode("utf-8", "replace")
        except Exception:
            pass
    fonts_links += [htmllib.unescape(x) for x in re.findall(r'(https://fonts\.googleapis\.com/css2?\?[^"\'\s)]+)', page)]
    # colours: named brand variables first, then the most used non-grey colours
    named = {}
    for m in re.finditer(r"--([\w-]*(?:primary|brand|accent|main|theme)[\w-]*)\s*:\s*([^;}\n]+)", css, re.I):
        cs = _hex_colors(m.group(2))
        if cs and not _grey(cs[0]):
            named.setdefault(m.group(1), kit.hexs(cs[0]))
    counts = collections.Counter(c for c in _hex_colors(css) if not _grey(c))
    top = [("#" + kit.hexs(c)) for c, _ in counts.most_common(8)]
    found["theme color"] = tc.group(1) if tc else ""
    found["named colours"] = {k: "#" + v for k, v in list(named.items())[:8]}
    found["common colours"] = top
    # fonts: what body and headings use counts most; code fonts and fallbacks don't count
    fams = collections.Counter()
    for rule in re.finditer(r"([^{}]{1,300})\{([^{}]*)\}", css):
        sel, decl = rule.group(1).strip().lower(), rule.group(2)
        weight = 10 if re.search(r"(^|[\s,])(html|body|:root)\b", sel) else 6 if re.search(r"\bh[1-3]\b", sel) else 1
        for m in re.finditer(r"(?:font-family|--font[\w-]*)\s*:\s*([^;]+)", decl, re.I):
            first = m.group(1).split(",")[0].strip().strip("'\"")
            low = first.lower()
            if first and re.match(r"^[a-z]", low) and low not in SYSTEM_FONTS and not re.search(r"mono|code|fallback|icon|awesome|emoji|^var\(|weight|size", low):
                fams[first] += weight
    for u in fonts_links:
        for f in re.findall(r"family=([^&:]+)", urllib.parse.unquote(u)):
            fams[f.replace("+", " ")] += 5
    found["fonts"] = [f for f, _ in fams.most_common(5)]
    # logo candidates, best first: the picture in the header or the link home, named after the business; then icons
    host = urllib.parse.urlparse(final).netloc.lower().replace("www.", "").split(".")[0]
    words = {w for w in re.findall(r"[a-z0-9]{3,}", (found["name"] + " " + host).lower())}
    head_end = max((m.end() for m in re.finditer(r"</(header|nav)>", page[:300_000], re.I)), default=0)
    scored = []
    for m in re.finditer(r"<img[^>]+>|<svg[^>]*>.*?</svg>", page, re.S | re.I):
        tag = m.group(0)
        is_svg = tag[:4].lower() == "<svg"
        if is_svg and len(tag) > 200_000:
            continue
        head = tag[:600].lower()
        before = page[max(0, m.start() - 300):m.start()].lower()
        score = 0
        if re.search(r"logo|brand", head):
            score += 3
        if any(w in head for w in words):
            score += 5
        if m.start() < head_end or m.start() < len(page) * 0.08:
            score += 4
        if re.search(r'<a[^>]+href=["\'](/|\./|https?://[^"\']*' + re.escape(host) + r'[^"\'/]*/?)["\'][^>]*>\s*(<[^>]+>\s*)*$', before):
            score += 4
        if score < 4:
            continue
        if is_svg:
            scored.append((score, ("inline-svg", tag, m.start())))
        else:
            src = re.search(r'\ssrc=["\']([^"\']+)', tag)
            if src:
                scored.append((score, src.group(1)))
    for rel, sc in (("apple-touch-icon", 3), ("icon", 2), ("shortcut icon", 2), ("mask-icon", 1)):
        for mm in re.finditer(r'<link[^>]+rel=["\']' + rel + r'["\'][^>]*>', page, re.I):
            h = re.search(r'href=["\']([^"\']+)', mm.group(0))
            if h:
                scored.append((sc, h.group(1)))
    og = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)', page, re.I)
    if og:
        scored.append((1, og.group(1)))
    scored.sort(key=lambda t: -t[0])  # stable: page order within a score
    cands = [c for _, c in scored]
    saved, seen = [], set()
    for c in cands:
        if len(saved) >= 8:
            break
        try:
            if isinstance(c, tuple):
                data, ext = c[1].encode(), ".svg"
                if 'xmlns=' not in c[1][:300]:
                    data = c[1].replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"', 1).encode()
            else:
                u = urllib.parse.urljoin(final, htmllib.unescape(c))
                if u in seen or u.startswith("data:"):
                    continue
                seen.add(u)
                data, ctype, _ = _get(u, 5_000_000)
                ext = ".svg" if "svg" in ctype or u.lower().split("?")[0].endswith(".svg") else os.path.splitext(urllib.parse.urlparse(u).path)[1].lower() or ".png"
                if ext not in (".svg", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".gif"):
                    ext = ".png"
            p = os.path.join(WORK, f"candidate-{len(saved) + 1}{ext}")
            with open(p, "wb") as f:
                f.write(data)
            png = ""
            if isinstance(c, tuple) and saved and re.search(r"<(text|use)\b", c[1]):
                continue  # words and borrowed shapes come out wrong without the site's styles
            if isinstance(c, tuple) and not saved:  # the best guess: the browser is slow, and the rest are mostly icons
                try:
                    png = _as_shown(page, c[2], final, os.path.join(WORK, f"candidate-{len(saved) + 1}.png"))
                except (Exception, SystemExit):
                    pass
            png = png or _as_png(p)
            if png:
                import hashlib
                from PIL import Image
                digest = hashlib.md5(Image.open(png).convert("RGBA").resize((48, 48)).tobytes()).hexdigest()
                if digest in seen:
                    continue
                seen.add(digest)
                saved.append(png)
        except Exception:
            continue
    found["logo candidates"] = saved
    if saved:
        sheet = kit.contact_sheet(saved, os.path.join(WORK, "logo-candidates.png"), cols=4)
        found["candidates picture"] = sheet
        lc = []
        for p in saved[:3]:
            lc += [c for c in kit.logo_colors(p) if c not in lc]
        found["logo colours"] = lc[:5]
    found["suggested primary"] = _suggest(found)
    _print_found(found)
    return found


def _near(a, b, d=70):
    a, b = kit.rgb(a), kit.rgb(b)
    return sum((x - y) ** 2 for x, y in zip(a, b)) ** 0.5 < d


def _suggest(f):
    """The site's most used colour that is also in the logo; else the logo's main colour; else the theme colour."""
    logo = f.get("logo colours") or []
    for c in f.get("common colours") or []:
        if any(_near(c, l) for l in logo[:3]):
            return c
    if logo:
        return logo[0]
    tc = f.get("theme color") or ""
    if re.match(r"^#[0-9a-fA-F]{6}$", tc) and not _grey(kit.rgb(tc)):
        return tc.upper()
    return (f.get("common colours") or [""])[0]


def _as_png(p):
    """Any candidate (svg, ico, webp, jpg) as a PNG with a see-through background kept; '' if it isn't a picture."""
    from PIL import Image
    if p.endswith(".svg"):
        out = kit.svg_to_png(p, 800)
        if out:
            dst = os.path.splitext(p)[0] + ".png"
            shutil.copy(out, dst)
            return dst
        return ""
    try:
        im = Image.open(p)
        if getattr(im, "n_frames", 1) > 1 and p.endswith(".ico"):
            im.size = max(im.ico.sizes())
        im = im.convert("RGBA")
        if im.width < 16:
            return ""
        dst = os.path.splitext(p)[0] + ".png"
        im.save(dst)
        return dst
    except Exception:
        return ""


def _print_found(f):
    print(f"Website: {f.get('website')}")
    if f.get("name"):
        print(f"Name (from the page title): {f['name']}")
    if f.get("theme color"):
        print(f"Theme colour the site sets for phones: {f['theme color']}")
    if f.get("named colours"):
        print("Colours the site's own CSS names: " + ", ".join(f"{k} {v}" for k, v in f["named colours"].items()))
    if f.get("common colours"):
        print("Most used colours (not greys), most first: " + ", ".join(f["common colours"]))
    if f.get("logo colours"):
        print("Colours in the logo: " + ", ".join(f["logo colours"]))
    if f.get("suggested primary"):
        print(f"Suggested primary: {f['suggested primary']} (check it against the logo picture)")
    print("Fonts, most used first: " + (", ".join(f.get("fonts") or []) or "none found (system fonts)"))
    if f.get("logo candidates"):
        print("Logo candidates (best guess first):\n" + "\n".join(f"  {p}" for p in f["logo candidates"]))
        print(f"Look at them all at once: emplio view {f['candidates picture']}  (pick the full logo, not the small icon, on a see-through background if there is one)")
    else:
        print("No logo found on the page: ask for the logo file, or take a screenshot of the site and crop it.")
    print("Then save: python3 brand.py save --name ... --primary ... --logo ...")


def from_file(path):
    png = _as_png(path) if not path.lower().endswith(".png") else path
    cols = kit.logo_colors(png)
    print("Colours in it, most used first: " + ", ".join(cols))
    return cols


def save(fields, to=None):
    dest = to or os.path.join(kit.ROOT, "company", "knowledge", "brand.md")
    folder = os.path.join(os.path.dirname(dest), "brand")
    for k in ("primary", "accent", "background", "text"):
        v = fields.get(k)
        if v:
            v = v if v.startswith("#") else "#" + v
            if not re.match(r"^#[0-9A-Fa-f]{6}$|^#[0-9A-Fa-f]{3}$", v):
                raise SystemExit(f"{k} must be a colour like #1A613F, not {fields[k]!r}")
            fields[k] = v.upper()
    old = kit.load_brand(dest) if os.path.exists(dest) else {}
    for k in ("logo", "logo on dark"):
        v = fields.get(k)
        if v:
            if not os.path.exists(v):
                raise SystemExit(f"logo file not found: {v}")
            os.makedirs(folder, exist_ok=True)
            ext = os.path.splitext(v)[1].lower()
            name = ("logo" if k == "logo" else "logo-on-dark") + ext
            to = os.path.join(folder, name)
            if os.path.abspath(v) != os.path.abspath(to):
                shutil.copy(v, to)
            trim(to)
            fields[k] = "brand/" + name
    merged = {}
    for k in ("name", "website", "primary", "accent", "background", "text", "heading font", "body font", "logo", "logo on dark", "tagline", "voice"):
        v = fields.get(k) or (old.get(k) if old and old.get("found") and k not in ("logo", "logo on dark") else "")
        if k in ("logo", "logo on dark") and not v and old.get(k):
            v = os.path.relpath(old[k], os.path.dirname(dest)) if os.path.isabs(old[k]) and old[k].startswith(os.path.dirname(dest)) else ""
        if v:
            merged[k] = v
    for k in ("heading font", "body font"):
        if merged.get(k) and not kit.has_family(merged[k]):
            print(f"Note: {merged[k]} isn't on this computer or Google Fonts; slides and documents will use DM Sans instead.")
    p = merged.get("primary")
    if p:
        on_white = kit.contrast(kit.rgb(p), (255, 255, 255))
        if on_white < 3:
            print(f"Note: {p} is light ({on_white:.1f}:1 on white), so it is darkened for text and kept as is for fills.")
    lines = ["# Brand", "", "Used for every deck, document and spreadsheet Emplio makes. Change a line to change the look.", ""]
    for k, v in merged.items():
        lines.append(f"- {k[0].upper() + k[1:]}: {v}")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with open(dest, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print("Saved: " + dest)
    print("\n".join(lines[4:]))
    return dest


def show():
    path = kit.brand_file()
    if not path:
        print("No brand saved yet. Find it with: python3 brand.py from-site <website>")
        return
    print(path)
    print(open(path, encoding="utf-8").read())


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    cmd = argv[0]
    if cmd == "show":
        show()
    elif cmd == "from-site" and len(argv) > 1:
        from_site(argv[1])
    elif cmd == "from-file" and len(argv) > 1:
        from_file(argv[1])
    elif cmd == "save":
        fields, to, i = {}, None, 1
        while i < len(argv):
            a = argv[i]
            if a.startswith("--") and i + 1 < len(argv):
                k = a[2:].replace("-", " ")
                if k == "to":
                    to = argv[i + 1]
                else:
                    fields[k] = argv[i + 1]
                i += 2
            else:
                i += 1
        save(fields, to)
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
