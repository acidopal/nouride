/**
 * What the shipped `documents` skill holds an agent to. A document is a page first (an invoice, a quote, a proposal, a
 * letter, an email template, a report), written for paper, with amounts a command computed and nothing invented, and
 * its PDF is printed from that page by `print.mjs`, which measures what paper cuts and draws the pages to look at.
 * LaTeX is its reference, for a paper, a thesis or a journal's class.
 *
 * The reference keeps what was learnt with LaTeX (0.8.12). An agent treated a
 * silent compile log as the finish line, and a log cannot see what a document says: the template's own title, a `??`
 * for a reference, Indonesian headings over an English body all compile clean. The same rule as motion-graphics —
 * nothing is sent before it is looked at — with the pages rendered and read.
 *
 * And `texbuild.py` (0.8.12, after Nouva rated the skill's LaTeX errors as pages a small model cannot debug): one
 * command that compiles, names each problem by its line, and renders the pages. A real tectonic run showed what its own
 * output leaves out — an unresolved `\ref` or `\cite` (`??` in the PDF), a float too large for the page, a class
 * option the class ignored — so the helper reads the TeX log as well. Held here with a stand-in `tectonic` that
 * replays what the real one printed and wrote, so it runs where TeX is not installed.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFrontmatter } from "@nouride/persona";
import { whichBinary } from "@nouride/runtime";

const DIR = join(import.meta.dir, "../../../../content/skills/documents");
const source = readFileSync(join(DIR, "SKILL.md"), "utf8");
// As one line: where Markdown wraps a sentence is not part of what it says.
const page = source.replace(/\s+/g, " ");
const skill = readFileSync(join(DIR, "references/latex.md"), "utf8").replace(/\s+/g, " ");
const TEXBUILD = join(DIR, "scripts/texbuild.py");
const PRINT = join(DIR, "scripts/print.mjs");

describe("a document is a page first", () => {
  test("it is an artifact, in the kinds it names, and LaTeX is its reference", () => {
    expect(page).toContain("**A document is an artifact: read the `artifacts` skill first.**");
    expect(page).toContain("| an invoice, a quote, a receipt, a proposal, a letter, a memo, a report, a CV | a page (§1 to §4), and its PDF when they want the file (§5) |");
    expect(page).toContain("| an email template (a newsletter, a mail a system sends) | a page written as mail is written");
    expect(page).toContain("| a paper, a thesis, a journal's or a venue's format, two columns, numbered references | LaTeX: `references/latex.md` beside this file");
    expect(page).toContain("**Asked for \"a PDF\" of one of the first row, the page still comes first.**");
    expect(existsSync(join(DIR, "references/latex.md"))).toBe(true);
    // The workbook editor went to the skill that already writes workbooks.
    expect(page).toContain("| a change in a workbook they have | the `data-sheets` skill |");
    expect(existsSync(join(DIR, "scripts/xlsx_edit.py"))).toBe(false);
    expect(existsSync(join(DIR, "../data-sheets/scripts/xlsx_edit.py"))).toBe(true);
  });

  test("it needs no typesetter: tectonic is asked of the machine only where LaTeX is the way", () => {
    // With tectonic among its `requires`, the skill was marked unavailable on a machine without it, invoices and all.
    expect(parseFrontmatter(source).fields.requires).toBe("node");
    expect(skill).toContain('command -v tectonic || echo "MISSING"');
    expect(skill).toContain("Under 400 MB available, it is not for here");
    expect(page).toContain("The page is a file you write: light, on a 512 MB board as anywhere.");
    expect(page).toContain("Where it says no, the page on the dashboard is the document: say the PDF was not made here");
  });

  test("nothing of the document is invented, and its amounts are a command's", () => {
    expect(page).toContain("**Never invent a fact of the document**: a name, an address, a tax number, a bank account, an invoice number, a date, a price, a rate, a clause.");
    expect(page).toContain("What they did not give is a blank that says what goes there");
    expect(page).toContain("**Ask one question at most**");
    expect(page).toContain("**Every amount is computed by a command, never in your head.**");
    expect(page).toContain('`<td class="num" data-computed="scripts/totals.py">`');
    expect(page).toContain("**Tax is the rate they gave.** None given: no tax line, and your answer says the amounts are without tax.");
  });

  test("the page is written for paper", () => {
    expect(source).toContain("@page { size: A4; margin: 18mm; }");
    expect(source).toContain("thead { display: table-header-group; }");
    expect(source).toContain("tr, .totals, .sign { break-inside: avoid; }");
    expect(page).toContain("**`@page` with a margin is not optional.**");
    expect(page).toContain("**Body text 10 to 12pt, nothing under 8pt**");
  });

  test("an email template is written as mail is, and has no PDF", () => {
    expect(page).toContain("A mail program is not a browser, and what a browser forgives it drops");
    expect(page).toContain("every style is `style=\"...\"` on its own element: no `<style>` to rely on, no `<link>`, no script, no web font");
    expect(page).toContain("A picture from the artifact's folder shows in the dashboard and in nobody's inbox");
    expect(page).toContain("It is not printed and has no PDF");
  });

  test("the PDF is printed from the page, read page by page, and the one sent is the one looked at last", () => {
    expect(page).toContain('node PRINT <private>/artifacts/<name>/index.html --browser-dir <private>/browser --out "$TMPDIR/<name>/<name>.pdf"');
    expect(page).toContain("The PDF is written outside the artifact's folder, always: that folder is what a Share serves.");
    expect(page).toContain("**`findings: none` is half of done. Nothing is sent before it is looked at.**");
    expect(page).toContain("`read` every one");
    expect(page).toContain("**read the pages again**: the PDF you send is the one you looked at last.");
    const look = page.indexOf("Nothing is sent before it is looked at.");
    expect(look).toBeGreaterThan(-1);
    expect(page.indexOf("Send it with `send_file`")).toBeGreaterThan(look);
  });

  test("a correction on the page is theirs, and the next PDF is printed from that page", () => {
    expect(page).toContain("**An artifact's own rules hold**: read its `changes.jsonl` first and say what you took from it, keep every `data-mid`, and keep a copy of what they saw before you write over it.");
    expect(page).toContain("the next PDF is printed from that page, never from an older copy of yours");
  });
});

describe("print.mjs, run as an agent runs it", () => {
  const runner = process.execPath.includes("bun") && whichBinary("node") ? "node" : process.execPath;
  const run = (...args: string[]) => spawnSync(runner, [PRINT, ...args], { encoding: "utf8", env: { ...process.env } });
  const work = mkdtempSync(join(tmpdir(), "nouride-print-"));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const artifact = join(work, "artifacts/invoice");
  mkdirSync(artifact, { recursive: true });
  const written = (name: string, html: string) => {
    mkdirSync(join(work, "artifacts", name), { recursive: true });
    writeFileSync(join(work, "artifacts", name, "index.html"), html);
    return join(work, "artifacts", name, "index.html");
  };
  const GOOD = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invoice</title><style>
    @page { size: A4; @bottom-right { content: counter(page); margin: 0; } margin: 18mm; }
    body { margin: 0; font: 11pt/1.5 sans-serif; } table { width: 100%; }</style></head>
    <body><h1>Invoice INV-0042</h1><table><tr><td>Design</td><td>4.000.000</td></tr></table></body></html>`;
  const BAD = `<!doctype html><html><head><meta charset="utf-8"><title>Quote</title><link rel="stylesheet" href="gone.css">
    <style>body { margin: 0; font: 12pt serif; } .wide { width: 1200px; } .fine { font-size: 6pt; }</style></head>
    <body><h1>Quote</h1><div class="wide">A table drawn too wide for the paper</div><p class="fine">Terms in tiny print</p></body></html>`;

  test("it refuses what it cannot print, in a line, before a browser is looked for", () => {
    const none = run();
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("print.mjs: no page given");
    expect(run(join(work, "nothing.html")).status).toBe(2);
    const page = written("invoice", GOOD);
    expect(run(page, "--paper", "A3").stderr).toContain("--paper is A4 or Letter");
    expect(run(page, "--out", join(work, "invoice.png")).stderr).toContain("is not a .pdf");
    // A PDF inside the artifact's folder would be served by its Share as a second thing in it.
    const inside = run(page, "--out", join(artifact, "invoice.pdf"));
    expect(inside.status).toBe(1);
    expect(inside.stderr).toContain("is inside the page's folder: write the PDF to a folder of your own outside it");
    expect(existsSync(join(artifact, "invoice.pdf"))).toBe(false);
  });

  test("with no browser set up it says how one is, and writes nothing", () => {
    const empty = join(work, "no-browser");
    mkdirSync(empty);
    const done = spawnSync(runner, [PRINT, written("invoice", GOOD), "--browser-dir", empty, "--out", join(work, "out/none.pdf")], { encoding: "utf8", cwd: empty, env: { ...process.env } });
    // Where the checkout itself can find Playwright the script goes on to a browser: that is the next case's.
    if (done.status !== 3) return void expect(done.stderr + done.stdout).not.toContain("playwright-core not found");
    expect(done.stderr).toContain("no browser is set up here (playwright-core not found). Set one up with the browser-automation skill");
    expect(existsSync(join(work, "out/none.pdf"))).toBe(false);
  });

  const BROWSER = process.env.NOURIDE_TEST_BROWSER_DIR;
  const drawn = describe.skipIf(!BROWSER);
  drawn("in a real browser (NOURIDE_TEST_BROWSER_DIR)", () => {
    const chromium = process.env.NOURIDE_TEST_CHROMIUM ? ["--chromium", process.env.NOURIDE_TEST_CHROMIUM] : [];
    const print = (page: string, out: string) => run(page, "--browser-dir", BROWSER!, "--out", join(work, "out", out), ...chromium);

    test("a page written for paper prints with nothing found, and its margin is read past a margin box", () => {
      const done = print(written("invoice", GOOD), "invoice.pdf");
      expect(done.stdout).toContain("1 page, A4");
      expect(done.stdout).toContain("findings: none measured - that is not the same as right: look at the pages");
      expect(done.status).toBe(0);
      expect(readFileSync(join(work, "out/invoice.pdf")).subarray(0, 5).toString()).toBe("%PDF-");
    }, 60_000);

    test("it names what paper cuts: no margin, a box past the edge, tiny text, a file that is not there", () => {
      const done = print(written("quote", BAD), "quote.pdf");
      expect(done.status).toBe(4);
      expect(done.stdout).toContain("findings: 4");
      expect(done.stdout).toContain("margin: no `@page` margin (top, right, bottom, left)");
      expect(done.stdout).toMatch(/outside: <div> "A table drawn too wide for the paper" is \d+px wider than the paper leaves room for/);
      expect(done.stdout).toContain('small: 1 text under 8pt on paper, the first "Terms in tiny print" at 6.0pt');
      expect(done.stdout).toContain("missing: could not load gone.css");
      // The PDF is written either way: the findings are about it.
      expect(existsSync(join(work, "out/quote.pdf"))).toBe(true);
    }, 60_000);
  });
});

test("findings: none is half of done: the pages are rendered and read before the PDF is sent", () => {
  expect(skill).toContain("`findings: none` is half of done.");
  expect(skill).toContain("**Nothing is sent before it is looked at.** texbuild rendered the pages and printed their paths");
  expect(skill).toContain("`read` each picture");
  expect(skill).not.toContain("A silent log is the finish line");
});

test("the look comes after the findings and before the send", () => {
  const log = skill.indexOf("Fix each and run again until it says `findings: none`");
  const look = skill.indexOf("**Nothing is sent before it is looked at.**");
  const send = skill.indexOf("send it with `send_file`");
  expect(log).toBeGreaterThan(-1);
  expect(look).toBeGreaterThan(log);
  expect(send).toBeGreaterThan(look);
});

test("needs send_file, the tool it sends the PDF with", () => {
  // `needs_tools` is what tells an agent without the tool, and the Skills page, that this one would fail partway.
  expect(parseFrontmatter(source).fields.needs_tools?.split(/,\s*/)).toContain("send_file");
});

test("a fix is looked at again: the PDF sent is the one looked at last", () => {
  // Live (0.8.12): Nouva rendered and read the flyer's page, edited the source, compiled it, found the grep silent and
  // sent it — the skill said exactly that — so the page that went out was one nobody had seen.
  expect(skill).toContain("Once what you saw is fixed and compiled again, **render and read those pages again**");
  expect(skill).toContain("The PDF you send is the one you looked at last.");
});

describe("texbuild.py", () => {
  // The Python that runs the tests, by its real path: the stand-ins below run with PATH holding only their folder.
  const PY = execFileSync("python3", ["-c", "import sys; print(sys.executable)"]).toString().trim();

  /** A folder with a stand-in `tectonic` (and `pdfinfo`) that replays a recorded run: what it printed, its log, a PDF. */
  function bench(run: { printed: string; log?: string; pdf?: boolean; code: number }) {
    const dir = mkdtempSync(join(tmpdir(), "texbuild-"));
    const bin = join(dir, "bin");
    mkdirSync(bin);
    writeFileSync(join(dir, "run.json"), JSON.stringify(run));
    writeFileSync(join(bin, "tectonic"), `#!${PY}
import json, os, sys
run = json.load(open(${JSON.stringify(join(dir, "run.json"))}))
a = sys.argv[1:]; out = a[a.index("--outdir") + 1]; stem = os.path.splitext(a[2])[0]
assert "--keep-logs" in a, "the TeX log is where unresolved references are"
if run.get("log") is not None: open(os.path.join(out, stem + ".log"), "w").write(run["log"])
if run.get("pdf"): open(os.path.join(out, stem + ".pdf"), "wb").write(b"%PDF-1.5 stand-in")
sys.stdout.write(run["printed"]); sys.exit(run["code"])
`);
    writeFileSync(join(bin, "pdfinfo"), `#!${PY}\nprint("Pages:          1")\n`);
    chmodSync(join(bin, "tectonic"), 0o755);
    chmodSync(join(bin, "pdfinfo"), 0o755);
    return dir;
  }
  const texbuild = (dir: string, file: string, ...args: string[]) =>
    spawnSync(PY, [TEXBUILD, join(dir, file), "--no-render", ...args], { env: { PATH: join(dir, "bin") } });

  test("it names what tectonic's own output leaves out: ?? references, a float too large, an ignored class option", () => {
    // Recorded from tectonic 0.15: none of the last four is in what it printed, and it exited 0.
    const dir = bench({
      code: 0,
      pdf: true,
      printed: [
        'note: "version 2" Tectonic command-line interface activated',
        "warning: paper.tex:7: Missing character: There is no \uFFFD\uFFFD\uFFFD (U+26A0) in font [lmroman10-regular]:mapping=tex-text;!",
        "warning: paper.tex:8: Overfull \\hbox (426.70001pt too wide) in paragraph at lines 3--8",
        'note: Rerunning TeX because "paper.aux" changed ...',
        "warning: paper.tex:8: Overfull \\hbox (426.70001pt too wide) in paragraph at lines 3--8",
        "warning: warnings were issued by the TeX engine; use --print and/or --keep-logs for details.",
        "",
      ].join("\n"),
      log: [
        "LaTeX Warning: Unused global option(s):",
        "    [9pt].",
        "LaTeX Warning: Reference `tab:lit' on page 1 undefined on input line 3.",
        "LaTeX Warning: Citation `smith2020' on page 1 undefined on input line 5.",
        "LaTeX Warning: Float too large for page by 279.64265pt on input line 9.",
        "LaTeX Warning: There were undefined references.",
        "",
      ].join("\n"),
    });
    try {
      writeFileSync(join(dir, "paper.tex"), "\\documentclass[9pt]{article}\n");
      const run = texbuild(dir, "paper.tex");
      const out = run.stdout.toString();
      expect(run.status).toBe(4);
      expect(out).toContain("(1 page)");
      expect(out).toContain("undefined reference: tab:lit (paper.tex:3) - printed as ?? in the PDF");
      expect(out).toContain("undefined citation: smith2020 (paper.tex:5) - printed as ?? in the PDF");
      expect(out).toContain("float too large: paper.tex:9 - 279.6pt taller than the page");
      expect(out).toContain("class options ignored: 9pt - the class did not take them and said nothing");
      expect(out).toContain("missing characters: ⚠ (paper.tex:7) - the font has no glyph for them and the PDF leaves them out");
      // One finding per box, however many passes tectonic printed it in.
      expect(out.match(/overfull: paper\.tex:8 - 426\.7pt wider than the column/g)?.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an error is its line, where LaTeX stopped and the usual cause — and a PDF from before does not pass for this one", () => {
    const dir = bench({
      code: 1,
      printed: [
        "error: bad.tex:4: Missing $ inserted",
        "error: something bad happened inside XeTeX; its output follows:",
        "! Missing $ inserted.",
        "<inserted text> ",
        "                $",
        "l.4 Price is 5_",
        "               000 and \\textbf{bold}.",
        "No pages of output.",
        "",
      ].join("\n"),
    });
    try {
      writeFileSync(join(dir, "bad.tex"), "\\documentclass{article}\n\\begin{document}\nLine one.\nPrice is 5_000 and \\textbf{bold}.\n\\end{document}\n");
      mkdirSync(join(dir, "build"));
      writeFileSync(join(dir, "build/bad.pdf"), "%PDF from the last good compile");
      const run = texbuild(dir, "bad.tex");
      const out = run.stdout.toString();
      expect(run.status).toBe(5);
      expect(out).toContain("error: bad.tex:4: Missing $ inserted");
      expect(out).toContain("  4 | Price is 5_000 and \\textbf{bold}.");
      expect(out).toContain('stopped right after: "Price is 5_"');
      expect(out).toContain("fix: a character that works only in math is in plain text: write \\_ for _");
      expect(existsSync(join(dir, "build/bad.pdf"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a clean compile says the log is not the look; no tectonic says how to get it", () => {
    const dir = bench({ code: 0, pdf: true, printed: 'note: "version 2" Tectonic command-line interface activated\n', log: "" });
    try {
      writeFileSync(join(dir, "ok.tex"), "\\documentclass{article}\n");
      const clean = texbuild(dir, "ok.tex");
      expect(clean.status).toBe(0);
      expect(clean.stdout.toString()).toContain("findings: none in the log - that is not the same as right: look at the pages");
      rmSync(join(dir, "bin/tectonic"));
      const missing = texbuild(dir, "ok.tex");
      expect(missing.status).toBe(3);
      expect(missing.stderr.toString()).toContain("tectonic is not installed. It is one ~30 MB binary");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
