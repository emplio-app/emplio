// skillset/_kit/page.py: turns a page Emplio designed into a PDF of any size and says what broke, adding no look of its own
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const chrome = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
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
