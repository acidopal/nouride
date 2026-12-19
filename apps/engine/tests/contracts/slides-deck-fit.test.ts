/**
 * The slides skill's deck template is drawn at the width it is shown in, on screen only: a slide is 1280x720 in its
 * pictures, its PDF and its PowerPoint, and in a panel beside a chat or on a phone it is scaled down whole, where it
 * was cut at the panel's edge and only scrolled sideways.
 *
 * Held without a browser by where the fit stands in the template (its script in the head, since an agent writes the
 * body; its rules under `@media screen`) and by `render.mjs` turning it off before it measures. With a browser
 * (`NOURIDE_TEST_BROWSER_DIR`, a folder with `node_modules/playwright`; `NOURIDE_TEST_CHROMIUM` for a browser other
 * than Playwright's own) the template is drawn for real, with scrollbars that take width as a desktop's do: by its
 * script, by its rules alone where no script runs (an artifact's Edit), and by `render.mjs`, whose pictures and PDF
 * stay 1280x720 with the findings the template's own deck always had.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { whichBinary } from "@nouride/runtime";

const SLIDES = join(import.meta.dir, "../../../../content/skills/slides");
const TEMPLATE = join(SLIDES, "templates/deck.html");
const RENDER = join(SLIDES, "scripts/render.mjs");
const BROWSER = process.env.NOURIDE_TEST_BROWSER_DIR;
const CHROMIUM = process.env.NOURIDE_TEST_CHROMIUM;
/** The rules that work the width out where no script runs: cut from a copy, it is a browser that cannot divide lengths. */
const DIVIDES = /\n {4}@supports \(width: calc\(1px \* \(100cqi \/ 1280px\)\)\) \{[^}]*\}[^}]*\}\n {4}\}\n/;

describe("the deck template's fit, as written", () => {
  const deck = readFileSync(TEMPLATE, "utf8");

  test("its script stands in the head, and the body an agent writes holds none", () => {
    const head = deck.slice(0, deck.indexOf("<body>"));
    expect(head).toContain("<script>");
    expect(head).toContain('"html { --fit: " + Math.min(1, root.clientWidth / 1280)');
    expect(deck.slice(deck.indexOf("<body>"))).not.toContain("<script");
  });

  test("every rule of it is under @media screen: print, and so the PDF, has none", () => {
    const from = deck.indexOf("  @media screen {");
    const to = deck.indexOf("\n  }\n", from);
    expect(from).toBeGreaterThan(0);
    const outside = deck.slice(deck.indexOf("<style>"), from) + deck.slice(to, deck.indexOf("</style>"));
    expect(deck.slice(from, to)).toContain("transform: scale(var(--fit, 1))");
    for (const word of ["--fit", "transform", "container-type", "flow-root"]) expect(outside.replace(/\/\*[\s\S]*?\*\//g, "")).not.toContain(word);
    expect(deck.match(DIVIDES)).not.toBeNull();
  });

  test("render.mjs turns it off before it measures a slide or takes a picture", () => {
    const render = readFileSync(RENDER, "utf8");
    const off = render.indexOf('document.documentElement.setAttribute("data-fit", "off")');
    expect(off).toBeGreaterThan(0);
    expect(off).toBeLessThan(render.indexOf("const results = await page.evaluate("));
    expect(deck).toContain('html:not([data-fit="off"]) .slide {');
  });
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Tab {
  goto: (url: string, options: { waitUntil: "load" }) => Promise<unknown>;
  /** Run in the page, given as text: this suite's types hold no document. */
  evaluate: <R>(run: string) => Promise<R>;
  waitForFunction: (run: string, arg: undefined, options: { timeout: number }) => Promise<unknown>;
  setViewportSize: (size: { width: number; height: number }) => Promise<void>;
  emulateMedia: (options: { media: "print" | "screen" }) => Promise<void>;
  $$: (selector: string) => Promise<{ boundingBox: () => Promise<Box | null> }[]>;
}
/** The room a page has: its width beside the scrollbar, how far it scrolls sideways, and where the script's measure is kept. */
interface Room {
  wide: number;
  scrolls: number;
  sheets: number;
  onRoot: string | null;
}
interface Browser {
  newContext: (options: Record<string, unknown>) => Promise<{ newPage: () => Promise<Tab>; close: () => Promise<void> }>;
  close: () => Promise<void>;
}

/** What a browser launched for these tests is given: scrollbars drawn in the page's width, as a desktop's are. */
const LAUNCH = { headless: true, ignoreDefaultArgs: ["--hide-scrollbars"], ...(CHROMIUM ? { executablePath: CHROMIUM, args: ["--no-sandbox"] } : {}) };

describe.skipIf(!BROWSER)("the deck template drawn in a real browser (NOURIDE_TEST_BROWSER_DIR)", () => {
  let browser: Browser;
  let dir: string;
  /** The template with the rules that divide lengths cut out. */
  let undivided: string;

  beforeAll(async () => {
    const { chromium } = (await import(join(BROWSER!, "node_modules", "playwright", "index.mjs"))) as { chromium: { launch: (options: Record<string, unknown>) => Promise<Browser> } };
    browser = await chromium.launch(LAUNCH);
    dir = mkdtempSync(join(tmpdir(), "slides-fit-"));
    undivided = join(dir, "undivided.html");
    writeFileSync(undivided, readFileSync(TEMPLATE, "utf8").replace(DIVIDES, "\n"));
  });
  afterAll(async () => {
    await browser?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  /** The deck at one window width, with or without its scripts: the room a page has, and every slide's box. */
  async function drawn(file: string, width: number, scripts: boolean, then?: (tab: Tab) => Promise<void>) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, javaScriptEnabled: scripts });
    try {
      const tab = await context.newPage();
      await tab.goto(pathToFileURL(file).href, { waitUntil: "load" });
      if (then) await then(tab);
      const room = await tab.evaluate<Room>('({ wide: document.documentElement.clientWidth, scrolls: document.documentElement.scrollWidth, sheets: document.adoptedStyleSheets.length, onRoot: document.documentElement.getAttribute("style") })');
      const slides = (await Promise.all((await tab.$$("section.slide")).map((slide) => slide.boundingBox()))).map((box) => box!);
      return { ...room, slides };
    } finally {
      await context.close();
    }
  }

  /** Every slide whole in the room: inside it from edge to edge, 16:9, 24px from the next, and nothing to scroll to sideways. */
  function expectWhole(page: Awaited<ReturnType<typeof drawn>>, slideWidth: number) {
    expect(page.slides.length).toBe(10);
    expect(page.scrolls).toBe(page.wide);
    for (const [i, slide] of page.slides.entries()) {
      expect(slide.width).toBeCloseTo(slideWidth, 1);
      expect(slide.height).toBeCloseTo((slideWidth * 9) / 16, 1);
      expect(slide.x).toBeGreaterThanOrEqual(0);
      expect(slide.x + slide.width).toBeLessThanOrEqual(page.wide + 0.01);
      const next = page.slides[i + 1];
      if (next) expect(next.y - (slide.y + slide.height)).toBeCloseTo(24, 1);
    }
  }

  test("at 400px a slide is drawn whole, as wide as the room beside the scrollbar; at 1280px too", async () => {
    for (const width of [400, 1280]) {
      const page = await drawn(TEMPLATE, width, true);
      expect(page.wide).toBeLessThan(width);
      expectWhole(page, page.wide);
    }
  });

  test("never larger than 1280px: in a wider window it is 1280x720, in the middle", async () => {
    const page = await drawn(TEMPLATE, 1700, true);
    expectWhole(page, 1280);
    expect(page.slides[0]!.x).toBeCloseTo((page.wide - 1280) / 2, 1);
  });

  test("the script alone does it where a browser cannot divide lengths, and again when the width changes", async () => {
    expectWhole(await drawn(undivided, 400, true), 385);
    const narrowed = await drawn(undivided, 1280, true, async (tab) => {
      await tab.setViewportSize({ width: 520, height: 800 });
      await tab.waitForFunction('document.querySelector("section.slide").getBoundingClientRect().width < 600', undefined, { timeout: 3_000 });
    });
    expectWhole(narrowed, narrowed.wide);
    expect(narrowed.wide).toBeLessThan(520);
  });

  test("what the script measured is kept off the page: a copy of its markup carries none of it", async () => {
    const page = await drawn(TEMPLATE, 400, true);
    expect(page.sheets).toBe(1);
    expect(page.onRoot).toBeNull();
  });

  test("where no script runs the rules alone do it; a browser that cannot divide lengths draws 1280px as before", async () => {
    const page = await drawn(TEMPLATE, 400, false);
    expect(page.sheets).toBe(0);
    expectWhole(page, page.wide);
    const before = await drawn(undivided, 400, false);
    expect(before.slides.map((slide) => [slide.width, slide.height])).toEqual(before.slides.map(() => [1280, 720]));
  });

  test("in print a slide is 1280x720 whatever the window's width, with or without its script", async () => {
    for (const scripts of [true, false]) {
      const page = await drawn(TEMPLATE, 400, scripts, (tab) => tab.emulateMedia({ media: "print" }));
      expect(page.slides.map((slide) => [slide.width, slide.height])).toEqual(page.slides.map(() => [1280, 720]));
    }
  });

  test("render.mjs still writes 1280x720 pictures and a PDF of 1280x720 pages, with the findings the template's deck had", () => {
    // A browser folder of the test's own, lending the given one's Playwright, whose config leaves scrollbars their
    // width: there a slide left to fit is drawn narrower than 1280px, and so are its pictures.
    const lent = join(dir, "browser");
    mkdirSync(join(lent, ".playwright"), { recursive: true });
    symlinkSync(join(BROWSER!, "node_modules"), join(lent, "node_modules"));
    writeFileSync(join(lent, "package.json"), "{}");
    writeFileSync(join(lent, ".playwright", "cli.config.json"), JSON.stringify({ browser: { launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } } }));
    const out = join(dir, "render");
    const ran = spawnSync(whichBinary("node") ?? process.execPath, [RENDER, TEMPLATE, "--browser-dir", lent, "--out", out, ...(CHROMIUM ? ["--chromium", CHROMIUM] : [])], { encoding: "utf8" });
    expect(ran.status).toBe(4);
    const pictures = readdirSync(out).filter((name) => /^slide-\d\d\.png$/.test(name));
    expect(pictures.length).toBe(10);
    // A PNG's width and height are the two numbers after its header's "IHDR".
    expect(pictures.map((name) => readFileSync(join(out, name))).map((png) => [png.readUInt32BE(16), png.readUInt32BE(20)])).toEqual(pictures.map(() => [1280, 720]));
    // A PDF page of 1280x720 CSS pixels is 960x540 points.
    const pdf = readFileSync(join(out, "deck.pdf")).toString("latin1");
    const pages = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)].map((box) => [Number(box[1]), Number(box[2])]);
    expect(pages).toEqual(Array.from({ length: 10 }, () => [960, 540]));
    const findings = (JSON.parse(readFileSync(join(out, "check.json"), "utf8")) as { n: number; findings: { kind: string; what: string }[] }[]).flatMap((slide) => slide.findings.map((finding) => `${slide.n} ${finding.kind}: ${finding.what}`));
    expect(findings).toEqual(['1 alone: "point" alone on the last line of the heading', "5 image: picture did not load: assets/chart.png", "6 image: picture did not load: assets/photo.jpg"]);
  }, 90_000);
});
