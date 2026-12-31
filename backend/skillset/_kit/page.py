#!/usr/bin/env python3
"""Turn an HTML page you designed into a PDF, look at it, and find what broke. It adds no design of its own.

  python3 page.py make design.html --out /work/out/<name>            <name>.pdf, and a picture of every page in tmp/pages-<name>/
  python3 page.py make design.html --out /work/out/<name> --pptx     and a PowerPoint with each page as a picture (notes: <aside class="notes">)
  python3 page.py make design.html --out /work/out/<name> --docx     and a Word file they can edit, made from the same page
  python3 page.py look sample.pdf [mine.pdf]                         size, pages, fonts and colours of a PDF, and its pages as pictures; two: side by side
  python3 page.py icons <word>                                       names of the 1,500 icons (Lucide): <i data-icon="name"></i>
"""
import glob, html as htmllib, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import kit  # noqa: E402


def url(p):
    return "file://" + os.path.abspath(p).replace(" ", "%20")


# ------------------------------------------------------------------ chrome

def chrome() -> str:
    """A Chrome or Chromium on this computer; installs Chromium once on Debian/Ubuntu if there is none."""
    cands = [os.environ.get("EMPLIO_CHROME", "")]
    cands += [shutil.which(n) or "" for n in ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome", "msedge")]
    cands += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
              "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
              r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
              r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"]
    cands += sorted(glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium*/chrome-linux*/chrome")), reverse=True)
    for c in cands:
        if c and os.path.exists(c):
            return c
    if shutil.which("apt-get"):
        print("Installing Chromium (once, about a minute)...", flush=True)
        sudo = [] if os.geteuid() == 0 else ["sudo", "-n"]
        subprocess.run(sudo + ["apt-get", "update", "-qq"], capture_output=True)
        subprocess.run(sudo + ["apt-get", "install", "-y", "-qq", "--no-install-recommends", "chromium"], capture_output=True)
        c = shutil.which("chromium")
        if c:
            return c
    sys.exit("No Chrome or Chromium on this computer, and it couldn't be installed.")


def run_chrome(args, size=(1280, 720), timeout=180):
    base = [chrome(), "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
            "--disable-dev-shm-usage", "--font-render-hinting=none", "--allow-file-access-from-files",
            "--user-data-dir=" + tempfile.mkdtemp(prefix="emplio-chrome-"), "--window-size=%d,%d" % size]
    return subprocess.run(base + args, capture_output=True, text=True, timeout=timeout)


# ------------------------------------------------------------------ fonts and icons the page asks for by name

GENERIC = {"serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif", "ui-monospace", "inherit",
           "initial", "unset", "emoji", "math", "-apple-system", "blinkmacsystemfont"}


def font_faces(doc: str) -> tuple:
    """@font-face for every family the page names that this computer has or Google Fonts gives; and the first choices nobody has."""
    faces, lacking, seen = [], [], set()
    own = {f.strip().strip("'\"").lower() for f in re.findall(r"@font-face\s*{[^}]*?font-family\s*:\s*([^;}]+)", doc)}
    for stack in re.findall(r"(?:font-family|--[\w-]*font[\w-]*)\s*:\s*([^;}]+)", doc) + re.findall(r"\bfont\s*:[^;}]*?\d[\w.%]*(?:/[\w.%]+)?\s+([^;}]+)", doc):
        for i, fam in enumerate(f.strip().strip("'\"") for f in htmllib.unescape(stack).split(",")):
            if not re.match(r"^[A-Za-z][\w &+-]+$", fam) or fam.lower() in GENERIC | own | seen:
                continue
            seen.add(fam.lower())
            if not kit.has_family(fam):
                if i == 0 and "fonts.googleapis" not in doc:
                    lacking.append(fam)
                continue
            for bold, italic in ((False, False), (True, False), (False, True), (True, True)):
                faces.append('@font-face{font-family:"%s";src:url("%s");font-weight:%s;font-style:%s}'
                             % (fam, url(kit.font_file(fam, bold, italic)), "600 900" if bold else "100 500", "italic" if italic else "normal"))
    return "\n".join(faces), lacking


_icons = None


def icons() -> dict:
    global _icons
    if _icons is None:
        svg = open(os.path.join(HERE, "icons.svg"), encoding="utf-8").read()
        _icons = {m.group(1): m.group(2) for m in re.finditer(r'<symbol id="([^"]+)"[^>]*>([\s\S]*?)</symbol>', svg)}
    return _icons


def put_icons(doc: str, missing: list) -> str:
    def rep(m):
        attrs = m.group(1)
        name = re.search(r'data-icon="([^"]+)"', attrs).group(1)
        inner = icons().get(name)
        if inner is None:
            missing.append(name)
            return ""
        rest = re.sub(r'\s*data-icon="[^"]+"', "", attrs)
        size = "" if re.search(r"width", rest) else ' width="1em" height="1em"'
        return '<svg %s%s viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">%s</svg>' % (rest, size, inner)
    return re.sub(r'<i\s([^>]*data-icon="[^"]+"[^>]*)>\s*</i>', rep, doc)


# ------------------------------------------------------------------ what broke (never what it should look like)

CHECK_JS = r"""
<script>
(async () => { const msgs = []; let pages = 0; try {
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  const words = el => (el.innerText || el.getAttribute('src') || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 60);
  const say = (kind, m) => { if (msgs.length < 60 && !msgs.some(x => x[1] === m)) msgs.push([kind, m]); };
  document.querySelectorAll('img').forEach(i => { if (!i.naturalWidth) say('ERROR', 'picture not found: ' + (i.getAttribute('src') || '(no src)').slice(-90));
    else { const r = i.getBoundingClientRect(), was = i.naturalWidth / i.naturalHeight; if (r.width > 8 && r.height > 8 && getComputedStyle(i).objectFit === 'fill' && Math.abs(r.width / r.height / was - 1) > .04) say('ERROR', 'picture squashed or stretched: ' + (i.getAttribute('src') || '').slice(-60) + ' (set its height or its width, not both)'); } });
  const list = [...document.querySelectorAll('section.page, section.slide')];
  pages = list.length;
  list.forEach((s, i) => {
    const at = 'page ' + (i + 1) + ': ', sr = s.getBoundingClientRect(), leaves = [];
    s.querySelectorAll('*').forEach(el => {
      if (el.closest('aside.notes, script, style, svg *')) return;
      const cs = getComputedStyle(el), r = el.getBoundingClientRect();
      if (cs.display === 'none' || cs.visibility === 'hidden' || !r.width || !r.height) return;
      const own = [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim());
      if (own && (r.right > sr.right + 2 || r.bottom > sr.bottom + 2 || r.left < sr.left - 2 || r.top < sr.top - 2)) say('ERROR', at + 'runs off the page: "' + words(el) + '"');
      if (['hidden', 'clip'].includes(cs.overflowY) && el.innerText && el.scrollHeight > el.clientHeight + 3) say('ERROR', at + 'text cut off inside: "' + words(el) + '"');
      if (own && cs.display !== 'inline' && el.innerText.trim().length > 3) leaves.push([el, r]); // not a marker's number
    });
    // words with a picture or a box on top of them: asked at a few points of each
    leaves.forEach(([el, r]) => {
      if (r.right > sr.right || r.bottom > sr.bottom || r.left < sr.left || r.top < sr.top) return; // said above
      el.scrollIntoView({ block: 'center' });
      const q = el.getBoundingClientRect();
      const over = [[.1, .5], [.35, .5], [.6, .5], [.9, .5]].map(([x, y]) => document.elementFromPoint(q.left + q.width * x, q.top + q.height * y)).filter(t => t && !el.contains(t) && !t.contains(el));
      const top = over.find(t => t.tagName === 'IMG' || !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(t).backgroundColor));
      if (over.length > 1 && top) say('ERROR', at + 'covered by ' + (top.tagName === 'IMG' ? 'a picture' : 'a box') + ': "' + words(el) + '"');
    });
    for (let a = 0; a < leaves.length; a++) for (let b = a + 1; b < leaves.length; b++) {
      const [x, p] = leaves[a], [y, q] = leaves[b];
      if (x.contains(y) || y.contains(x)) continue;
      const w = Math.min(p.right, q.right) - Math.max(p.left, q.left), h = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top);
      if (w > 6 && h > 6) say('LOOK', at + '"' + words(x).slice(0, 30) + '" and "' + words(y).slice(0, 30) + '" overlap');
    }
  });
  // a picture of a screen, with steps beside it and nothing on it to say where
  list.forEach((s, i) => {
    const sr = s.getBoundingClientRect(), all = [...s.querySelectorAll('*')].filter(e => !e.closest('aside.notes, script, style'));
    const steps = s.querySelectorAll('ol li').length > 1 || (s.innerText.match(/\b(click|press|tap|select|choose|type|enter|open)\b/gi) || []).length > 1;
    if (!steps) return;
    s.querySelectorAll('img').forEach(img => {
      const r = img.getBoundingClientRect();
      if (r.width * r.height < sr.width * sr.height * .15 || r.width > sr.width * .97) return;
      const on = all.some(e => { if (e === img || e.contains(img)) return false; const q = e.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
        return q.width && q.width < r.width * .9 && x > r.left - 14 && x < r.right + 14 && y > r.top - 14 && y < r.bottom + 14; });
      if (!on) say('LOOK', 'page ' + (i + 1) + ': steps beside a screenshot with no marker on it: number the places the steps name');
    });
  });
  const own = document.body.innerText.match(/[^\n.]{0,40}\b(held|waiting|pending|waits) (for|on|until) (the |your |their |an? )?([\w']+ )?(ok|approval|permission|go-ahead)\b[^\n.]{0,20}|[^\n.]{0,40}\b(screenshot|screen|picture|image|step)s? (is |was |were |are )?(not|never|couldn.t be|could not be|to be|pending|still) ?(be )?(captured|taken|added|available|reached|tested|shown)[^\n.]{0,20}/i);
  if (own) say('ERROR', 'a note to yourself is in the document: "' + own[0].trim() + '". Finish that part, or leave it out and tell them in your message');
  const left = document.body.innerText.match(/\b(TBD|TODO|lorem ipsum|FIXME)\b|\[(insert|your|name|date|client)[^\]]{0,30}\]/i);
  if (left) say('ERROR', 'left-over placeholder: "' + left[0] + '"');
  } catch (e) { msgs.push(['LOOK', 'the checks stopped (' + e + '): look at every page extra carefully']); }
  const out = document.createElement('script'); out.type = 'application/json'; out.id = '__report';
  out.textContent = JSON.stringify({ msgs, pages }).replace(/</g, '\\u003c'); document.body.appendChild(out);
})();
</script>
"""


def bare(png: str) -> str:
    """The half of a page with nothing on it, header and footer aside: "" when it's used."""
    from PIL import Image, ImageChops
    im = Image.open(png).convert("RGB").resize((120, 120))
    im = im.crop((0, 12, 120, 108))
    w, h = im.size
    halves = {"the bottom half": (0, h // 2, w, h), "the top half": (0, 0, w, h // 2), "the right half": (w // 2, 0, w, h), "the left half": (0, 0, w // 2, h)}
    for name, box in halves.items():
        part = im.crop(box)
        flat = Image.new("RGB", part.size, part.getpixel((part.width // 2, part.height // 2)))
        marks = sum(ImageChops.difference(part, flat).convert("L").histogram()[14:])
        if marks < part.width * part.height * .015:
            return name
    return ""


# ------------------------------------------------------------------ pictures of a PDF

def pictures(pdf: str, folder: str, dpi=110) -> list:
    os.makedirs(folder, exist_ok=True)
    for old in glob.glob(os.path.join(folder, "page-*.png")):
        os.remove(old)
    if shutil.which("pdftoppm"):
        subprocess.run(["pdftoppm", "-r", str(dpi), "-png", pdf, os.path.join(folder, "raw")], check=True, capture_output=True)
        for i, f in enumerate(sorted(glob.glob(os.path.join(folder, "raw-*.png"))), 1):
            os.replace(f, os.path.join(folder, "page-%02d.png" % i))
    else:
        for i, page in enumerate(kit.ensure("pypdfium2").PdfDocument(pdf), 1):
            page.render(scale=dpi / 72).to_pil().save(os.path.join(folder, "page-%02d.png" % i))
    return sorted(glob.glob(os.path.join(folder, "page-*.png")), key=lambda p: int(re.findall(r"\d+", os.path.basename(p))[0]))


def sizes(pdf: str) -> list:
    """Each page's width and height in points, as it's seen."""
    out = []
    if shutil.which("pdfinfo"):
        said = subprocess.run(["pdfinfo", "-l", "100000", pdf], capture_output=True, text=True).stdout
        turned = dict(re.findall(r"^Page\s+(\d+) rot:\s+(\d+)", said, re.M))
        for n, w, h in re.findall(r"^Page\s+(\d+) size:\s+([\d.]+) x ([\d.]+)", said, re.M):
            out.append((float(h), float(w)) if int(turned.get(n, 0)) % 180 else (float(w), float(h)))
        if out:
            return out
    for p in kit.ensure("pypdf").PdfReader(pdf).pages:
        w, h = float(p.mediabox.width), float(p.mediabox.height)
        out.append((h, w) if (p.get("/Rotate") or 0) % 180 else (w, h))
    return out


def sheet(pngs: list, path: str):
    kit.contact_sheet(pngs, path, cols=4 if len(pngs) > 6 else 3 if len(pngs) > 2 else 2, thumb_w=460)


def close_up(pngs: list, folder: str) -> list:
    """Every page big enough to read, a few on each picture."""
    for old in glob.glob(os.path.join(folder, "look-*.png")):
        os.remove(old)
    from PIL import Image
    w, h = Image.open(pngs[0]).size
    each = 4 if w > h else 2
    out = []
    for i in range(0, len(pngs), each):
        path = os.path.join(folder, "look-%02d.png" % (i + 1))
        kit.contact_sheet(pngs[i:i + each], path, cols=2, thumb_w=760)
        out.append(path)
    return out


def name_of(path: str) -> str:
    return re.sub(r"[^\w.-]+", "-", os.path.splitext(os.path.basename(path))[0])


def look(pdf: str) -> str:
    folder = os.path.join(kit.ROOT, "tmp", "pages-" + name_of(pdf))
    pngs, dims = pictures(pdf, folder), sizes(pdf)
    all_pages = os.path.join(folder, "all-pages.png")
    sheet(pngs, all_pages)
    w, h = max(set(dims), key=dims.count)
    print("%s: %d pages, %.0f x %.0f pt (in CSS: %.0fpx x %.0fpx), %s" % (os.path.basename(pdf), len(dims), w, h, w * 96 / 72, h * 96 / 72, "wide" if w > h else "tall"))
    if len(set((round(a), round(b)) for a, b in dims)) > 1:
        print("  not every page is that size")
    if shutil.which("pdffonts"):
        rows = subprocess.run(["pdffonts", pdf], capture_output=True, text=True).stdout.splitlines()[2:]
        fonts = sorted({re.sub(r"^[A-Z]{6}\+", "", r.split()[0]) for r in rows if r.split()})
        print("  fonts: " + (", ".join(fonts[:12]) or "none (a scan or pictures)"))
    from PIL import Image
    im = Image.open(all_pages).convert("RGB").quantize(12).convert("RGB")
    top = sorted(im.getcolors(1 << 24) or [], reverse=True)[:8]
    print("  most seen colours: " + ", ".join("#%s %d%%" % (kit.hexs(c), round(100 * n / (im.width * im.height))) for n, c in top))
    print("  pictures: %s (every page), and page-01.png ... beside it" % all_pages)
    return all_pages


# ------------------------------------------------------------------ make

def notes_of(doc: str) -> list:
    out = []
    for sec in re.findall(r'<section[^>]*class="[^"]*\b(?:page|slide)\b[^"]*"[^>]*>([\s\S]*?)</section>', doc):
        m = re.search(r'<aside[^>]*class="[^"]*\bnotes\b[^"]*"[^>]*>([\s\S]*?)</aside>', sec)
        out.append(htmllib.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip() if m else "")
    return out


def to_pptx(pngs: list, notes: list, path: str, title: str, size: tuple):
    pptx = kit.ensure("pptx", "python-pptx")
    from pptx.util import Pt
    prs = pptx.Presentation()
    prs.slide_width, prs.slide_height = Pt(size[0]), Pt(size[1])
    prs.core_properties.title = title
    for i, p in enumerate(pngs):
        s = prs.slides.add_slide(prs.slide_layouts[6])
        s.shapes.add_picture(p, 0, 0, prs.slide_width, prs.slide_height)
        if i < len(notes) and notes[i]:
            s.notes_slide.notes_text_frame.text = notes[i]
    prs.save(path)


WORD_JS = r"""
<script>
(async () => { try {
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  const seen = c => c && !/^(transparent|rgba\(\d+, \d+, \d+, 0\))$/.test(c);
  const hex = c => '#' + c.match(/[\d.]+/g).slice(0, 3).map(n => Math.round(+n).toString(16).padStart(2, '0')).join('');
  // drawings and pictures: inside the file, at the size they're shown
  for (const el of [...document.querySelectorAll('svg')].filter(s => !s.parentElement.closest('svg'))) {
    const r = el.getBoundingClientRect(), c = document.createElement('canvas'), i = new Image(), copy = el.cloneNode(true);
    if (!r.width || !r.height) { el.remove(); continue; }
    const from = [el, ...el.querySelectorAll('*')];
    [copy, ...copy.querySelectorAll('*')].forEach((n, k) => { const s = getComputedStyle(from[k]);
      for (const p of ['fill', 'stroke', 'stroke-width', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor']) n.style.setProperty(p, s.getPropertyValue(p)); });
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg'); copy.setAttribute('width', r.width); copy.setAttribute('height', r.height);
    c.width = r.width * 4; c.height = r.height * 4;
    i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy));
    await new Promise(k => { i.onload = i.onerror = k; });
    c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
    const img = document.createElement('img'); img.src = c.toDataURL('image/png'); img.width = Math.round(r.width); img.height = Math.round(r.height); el.replaceWith(img);
  }
  document.querySelectorAll('img').forEach(i => { const r = i.getBoundingClientRect(); if (r.width) { i.setAttribute('width', Math.round(r.width)); i.setAttribute('height', Math.round(r.height)); } });
  // the styles Word's converter only takes on the thing itself
  document.querySelectorAll('table').forEach(t => {
    const cells = [...t.querySelectorAll('td, th')], s = cells[0] && getComputedStyle(cells[0]), lined = cells.find(c => ['Top', 'Bottom', 'Left', 'Right'].some(d => parseFloat(getComputedStyle(c)['border' + d + 'Width'])));
    if (lined && !t.hasAttribute('border')) t.setAttribute('border', '1');
    if (s && !t.hasAttribute('cellpadding')) t.setAttribute('cellpadding', Math.round(parseFloat(s.paddingLeft)) || 4);
    t.setAttribute('cellspacing', '0');
    t.setAttribute('width', Math.min(100, Math.round(t.getBoundingClientRect().width / t.parentElement.getBoundingClientRect().width * 100)) + '%');
    const row = [...cells].map(c => { const r = c.getBoundingClientRect(), k = getComputedStyle(c); let b = c, bg = k.backgroundColor;
      while (!seen(bg) && b !== t) { b = b.parentElement; bg = getComputedStyle(b).backgroundColor; }
      return [c, Math.round(r.width / t.getBoundingClientRect().width * 100), seen(bg) ? hex(bg) : '', k.textAlign.replace('start', 'left').replace('end', 'right')]; });
    row.forEach(([c, w, bg, al]) => { c.setAttribute('width', w + '%'); if (bg) c.setAttribute('bgcolor', bg); c.setAttribute('align', al); });
  });
  const looks = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const n = walk.currentNode, p = n.parentElement; if (n.data.trim() && !p.closest('script, style')) { const s = getComputedStyle(p); looks.push([n, s.fontFamily.split(',')[0].replace(/["']/g, ''), parseFloat(s.fontSize) * .75, hex(s.color), +s.fontWeight >= 600, s.fontStyle === 'italic']); } }
  looks.forEach(([n, f, z, c, b, i]) => { const s = document.createElement('span'); const at = n.parentElement.tagName === 'SDFIELD' ? n.parentElement : n; s.style.cssText = "font-family:'" + f + "';font-size:" + z.toFixed(1) + 'pt;color:' + c + ';font-weight:' + (b ? 'bold' : 'normal') + (i ? ';font-style:italic' : ''); at.replaceWith(s); s.append(at); });
  document.querySelectorAll('[style*="background"]').forEach(e => e.matches('td, th, tr') && (e.style.background = ''));
  } catch (e) { document.body.dataset.stopped = e; }
  document.body.dataset.ready = 1;
})();
</script>"""


def soffice(args: list, folder: str):
    """LibreOffice, with a profile of its own: a second one running at once would do nothing."""
    exe = shutil.which("soffice") or "/Applications/LibreOffice.app/Contents/MacOS/soffice"
    if not os.path.exists(exe):
        sys.exit("LibreOffice isn't on this computer (soffice), so no Word file could be made. Send the PDF instead.")
    home = tempfile.mkdtemp(prefix="emplio-office-")
    r = subprocess.run([exe, "-env:UserInstallation=" + url(home), "--headless"] + args + ["--outdir", folder], capture_output=True, text=True, timeout=240)
    shutil.rmtree(home, ignore_errors=True)
    return r


def inside(doc: str, base: str) -> str:
    """Pictures written into the page itself: a linked one is missing on every computer but this one."""
    import base64, mimetypes, urllib.parse
    def rep(m):
        p = urllib.parse.unquote(re.sub(r"^file://", "", htmllib.unescape(m.group(2))))
        p = p if os.path.isabs(p) else os.path.join(base, p)
        if m.group(2).startswith("data:") or not os.path.exists(p):
            return m.group(0)
        if p.lower().endswith(".svg"):
            p = kit.svg_to_png(p) or p
        return m.group(1) + "data:%s;base64,%s" % (mimetypes.guess_type(p)[0] or "image/png", base64.b64encode(open(p, "rb").read()).decode()) + m.group(3)
    return re.sub(r'(<img[^>]*?\ssrc=")([^"]+)(")', rep, doc)


def to_docx(doc: str, base: str, path: str, folder: str) -> str:
    """The page as a real Word file (its text, headings, lists and tables can be edited), and that file as a PDF to look at."""
    src = os.path.join(folder, "word.html")
    doc = inside(doc, base)
    open(src, "w", encoding="utf-8").write(doc.replace("</body>", WORD_JS + "</body>") if "</body>" in doc else doc + WORD_JS)
    dom = run_chrome(["--virtual-time-budget=10000", "--dump-dom", url(src)], size=(794, 1123)).stdout
    if 'data-ready="1"' not in dom:
        sys.exit("The page didn't load, so no Word file was made: check the HTML.")
    page = "".join(re.findall(r"@page\s*\{[^}]*\}", doc))
    dom = re.sub(r"<(script|style)\b[\s\S]*?</\1>|<base[^>]*>", "", dom)
    open(src, "w", encoding="utf-8").write(dom.replace("</head>", "<meta charset='utf-8'><style>%s</style></head>" % page, 1))
    r = soffice(["--infilter=HTML (StarWriter)", "--convert-to", "docx", src], folder)
    made = os.path.join(folder, "word.docx")
    if not os.path.exists(made):
        sys.exit("The Word file couldn't be made:\n" + (r.stderr or r.stdout)[-800:])
    shutil.move(made, path)
    shutil.copy(path, os.path.join(folder, "word-look.docx"))
    soffice(["--convert-to", "pdf", os.path.join(folder, "word-look.docx")], folder)
    return os.path.join(folder, "word-look.pdf")


def make(src: str, out: str, pptx=False, docx=False) -> int:
    name = os.path.basename(out)
    folder = os.path.join(kit.ROOT, "tmp", "pages-" + name_of(name + ".pdf"))
    os.makedirs(folder, exist_ok=True)
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    raw = open(src, encoding="utf-8").read()
    missing: list = []
    doc = put_icons(raw, missing)
    faces, lacking = font_faces(doc)
    # notes are for the speaker, never on the page
    head = '<base href="%s/">\n<style>%s\naside.notes{display:none!important}</style>\n' % (url(os.path.dirname(os.path.abspath(src))), faces)
    if re.search(r"<head[^>]*>", doc):
        doc = re.sub(r"(<head[^>]*>)", lambda m: m.group(1) + "\n" + head, doc, count=1)
    else:
        doc = "<!doctype html><html><head><meta charset='utf-8'>" + head + "</head><body>" + doc + "</body></html>"
    page = os.path.join(folder, "page.html")
    open(page, "w", encoding="utf-8").write(doc)
    pdf = out + ".pdf"
    if os.path.exists(pdf):
        os.remove(pdf)
    r = run_chrome(["--virtual-time-budget=10000", "--no-pdf-header-footer", "--print-to-pdf=" + os.path.abspath(pdf), url(page)])
    if not os.path.exists(pdf):
        sys.exit("The browser didn't make the PDF:\n" + r.stderr[-1500:])
    if docx:  # the PDF is the Word file's own, so the two never differ
        word = to_docx(doc, os.path.dirname(os.path.abspath(src)), out + ".docx", folder)
        if os.path.exists(word):
            shutil.copy(word, pdf)
    dims = sizes(pdf)
    w, h = max(set(dims), key=dims.count)
    # the same page, asked what broke, in a window of the paper's size
    checked = os.path.join(folder, "check.html")
    open(checked, "w", encoding="utf-8").write(doc.replace("</body>", CHECK_JS + "</body>") if "</body>" in doc else doc + CHECK_JS)
    dom = run_chrome(["--virtual-time-budget=10000", "--dump-dom", url(checked)], size=(round(w * 96 / 72), round(h * 96 / 72))).stdout
    os.remove(checked)
    m = re.search(r'<script type="application/json" id="__report">([\s\S]*?)</script>', dom)
    report = json.loads(m.group(1)) if m else {"msgs": [["LOOK", "the checks didn't run: look at every page extra carefully"]], "pages": 0}
    msgs = report["msgs"]
    for p in re.findall(r'src="([^"]+)"', raw):
        if not os.path.exists(p) and os.path.exists(p + ".media"):
            msgs.append(["ERROR", "%s is kept in storage: run emplio media get %s.media, then use /work/tmp/media/%s" % (p, p, os.path.basename(p))])
    if report["pages"] and report["pages"] != len(dims):
        msgs.append(["ERROR", "%d pages designed but %d came out: one is taller than the paper (or @page size and the section's size differ)" % (report["pages"], len(dims))])
    pngs = pictures(pdf, folder)
    from PIL import Image
    for i, p in enumerate(pngs, 1):
        lo_hi = Image.open(p).convert("L").getextrema()
        if lo_hi[1] - lo_hi[0] < 4:
            msgs.append(["ERROR", "page %d is empty" % i])
        elif 1 < i < len(pngs) and bare(p):
            msgs.append(["LOOK", "page %d: %s is bare. Make what's there bigger, or bring the next part up" % (i, bare(p))])
    if not re.search(r"<img[^>]*logo", raw, re.I):
        msgs.append(["LOOK", "no logo in it (no picture with 'logo' in its name). If it carries a brand, put the real file on the cover and small on each page"])
    msgs += [["LOOK", "no icon called '%s': page.py icons <word>" % n] for n in sorted(set(missing))]
    msgs += [["LOOK", "the font %s isn't here or on Google Fonts, so another took its place" % f] for f in lacking]
    sheet(pngs, os.path.join(folder, "all-pages.png"))
    if pptx:
        title = re.search(r"<title>([^<]*)</title>", raw)
        to_pptx(pngs if len(pngs) > 40 else pictures(pdf, folder, 160), notes_of(raw), out + ".pptx", htmllib.unescape(title.group(1)) if title else name, (w, h))
    print("%d pages, %.0f x %.0f pt -> %s%s" % (len(dims), w, h, pdf, " and %s.pptx" % out if pptx else " and %s.docx" % out if docx else ""))
    print("The whole of it: %s/all-pages.png. Then see every page, big enough to read (numbers start at the name's):\n  emplio view %s\nOne page alone: page-01.png ..." % (folder, " ".join(close_up(pngs, folder))))
    errors = sum(k == "ERROR" for k, _ in msgs)
    if msgs:
        print("\n%d broken, %d to look at:" % (errors, len(msgs) - errors))
        print("\n".join("  %s %s" % (k, t) for k, t in sorted(msgs, key=lambda x: x[0] != "ERROR")))
    else:
        print("Nothing broken that a program can see. How it looks is yours to judge: open the pictures.")
    return errors


def main():
    a = sys.argv[1:]
    if a[:1] == ["icons"]:
        word = (a[1] if len(a) > 1 else "").lower()
        print(" ".join(sorted(n for n in icons() if word in n)) or "none")
    elif a[:1] == ["look"] and len(a) > 1:
        shown = [look(p) for p in a[1:3]]
        if len(shown) == 2:
            from PIL import Image
            ims = [Image.open(p).convert("RGB") for p in shown]
            wide = max(i.width for i in ims)
            ims = [i.resize((wide, round(i.height * wide / i.width))) for i in ims]
            both = Image.new("RGB", (wide, sum(i.height for i in ims) + 24), (255, 0, 90))
            both.paste(ims[0], (0, 0))
            both.paste(ims[1], (0, ims[0].height + 24))
            to = os.path.join(kit.ROOT, "tmp", "side-by-side.png")
            both.save(to)
            print("Together (the first on top): %s" % to)
    elif a[:1] == ["make"] and len(a) > 1:
        out = a[a.index("--out") + 1] if "--out" in a else os.path.join(kit.ROOT, "out", name_of(a[1]))
        sys.exit(1 if make(a[1], re.sub(r"\.(pdf|pptx|docx)$", "", out), "--pptx" in a, "--docx" in a) else 0)
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
