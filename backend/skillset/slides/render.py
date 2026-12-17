#!/usr/bin/env python3
"""Render an HTML deck (one <section class="slide"> per slide) to PDF, slide pictures and a picture-per-slide PowerPoint,
in the business's brand, and check every slide: text off the slide, empty bands, text-only slides, placeholders.

  python3 render.py deck.html --out /work/out/<name>      -> <name>.pdf, <name>.pptx, pictures in tmp/slides-<name>/
  python3 render.py icons <word>                           -> icon names containing <word>
"""
import json, os, re, shutil, subprocess, sys, tempfile, glob, html as htmllib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "_kit"))
import kit  # noqa: E402

W, H = 1280, 720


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


def run_chrome(args, timeout=120):
    base = [chrome(), "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
            "--disable-dev-shm-usage", "--font-render-hinting=none", "--allow-file-access-from-files",
            "--user-data-dir=" + tempfile.mkdtemp(prefix="emplio-chrome-"), "--window-size=%d,%d" % (W, H)]
    return subprocess.run(base + args, capture_output=True, text=True, timeout=timeout)


# ------------------------------------------------------------------ brand -> css

def hx(c) -> str:
    return "#" + kit.hexs(c).lstrip("#")


def brand_css(b) -> str:
    bg = b.get("background") or "#FFFFFF"
    text = b.get("text") or "#1A1A1A"
    primary = b.get("primary") or "#1A613F"
    # the brand colour as text must read on the page; fills keep the true colour
    brand_text = primary
    for t in (0.2, 0.35, 0.5):
        if kit.contrast(brand_text, bg) >= 3.2:
            break
        brand_text = hx(kit.mix(primary, text, t))
    dark = hx(kit.mix(text, (0, 0, 0), 0.06))
    light = primary
    for t in (0.25, 0.4, 0.55, 0.7):
        if kit.contrast(light, dark) >= 4:
            break
        light = hx(kit.mix(primary, (255, 255, 255), t))
    on = hx(kit.readable_on(primary))
    faces = []
    fams = []
    for fam in dict.fromkeys([b.get("heading font") or "DM Sans", b.get("body font") or "DM Sans"]):
        fams.append(fam)
        for bold, italic in ((False, False), (True, False), (False, True), (True, True)):
            try:
                p = kit.font_file(fam, bold, italic)
            except Exception:
                continue
            faces.append('@font-face{font-family:"%s";src:url("%s");font-weight:%s;font-style:%s}'
                         % (fam, url(p), "600 900" if bold else "300 500", "italic" if italic else "normal"))
    noto = os.path.join(kit.FONTS, "NotoSans-Regular.ttf")
    if os.path.exists(noto):  # rupee and other signs the brand font lacks
        faces.append('@font-face{font-family:"Noto Sans";src:url("%s")}' % url(noto))
    head, body = (b.get("heading font") or "DM Sans"), (b.get("body font") or "DM Sans")
    return "\n".join(faces) + """
:root{--page-bg:%s;--page-text:%s;--bg:%s;--text:%s;--brand:%s;--brand-fill:%s;--on-brand:%s;--brand-light:%s;--dark-bg:%s;
--head-font:"%s","Noto Sans";--body-font:"%s","Noto Sans"}""" % (bg, text, bg, text, brand_text, primary, on, light, dark, head, body)


# ------------------------------------------------------------------ icons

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
        cls = re.search(r'class="([^"]*)"', attrs)
        inner = icons().get(name)
        if inner is None:
            missing.append(name)
            inner = icons()["circle-help"]
        return '<svg class="icon %s" viewBox="0 0 24 24" aria-hidden="true">%s</svg>' % (cls.group(1) if cls else "", inner)
    return re.sub(r'<i\s([^>]*data-icon="[^"]+"[^>]*)>\s*</i>', rep, doc)


# ------------------------------------------------------------------ checks, run inside the page

CHECK_JS = r"""
<script>
(async () => { try {
  const B = window.__brand;
  const slides = [...document.querySelectorAll('section.slide')];
  slides.forEach((s, i) => {
    const tone = s.classList.contains('dark') || s.classList.contains('brand') ? 'dark' : 'light';
    s.querySelectorAll('img.logo:not([src])').forEach(img => {
      const src = tone === 'dark' ? (B.logoDark || B.logo) : B.logo;
      if (src) img.src = src; else { const t = document.createElement('div'); t.className = img.className; t.textContent = B.name;
        t.style.cssText = 'font:700 24px var(--head-font);color:var(--text)'; img.replaceWith(t); }
    });
    const plain = s.matches('.cover,.closing,[data-plain]');
    if (!plain && !s.querySelector('.num')) { const n = document.createElement('div'); n.className = 'num'; n.textContent = i + 1; s.appendChild(n); }
    if (!plain && B.footer && !s.querySelector('.foot')) { const f = document.createElement('div'); f.className = 'foot'; f.textContent = B.footer; s.appendChild(f); }
  });
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  const out = [];
  const visualSel = 'img:not(.logo),svg,.card,.window,.phone,.stat,.plan,.chip,.step,.compare,table,.timeline,.quote,.huge';
  const sigs = [];
  slides.forEach((s, i) => {
    const n = i + 1, sr = s.getBoundingClientRect(), msgs = [];
    const skip = el => el.closest('.notes,aside,.logo,.num,.foot,script,style');
    let bottom = 0, right = 0, words = 0;
    const texts = [];
    s.querySelectorAll('*').forEach(el => {
      if (skip(el)) return;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const own = [...el.childNodes].some(c => c.nodeType === 3 && c.textContent.trim());
      const content = own || el.matches('img,svg,.card,.window,.phone,.plan,.chip');
      if (!content) return;
      if (r.right > sr.right + 2 || r.bottom > sr.bottom + 2 || r.left < sr.left - 2 || r.top < sr.top - 2) {
        const t = (el.innerText || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
        msgs.push(['ERROR', 'runs off the slide: "' + t + '"']);
      } else if (r.bottom > sr.bottom - 58 && !el.closest('.cover-art,.bleed-right') && cs.position !== 'absolute') {
        const t = (el.innerText || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40);
        msgs.push(['ERROR', 'runs into the footer: "' + t + '"']);
      }
      if (el.scrollHeight > el.clientHeight + 3 && ['hidden', 'clip'].includes(cs.overflowY) && !el.matches('.slide,.phone,.screen,.window'))
        msgs.push(['ERROR', 'text cut off inside: "' + (el.innerText || '').trim().slice(0, 40) + '"']);
      if (own && parseFloat(cs.fontSize) < 12) msgs.push(['WARN', 'text smaller than 12px: "' + el.innerText.trim().slice(0, 30) + '"']);
      if (cs.position !== 'absolute' || el.closest('.cover-art,.bleed-right')) { bottom = Math.max(bottom, r.bottom - sr.top); right = Math.max(right, r.right - sr.left); }
      if (own) texts.push(el);
    });
    const txt = s.innerText.replace(/\s+/g, ' ');
    words = txt.split(' ').filter(w => /\w/.test(w)).length;
    const plain = s.matches('.cover,.closing,.statement,[data-plain]');
    if (!plain && bottom < sr.height * 0.68) msgs.push(['WARN', 'bottom ' + Math.round(100 - bottom / sr.height * 100) + '% of the slide is empty: make things bigger, add a picture or mockup, or centre it']);
    if (!plain && !s.querySelector(visualSel)) msgs.push(['WARN', 'text only: add an icon, mockup, picture, number or cards']);
    if (words > 90) msgs.push(['WARN', words + ' words: a slide is read in 5 seconds, cut to under 60']);
    const ph = txt.match(/\b(TBD|TBC|TODO|lorem ipsum|to be confirmed|placeholder|XXX+|FIXME)\b|\[[A-Za-z][^\]]{0,30}\]/i);
    if (ph) msgs.push(['ERROR', 'placeholder or internal note on the slide: "' + ph[0] + '"']);
    s.querySelectorAll('img').forEach(img => { if (!img.naturalWidth) msgs.push(['ERROR', 'picture not found: ' + (img.getAttribute('src') || '').slice(-60)]); });
    const body = s.querySelector('.body') || s;
    sigs.push([...body.children].filter(c => !skip(c)).map(c => c.className.split(' ')[0]).join('+') || 'text');
    out.push({ n, msgs: msgs.filter((m, j) => msgs.findIndex(x => x[1] === m[1]) === j).slice(0, 8), words, layout: sigs[i] });
  });
  for (let i = 2; i < sigs.length; i++)
    if (sigs[i] && sigs[i] === sigs[i - 1] && sigs[i] === sigs[i - 2]) out[i].msgs.push(['WARN', 'third slide in a row with the same layout (' + sigs[i] + '): vary it']);
  const pre = document.createElement('script'); pre.type = 'application/json'; pre.id = '__report';
  pre.textContent = JSON.stringify({ slides: out, count: slides.length });
  document.body.appendChild(pre);
  } catch (e) { const pre = document.createElement('script'); pre.type = 'application/json'; pre.id = '__report';
    pre.textContent = JSON.stringify({ slides: [], count: 0, error: String(e) }); document.body.appendChild(pre); }
})();
</script>
"""


# ------------------------------------------------------------------ build

def prepare(src: str, b) -> tuple:
    doc = open(src, encoding="utf-8").read()
    missing: list = []
    doc = put_icons(doc, missing)
    logo, dark = b.get("logo") or "", b.get("logo on dark") or ""
    site = (b.get("website") or "").replace("https://", "").replace("http://", "").strip("/")
    bm = re.search(r'<body[^>]*data-footer="([^"]*)"', doc)
    footer = htmllib.unescape(bm.group(1)) if bm else site
    data = {"logo": url(logo) if logo else "", "logoDark": url(dark) if dark else "", "name": b.get("name") or "", "footer": footer}
    head = ('<base href="%s/">\n<style>%s</style>\n<link rel="stylesheet" href="%s">\n<script>window.__brand=%s</script>\n'
            % (url(os.path.dirname(os.path.abspath(src))), brand_css(b), url(os.path.join(HERE, "slides.css")), json.dumps(data)))
    if re.search(r"<head[^>]*>", doc):
        doc = re.sub(r"(<head[^>]*>)", lambda m: m.group(1) + "\n" + head, doc, count=1)
    else:
        doc = "<!doctype html><html><head><meta charset='utf-8'>" + head + "</head><body>" + doc + "</body></html>"
    doc = doc.replace("</body>", CHECK_JS + "</body>") if "</body>" in doc else doc + CHECK_JS
    return doc, missing


def pictures(pdf: str, folder: str) -> list:
    for old in glob.glob(os.path.join(folder, "slide-*.png")):
        os.remove(old)
    if shutil.which("pdftoppm"):
        subprocess.run(["pdftoppm", "-r", "144", "-png", pdf, os.path.join(folder, "slide")], check=True, capture_output=True)
        files = sorted(glob.glob(os.path.join(folder, "slide-*.png")))
        for i, f in enumerate(files, 1):
            os.replace(f, os.path.join(folder, "slide-%02d.png" % i))
    else:
        pdfium = kit.ensure("pypdfium2")
        for i, page in enumerate(pdfium.PdfDocument(pdf), 1):
            page.render(scale=2).to_pil().save(os.path.join(folder, "slide-%02d.png" % i))
    return sorted(glob.glob(os.path.join(folder, "slide-*.png")))


def notes_of(doc: str) -> list:
    out = []
    for sec in re.findall(r'<section[^>]*class="[^"]*\bslide\b[^"]*"[^>]*>([\s\S]*?)</section>', doc):
        m = re.search(r'<(aside|div)[^>]*class="notes"[^>]*>([\s\S]*?)</\1>', sec) or re.search(r"<aside[^>]*>([\s\S]*?)</aside>", sec)
        t = m.group(m.lastindex) if m else ""
        out.append(htmllib.unescape(re.sub(r"<[^>]+>", "", t)).strip())
    return out


def to_pptx(pngs: list, notes: list, path: str, title: str):
    pptx = kit.ensure("pptx", "python-pptx")
    from pptx.util import Emu
    prs = pptx.Presentation()
    prs.slide_width, prs.slide_height = Emu(12192000), Emu(6858000)
    prs.core_properties.title = title
    for i, p in enumerate(pngs):
        s = prs.slides.add_slide(prs.slide_layouts[6])
        s.shapes.add_picture(p, 0, 0, prs.slide_width, prs.slide_height)
        if i < len(notes) and notes[i]:
            s.notes_slide.notes_text_frame.text = notes[i]
    prs.save(path)


def build(src: str, out: str, brand=None):
    b = kit.load_brand(brand)
    name = os.path.basename(out)
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    folder = os.path.join(kit.ROOT, "tmp", "slides-" + name)
    os.makedirs(folder, exist_ok=True)
    doc, missing = prepare(src, b)
    page = os.path.join(folder, "deck.html")
    open(page, "w", encoding="utf-8").write(doc)
    pdf = out + ".pdf"
    r = run_chrome(["--virtual-time-budget=10000", "--no-pdf-header-footer", "--print-to-pdf=" + pdf, url(page)])
    if not os.path.exists(pdf):
        sys.exit("The browser didn't make the PDF:\n" + r.stderr[-1500:])
    dom = run_chrome(["--virtual-time-budget=10000", "--dump-dom", url(page)]).stdout
    m = re.search(r'<script type="application/json" id="__report">([\s\S]*?)</script>', dom)
    report = json.loads(m.group(1)) if m else {"slides": [], "error": "the page didn't answer in time"}
    pngs = pictures(pdf, folder)
    kit.contact_sheet(pngs, os.path.join(folder, "all-slides.png"), cols=4, thumb_w=480)
    title = re.search(r"<title>([^<]*)</title>", doc)
    to_pptx(pngs, notes_of(doc), out + ".pptx", title.group(1) if title else name)

    errors = warns = 0
    lines = []
    for s in report["slides"]:
        for kind, msg in s["msgs"]:
            lines.append("  slide %d %s: %s" % (s["n"], kind, msg))
            errors += kind == "ERROR"
            warns += kind == "WARN"
    for ic in sorted(set(missing)):
        lines.append("  WARN: no icon called '%s' (shown as a question mark): python3 %s icons <word>" % (ic, os.path.abspath(__file__)))
        warns += 1
    if report.get("error"):
        lines.append("  WARN: the slide checks didn't run (%s): look at every picture extra carefully" % report["error"])
    if not b.get("found"):
        lines.append("  WARN: no brand.md, so default colours and no logo: follow the brand skill first")
    print("%d slides -> %s.pdf and %s.pptx" % (len(pngs), out, out))
    print("Pictures: %s/slide-01.png ... and all-slides.png (every slide on one picture)" % folder)
    if lines:
        print("\n%d to fix, %d to look at:" % (errors, warns))
        print("\n".join(lines))
    else:
        print("Checks passed. Still look at every slide picture before sending.")
    return errors


def main():
    a = sys.argv[1:]
    if not a or a[0] in ("-h", "--help"):
        print(__doc__)
        return
    if a[0] == "icons":
        word = (a[1] if len(a) > 1 else "").lower()
        print(" ".join(sorted(n for n in icons() if word in n)) or "none")
        return
    src = a[0]
    out = a[a.index("--out") + 1] if "--out" in a else os.path.join(kit.ROOT, "out", os.path.splitext(os.path.basename(src))[0])
    out = re.sub(r"\.(pdf|pptx)$", "", out)
    sys.exit(1 if build(src, out) else 0)


if __name__ == "__main__":
    main()
