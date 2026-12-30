"""Kept only for tools businesses saved before Dec 30, 2026 that call it (builtin-skills.ts OLD): the AI is never shown it.
New documents are designed in HTML: ../_kit/page.py.

Documents: reports, proposals, letters and one-pagers as a designed PDF and a matching Word file.

Write the document as Markdown with a few lines on top, then:
    python3 /work/emplio/skillset/documents/doc.py build report.md --out /work/out/q3-report
or from Python:
    import sys; sys.path.insert(0, "/work/emplio/skillset/documents")
    from doc import build
    build(open("report.md").read(), "/work/out/q3-report")

The top lines (all optional):
    ---
    title: Quarterly compliance review
    subtitle: Northwind Traders Pvt Ltd
    kind: report            report, proposal, letter, memo or brief (a one-pager)
    to: Sarah Chen, Director   (letters and memos)
    from: Priya Shah           (defaults to the business)
    date: 9 December 2026      (defaults to today)
    paper: A4                  (or Letter)
    confidential: yes
    ---
Body: # ## ### headings, paragraphs, **bold**, *italic*, [links](https://...), - lists, 1. lists, > a callout,
| tables |, ![caption](image.png), --- for a line, and a line with only "pagebreak" for a new page.
Key figures in a row:
    ::: figures
    38 | companies per person
    9 hrs | saved a week
    :::
"""
from __future__ import annotations

import datetime
import html
import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_kit"))
import kit  # noqa: E402
from kit import contrast, mix, readable_on, rgb  # noqa: E402

KINDS = ("report", "proposal", "letter", "memo", "brief")


# ------------------------------------------------------------------ parsing

def parse(text: str):
    meta, body = {}, text
    m = re.match(r"\s*---\s*\n(.*?)\n---\s*\n", text, re.S)
    if m:
        for line in m.group(1).splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip().lower()] = v.strip()
        body = text[m.end():]
    blocks = []
    lines = body.splitlines()
    i = 0
    para: list = []

    def flush():
        if para:
            blocks.append(("p", " ".join(s.strip() for s in para)))
            para.clear()

    while i < len(lines):
        ln = lines[i]
        s = ln.strip()
        if not s:
            flush()
            i += 1
            continue
        if s.lower() in ("pagebreak", "\\pagebreak", "<!-- pagebreak -->"):
            flush(); blocks.append(("pagebreak", None)); i += 1; continue
        if re.match(r"^(-{3,}|\*{3,}|_{3,})$", s):
            flush(); blocks.append(("rule", None)); i += 1; continue
        h = re.match(r"^(#{1,4})\s+(.*)$", s)
        if h:
            flush(); blocks.append(("h%d" % min(3, len(h.group(1))), h.group(2).strip().rstrip("#").strip())); i += 1; continue
        if s.startswith(":::"):
            flush()
            kind = s[3:].strip().lower() or "figures"
            items = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith(":::"):
                if lines[i].strip():
                    items.append([p.strip() for p in lines[i].split("|")])
                i += 1
            i += 1
            blocks.append((kind, items))
            continue
        img = re.match(r"^!\[(.*?)\]\((.+?)\)$", s)
        if img:
            flush(); blocks.append(("img", (img.group(1), img.group(2)))); i += 1; continue
        if s.startswith("|"):
            flush()
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.match(r"^:?-{2,}:?$", c) for c in cells if c):
                    rows.append(cells)
                i += 1
            blocks.append(("table", rows))
            continue
        if s.startswith(">"):
            flush()
            q = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                q.append(lines[i].strip()[1:].strip())
                i += 1
            blocks.append(("callout", " ".join(q)))
            continue
        lm = re.match(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$", ln)
        if lm:
            flush()
            items = []
            numbered = lm.group(2)[0].isdigit()
            while i < len(lines):
                mm = re.match(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$", lines[i])
                if mm:
                    items.append([min(2, len(mm.group(1).replace("\t", "    ")) // 2), mm.group(3).strip()])
                elif lines[i].strip() and lines[i].startswith(" ") and items:
                    items[-1][1] += " " + lines[i].strip()
                else:
                    break
                i += 1
            blocks.append(("ol" if numbered else "ul", items))
            continue
        para.append(s)
        i += 1
    flush()
    return meta, blocks


def lint(meta, blocks) -> list:
    warn = []
    text = " ".join(str(b[1]) for b in blocks)
    for bad in ("lorem ipsum", "[insert", "todo", "tbd", "xxx", "[name]", "[date]", "[company]"):
        if bad in text.lower():
            warn.append(f"leftover placeholder text: '{bad}'")
    last = 0
    for kind, v in blocks:
        if kind in ("h1", "h2", "h3"):
            lvl = int(kind[1])
            if lvl > last + 1 and last:
                warn.append(f"heading '{v}' skips a level (#{'#' * (lvl - 1)} missing above it)")
            last = lvl
        if kind == "p" and len(v.split()) > 170:
            warn.append(f"a paragraph of {len(v.split())} words starting '{v[:40]}...': split it, people skim")
        if kind == "table" and v and max(len(r) for r in v) > 7:
            warn.append("a table with more than 7 columns won't read well on a page: split it or send a spreadsheet")
    k = meta.get("kind", "report")
    if k not in KINDS:
        warn.append(f"kind '{k}' isn't one of {', '.join(KINDS)}: treated as a report")
    return warn


# ------------------------------------------------------------------ look

class Look:
    def __init__(self, brand="auto"):
        self.b = kit.load_brand(brand)
        self.P = rgb(self.b.get("primary") or "#1F4E79")
        self.T = rgb(self.b.get("text") or "#1A1A1A")
        if contrast(self.T, (255, 255, 255)) < 9:
            self.T = (26, 26, 24)
        self.accent = self.P
        while contrast(self.accent, (255, 255, 255)) < 4.5:
            self.accent = mix(self.accent, (0, 0, 0), 0.15)
        self.muted = mix(self.T, (255, 255, 255), 0.38)
        self.line = mix(self.T, (255, 255, 255), 0.85)
        self.tint = mix(self.P, (255, 255, 255), 0.93)
        self.head = self.b.get("heading font") or "DM Sans"
        self.body = self.b.get("body font") or "DM Sans"
        for k in ("head", "body"):
            if not kit.has_family(getattr(self, k)):
                setattr(self, k, "DM Sans")


def _today():
    d = datetime.date.today()
    return f"{d.day} {d.strftime('%B %Y')}"


# ------------------------------------------------------------------ PDF

def to_pdf(meta, blocks, path, look: Look):
    kit.ensure("reportlab")
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4, LETTER
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas as rcanvas
    from reportlab.platypus import (Flowable, Image, KeepTogether, ListFlowable, ListItem, PageBreak, Paragraph, SimpleDocTemplate, Spacer,
                                    Table, TableStyle)
    from reportlab.lib import colors as rc

    col = lambda c: rc.Color(*[v / 255 for v in rgb(c)])
    fams = {}

    def reg(family):
        if family in fams:
            return fams[family]
        names = {}
        for bold in (False, True):
            for it in (False, True):
                p = kit.font_file(family, bold, it)
                n = f"{family.replace(' ', '')}-{kit._style(bold, it)}"
                if n not in pdfmetrics.getRegisteredFontNames():
                    pdfmetrics.registerFont(TTFont(n, p))
                names[(bold, it)] = n
        pdfmetrics.registerFontFamily(names[(False, False)], normal=names[(False, False)], bold=names[(True, False)], italic=names[(False, True)], boldItalic=names[(True, True)])
        fams[family] = names
        return names

    body, head, fb = reg(look.body), reg(look.head), reg("Noto Sans")
    main_cmap = kit.cmap(kit.font_file(look.body))

    def mk(text, bold_font=None):
        """Markdown inline to reportlab markup, with a fallback font for characters the brand font lacks."""
        t = html.escape(text or "", quote=False)
        t = re.sub(r"\[(.+?)\]\((https?://[^)\s]+|mailto:[^)\s]+)\)", lambda m: f'<a href="{m.group(2)}" color="#{kit.hexs(look.accent)}"><u>{m.group(1)}</u></a>', t)
        t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
        t = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<i>\1</i>", t)
        t = re.sub(r"==(.+?)==", lambda m: f'<font color="#{kit.hexs(look.accent)}"><b>{m.group(1)}</b></font>', t)
        t = re.sub(r"\x60(.+?)\x60", r'<font name="Courier">\1</font>', t)
        out, in_tag = [], False
        for ch in t:
            if ch == "<":
                in_tag = True
            if not in_tag and ord(ch) > 127 and ord(ch) not in main_cmap:
                out.append(f'<font name="{fb[(False, False)]}">{ch}</font>')
            else:
                out.append(ch)
            if ch == ">":
                in_tag = False
        return "".join(out)

    kind = meta.get("kind", "report").lower()
    paper = LETTER if meta.get("paper", "").lower() == "letter" else A4
    PW, PH = paper
    M = 22 * mm
    size = 10.5 if kind != "brief" else 10
    S = {
        "body": ParagraphStyle("body", fontName=body[(False, False)], fontSize=size, leading=size * 1.5, textColor=col(look.T), spaceAfter=size * 0.75, alignment=TA_LEFT),
        "h1": ParagraphStyle("h1", fontName=head[(True, False)], fontSize=19, leading=23, textColor=col(look.T), spaceBefore=16, spaceAfter=9),
        "h2": ParagraphStyle("h2", fontName=head[(True, False)], fontSize=13.5, leading=17.5, textColor=col(look.T), spaceBefore=13, spaceAfter=6),
        "h3": ParagraphStyle("h3", fontName=head[(True, False)], fontSize=11.5, leading=15, textColor=col(look.accent), spaceBefore=10, spaceAfter=4),
        "small": ParagraphStyle("small", fontName=body[(False, False)], fontSize=8.5, leading=11, textColor=col(look.muted)),
        "cell": ParagraphStyle("cell", fontName=body[(False, False)], fontSize=9.2, leading=12.2, textColor=col(look.T)),
        "cellh": ParagraphStyle("cellh", fontName=body[(True, False)], fontSize=9.2, leading=12.2, textColor=col(look.T)),
        "callout": ParagraphStyle("callout", fontName=body[(False, False)], fontSize=size, leading=size * 1.5, textColor=col(look.T)),
        "caption": ParagraphStyle("caption", fontName=body[(False, True)], fontSize=8.8, leading=12, textColor=col(look.muted), spaceAfter=10),
        "figv": ParagraphStyle("figv", fontName=head[(True, False)], fontSize=24, leading=28, textColor=col(look.accent)),
        "figl": ParagraphStyle("figl", fontName=body[(False, False)], fontSize=9, leading=12, textColor=col(look.muted)),
    }
    frame_w = PW - 2 * M
    story = []
    logo = look.b.get("logo")
    title = meta.get("title", "")
    sender = meta.get("from") or look.b.get("name") or ""
    date = meta.get("date") or _today()

    class Rule(Flowable):
        def __init__(self, w, color, t=0.6, space=6):
            super().__init__()
            self.w, self.c, self.t, self.space = w, color, t, space

        def wrap(self, *a):
            return self.w, self.space * 2

        def draw(self):
            self.canv.setStrokeColor(col(self.c))
            self.canv.setLineWidth(self.t)
            self.canv.line(0, self.space, self.w, self.space)

    def logo_img(h):
        if not logo:
            return None
        iw, ih = ImageReader(logo).getSize()
        im = Image(logo, width=h * iw / ih, height=h)
        im.hAlign = "LEFT"
        return im

    # first page: a cover for reports and proposals, a letterhead for letters and memos
    if kind in ("report", "proposal") and meta.get("cover", "yes").lower() != "no":
        if logo:
            story += [logo_img(11 * mm), Spacer(1, 58 * mm)]
        else:
            story += [Paragraph(mk(look.b.get("name") or ""), ParagraphStyle("nm", parent=S["h2"], spaceBefore=0)), Spacer(1, 58 * mm)]
        story.append(Paragraph(mk(kind.upper()), ParagraphStyle("ey", fontName=body[(True, False)], fontSize=9, leading=12, textColor=col(look.accent), spaceAfter=10, charSpace=1.2)))
        story.append(Paragraph(mk(title), ParagraphStyle("ct", fontName=head[(True, False)], fontSize=30, leading=35, textColor=col(look.T), spaceAfter=12)))
        if meta.get("subtitle"):
            story.append(Paragraph(mk(meta["subtitle"]), ParagraphStyle("cs", fontName=body[(False, False)], fontSize=14, leading=20, textColor=col(look.muted))))
        story.append(Spacer(1, 70 * mm))
        rows = [r for r in (("Prepared for", meta.get("to")), ("Prepared by", sender), ("Date", date)) if r[1]]
        if rows:
            t = Table([[Paragraph(mk(a), S["small"]), Paragraph(mk(b), S["cell"])] for a, b in rows], colWidths=[32 * mm, frame_w - 32 * mm])
            t.setStyle(TableStyle([("LINEABOVE", (0, 0), (-1, 0), 0.6, col(look.line)), ("TOPPADDING", (0, 0), (-1, -1), 5), ("LEFTPADDING", (0, 0), (-1, -1), 0), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
            story.append(t)
        story.append(PageBreak())
    elif kind in ("letter", "memo"):
        top = []
        if logo:
            top.append(logo_img(10 * mm))
        else:
            top.append(Paragraph(mk(look.b.get("name") or ""), ParagraphStyle("nm", parent=S["h2"], spaceBefore=0)))
        story += top + [Spacer(1, 4), Rule(frame_w, look.line, space=8), Spacer(1, 14)]
        if kind == "memo":
            rows = [(k.title(), meta.get(k)) for k in ("to", "from", "date", "subject") if meta.get(k) or k in ("from", "date")]
            rows = [(a, b or (sender if a == "From" else date)) for a, b in rows]
            t = Table([[Paragraph(mk(a), S["small"]), Paragraph(mk(b), S["cellh"])] for a, b in rows], colWidths=[24 * mm, frame_w - 24 * mm])
            t.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("BOTTOMPADDING", (0, 0), (-1, -1), 3)]))
            story += [Paragraph(mk(title or "Memo"), S["h1"]), t, Spacer(1, 10), Rule(frame_w, look.line, space=6), Spacer(1, 8)]
        else:
            story.append(Paragraph(mk(date), S["body"]))
            if meta.get("to"):
                story.append(Paragraph("<br/>".join(mk(x.strip()) for x in meta["to"].split(";")), S["body"]))
            if title:
                story.append(Paragraph(f"<b>{mk(title)}</b>", S["body"]))
    else:  # brief: title on the first page itself
        hdr = [logo_img(8 * mm)] if logo else []
        story += hdr + [Spacer(1, 12)]
        if title:
            story.append(Paragraph(mk(title), ParagraphStyle("bt", fontName=head[(True, False)], fontSize=24, leading=29, textColor=col(look.T), spaceAfter=6)))
        if meta.get("subtitle"):
            story.append(Paragraph(mk(meta["subtitle"]), ParagraphStyle("bs", fontName=body[(False, False)], fontSize=12.5, leading=18, textColor=col(look.muted), spaceAfter=12)))
        story.append(Rule(frame_w, look.line, space=6))

    for kind_b, v in blocks:
        if kind_b in ("h1", "h2", "h3"):
            story.append(Paragraph(mk(v), S[kind_b]))
        elif kind_b == "p":
            story.append(Paragraph(mk(v), S["body"]))
        elif kind_b in ("ul", "ol"):
            li = ParagraphStyle("li", parent=S["body"], spaceAfter=size * 0.3)

            def lst(items, numbered, depth):
                out, i = [], 0
                while i < len(items):
                    lvl, t = items[i]
                    flow = [Paragraph(mk(t), li)]
                    j = i + 1
                    while j < len(items) and items[j][0] > depth:
                        j += 1
                    if j > i + 1:  # deeper items under this one: a bullet list inside it
                        flow.append(lst(items[i + 1:j], False, depth + 1))
                    out.append(ListItem(flow if len(flow) > 1 else flow[0], bulletColor=col(look.accent)))
                    i = j
                return ListFlowable(out, bulletType="1" if numbered else "bullet", start="1" if numbered else ("•" if depth == 0 else "–"),
                                    bulletFontName=body[(True, False)], bulletFontSize=size * (0.9 if numbered else 0.85), bulletColor=col(look.accent),
                                    leftIndent=15, spaceAfter=size * (0.6 if depth == 0 else 0.1))

            story.append(lst(v, kind_b == "ol", 0))
        elif kind_b == "callout":
            t = Table([[Paragraph(mk(v), S["callout"])]], colWidths=[frame_w])
            t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), col(look.tint)), ("LEFTPADDING", (0, 0), (-1, -1), 14), ("RIGHTPADDING", (0, 0), (-1, -1), 14),
                                   ("TOPPADDING", (0, 0), (-1, -1), 10), ("BOTTOMPADDING", (0, 0), (-1, -1), 10), ("ROUNDEDCORNERS", [6, 6, 6, 6])]))
            story += [Spacer(1, 4), t, Spacer(1, 10)]
        elif kind_b == "table" and v:
            n = max(len(r) for r in v)
            rows = [r + [""] * (n - len(r)) for r in v]
            num = [all(re.match(r"^[\s₹$€£%+\-−(),.\d×xX/]*$", rows[i][j]) and re.search(r"\d", rows[i][j] or "0") for i in range(1, len(rows)) if rows[i][j]) and len(rows) > 1 for j in range(n)]
            widths = []
            for j in range(n):
                w = max(kit.width(kit.plain(r[j]), kit.Style(family=look.body, size=9.2, bold=(i == 0))) for i, r in enumerate(rows)) + 14
                widths.append(min(w, frame_w * 0.55))
            tot = sum(widths)
            widths = [w * frame_w / tot for w in widths] if tot > frame_w else [w + (frame_w - tot) / n for w in widths]
            from reportlab.lib.enums import TA_RIGHT
            data = []
            for i, r in enumerate(rows):
                data.append([Paragraph(mk(c), ParagraphStyle("c%d%d" % (i, j), parent=S["cellh" if i == 0 else "cell"], alignment=TA_RIGHT if num[j] and j else TA_LEFT)) for j, c in enumerate(r)])
            t = Table(data, colWidths=widths, repeatRows=1)
            t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), col(look.tint)), ("LINEBELOW", (0, 0), (-1, 0), 0.8, col(look.T)),
                                   ("LINEBELOW", (0, 1), (-1, -1), 0.4, col(look.line)), ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                                   ("VALIGN", (0, 0), (-1, -1), "TOP")]))
            story += [Spacer(1, 4), t, Spacer(1, 12)]
        elif kind_b == "figures" and v:
            cells = [[Paragraph(mk(it[0]), S["figv"]), Paragraph(mk(it[1] if len(it) > 1 else ""), S["figl"])] for it in v[:4]]
            t = Table([[c[0] for c in cells], [c[1] for c in cells]], colWidths=[frame_w / len(cells)] * len(cells))
            t.setStyle(TableStyle([("LEFTPADDING", (0, 0), (-1, -1), 0), ("LINEABOVE", (0, 0), (-1, 0), 0.8, col(look.accent)), ("TOPPADDING", (0, 0), (-1, 0), 8)]))
            story += [Spacer(1, 4), t, Spacer(1, 14)]
        elif kind_b == "img":
            cap, p = v
            p = _path(p)
            iw, ih = ImageReader(p).getSize()
            w = min(frame_w, iw * 0.75)
            h = w * ih / iw
            if h > PH * 0.5:
                h = PH * 0.5
                w = h * iw / ih
            story.append(KeepTogether([Spacer(1, 4), Image(p, width=w, height=h), Spacer(1, 4)] + ([Paragraph(mk(cap), S["caption"])] if cap else [Spacer(1, 8)])))
        elif kind_b == "rule":
            story.append(Rule(frame_w, look.line))
        elif kind_b == "pagebreak":
            story.append(PageBreak())
    if kind == "letter":
        story += [Spacer(1, 18), Paragraph(mk(meta.get("sign off", "Yours sincerely,")), S["body"]), Spacer(1, 26), Paragraph(f"<b>{mk(sender)}</b>", S["body"])]
        if meta.get("role"):
            story.append(Paragraph(mk(meta["role"]), S["small"]))

    foot_left = " · ".join(x for x in ((look.b.get("name") or ""), ("Confidential" if meta.get("confidential", "").lower() in ("yes", "true") else "")) if x)
    has_cover = kind in ("report", "proposal") and meta.get("cover", "yes").lower() != "no"

    class Numbered(rcanvas.Canvas):
        def __init__(self, *a, **k):
            super().__init__(*a, **k)
            self.pages = []

        def showPage(self):
            self.pages.append(dict(self.__dict__))
            self._startPage()

        def save(self):
            total = len(self.pages)
            for st in self.pages:
                self.__dict__.update(st)
                n = self._pageNumber
                if not (has_cover and n == 1):
                    self.setFont(body[(False, False)], 8)
                    self.setFillColor(col(look.muted))
                    shown = n - 1 if has_cover else n
                    self.drawRightString(PW - M, 12 * mm, f"{shown} / {total - (1 if has_cover else 0)}")
                    if foot_left:
                        self.drawString(M, 12 * mm, foot_left)
                    if n > (2 if has_cover else 1) and title and kind in ("report", "proposal", "brief"):
                        self.drawString(M, PH - 12 * mm, title[:90])
                super().showPage()
            super().save()

    doc = SimpleDocTemplate(path, pagesize=paper, leftMargin=M, rightMargin=M, topMargin=20 * mm, bottomMargin=20 * mm, title=title, author=sender, creator="Emplio")
    doc.build(story, canvasmaker=Numbered)
    return path


def _path(p):
    p = str(p)
    if p.startswith("/work/") and not os.path.exists(p):
        p = os.path.join(kit.ROOT, p[len("/work/"):])
    if not os.path.exists(p):
        raise FileNotFoundError(f"image not found: {p}")
    if p.lower().endswith(".svg"):
        p = kit.svg_to_png(p) or p
    return p


# ------------------------------------------------------------------ Word

def to_docx(meta, blocks, path, look: Look):
    kit.ensure("docx", "python-docx")
    from docx import Document
    from docx.enum.section import WD_SECTION
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Mm, Pt, RGBColor

    d = Document()
    kind = meta.get("kind", "report").lower()
    sec = d.sections[0]
    if meta.get("paper", "").lower() == "letter":
        sec.page_width, sec.page_height = Mm(215.9), Mm(279.4)
    else:
        sec.page_width, sec.page_height = Mm(210), Mm(297)
    for side in ("left_margin", "right_margin"):
        setattr(sec, side, Mm(22))
    sec.top_margin = sec.bottom_margin = Mm(20)
    C = lambda c: RGBColor(*rgb(c))

    def font(style_or_run, family, size=None, bold=None, color=None, italic=None):
        f = style_or_run.font
        f.name = family
        rpr = style_or_run.element.get_or_add_rPr() if hasattr(style_or_run.element, "get_or_add_rPr") else style_or_run._element.get_or_add_rPr()
        fonts = rpr.find(qn("w:rFonts"))
        if fonts is None:
            fonts = OxmlElement("w:rFonts")
            rpr.append(fonts)
        for a in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
            fonts.set(qn(a), family)
        for a in ("w:asciiTheme", "w:hAnsiTheme", "w:cstheme", "w:eastAsiaTheme"):  # these win over the names, so drop them
            fonts.attrib.pop(qn(a), None)
        if size:
            f.size = Pt(size)
        if bold is not None:
            f.bold = bold
        if italic is not None:
            f.italic = italic
        if color is not None:
            f.color.rgb = C(color)

    st = d.styles
    dd = d.styles.element.find(qn("w:docDefaults"))
    if dd is not None:
        for rf in dd.iter(qn("w:rFonts")):
            for a in list(rf.attrib):
                rf.attrib.pop(a)
            for a in ("w:ascii", "w:hAnsi", "w:cs", "w:eastAsia"):
                rf.set(qn(a), look.body)
    font(st["Normal"], look.body, 10.5, color=look.T)
    st["Normal"].paragraph_format.space_after = Pt(8)
    st["Normal"].paragraph_format.line_spacing = 1.3
    for name, size, colr in (("Heading 1", 19, look.T), ("Heading 2", 13.5, look.T), ("Heading 3", 11.5, look.accent), ("Title", 30, look.T), ("Subtitle", 14, look.muted)):
        font(st[name], look.head if name != "Subtitle" else look.body, size, bold=name != "Subtitle", color=colr)
        st[name].paragraph_format.space_before = Pt(14 if name.startswith("Heading") else 0)
        st[name].paragraph_format.space_after = Pt(6)
        ppr = st[name].element.pPr
        if ppr is not None and ppr.find(qn("w:pBdr")) is not None:  # the stock Title has a blue line under it
            ppr.remove(ppr.find(qn("w:pBdr")))
    for name in ("List Bullet", "List Number"):
        font(st[name], look.body, 10.5, color=look.T)

    def inline(p, text):
        for part in re.split(r"(\*\*.+?\*\*|==.+?==|\[.+?\]\(.+?\)|(?<![\w*])\*(?!\s).+?(?<!\s)\*(?![\w*])|\x60.+?\x60)", text or ""):
            if not part:
                continue
            r = None
            if part.startswith("**") and part.endswith("**"):
                r = p.add_run(part[2:-2]); r.bold = True
            elif part.startswith("==") and part.endswith("=="):
                r = p.add_run(part[2:-2]); r.bold = True; r.font.color.rgb = C(look.accent)
            elif part.startswith("[") and "](" in part:
                label, url = re.match(r"\[(.+?)\]\((.+?)\)", part).groups()
                _link(p, url, label, look.accent)
                continue
            elif part.startswith("*") and part.endswith("*") and len(part) > 2:
                r = p.add_run(part[1:-1]); r.italic = True
            elif part.startswith("\x60") and part.endswith("\x60"):
                r = p.add_run(part[1:-1]); r.font.name = "Courier New"
            else:
                r = p.add_run(part)

    def shade(cell, color):
        tcPr = cell._tc.get_or_add_tcPr()
        shd = OxmlElement("w:shd")
        shd.set(qn("w:val"), "clear")
        shd.set(qn("w:color"), "auto")
        shd.set(qn("w:fill"), kit.hexs(color))
        tcPr.append(shd)

    def borders(table, color):
        tblPr = table._tbl.tblPr
        b = OxmlElement("w:tblBorders")
        for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
            e = OxmlElement(f"w:{edge}")
            if edge in ("insideH", "bottom"):
                e.set(qn("w:val"), "single"); e.set(qn("w:sz"), "4"); e.set(qn("w:color"), kit.hexs(color))
            else:
                e.set(qn("w:val"), "nil")
            b.append(e)
        tblPr.append(b)

    logo = look.b.get("logo")
    title = meta.get("title", "")
    sender = meta.get("from") or look.b.get("name") or ""
    date = meta.get("date") or _today()
    has_cover = kind in ("report", "proposal") and meta.get("cover", "yes").lower() != "no"
    if has_cover:
        if logo:
            d.add_picture(logo, height=Mm(11))
        for _ in range(7):
            d.add_paragraph()
        ey = d.add_paragraph()
        r = ey.add_run(kind.upper()); r.bold = True; r.font.size = Pt(9); r.font.color.rgb = C(look.accent)
        d.add_paragraph(title, style="Title")
        if meta.get("subtitle"):
            d.add_paragraph(meta["subtitle"], style="Subtitle")
        for _ in range(8):
            d.add_paragraph()
        for a, b in (("Prepared for", meta.get("to")), ("Prepared by", sender), ("Date", date)):
            if b:
                p = d.add_paragraph()
                r = p.add_run(a + "    "); r.font.size = Pt(8.5); r.font.color.rgb = C(look.muted)
                p.add_run(b)
        d.add_section(WD_SECTION.NEW_PAGE)
    elif kind in ("letter", "memo"):
        if logo:
            d.add_picture(logo, height=Mm(10))
        elif look.b.get("name"):
            d.add_paragraph(look.b["name"], style="Heading 2")
        if kind == "memo":
            d.add_paragraph(title or "Memo", style="Heading 1")
            for k in ("to", "from", "date", "subject"):
                v = meta.get(k) or (sender if k == "from" else date if k == "date" else "")
                if v:
                    p = d.add_paragraph()
                    r = p.add_run(k.title() + ":  "); r.font.color.rgb = C(look.muted)
                    rr = p.add_run(v); rr.bold = True
        else:
            d.add_paragraph(date)
            if meta.get("to"):
                d.add_paragraph("\n".join(x.strip() for x in meta["to"].split(";")))
            if title:
                p = d.add_paragraph(); r = p.add_run(title); r.bold = True
    else:
        if logo:
            d.add_picture(logo, height=Mm(8))
        if title:
            d.add_paragraph(title, style="Title")
        if meta.get("subtitle"):
            d.add_paragraph(meta["subtitle"], style="Subtitle")

    for kind_b, v in blocks:
        if kind_b in ("h1", "h2", "h3"):
            d.add_heading(level=int(kind_b[1])).add_run(kit.plain(v))
        elif kind_b == "p":
            inline(d.add_paragraph(), v)
        elif kind_b in ("ul", "ol"):
            for lvl, t in v:
                p = d.add_paragraph(style=("List Number" if kind_b == "ol" and not lvl else "List Bullet") + (f" {lvl + 1}" if lvl else ""))
                inline(p, t)
        elif kind_b == "callout":
            t = d.add_table(rows=1, cols=1)
            c = t.cell(0, 0)
            shade(c, look.tint)
            inline(c.paragraphs[0], v)
            d.add_paragraph()
        elif kind_b == "table" and v:
            n = max(len(r) for r in v)
            t = d.add_table(rows=len(v), cols=n)
            t.alignment = WD_TABLE_ALIGNMENT.CENTER
            borders(t, look.line)
            for i, row in enumerate(v):
                for j in range(n):
                    cell = t.cell(i, j)
                    p = cell.paragraphs[0]
                    p.paragraph_format.space_after = Pt(2)
                    inline(p, row[j] if j < len(row) else "")
                    for r in p.runs:
                        r.font.size = Pt(9.2)
                        if i == 0:
                            r.bold = True
                    if i == 0:
                        shade(cell, look.tint)
                    if j and len(v) > 1 and all(re.match(r"^[\s₹$€£%+\-−(),.\d×xX/]*$", rr[j] if j < len(rr) else "") for rr in v[1:]):
                        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
            d.add_paragraph()
        elif kind_b == "figures" and v:
            t = d.add_table(rows=2, cols=min(4, len(v)))
            for j, it in enumerate(v[:4]):
                r = t.cell(0, j).paragraphs[0].add_run(it[0]); r.bold = True; r.font.size = Pt(22); r.font.color.rgb = C(look.accent)
                r2 = t.cell(1, j).paragraphs[0].add_run(it[1] if len(it) > 1 else ""); r2.font.size = Pt(9); r2.font.color.rgb = C(look.muted)
            d.add_paragraph()
        elif kind_b == "img":
            cap, p = v
            d.add_picture(_path(p), width=Mm(150))
            if cap:
                cp = d.add_paragraph(); r = cp.add_run(cap); r.italic = True; r.font.size = Pt(8.8); r.font.color.rgb = C(look.muted)
        elif kind_b == "rule":
            p = d.add_paragraph()
            pPr = p._p.get_or_add_pPr()
            bdr = OxmlElement("w:pBdr")
            bot = OxmlElement("w:bottom"); bot.set(qn("w:val"), "single"); bot.set(qn("w:sz"), "4"); bot.set(qn("w:color"), kit.hexs(look.line))
            bdr.append(bot); pPr.append(bdr)
        elif kind_b == "pagebreak":
            d.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
    if kind == "letter":
        d.add_paragraph()
        d.add_paragraph(meta.get("sign off", "Yours sincerely,"))
        d.add_paragraph()
        p = d.add_paragraph(); r = p.add_run(sender); r.bold = True
        if meta.get("role"):
            d.add_paragraph(meta["role"])

    # footer on the body pages: name on the left, page number on the right
    for s in d.sections[(1 if has_cover else 0):]:
        s.footer.is_linked_to_previous = False
        fp = s.footer.paragraphs[0]
        fp.text = ""
        r = fp.add_run((look.b.get("name") or "") + ("  ·  Confidential" if meta.get("confidential", "").lower() in ("yes", "true") else "") + "\t\t")
        r.font.size = Pt(8); r.font.color.rgb = C(look.muted)
        for tag, text in (("begin", None), (None, "PAGE"), ("end", None)):
            run = fp.add_run()
            run.font.size = Pt(8); run.font.color.rgb = C(look.muted)
            if tag:
                fc = OxmlElement("w:fldChar"); fc.set(qn("w:fldCharType"), tag); run._r.append(fc)
            else:
                it = OxmlElement("w:instrText"); it.set(qn("xml:space"), "preserve"); it.text = text; run._r.append(it)
    if has_cover and len(d.sections) > 1:
        d.sections[1].footer.is_linked_to_previous = False
        d.sections[0].footer.is_linked_to_previous = False
        d.sections[0].footer.paragraphs[0].text = ""
    d.core_properties.title = title
    d.core_properties.author = sender
    _font_table(d, {look.body, look.head})
    d.save(path)
    return path


def _font_table(d, families):
    """Tell Word what kind of font each one is, so a computer without it shows a look-alike sans, not Times."""
    from docx.opc.constants import RELATIONSHIP_TYPE as RT
    from lxml import etree
    W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    try:
        part = d.part.part_related_by(RT.FONT_TABLE)
    except KeyError:
        return
    root = etree.fromstring(part.blob)
    for fam in families:
        if root.find(f"{{{W}}}font[@{{{W}}}name='{fam}']") is not None:
            continue
        f = etree.SubElement(root, f"{{{W}}}font", {f"{{{W}}}name": fam})
        serif = "serif" in fam.lower() and "sans" not in fam.lower()
        etree.SubElement(f, f"{{{W}}}family", {f"{{{W}}}val": "roman" if serif else "swiss"})
        etree.SubElement(f, f"{{{W}}}pitch", {f"{{{W}}}val": "variable"})
    part._blob = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def _link(paragraph, url, text, color):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    part = paragraph.part
    rid = part.relate_to(url, "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", is_external=True)
    h = OxmlElement("w:hyperlink")
    h.set(qn("r:id"), rid)
    r = OxmlElement("w:r")
    rPr = OxmlElement("w:rPr")
    c = OxmlElement("w:color"); c.set(qn("w:val"), kit.hexs(color)); rPr.append(c)
    u = OxmlElement("w:u"); u.set(qn("w:val"), "single"); rPr.append(u)
    r.append(rPr)
    t = OxmlElement("w:t"); t.text = text; r.append(t)
    h.append(r)
    paragraph._p.append(h)


# ------------------------------------------------------------------ build

def build(text: str, out: str, formats=("pdf", "docx"), brand="auto") -> dict:
    meta, blocks = parse(text)
    look = Look(meta.get("brand") or brand)
    warn = lint(meta, blocks)
    if not look.b.get("found"):
        warn.append("No brand on file (company/knowledge/brand.md), so a plain default look was used: run the brand skill first for the business's own colours and logo")
    out = re.sub(r"\.(pdf|docx)$", "", out)
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    kit.install_fonts()
    files = []
    if "pdf" in formats:
        files.append(to_pdf(meta, blocks, out + ".pdf", look))
    if "docx" in formats:
        files.append(to_docx(meta, blocks, out + ".docx", look))
    pages = []
    if "pdf" in formats:
        prev = os.path.join(kit.ROOT, "tmp", "doc-" + os.path.basename(out))
        os.makedirs(prev, exist_ok=True)
        try:
            import subprocess
            for f in os.listdir(prev):
                os.remove(os.path.join(prev, f))
            subprocess.run(["pdftoppm", "-r", "80", "-png", out + ".pdf", os.path.join(prev, "page")], check=True, capture_output=True, timeout=120)
            pages = sorted(os.path.join(prev, f) for f in os.listdir(prev) if f.endswith(".png"))
        except Exception:
            pages = []
    r = {"files": files, "pages": pages, "warnings": warn}
    print("Saved: " + ", ".join(files))
    print("Check it: emplio view " + (out + ".pdf") + (f" (page pictures in {os.path.dirname(pages[0])}/)" if pages else ""))
    print(("Warnings:\n- " + "\n- ".join(warn)) if warn else "No warnings.")
    return r


def main(argv):
    if len(argv) >= 2 and argv[0] == "build":
        src = open(argv[1], encoding="utf-8").read()
        out = argv[argv.index("--out") + 1] if "--out" in argv else os.path.join(kit.ROOT, "out", os.path.splitext(os.path.basename(argv[1]))[0])
        fmts = argv[argv.index("--formats") + 1].split(",") if "--formats" in argv else ("pdf", "docx")
        try:
            build(src, out, fmts)
        except FileNotFoundError as e:
            print(e, file=sys.stderr)
            return 1
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
