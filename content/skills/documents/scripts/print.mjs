#!/usr/bin/env node
// print.mjs - print a document written as an HTML page to a PDF, measure what goes wrong on paper, and draw its pages
// to look at. Part of the documents skill, for a machine where a browser is already set up.
//
//   node print.mjs PAGE.html --browser-dir DIR [--out FILE.pdf] [--paper A4|Letter] [--chromium PATH]
//
// --browser-dir is the browser-automation skill's folder (the one holding node_modules/playwright-core and
// .playwright/cli.config.json); this script borrows its Playwright and its browser, so nothing is installed here.
// --chromium PATH uses that browser instead (a system Chromium, e.g. on Alpine).
//
// The page is laid out as a printer lays it out: print styles on, at the width the paper leaves between its margins.
// The paper is the page's own `@page { size }` where it has one, --paper otherwise (A4). Writes FILE.pdf (default:
// $TMPDIR/<the page's folder>.pdf) and, where `pdftoppm` is here, FILE-pages/page-N.png for each page. Never inside the
// page's folder: that folder is what a Share serves, and a PDF written there is a second thing in it.
//
// Measured:
//   margin    no `@page` margin: the words print to the paper's edge, and a printer cuts them
//   outside   an element wider than the paper leaves room for: cut off at the right edge
//   small     text under 8pt on paper
//   missing   a file the page asks for that did not load, or a script of it that failed
// Exit 0 when nothing was found, 4 when something was (the PDF is written either way), 1 bad arguments, 2 the page
// cannot be loaded, 3 Playwright or a browser missing.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Paper sizes in CSS pixels (96 to the inch). */
const PAPERS = { a4: { name: "A4", width: 793.7, height: 1122.5 }, letter: { name: "Letter", width: 816, height: 1056 } };

function usage(why, code = 1) {
  console.error(`print.mjs: ${why}`);
  console.error("usage: node print.mjs PAGE.html --browser-dir DIR [--out FILE.pdf] [--paper A4|Letter] [--chromium PATH]");
  process.exit(code);
}

const opt = { paper: "a4" };
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--browser-dir") opt.browserDir = args[++i];
  else if (a === "--out") opt.out = args[++i];
  else if (a === "--paper") opt.paper = String(args[++i] ?? "").toLowerCase();
  else if (a === "--chromium") opt.chromium = args[++i];
  else if (a.startsWith("--")) usage(`unknown option ${a}`);
  else if (!opt.page) opt.page = a;
  else usage(`one page at a time (got ${a} too)`);
}
if (!opt.page) usage("no page given");
const paper = PAPERS[opt.paper];
if (!paper) usage("--paper is A4 or Letter (another size is the page's own `@page { size: ... }`)");
const source = resolve(opt.page);
if (!existsSync(source)) usage(`no file at ${source}`, 2);
const named = basename(source).replace(/\.html?$/i, "") === "index" ? basename(dirname(source)) : basename(source).replace(/\.html?$/i, "");
const out = resolve(opt.out ?? join(process.env.TMPDIR || tmpdir(), `${named}.pdf`));
if (!/\.pdf$/i.test(out)) usage(`--out ${opt.out} is not a .pdf`);
const within = relative(dirname(source), out);
if (!within.startsWith("..") && !within.startsWith("/")) usage(`--out ${opt.out ?? out} is inside the page's folder: write the PDF to a folder of your own outside it (the page's folder is what a Share serves)`);

// Playwright from the browser-automation folder (or anywhere Node can find it).
let chromium, launch = {};
{
  const tries = [];
  if (opt.browserDir) tries.push(join(resolve(opt.browserDir), "package.json"));
  tries.push(join(process.cwd(), "package.json"), import.meta.url);
  for (const base of tries) {
    try { chromium = createRequire(base)("playwright-core").chromium; break; } catch { /* next */ }
  }
  if (!chromium) {
    console.error("print.mjs: no browser is set up here (playwright-core not found). Set one up with the browser-automation skill (its steps 1 and 2) and pass its folder: --browser-dir <private>/browser");
    process.exit(3);
  }
  const cfg = opt.browserDir && join(resolve(opt.browserDir), ".playwright", "cli.config.json");
  if (cfg && existsSync(cfg)) {
    try { launch = JSON.parse(readFileSync(cfg, "utf8"))?.browser?.launchOptions ?? {}; } catch { /* the defaults */ }
  }
  if (opt.chromium) launch.executablePath = opt.chromium;
}

let browser;
try {
  browser = await chromium.launch({ ...launch, headless: true });
} catch (e) {
  console.error(`print.mjs: the browser did not start: ${String(e.message).split("\n")[0]}`);
  process.exit(3);
}

const page = await browser.newPage({ viewport: { width: Math.round(paper.width), height: Math.round(paper.height) } });
const failed = [];
page.on("pageerror", (e) => failed.push(`a script of the page failed: ${String(e.message).split("\n")[0]}`));
page.on("requestfailed", (r) => failed.push(`could not load ${r.url().replace(pathToFileURL(dirname(source)).href + "/", "")}`));
try {
  await page.emulateMedia({ media: "print" });
  await page.goto(pathToFileURL(source).href, { waitUntil: "load", timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
} catch (e) {
  console.error(`print.mjs: the page did not load: ${String(e.message).split("\n")[0]}`);
  await browser.close();
  process.exit(2);
}

// The page's own `@page`: its size and its margins, in CSS pixels. A stylesheet in a file beside the page cannot be
// read from here (the browser keeps a file's rules from a script), so its `@page` is looked for in its text.
const sheets = await page.evaluate(() => [...document.querySelectorAll("style")].map((s) => s.textContent ?? "").concat([...document.querySelectorAll('link[rel~="stylesheet"][href]')].map((l) => `@file ${l.getAttribute("href")}`)));
let css = "";
for (const sheet of sheets) {
  if (!sheet.startsWith("@file ")) css += sheet + "\n";
  else if (!/^[a-z][a-z0-9+.-]*:|^\/\//i.test(sheet.slice(6))) {
    try { css += readFileSync(join(dirname(source), sheet.slice(6).split(/[?#]/)[0]), "utf8") + "\n"; } catch { /* reported as missing by the load */ }
  }
}
const UNIT = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 };
const px = (value) => {
  const m = /^(-?[\d.]+)(px|mm|cm|in|pt)?$/.exec(value.trim());
  return m ? parseFloat(m[1]) * (m[2] ? UNIT[m[2]] : m[1] === "0" ? 1 : NaN) : NaN;
};
const sized = { width: paper.width, height: paper.height, name: paper.name };
const margin = { top: null, right: null, bottom: null, left: null };
// A margin box inside it (`@bottom-right { ... }`) has declarations of its own, which are not the page's.
for (const [, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/@page[^{]*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
  for (const [, prop, value] of body.replace(/@[a-z-]+\s*\{[^{}]*\}/g, "").matchAll(/([a-z-]+)\s*:\s*([^;]+)/g)) {
    const parts = value.trim().toLowerCase().split(/\s+/);
    if (prop === "size") {
      const known = parts.map((p) => PAPERS[p]).find(Boolean);
      const lengths = parts.map(px).filter((n) => Number.isFinite(n));
      if (known) Object.assign(sized, known);
      else if (lengths.length) Object.assign(sized, { width: lengths[0], height: lengths[1] ?? lengths[0], name: value.trim() });
      if (parts.includes("landscape") && sized.width < sized.height) Object.assign(sized, { width: sized.height, height: sized.width });
    } else if (prop === "margin") {
      const [t, r = t, b = t, l = r] = parts.map(px);
      Object.assign(margin, { top: t, right: r, bottom: b, left: l });
    } else if (/^margin-(top|right|bottom|left)$/.test(prop)) margin[prop.slice(7)] = px(parts[0]);
  }
}
const findings = [];
const edge = ["top", "right", "bottom", "left"].filter((side) => !(margin[side] > 0));
if (edge.length) findings.push(`margin: no \`@page\` margin (${edge.join(", ")}): the words print to the paper's edge, and a printer cuts them. Give the page \`@page { size: A4; margin: 18mm; }\``);
const room = sized.width - (margin.left > 0 ? margin.left : 0) - (margin.right > 0 ? margin.right : 0);

// Laid out again at the width the paper leaves, as the printer does, and measured there.
await page.setViewportSize({ width: Math.max(200, Math.floor(room)), height: Math.round(sized.height) });
const measured = await page.evaluate((width) => {
  const words = (el) => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 48);
  const shown = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return s.visibility !== "hidden" && s.display !== "none" && r.width > 0 && r.height > 0;
  };
  const found = [];
  const all = [...document.body.querySelectorAll("*")].filter(shown);
  // The widest thing that passes the edge, not each of its children too.
  const past = all.filter((el) => el.getBoundingClientRect().right > width + 1);
  for (const el of past.filter((el) => !past.includes(el.parentElement))) {
    found.push(`outside: <${el.tagName.toLowerCase()}> "${words(el)}" is ${Math.round(el.getBoundingClientRect().right - width)}px wider than the paper leaves room for: it is cut off at the right edge`);
  }
  const small = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0) && parseFloat(getComputedStyle(el).fontSize) < 10.6);
  if (small.length) found.push(`small: ${small.length} text${small.length === 1 ? "" : "s"} under 8pt on paper, the first "${words(small[0])}" at ${(parseFloat(getComputedStyle(small[0]).fontSize) * 0.75).toFixed(1)}pt`);
  return found;
}, room);
findings.push(...measured, ...[...new Set(failed)].map((what) => `missing: ${what}`));

mkdirSync(dirname(out), { recursive: true });
await page.pdf({ path: out, format: paper.name, printBackground: true, preferCSSPageSize: true });
await browser.close();
const pages = (readFileSync(out).toString("latin1").match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;

console.log(`wrote ${out}: ${pages} page${pages === 1 ? "" : "s"}, ${sized.name}`);
const drawn = out.replace(/\.pdf$/i, "-pages");
rmSync(drawn, { recursive: true, force: true });
mkdirSync(drawn, { recursive: true });
const draw = spawnSync("pdftoppm", ["-r", "70", "-png", out, join(drawn, "page")], { encoding: "utf8" });
if (draw.error || draw.status !== 0) {
  rmSync(drawn, { recursive: true, force: true });
  console.log("pages: not drawn, `pdftoppm` (poppler) is not here: the PDF was not looked at. Say so when you send it.");
} else {
  console.log(`pages: ${readdirSync(drawn).sort().map((name) => join(drawn, name)).join(" ")}`);
}
if (findings.length === 0) {
  console.log("findings: none measured - that is not the same as right: look at the pages");
  process.exit(0);
}
console.log(`findings: ${findings.length}`);
for (const [i, finding] of findings.entries()) console.log(`  ${i + 1}. ${finding}`);
process.exit(4);
