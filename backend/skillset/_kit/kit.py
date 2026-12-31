"""Emplio's drawing kit, shared by the slides and documents skills.

One layout, three outputs: a picture to check (PNG), a PDF to send and a PowerPoint to edit. Everything is
measured with the real font files shipped here, so text that fits in the preview fits in the PDF too.
Works on Python 3.9+ with Pillow; reportlab and python-pptx are installed on first use when missing.
"""
from __future__ import annotations

import site as usersite
import importlib
import os
import re
import struct
import subprocess
import sys
from dataclasses import dataclass, field

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, "fonts")
# <root>/emplio/skillset/_kit/kit.py: the folder that holds company/, me/, out/ and tmp/ (/work on the cloud computer)
ROOT = os.environ.get("EMPLIO_WORK") or os.path.abspath(os.path.join(HERE, "..", "..", ".."))
if not os.path.isdir(os.path.join(ROOT, "company")) and os.path.isdir("/work/company"):
    ROOT = "/work"


def ensure(module: str, package: str | None = None):
    """Import a library, installing it first if this computer doesn't have it yet."""
    try:
        return importlib.import_module(module)
    except ImportError:
        pass
    pkg = package or module
    if pkg == "reportlab" and sys.version_info < (3, 10):
        pkg = "reportlab==4.2.5"  # newer ones refuse Python 3.9 (macOS's own)
    site = os.path.join(ROOT, "tmp", ".emplio", "site")
    cmd = [sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check"]
    cmd += ["--target", site] if os.path.isdir(site) else ["--user"]
    try:
        subprocess.run(cmd + [pkg], check=True, timeout=300, capture_output=True)
    except subprocess.CalledProcessError:
        subprocess.run(cmd + ["--break-system-packages", pkg], check=True, timeout=300, capture_output=True)
    # the person's own folder of libraries isn't looked in when this very install made it
    for folder in (site, usersite.getusersitepackages()):
        if os.path.isdir(folder) and folder not in sys.path:
            sys.path.insert(0, folder)
    importlib.invalidate_caches()
    return importlib.import_module(module)


ensure("PIL", "Pillow")


# ---------------------------------------------------------------- colours

def rgb(c) -> tuple:
    if isinstance(c, tuple):
        return c
    c = c.strip().lstrip("#")
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def hexs(c) -> str:
    return "%02X%02X%02X" % rgb(c)


def mix(a, b, t: float) -> tuple:
    """a moved t of the way towards b."""
    a, b = rgb(a), rgb(b)
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def luminance(c) -> float:
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in rgb(c))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b) -> float:
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def readable_on(bg, light=(255, 255, 255), dark=(26, 24, 21)):
    return light if contrast(light, bg) >= contrast(dark, bg) else dark


# ---------------------------------------------------------------- fonts

FAMILIES = {
    "DM Sans": "DMSans",
    "Source Serif 4": "SourceSerif4",
    "Noto Sans": "NotoSans",
}
FALLBACKS = ["Noto Sans"]  # for characters the brand font lacks (₹, arrows, Greek, Cyrillic)
_extra: dict = {}  # family -> {style: path}, fonts found on this computer or downloaded


def _style(bold: bool, italic: bool) -> str:
    return ("Bold" if bold else "") + ("Italic" if italic else "") or "Regular"


def font_file(family: str, bold=False, italic=False) -> str:
    """The TTF for a family and style; the regular face when that style is missing."""
    style = _style(bold, italic)
    if family in FAMILIES:
        for s in (style, "Bold" if bold else "Regular", "Regular"):
            p = os.path.join(FONTS, f"{FAMILIES[family]}-{s}.ttf")
            if os.path.exists(p):
                return p
    faces = _extra.get(family) or find_font(family)
    if faces:
        return faces.get(style) or faces.get("Bold" if bold else "Regular") or next(iter(faces.values()))
    return font_file("DM Sans", bold, italic)


def has_family(family: str) -> bool:
    return family in FAMILIES or bool(_extra.get(family) or find_font(family))


def find_font(family: str) -> dict:
    """A family installed on this computer, or downloaded once from Google Fonts into the cache."""
    if family in _extra:
        return _extra[family]
    from PIL import ImageFont
    faces: dict = {}
    dirs = [os.path.expanduser("~/Library/Fonts"), "/Library/Fonts", "/System/Library/Fonts", "/usr/share/fonts",
            os.path.expanduser("~/.fonts"), os.path.expanduser("~/.local/share/fonts"), _cache()]
    want = family.lower().replace(" ", "")
    for d in dirs:
        for base, _, files in os.walk(d):
            for f in files:
                if not f.lower().endswith((".ttf", ".otf")) or want[:4] not in f.lower().replace(" ", "").replace("-", ""):
                    continue
                p = os.path.join(base, f)
                try:
                    fam, sub = ImageFont.truetype(p, 10).getname()
                except Exception:
                    continue
                # some fonts have no name of their own
                if (fam or "").lower().replace(" ", "") != want:
                    continue
                s = (sub or "Regular").replace(" ", "")
                s = {"Regular": "Regular", "Bold": "Bold", "Italic": "Italic", "BoldItalic": "BoldItalic", "Book": "Regular", "Roman": "Regular"}.get(s)
                if s and s not in faces:
                    faces[s] = p
    if not faces:
        faces = _download(family)
    _extra[family] = faces
    return faces


def _cache() -> str:
    d = os.path.join(os.path.expanduser("~"), ".cache", "emplio-fonts")
    os.makedirs(d, exist_ok=True)
    return d


def _download(family: str) -> dict:
    """Google Fonts serves TrueType to old browsers: regular and bold, upright and italic."""
    import urllib.request
    url = "https://fonts.googleapis.com/css2?family=" + family.replace(" ", "+") + ":ital,wght@0,400;0,700;1,400;1,700"
    ua = "Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534.30 (KHTML, like Gecko) Safari/534.30"
    try:
        css = urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": ua}), timeout=20).read().decode()
    except Exception:
        return {}
    faces = {}
    # the last block of each style is the Latin one
    for style, weight, src in re.findall(r"font-style: (\w+);\s*font-weight: (\d+);[\s\S]*?src: url\(([^)]+)\)", css):
        s = _style(weight == "700", style == "italic")
        p = os.path.join(_cache(), f"{family.replace(' ', '')}-{s}.ttf")
        try:
            urllib.request.urlretrieve(src, p)
            faces[s] = p
        except Exception:
            pass
    return faces


_cmaps: dict = {}


def cmap(path: str) -> set:
    """The characters a TrueType file can draw (cmap formats 4 and 12)."""
    if path in _cmaps:
        return _cmaps[path]
    data = open(path, "rb").read()
    num = struct.unpack(">H", data[4:6])[0]
    off = None
    for i in range(num):
        tag, _, o, _ = struct.unpack(">4sIII", data[12 + 16 * i: 28 + 16 * i])
        if tag == b"cmap":
            off = o
    chars: set = set()
    if off is not None:
        n = struct.unpack(">H", data[off + 2: off + 4])[0]
        subs = [struct.unpack(">HHI", data[off + 4 + 8 * i: off + 12 + 8 * i]) for i in range(n)]
        subs.sort(key=lambda s: {(3, 10): 0, (0, 4): 1, (3, 1): 2, (0, 3): 3}.get((s[0], s[1]), 9))
        for pid, eid, so in subs:
            t = off + so
            fmt = struct.unpack(">H", data[t: t + 2])[0]
            if fmt == 4:
                segx2 = struct.unpack(">H", data[t + 6: t + 8])[0]
                seg = segx2 // 2
                ends = struct.unpack(">%dH" % seg, data[t + 14: t + 14 + segx2])
                starts = struct.unpack(">%dH" % seg, data[t + 16 + segx2: t + 16 + 2 * segx2])
                for a, b in zip(starts, ends):
                    if a != 0xFFFF:
                        chars.update(range(a, b + 1))
                break
            if fmt == 12:
                ng = struct.unpack(">I", data[t + 12: t + 16])[0]
                for g in range(ng):
                    a, b, _ = struct.unpack(">III", data[t + 16 + 12 * g: t + 28 + 12 * g])
                    chars.update(range(a, b + 1))
                break
    _cmaps[path] = chars
    return chars


_pil: dict = {}
UNIT = 200  # fonts are measured at this size and scaled: sizes in between stay exact


def pil_font(path: str, px: float):
    from PIL import ImageFont
    key = (path, round(px * 4))
    if key not in _pil:
        _pil[key] = ImageFont.truetype(path, max(1, round(px)))
    return _pil[key]


def metrics(path: str) -> tuple:
    """Ascent and descent as parts of the font size."""
    a, d = pil_font(path, UNIT).getmetrics()
    return a / UNIT, d / UNIT


@dataclass
class Style:
    family: str = "DM Sans"
    size: float = 16
    bold: bool = False
    italic: bool = False
    color: tuple = (26, 24, 21)
    tracking: float = 0  # extra space between letters, in points
    upper: bool = False


def segments(text: str, st: Style) -> list:
    """Split text into runs each drawn with one font file: the style's, or a fallback for characters it lacks."""
    main = font_file(st.family, st.bold, st.italic)
    have = cmap(main)
    out = []
    for ch in text:
        p = main
        if ord(ch) not in have and ch not in "\n\t":
            for fb in FALLBACKS:
                q = font_file(fb, st.bold, False)
                if ord(ch) in cmap(q):
                    p = q
                    break
        if out and out[-1][1] == p:
            out[-1][0] += ch
        else:
            out.append([ch, p])
    return [(t, p) for t, p in out]


def width(text: str, st: Style) -> float:
    if st.upper:
        text = text.upper()
    w = sum(pil_font(p, UNIT).getlength(t) * st.size / UNIT for t, p in segments(text, st))
    return w + st.tracking * len(text)  # like CSS letter-spacing: after every letter, spaces too


# ---------------------------------------------------------------- rich text and wrapping

INLINE = re.compile(r"(\*\*.+?\*\*|==.+?==|(?<![\w*])\*(?!\s).+?(?<!\s)\*(?![\w*]))")


def runs(text: str, st: Style, accent=None) -> list:
    """'Plain **bold** ==accent== *italic*' into (text, Style) runs."""
    out = []
    for part in INLINE.split(text or ""):
        if not part:
            continue
        s = Style(**st.__dict__)
        if part.startswith("**") and part.endswith("**") and len(part) > 4:
            part, s.bold = part[2:-2], True
        elif part.startswith("==") and part.endswith("==") and len(part) > 4:
            part = part[2:-2]
            if accent is not None:
                s.color = accent
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            part, s.italic = part[1:-1], True
        out.append((part, s))
    return out


def plain(text: str) -> str:
    return re.sub(r"\*\*(.+?)\*\*|==(.+?)==|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", lambda m: m.group(1) or m.group(2) or m.group(3), text or "")


@dataclass
class Line:
    pieces: list = field(default_factory=list)  # (x, text, Style)
    width: float = 0


def wrap(paragraph: list, max_w: float) -> list:
    """Greedy word wrap of runs; a word longer than the line is broken."""
    words = []
    for text, st in paragraph:
        for tok in re.split(r"(\s+)", text):
            if not tok:
                continue
            words.append((" " if tok.isspace() else tok, st))
    lines, cur = [], Line()
    pending_space = None
    for tok, st in words:
        if tok == " ":
            pending_space = st
            continue
        sp = width(" ", pending_space) if (pending_space and cur.pieces) else 0
        w = width(tok, st)
        if cur.pieces and cur.width + sp + w > max_w + 0.01:
            lines.append(cur)
            cur, sp = Line(), 0
        while not cur.pieces and w > max_w and len(tok) > 1:  # break a very long word
            cut = len(tok)
            while cut > 1 and width(tok[:cut], st) > max_w:
                cut -= 1
            cur.pieces.append((0, tok[:cut], st))
            cur.width = width(tok[:cut], st)
            lines.append(cur)
            cur, tok = Line(), tok[cut:]
            w = width(tok, st)
        cur.pieces.append((cur.width + sp, tok, st))
        cur.width += sp + w
        pending_space = None
    if cur.pieces or not lines:
        lines.append(cur)
    return lines


def balanced(paragraph: list, max_w: float) -> list:
    """Wrap into as few lines as greedy does, but with lines as even as possible (no lone last word)."""
    best = wrap(paragraph, max_w)
    if len(best) < 2:
        return best
    lo, hi = max_w * 0.4, max_w
    for _ in range(14):
        mid = (lo + hi) / 2
        if len(wrap(paragraph, mid)) <= len(best):
            hi = mid
        else:
            lo = mid
    return wrap(paragraph, hi)


@dataclass
class Block:
    """Text laid out in a box: what every backend draws."""
    x: float
    y: float
    w: float
    h: float
    paragraphs: list  # list of list of (text, Style)
    lines: list  # list of (paragraph index, Line)
    size: float
    leading: float  # line height in points
    gap: float  # space after each paragraph
    align: str = "left"
    valign: str = "top"
    bullets: bool = False
    bullet_color: tuple = (0, 0, 0)

    @property
    def text_h(self) -> float:
        n = len(self.lines)
        paras = len({p for p, _ in self.lines})
        return n * self.leading + max(0, paras - 1) * self.gap

    def placed(self):
        """Each line with its left x and baseline y."""
        top = self.y + {"top": 0, "middle": (self.h - self.text_h) / 2, "bottom": self.h - self.text_h}[self.valign]
        indent = self.size * 1.1 if self.bullets else 0
        y, last = top, None
        out = []
        for p, line in self.lines:
            if last is not None and p != last:
                y += self.gap
            st = line.pieces[0][2] if line.pieces else Style(size=self.size)
            asc, desc = metrics(font_file(st.family, st.bold, st.italic))
            base = y + (self.leading - (asc + desc) * self.size) / 2 + asc * self.size
            avail = self.w - indent
            x = self.x + indent + {"left": 0, "center": (avail - line.width) / 2, "right": avail - line.width}[self.align]
            out.append((x, base, line, p != last))
            last = p
            y += self.leading
        return out


class Overflow(Exception):
    pass


def layout(text, st: Style, x, y, w, h, *, min_size=None, leading=1.3, gap=0.5, align="left", valign="top", accent=None,
           balance=False, bullets=False, max_lines=None, what="text") -> Block:
    """Fit text into a box, shrinking the font down to min_size; Overflow says by how much it still misses."""
    texts = text if isinstance(text, list) else [text]
    texts = [t for t in texts if t is not None and str(t).strip() != ""]
    size = st.size
    floor = min_size or st.size
    while True:
        s = Style(**{**st.__dict__, "size": size})
        paras = [runs(str(t), s, accent) for t in texts]
        indent_w = size * 1.1 if bullets else 0
        lines = []
        for i, pr in enumerate(paras):
            ls = (balanced if balance else wrap)(pr, w - indent_w)
            lines += [(i, l) for l in ls]
        b = Block(x, y, w, h, paras, lines, size, size * leading, size * gap, align, valign, bullets, accent or s.color)
        fits = b.text_h <= h + 0.5 and (max_lines is None or len(lines) <= max_lines)
        if fits or size <= floor:
            if not fits:
                chars = len(plain(" ".join(map(str, texts))))
                raise Overflow(f"{what} doesn't fit: {len(lines)} lines even at {size:g}pt. "
                               f"Cut it to about {int(chars * h / max(b.text_h, 1) * 0.85)} characters (now {chars}), or split it.")
            return b
        size = max(floor, size - 1)


# ---------------------------------------------------------------- the canvas: what gets drawn

@dataclass
class Rect:
    x: float
    y: float
    w: float
    h: float
    fill: tuple | None = None
    line: tuple | None = None
    line_w: float = 1
    radius: float = 0
    shadow: bool = False
    oval: bool = False


@dataclass
class Rule:
    x1: float
    y1: float
    x2: float
    y2: float
    color: tuple = (0, 0, 0)
    w: float = 1


@dataclass
class Picture:
    x: float
    y: float
    w: float
    h: float
    path: str
    fit: str = "contain"  # contain: all of it shows; cover: fills the box, edges cut
    border: tuple | None = None


class Page:
    def __init__(self, w: float, h: float, bg=(255, 255, 255)):
        self.w, self.h, self.bg = w, h, rgb(bg)
        self.items: list = []
        self.notes = ""
        self.name = ""
        self.warnings: list = []

    def rect(self, x, y, w, h, **k):
        self.items.append(Rect(x, y, w, h, **k))

    def rule(self, x1, y1, x2, y2, color, w=1):
        self.items.append(Rule(x1, y1, x2, y2, rgb(color), w))

    def text(self, block: Block):
        self.items.append(block)
        return block

    def picture(self, x, y, w, h, path, fit="contain", border=None):
        self.items.append(Picture(x, y, w, h, path, fit, border))


def fitted(path: str, w: float, h: float, fit: str):
    """Where an image goes in a w x h box: (dx, dy, dw, dh) and, for cover, the crop as parts (l, t, r, b)."""
    from PIL import Image
    iw, ih = Image.open(path).size
    if fit == "cover":
        s = max(w / iw, h / ih)
        cw, ch = w / s, h / s
        l, t = (iw - cw) / 2 / iw, (ih - ch) / 2 / ih
        return (0, 0, w, h), (l, t, l, t)
    s = min(w / iw, h / ih)
    dw, dh = iw * s, ih * s
    return ((w - dw) / 2, (h - dh) / 2, dw, dh), None


# ---------------------------------------------------------------- picture (PNG)

def to_png(page: Page, path: str, scale: float = 2.0):
    from PIL import Image, ImageDraw, ImageFilter
    W, H = round(page.w * scale), round(page.h * scale)
    img = Image.new("RGB", (W, H), page.bg)
    for it in page.items:
        if isinstance(it, Rect):
            box = [it.x * scale, it.y * scale, (it.x + it.w) * scale, (it.y + it.h) * scale]
            if it.shadow:
                sh = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                sd = ImageDraw.Draw(sh)
                off = 3 * scale
                sd.rounded_rectangle([box[0], box[1] + off, box[2], box[3] + off], radius=it.radius * scale, fill=(20, 20, 20, 30))
                sh = sh.filter(ImageFilter.GaussianBlur(8 * scale))
                img.paste(sh, (0, 0), sh)
            d = ImageDraw.Draw(img)
            lw = max(1, round(it.line_w * scale)) if it.line else 0
            if it.oval:
                d.ellipse(box, fill=it.fill, outline=it.line, width=lw)
            elif it.radius:
                d.rounded_rectangle(box, radius=it.radius * scale, fill=it.fill, outline=it.line, width=lw)
            else:
                d.rectangle(box, fill=it.fill, outline=it.line, width=lw)
        elif isinstance(it, Rule):
            ImageDraw.Draw(img).line([it.x1 * scale, it.y1 * scale, it.x2 * scale, it.y2 * scale], fill=it.color, width=max(1, round(it.w * scale)))
        elif isinstance(it, Picture):
            (dx, dy, dw, dh), crop = fitted(it.path, it.w, it.h, it.fit)
            src = Image.open(it.path).convert("RGBA")
            if crop:
                iw, ih = src.size
                l, t, r, b = crop
                src = src.crop((round(l * iw), round(t * ih), round(iw - r * iw), round(ih - b * ih)))
            src = src.resize((max(1, round(dw * scale)), max(1, round(dh * scale))), Image.LANCZOS)
            img.paste(src, (round((it.x + dx) * scale), round((it.y + dy) * scale)), src)
            if it.border:
                ImageDraw.Draw(img).rectangle([(it.x + dx) * scale, (it.y + dy) * scale, (it.x + dx + dw) * scale, (it.y + dy + dh) * scale], outline=it.border, width=max(1, round(scale)))
        elif isinstance(it, Block):
            d = ImageDraw.Draw(img)
            for x, base, line, first in it.placed():
                if it.bullets and first and line.pieces:
                    r = it.size * 0.16
                    cy = base - it.size * 0.33
                    bx = it.x + it.size * 0.25
                    d.ellipse([(bx - r) * scale, (cy - r) * scale, (bx + r) * scale, (cy + r) * scale], fill=it.bullet_color)
                for px, text, st in line.pieces:
                    _draw_text(d, (x + px) * scale, base * scale, text, st, scale)
    img.save(path)
    return path


def _draw_text(d, x, y, text, st: Style, scale):
    if st.upper:
        text = text.upper()
    for t, p in segments(text, st):
        f = pil_font(p, st.size * scale)
        if st.tracking:
            for ch in t:
                d.text((x, y), ch, font=f, fill=st.color, anchor="ls")
                x += pil_font(p, UNIT).getlength(ch) * st.size * scale / UNIT + st.tracking * scale
        else:
            d.text((x, y), t, font=f, fill=st.color, anchor="ls")
            x += pil_font(p, UNIT).getlength(t) * st.size * scale / UNIT


# ---------------------------------------------------------------- PDF

def to_pdf(pages: list, path: str, title: str = "", author: str = ""):
    ensure("reportlab")
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas
    registered: dict = {}

    def fname(p):
        if p not in registered:
            n = "F%d_%s" % (len(registered), os.path.splitext(os.path.basename(p))[0].replace(" ", ""))
            pdfmetrics.registerFont(TTFont(n, p))
            registered[p] = n
        return registered[p]

    c = canvas.Canvas(path, pagesize=(pages[0].w, pages[0].h))
    c.setTitle(title)
    c.setAuthor(author)
    c.setCreator("Emplio")
    for pg in pages:
        c.setPageSize((pg.w, pg.h))
        H = pg.h
        c.setFillColorRGB(*[v / 255 for v in pg.bg])
        c.rect(0, 0, pg.w, pg.h, stroke=0, fill=1)
        for it in pg.items:
            if isinstance(it, Rect):
                if it.shadow:
                    for i, a in enumerate((0.035, 0.03, 0.025, 0.02)):
                        g = 1.5 + i * 2.2
                        c.setFillColorRGB(0, 0, 0, alpha=a)
                        c.roundRect(it.x - g / 2, H - it.y - it.h - 3 - g / 2, it.w + g, it.h + g, it.radius + g / 2, stroke=0, fill=1)
                    c.setFillAlpha(1)
                if it.fill:
                    c.setFillColorRGB(*[v / 255 for v in it.fill])
                if it.line:
                    c.setStrokeColorRGB(*[v / 255 for v in it.line])
                    c.setLineWidth(it.line_w)
                if it.oval:
                    c.ellipse(it.x, H - it.y - it.h, it.x + it.w, H - it.y, stroke=1 if it.line else 0, fill=1 if it.fill else 0)
                elif it.radius:
                    c.roundRect(it.x, H - it.y - it.h, it.w, it.h, it.radius, stroke=1 if it.line else 0, fill=1 if it.fill else 0)
                else:
                    c.rect(it.x, H - it.y - it.h, it.w, it.h, stroke=1 if it.line else 0, fill=1 if it.fill else 0)
            elif isinstance(it, Rule):
                c.setStrokeColorRGB(*[v / 255 for v in it.color])
                c.setLineWidth(it.w)
                c.line(it.x1, H - it.y1, it.x2, H - it.y2)
            elif isinstance(it, Picture):
                (dx, dy, dw, dh), crop = fitted(it.path, it.w, it.h, it.fit)
                from PIL import Image
                src = Image.open(it.path)
                if crop:
                    iw, ih = src.size
                    l, t, r, b = crop
                    src = src.crop((round(l * iw), round(t * ih), round(iw - r * iw), round(ih - b * ih)))
                c.drawImage(ImageReader(src), it.x + dx, H - it.y - dy - dh, dw, dh, mask="auto")
                if it.border:
                    c.setStrokeColorRGB(*[v / 255 for v in it.border])
                    c.setLineWidth(0.75)
                    c.rect(it.x + dx, H - it.y - dy - dh, dw, dh, stroke=1, fill=0)
            elif isinstance(it, Block):
                for x, base, line, first in it.placed():
                    if it.bullets and first and line.pieces:
                        c.setFillColorRGB(*[v / 255 for v in it.bullet_color])
                        c.circle(it.x + it.size * 0.25, H - (base - it.size * 0.33), it.size * 0.16, stroke=0, fill=1)
                    for px, text, st in line.pieces:
                        t = text.upper() if st.upper else text
                        xx = x + px
                        c.setFillColorRGB(*[v / 255 for v in st.color])
                        for seg, p in segments(t, st):
                            c.setFont(fname(p), st.size)
                            c.drawString(xx, H - base, seg, charSpace=st.tracking)
                            xx += pil_font(p, UNIT).getlength(seg) * st.size / UNIT + st.tracking * len(seg)
        c.showPage()
    c.save()
    return path


# ---------------------------------------------------------------- PowerPoint

EMU = 12700  # per point


def to_pptx(pages: list, path: str, title="", author="", fonts=("DM Sans", "DM Sans"), colors=None):
    ensure("pptx", "python-pptx")
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
    from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
    from pptx.oxml.ns import qn
    from pptx.util import Emu, Pt
    from lxml import etree

    prs = Presentation()
    prs.slide_width, prs.slide_height = Emu(round(pages[0].w * EMU)), Emu(round(pages[0].h * EMU))
    prs.core_properties.title = title
    prs.core_properties.author = author
    _theme(prs, fonts, colors)
    blank = prs.slide_layouts[6]
    E = lambda v: Emu(round(v * EMU))

    for pg in pages:
        s = prs.slides.add_slide(blank)
        s.background.fill.solid()
        s.background.fill.fore_color.rgb = RGBColor(*pg.bg)
        for it in pg.items:
            if isinstance(it, Rect):
                kind = MSO_SHAPE.OVAL if it.oval else (MSO_SHAPE.ROUNDED_RECTANGLE if it.radius else MSO_SHAPE.RECTANGLE)
                sh = s.shapes.add_shape(kind, E(it.x), E(it.y), E(it.w), E(it.h))
                if it.radius and not it.oval:
                    sh.adjustments[0] = min(0.5, it.radius / max(1, min(it.w, it.h)))
                if it.fill:
                    sh.fill.solid()
                    sh.fill.fore_color.rgb = RGBColor(*it.fill)
                else:
                    sh.fill.background()
                if it.line:
                    sh.line.color.rgb = RGBColor(*it.line)
                    sh.line.width = Pt(it.line_w)
                else:
                    sh.line.fill.background()
                sp = sh._element.spPr
                for el in sp.findall(qn("a:effectLst")):
                    sp.remove(el)
                eff = etree.SubElement(sp, qn("a:effectLst"))
                if it.shadow:
                    eff.append(etree.fromstring('<a:outerShdw xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" blurRad="190500" dist="38100" dir="5400000" algn="t" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="12000"/></a:srgbClr></a:outerShdw>'))
                # the shape's own style would add a theme shadow and text colour: drop it
                style = sh._element.find(qn("p:style"))
                if style is not None:
                    sh._element.remove(style)
            elif isinstance(it, Rule):
                ln = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, E(it.x1), E(it.y1), E(it.x2), E(it.y2))
                ln.line.color.rgb = RGBColor(*it.color)
                ln.line.width = Pt(it.w)
                style = ln._element.find(qn("p:style"))
                if style is not None:
                    ln._element.remove(style)
            elif isinstance(it, Picture):
                (dx, dy, dw, dh), crop = fitted(it.path, it.w, it.h, it.fit)
                pic = s.shapes.add_picture(it.path, E(it.x + dx), E(it.y + dy), E(dw), E(dh))
                if crop:
                    pic.crop_left, pic.crop_top, pic.crop_right, pic.crop_bottom = crop
                if it.border:
                    pic.line.color.rgb = RGBColor(*it.border)
                    pic.line.width = Pt(0.75)
            elif isinstance(it, Block):
                # PowerPoint wraps the text itself; the box is a little wider so a slightly wider stand-in font doesn't add lines
                extra = it.w * 0.03
                ax = {"left": 0, "center": extra / 2, "right": extra}[it.align]
                tb = s.shapes.add_textbox(E(it.x - ax), E(it.y), E(it.w + extra), E(it.h))
                tf = tb.text_frame
                tf.word_wrap = True
                tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
                tf.vertical_anchor = {"top": MSO_ANCHOR.TOP, "middle": MSO_ANCHOR.MIDDLE, "bottom": MSO_ANCHOR.BOTTOM}[it.valign]
                bodyPr = tf._txBody.find(qn("a:bodyPr"))
                for el in list(bodyPr):
                    bodyPr.remove(el)
                etree.SubElement(bodyPr, qn("a:noAutofit"))
                for i, para in enumerate(it.paragraphs):
                    p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                    p.alignment = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT}[it.align]
                    p.line_spacing = Pt(it.leading)
                    p.space_after = Pt(it.gap) if i < len(it.paragraphs) - 1 else Pt(0)
                    if it.bullets:
                        pPr = p._p.get_or_add_pPr()
                        pPr.set("marL", str(round(it.size * 1.1 * EMU)))
                        pPr.set("indent", str(-round(it.size * 1.1 * EMU)))
                        bc = etree.SubElement(pPr, qn("a:buClr"))
                        etree.SubElement(bc, qn("a:srgbClr")).set("val", hexs(it.bullet_color))
                        etree.SubElement(pPr, qn("a:buFont")).set("typeface", "Arial")
                        etree.SubElement(pPr, qn("a:buChar")).set("char", "•")
                    for text, st in para:
                        r = p.add_run()
                        r.text = text.upper() if st.upper else text
                        f = r.font
                        f.name = st.family
                        f.size = Pt(st.size)
                        f.bold = st.bold
                        f.italic = st.italic
                        f.color.rgb = RGBColor(*st.color)
                        _font_kind(r._r.get_or_add_rPr(), st.family)
                        if st.tracking:
                            r._r.get_or_add_rPr().set("spc", str(round(st.tracking * 100)))
        if pg.notes:
            s.notes_slide.notes_text_frame.text = pg.notes
    prs.save(path)
    return path


def _font_kind(rPr, family):
    """Say whether the font is sans or serif, so a computer without it shows a look-alike, not Times."""
    from pptx.oxml.ns import qn
    serif = "serif" in family.lower() and "sans" not in family.lower()
    for tag in ("a:latin", "a:cs"):
        el = rPr.find(qn(tag))
        if el is None:
            from lxml import etree
            el = etree.SubElement(rPr, qn(tag))
            el.set("typeface", family)
        el.set("pitchFamily", "18" if serif else "34")
        el.set("charset", "0")


def install_fonts():
    """On the cloud computer, put the kit's fonts where LibreOffice finds them, so Emplio's own previews of
    PowerPoint and Word files show the right fonts. Not on a person's own computer."""
    if sys.platform != "linux":
        return
    dest = os.path.expanduser("~/.local/share/fonts/emplio")
    try:
        os.makedirs(dest, exist_ok=True)
        changed = False
        for f in os.listdir(FONTS):
            if f.endswith(".ttf") and not os.path.exists(os.path.join(dest, f)):
                import shutil
                shutil.copy(os.path.join(FONTS, f), dest)
                changed = True
        if changed:
            subprocess.run(["fc-cache", "-f", dest], capture_output=True, timeout=60)
    except Exception:
        pass


def _theme(prs, fonts, colors):
    """The deck's own theme: its fonts for any text added later, its colours first in PowerPoint's colour picker."""
    from pptx.opc.constants import RELATIONSHIP_TYPE as RT
    from lxml import etree
    part = prs.slide_master.part.part_related_by(RT.THEME)
    root = etree.fromstring(part.blob)
    ns = {"a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
    head, body = fonts
    for tag, face in (("majorFont", head), ("minorFont", body)):
        el = root.find(f".//a:{tag}/a:latin", ns)
        if el is not None:
            el.set("typeface", face)
    if colors:
        for name, val in colors.items():
            el = root.find(f".//a:clrScheme/a:{name}", ns)
            if el is not None:
                for ch in list(el):
                    el.remove(ch)
                etree.SubElement(el, "{%s}srgbClr" % ns["a"]).set("val", hexs(val))
    part._blob = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


# ---------------------------------------------------------------- brand

DEFAULT_BRAND = {
    "name": "",
    "primary": "#1F4E79",
    "accent": "",
    "background": "#FFFFFF",
    "text": "#1A1A1A",
    "heading font": "DM Sans",
    "body font": "DM Sans",
    "logo": "",
    "logo on dark": "",
    "website": "",
}


def brand_file() -> str:
    for p in (os.path.join(ROOT, "company", "knowledge", "brand.md"), os.path.join(ROOT, "me", "notes", "brand.md"),
              os.path.join(ROOT, "tmp", "brand", "brand.md")):
        if os.path.exists(p):
            return p
    return ""


def load_brand(source=None) -> dict:
    """The business's brand: company/knowledge/brand.md ('- Primary: #1A613F' lines), a dict, or a path to another brand.md."""
    b = dict(DEFAULT_BRAND)
    b["found"] = False
    if isinstance(source, dict):
        b.update({k.lower(): v for k, v in source.items()})
        b["found"] = True
        return _resolve(b, ROOT)
    path = source if isinstance(source, str) and source not in ("", "auto") else brand_file()
    if path and os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            m = re.match(r"\s*[-*]?\s*([A-Za-z][A-Za-z ]+?)\s*:\s*(.+?)\s*$", line)
            if m:
                k = m.group(1).strip().lower()
                if k in DEFAULT_BRAND or k in ("voice", "tagline"):
                    b[k] = m.group(2).strip().strip(chr(96))
        b["found"] = True
        return _resolve(b, os.path.dirname(path))
    return b


def _resolve(b, base):
    for k in ("logo", "logo on dark"):
        v = (b.get(k) or "").split(" (")[0].strip()
        if v and not os.path.isabs(v):
            for cand in (os.path.join(base, v), os.path.join(ROOT, "company", v), os.path.join(ROOT, v)):
                if os.path.exists(cand):
                    v = cand
                    break
        b[k] = v if v and os.path.exists(v) else ""
        if b[k].lower().endswith(".svg"):
            b[k] = svg_to_png(b[k]) or ""
    for k in ("primary", "accent", "background", "text"):
        v = (b.get(k) or "").strip()
        if v and not re.match(r"^#?[0-9A-Fa-f]{3}([0-9A-Fa-f]{3})?$", v.split()[0]):
            b[k] = DEFAULT_BRAND[k]
        elif v:
            b[k] = v.split()[0]
    return b


def svg_to_png(svg_path: str, width: int = 1200) -> str:
    """An SVG (a logo) as a PNG in the cache."""
    out = os.path.join(_cache(), os.path.basename(svg_path) + f".{width}.png")
    if os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(svg_path):
        return out
    try:
        resvg = ensure("resvg_py", "resvg-py")
        data = resvg.svg_to_bytes(svg_path=svg_path, width=width)
        open(out, "wb").write(bytes(data))
        return out
    except Exception:
        pass
    for cmd in (["rsvg-convert", "-w", str(width), "-o", out, svg_path], ["qlmanage", "-t", "-s", str(width), "-o", _cache(), svg_path]):
        try:
            subprocess.run(cmd, check=True, capture_output=True, timeout=60)
            if cmd[0] == "qlmanage":
                os.replace(os.path.join(_cache(), os.path.basename(svg_path) + ".png"), out)
            if os.path.exists(out):
                return out
        except Exception:
            continue
    return ""


def logo_colors(path: str) -> list:
    """A logo's main colours, most used first, ignoring white, black and greys."""
    from PIL import Image
    im = Image.open(path).convert("RGBA").resize((96, 96))
    counts: dict = {}
    for r, g, b_, a in im.getdata():
        if a < 200:
            continue
        mx, mn = max(r, g, b_), min(r, g, b_)
        if mx - mn < 40 or mx < 40:
            continue
        key = (r // 16 * 16, g // 16 * 16, b_ // 16 * 16)
        counts[key] = counts.get(key, 0) + 1
    return ["#%02X%02X%02X" % k for k, _ in sorted(counts.items(), key=lambda kv: -kv[1])][:4]


# ---------------------------------------------------------------- previews

def contact_sheet(pngs: list, path: str, cols: int = 3, thumb_w: int = 640):
    """All pages on one picture, numbered, for a first look at the whole."""
    from PIL import Image, ImageDraw
    ims = [Image.open(p) for p in pngs]
    if not ims:
        return ""
    th = round(ims[0].height * thumb_w / ims[0].width)
    rows = (len(ims) + cols - 1) // cols
    pad = 24
    sheet = Image.new("RGB", (cols * thumb_w + (cols + 1) * pad, rows * (th + pad + 22) + pad), (236, 236, 236))
    d = ImageDraw.Draw(sheet)
    f = pil_font(font_file("DM Sans", True), 18)
    for i, im in enumerate(ims):
        x = pad + (i % cols) * (thumb_w + pad)
        y = pad + (i // cols) * (th + pad + 22)
        d.text((x, y), str(i + 1), font=f, fill=(90, 90, 90))
        # each picture fitted into its box; see-through parts on a light checker, so white and dark logos both show
        s = min(thumb_w / im.width, th / im.height)
        fit = im.convert("RGBA").resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        box = Image.new("RGBA", (thumb_w, th), (255, 255, 255, 255))
        if fit.getchannel("A").getextrema()[0] < 250:
            cd = ImageDraw.Draw(box)
            for cy in range(0, th, 16):
                for cx in range(0, thumb_w, 16):
                    if (cx // 16 + cy // 16) % 2:
                        cd.rectangle([cx, cy, cx + 15, cy + 15], fill=(226, 226, 226, 255))
        box.alpha_composite(fit, ((thumb_w - fit.width) // 2, (th - fit.height) // 2))
        sheet.paste(box.convert("RGB"), (x, y + 22))
    sheet.save(path)
    return path


if __name__ == "__main__":  # self-check: python3 kit.py
    st = Style(size=20)
    assert width("₹2,500", st) > width("2,500", st), "rupee falls back to Noto"
    assert any(p.endswith("NotoSans-Regular.ttf") for _, p in segments("₹", st))
    b = layout("A fairly long sentence that has to wrap onto more than one line here", st, 0, 0, 200, 200, what="t")
    assert len(b.lines) >= 2 and b.text_h <= 200
    try:
        layout("word " * 200, Style(size=20), 0, 0, 100, 40, min_size=16, what="body")
        raise SystemExit("expected Overflow")
    except Overflow as e:
        assert "Cut it" in str(e)
    assert [t for t, _ in runs("a **b** ==c== *d*", st)] == ["a ", "b", " ", "c", " ", "d"]
    assert round(contrast("#FFFFFF", "#000000")) == 21
    bl = balanced(runs("The filing is not the hard part. The chasing is.", Style(size=40)), 700)
    assert len(bl) == 2 and abs(bl[0].width - bl[1].width) < 260
    print("kit ok")
