// skillset/_kit/page.py: turns a page Emplio designed into a PDF of any size and says what broke, adding no look of its own
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const chrome = [process.env.EMPLIO_CHROME ?? "", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
const py = Bun.which("python3");
const tool = new URL("../skillset/_kit/page.py", import.meta.url).pathname;

test.skipIf(!chrome || !py || !Bun.which("pdftoppm"))("any page size comes out as designed, and what broke is named", () => {
  const dir = mkdtempSync(join(tmpdir(), "page-"));
  const make = (name: string, body: string) => {
    writeFileSync(join(dir, `${name}.html`), `<style>@page{size:960px 540px;margin:0}body{margin:0}.page{width:960px;height:540px;position:relative;overflow:hidden;break-after:page;background:#123}p{color:#fff}</style>${body}`);
    const r = Bun.spawnSync([py!, tool, "make", join(dir, `${name}.html`), "--out", join(dir, name)], { env: { ...process.env, EMPLIO_WORK: dir, EMPLIO_CHROME: chrome! } });
    return { code: r.exitCode, said: r.stdout.toString() + r.stderr.toString() };
  };
  const good = make("good", '<section class="page"><p>One</p></section><section class="page"><p>Two</p></section>');
  expect(good.said).toContain("2 pages, 720 x 405 pt");
  expect(good.code).toBe(0);
  const bad = make("bad", '<section class="page"><p style="position:absolute;top:530px">Too low down</p><img src="none.png"><p style="margin-top:100px">Under the box</p><p style="position:absolute;top:300px;margin:0">First line</p><p style="position:absolute;top:305px;margin:0">Second line</p><div style="position:absolute;left:0;top:80px;width:400px;height:150px;background:#fff"></div></section>');
  expect(bad.code).toBe(1);
  expect(bad.said).toContain('page 1: runs off the page: "Too low down"');
  expect(bad.said).toContain("picture not found: none.png");
  expect(bad.said).toContain('"First line" and "Second line" overlap');
  expect(bad.said).toContain('covered by a box: "Under the box"');
  // what a program can see of an unfinished guide: a note to itself, a bare half, a screenshot with nothing marked on it
  writeFileSync(join(dir, "shot.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="500" height="400"><rect width="500" height="400" fill="#8ac"/></svg>');
  const step = (inside: string) => `<section class="page"><ol style="color:#fff"><li>Click Cart</li><li>Click Pay</li></ol><div style="position:absolute;left:400px;top:60px"><img src="shot.svg" width="500" height="400">${inside}</div></section>`;
  const guide = make("guide", `<section class="page"><p>Cover</p></section>${step("")}${step('<b style="position:absolute;left:40px;top:40px;width:24px;height:24px;background:#f00">1</b>')}<section class="page"><p style="margin-top:80px">Order placed: held for the owner's OK, not captured</p></section><section class="page"><p>End</p></section>`);
  expect(guide.said).toContain("page 2: steps beside a screenshot with no marker on it");
  expect(guide.said).not.toContain("page 3: steps");
  expect(guide.said).toContain("a note to yourself is in the document");
  expect(guide.said).toContain("page 4: the bottom half is bare");
  expect(guide.said).not.toContain("page 5: ");
  expect(guide.said).toMatch(/emplio view .*look-01\.png .*look-05\.png/);
}, 90_000);

// skillset/brand/brand.py and page.py --docx: a logo is the site's own, trimmed, and inside the file they get
test.skipIf(!chrome || !py || !Bun.which("soffice"))("a logo drawn by a site keeps its colours, and is inside the Word file", () => {
  const dir = mkdtempSync(join(tmpdir(), "logo-"));
  const env = { ...process.env, EMPLIO_WORK: dir, EMPLIO_CHROME: chrome! };
  const run = (...args: string[]) => { const r = Bun.spawnSync([py!, ...args], { env }); return r.stdout.toString() + r.stderr.toString(); };
  const brand = new URL("../skillset/brand/brand.py", import.meta.url).pathname;
  // its colour is only in the page's styles; a script on the page never runs
  const site = Bun.serve({ port: 0, fetch: () => new Response('<html><head><title>Northwind</title><style>.mark{fill:#1a613f}</style></head><body><header><a href="/"><svg class="logo northwind" width="120" height="30" viewBox="0 0 120 30"><rect class="mark" x="10" y="5" width="100" height="20"/></svg></a></header><p>Hello</p><script>document.body.innerHTML=""</script></body></html>', { headers: { "content-type": "text/html" } }) });
  const px = (f: string) => run("-c", `from PIL import Image; i=Image.open(${JSON.stringify(f)}).convert("RGBA"); print(i.size, i.getpixel((i.width//2, i.height//2)))`).trim();
  return Bun.spawn([py!, brand, "from-site", site.url.href], { env, stdout: "ignore" }).exited.then(() => {
    site.stop(true);
    expect(px(join(dir, "tmp/brand/candidate-1.png"))).toBe("(500, 100) (26, 97, 63, 255)");
    // empty space around a logo goes when it's saved
    run("-c", `from PIL import Image; i=Image.new("RGB",(400,400),"white"); i.paste((200,0,0),(100,150,300,250)); i.save(${JSON.stringify(join(dir, "wide.png"))})`);
    run(brand, "save", "--name", "Northwind", "--primary", "#1A613F", "--logo", join(dir, "wide.png"), "--to", join(dir, "company/knowledge/brand.md"));
    expect(px(join(dir, "company/knowledge/brand/logo.png"))).toBe("(200, 100) (200, 0, 0, 255)");
    writeFileSync(join(dir, "d.html"), '<html><head><style>@page{size:A4;margin:20mm}</style></head><body><h1>Offer</h1><p><img src="company/knowledge/brand/logo.png" height="40"></p><table><tr><td style="border:1px solid #000">Fee</td></tr></table></body></html>');
    const said = run(tool, "make", join(dir, "d.html"), "--out", join(dir, "d"), "--docx");
    expect(said).toContain("d.docx");
    const zip = (f: string) => Bun.spawnSync(["unzip", "-p", join(dir, "d.docx"), f]).stdout.toString();
    expect(zip("word/_rels/document.xml.rels")).toContain("media/image1.png");
    expect(zip("word/_rels/document.xml.rels")).not.toContain("file://");
    expect(zip("word/document.xml")).toContain('w:val="Heading1"');
    expect(zip("word/document.xml")).toContain("<w:tbl>");
    // stretched is said
    writeFileSync(join(dir, "s.html"), '<style>@page{size:960px 540px;margin:0}</style><section class="page"><img src="company/knowledge/brand/logo.png" width="300" height="40"></section>');
    expect(run(tool, "make", join(dir, "s.html"), "--out", join(dir, "s"))).toContain("picture squashed or stretched");
  });
}, 120_000);
