"""PDF tools: read, split, join, fill forms, stamp, sign. Every command writes a new file; the original stays as it is.

    python3 pdftool.py info file.pdf                       pages, size, text or scanned, form fields, password
    python3 pdftool.py text file.pdf [--pages 1-3]         the text, page by page (scanned pages say so)
    python3 pdftool.py tables file.pdf [--pages 2]         tables as rows (pipe-separated)
    python3 pdftool.py merge out.pdf a.pdf b.pdf ...       join files in that order (images too: jpg, png)
    python3 pdftool.py split file.pdf --pages 1-3,5 --out part.pdf
    python3 pdftool.py burst file.pdf --out folder         one file per page
    python3 pdftool.py rotate file.pdf --pages 2 --angle 90 --out fixed.pdf
    python3 pdftool.py delete file.pdf --pages 4 --out shorter.pdf
    python3 pdftool.py reorder file.pdf --order 3,1,2 --out reordered.pdf
    python3 pdftool.py fields form.pdf                     every fillable field, with its kind, value and options
    python3 pdftool.py fill form.pdf values.json --out filled.pdf [--flatten]
    python3 pdftool.py stamp file.pdf --text "DRAFT" --out draft.pdf          a light diagonal word on every page
    python3 pdftool.py sign file.pdf --image sign.png --page 3 --at 380,90 --width 140 --out signed.pdf
    python3 pdftool.py images file.pdf --out folder        the pictures inside
    python3 pdftool.py pictures file.pdf --out folder      each page as a picture, to look at
    python3 pdftool.py unlock file.pdf --password x --out open.pdf
    python3 pdftool.py compress file.pdf --out smaller.pdf

Pages are counted from 1. --at x,y is in points from the bottom-left corner (A4 is 595 x 842).
"""
from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_kit"))
import kit  # noqa: E402


def _pypdf():
    kit.ensure("pypdf")
    import pypdf
    return pypdf


def pages_of(spec, n):
    """'1-3,5' -> [0,1,2,4] (zero-based); 'all' or None -> every page; 'last' allowed."""
    if not spec or spec == "all":
        return list(range(n))
    out = []
    for part in str(spec).replace(" ", "").split(","):
        part = part.replace("last", str(n))
        if "-" in part:
            a, b = part.split("-", 1)
            a, b = int(a or 1), int(b or n)
            out += list(range(a - 1, b))
        elif part:
            out.append(int(part) - 1)
    bad = [p + 1 for p in out if not 0 <= p < n]
    if bad:
        raise SystemExit(f"page {bad[0]} doesn't exist: the file has {n} pages")
    return out


def _reader(path, password=None):
    pypdf = _pypdf()
    r = pypdf.PdfReader(path)
    if r.is_encrypted:
        if r.decrypt(password or "") == 0:
            raise SystemExit("this PDF has a password: add --password")
    return r


def _out(path):
    os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
    return path


def _write(w, path):
    with open(_out(path), "wb") as f:
        w.write(f)
    print("Saved: " + path)
    return path


def info(path, password=None):
    r = _reader(path, password)
    n = len(r.pages)
    p0 = r.pages[0]
    w, h = float(p0.mediabox.width), float(p0.mediabox.height)
    size = "A4" if abs(w - 595) < 4 and abs(h - 842) < 4 else "Letter" if abs(w - 612) < 4 and abs(h - 792) < 4 else f"{w:.0f} x {h:.0f} pt"
    scanned = [i + 1 for i, pg in enumerate(r.pages[:50]) if len((pg.extract_text() or "").strip()) < 20]
    fields = r.get_fields() or {}
    meta = r.metadata or {}
    print(f"{os.path.basename(path)}: {n} pages, {size}{' (landscape)' if w > h else ''}, {os.path.getsize(path) / 1024:.0f} KB")
    if meta.get("/Title"):
        print(f"title: {meta.get('/Title')}")
    if r.is_encrypted:
        print("password protected")
    if scanned:
        print(f"pages with no text layer (scanned pictures): {_ranges(scanned)}" + ("; read them with emplio view or OCR" if scanned else ""))
    if fields:
        print(f"{len(fields)} form fields: run 'fields' to list them")
    return {"pages": n, "size": size, "scanned": scanned, "fields": len(fields)}


def _ranges(nums):
    out, start, prev = [], None, None
    for x in nums + [None]:
        if start is None:
            start = prev = x
        elif x == prev + 1:
            prev = x
        else:
            out.append(f"{start}" if start == prev else f"{start}-{prev}")
            start = prev = x
    return ", ".join(out)


def text(path, pages=None, password=None):
    r = _reader(path, password)
    out = []
    for i in pages_of(pages, len(r.pages)):
        t = (r.pages[i].extract_text(extraction_mode="layout") or "").rstrip()
        if len(t.strip()) < 20:
            t = "(no text on this page: it is a scanned picture. Look at it with emplio view, or OCR it)"
        out.append(f"--- page {i + 1} ---\n{t}")
    s = "\n\n".join(out)
    print(s)
    return s


def tables(path, pages=None):
    kit.ensure("pdfplumber")
    import pdfplumber
    found = []
    with pdfplumber.open(path) as pdf:
        for i in pages_of(pages, len(pdf.pages)):
            page = pdf.pages[i]
            ts = [t for t in page.extract_tables() if len(t) > 1 and max(len(r) for r in t) > 1]
            for k, t in enumerate(ts, 1):
                found.append((i + 1, k, t))
                print(f"--- page {i + 1}, table {k}: {len(t)} rows ---")
                for row in t:
                    print(" | ".join("" if c is None else str(c).replace("\n", " ") for c in row))
    if not found:
        print("no ruled tables found. Use 'text' instead: it keeps columns lined up. (A scanned page: look at it.)")
    return found


def merge(out, files):
    pypdf = _pypdf()
    w = pypdf.PdfWriter()
    for f in files:
        if f.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".heic", ".tif", ".tiff")):
            w.append(pypdf.PdfReader(io.BytesIO(_image_pdf(f))))
        else:
            w.append(_reader(f))
    return _write(w, out)


def _image_pdf(path):
    """One image on one page, fitted to A4 the right way round."""
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    landscape = im.width > im.height
    W, H = (842, 595) if landscape else (595, 842)
    m = 24
    s = min((W - 2 * m) / im.width, (H - 2 * m) / im.height)
    page = Image.new("RGB", (int(W * 150 / 72), int(H * 150 / 72)), "white")
    w, h = int(im.width * s * 150 / 72), int(im.height * s * 150 / 72)
    page.paste(im.resize((w, h), Image.LANCZOS), ((page.width - w) // 2, (page.height - h) // 2))
    buf = io.BytesIO()
    page.save(buf, "PDF", resolution=150)
    return buf.getvalue()


def pick(path, pages, out, password=None):
    pypdf = _pypdf()
    r = _reader(path, password)
    w = pypdf.PdfWriter()
    for i in pages_of(pages, len(r.pages)):
        w.add_page(r.pages[i])
    return _write(w, out)


def burst(path, folder, password=None):
    pypdf = _pypdf()
    r = _reader(path, password)
    os.makedirs(folder, exist_ok=True)
    base = os.path.splitext(os.path.basename(path))[0]
    for i, pg in enumerate(r.pages, 1):
        w = pypdf.PdfWriter()
        w.add_page(pg)
        with open(os.path.join(folder, f"{base}-page-{i:02d}.pdf"), "wb") as f:
            w.write(f)
    print(f"Saved {len(r.pages)} files in {folder}")


def rotate(path, pages, angle, out):
    pypdf = _pypdf()
    r = _reader(path)
    w = pypdf.PdfWriter()
    sel = set(pages_of(pages, len(r.pages)))
    for i, pg in enumerate(r.pages):
        if i in sel:
            pg.rotate(int(angle))
        w.add_page(pg)
    return _write(w, out)


def delete(path, pages, out):
    r = _reader(path)
    drop = set(pages_of(pages, len(r.pages)))
    keep = [str(i + 1) for i in range(len(r.pages)) if i not in drop]
    if not keep:
        raise SystemExit("that would delete every page")
    return pick(path, ",".join(keep), out)


def reorder(path, order, out):
    return pick(path, order, out)


def fields(path):
    r = _reader(path)
    fs = r.get_fields() or {}
    if not fs:
        print("no fillable fields: this form is flat. Write on it with 'sign --text' style stamping, or fill it on the website it came from")
        return {}
    out = {}
    for name, f in fs.items():
        kind = {"/Tx": "text", "/Btn": "checkbox or choice", "/Ch": "list", "/Sig": "signature"}.get(f.get("/FT"), f.get("/FT"))
        opts = f.get("/_States_") or f.get("/Opt")
        out[name] = {"kind": kind, "value": f.get("/V"), "options": [str(o) for o in opts] if opts else None}
        print(f"{name!r}: {kind}" + (f", now {f.get('/V')!r}" if f.get("/V") not in (None, "") else "") + (f", options {out[name]['options']}" if opts else ""))
    return out


def fill(path, values, out, flatten=False):
    pypdf = _pypdf()
    r = _reader(path)
    known = set((r.get_fields() or {}).keys())
    unknown = [k for k in values if k not in known]
    if unknown:
        raise SystemExit(f"no field called {unknown[0]!r} in this form. Run 'fields' to see the exact names")
    w = pypdf.PdfWriter(clone_from=r)
    for pg in w.pages:
        try:
            w.update_page_form_field_values(pg, dict(values), auto_regenerate=flatten, flatten=flatten)
        except TypeError:  # older pypdf: no flatten
            w.update_page_form_field_values(pg, dict(values), auto_regenerate=False)
            if flatten:
                print("couldn't flatten with this pypdf; the fields stay editable")
    if flatten:
        w.remove_annotations(subtypes="/Widget")
        if "/AcroForm" in w._root_object:
            del w._root_object["/AcroForm"]
    else:
        w.set_need_appearances_writer(True)
    return _write(w, out)


def _overlay(w, h, draw):
    kit.ensure("reportlab")
    from reportlab.pdfgen import canvas
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(w, h))
    draw(c)
    c.save()
    pypdf = _pypdf()
    return pypdf.PdfReader(io.BytesIO(buf.getvalue())).pages[0]


def stamp(path, text_, out, pages=None, opacity=0.12, color="#B00020"):
    pypdf = _pypdf()
    r = _reader(path)
    w = pypdf.PdfWriter()
    sel = set(pages_of(pages, len(r.pages)))
    for i, pg in enumerate(r.pages):
        if i in sel:
            W, H = float(pg.mediabox.width), float(pg.mediabox.height)

            def draw(c, W=W, H=H):
                from reportlab.lib.colors import Color
                rr, gg, bb = kit.rgb(color)
                c.setFillColor(Color(rr / 255, gg / 255, bb / 255, alpha=opacity))
                c.translate(W / 2, H / 2)
                c.rotate(35)
                size = min(W, H) / max(4, len(text_)) * 1.5
                c.setFont("Helvetica-Bold", size)
                c.drawCentredString(0, -size / 3, text_)
            pg.merge_page(_overlay(W, H, draw))
        w.add_page(pg)
    return _write(w, out)


def sign(path, image, page, at, width, out):
    pypdf = _pypdf()
    from PIL import Image
    r = _reader(path)
    w = pypdf.PdfWriter()
    idx = pages_of(str(page), len(r.pages))[0]
    x, y = [float(v) for v in at.split(",")]
    im = Image.open(image)
    h = float(width) * im.height / im.width
    for i, pg in enumerate(r.pages):
        if i == idx:
            W, H = float(pg.mediabox.width), float(pg.mediabox.height)
            pg.merge_page(_overlay(W, H, lambda c: c.drawImage(image, x, y, width=float(width), height=h, mask="auto")))
        w.add_page(pg)
    return _write(w, out)


def images(path, folder):
    r = _reader(path)
    os.makedirs(folder, exist_ok=True)
    n = 0
    for i, pg in enumerate(r.pages, 1):
        for k, im in enumerate(pg.images, 1):
            ext = os.path.splitext(im.name)[1] or ".png"
            with open(os.path.join(folder, f"page{i:02d}-{k}{ext}"), "wb") as f:
                f.write(im.data)
            n += 1
    print(f"Saved {n} images in {folder}")


def pictures(path, folder, dpi=110):
    os.makedirs(folder, exist_ok=True)
    if shutil.which("pdftoppm"):
        subprocess.run(["pdftoppm", "-r", str(dpi), "-png", path, os.path.join(folder, "page")], check=True, timeout=300)
    else:
        kit.ensure("fitz", "pymupdf")
        import fitz
        for i, pg in enumerate(fitz.open(path), 1):
            pg.get_pixmap(dpi=dpi).save(os.path.join(folder, f"page-{i:02d}.png"))
    files = sorted(f for f in os.listdir(folder) if f.endswith(".png"))
    print(f"Saved {len(files)} page pictures in {folder}: look at them with emplio view")


def unlock(path, password, out):
    pypdf = _pypdf()
    r = _reader(path, password)
    w = pypdf.PdfWriter(clone_from=r)
    return _write(w, out)


def compress(path, out):
    pypdf = _pypdf()
    w = pypdf.PdfWriter(clone_from=_reader(path))
    for pg in w.pages:
        pg.compress_content_streams()
        for im in pg.images:
            try:
                if im.image.width > 2000:
                    im.replace(im.image, quality=70)
            except Exception:
                pass
    try:
        w.compress_identical_objects(remove_duplicates=True, remove_unreferenced=True)
    except TypeError:  # older pypdf
        w.compress_identical_objects(remove_identicals=True, remove_orphans=True)
    _write(w, out)
    print(f"{os.path.getsize(path) / 1024:.0f} KB -> {os.path.getsize(out) / 1024:.0f} KB")


def _arg(argv, name, default=None):
    return argv[argv.index(name) + 1] if name in argv else default


def main(argv):
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__)
        return 0
    cmd, rest = argv[0], argv[1:]
    pages, out, pw = _arg(rest, "--pages"), _arg(rest, "--out"), _arg(rest, "--password")
    need_out = cmd in ("split", "rotate", "delete", "reorder", "fill", "stamp", "sign", "unlock", "compress", "burst", "images", "pictures")
    if need_out and not out:
        print(f"{cmd} needs --out (a new file or folder; the original is never changed)", file=sys.stderr)
        return 2
    f = rest[0] if rest else None
    if cmd == "info": info(f, pw)
    elif cmd == "text": text(f, pages, pw)
    elif cmd == "tables": tables(f, pages)
    elif cmd == "merge": merge(rest[0], [a for a in rest[1:] if not a.startswith("--")])
    elif cmd == "split": pick(f, pages, out, pw)
    elif cmd == "burst": burst(f, out, pw)
    elif cmd == "rotate": rotate(f, pages or "all", _arg(rest, "--angle", "90"), out)
    elif cmd == "delete": delete(f, pages, out)
    elif cmd == "reorder": reorder(f, _arg(rest, "--order"), out)
    elif cmd == "fields": fields(f)
    elif cmd == "fill": fill(f, json.load(open(rest[1], encoding="utf-8")), out, "--flatten" in rest)
    elif cmd == "stamp": stamp(f, _arg(rest, "--text", "DRAFT"), out, pages)
    elif cmd == "sign": sign(f, _arg(rest, "--image"), _arg(rest, "--page", "last"), _arg(rest, "--at", "380,90"), _arg(rest, "--width", "140"), out)
    elif cmd == "images": images(f, out)
    elif cmd == "pictures": pictures(f, out)
    elif cmd == "unlock": unlock(f, pw, out)
    elif cmd == "compress": compress(f, out)
    else:
        print(f"unknown command {cmd!r}\n" + __doc__, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
