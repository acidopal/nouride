---
name: documents
description: "Read before writing an invoice, a quote, a proposal, a letter, an email template, a report or any document for someone to read, sign or send. A page on the dashboard first, written for paper, its amounts computed by a command and never invented, then printed to a PDF by a script that measures what paper cuts and draws the pages to look at before it is sent. A paper, a thesis or a journal's format is typeset with LaTeX, from its reference."
when: Read before writing an invoice, a quote, a proposal, a letter, an email template, a report or any document or PDF for someone to read, sign or send; a paper or a thesis too.
requires: node
needs_tools: exec, read, write, send_file
author: Nouride
---

# Writing a document

**A document is an artifact: read the `artifacts` skill first.** It says where the page lives (`artifacts/<name>/`
in your own folder), that a related ask continues the artifact there is, what a page may load, and how a person's
corrections are kept. This file is the craft of a document: what it holds, how it is written for paper, and how its
PDF is made and looked at.

## Which form

| Asked for | Make |
|---|---|
| an invoice, a quote, a receipt, a proposal, a letter, a memo, a report, a CV | a page (§1 to §4), and its PDF when they want the file (§5) |
| an email template (a newsletter, a mail a system sends) | a page written as mail is written (§3, *An email template*) |
| a paper, a thesis, a journal's or a venue's format, two columns, numbered references | LaTeX: `references/latex.md` beside this file, with its own check of this machine |
| the finding behind a report | the `research` skill finds and quotes; the page is written as here |
| a change in a workbook they have | the `data-sheets` skill |
| a Word file | `pandoc index.html -o out.docx` where `pandoc` is here: plain prose survives, a designed layout does not. Say so |

**Asked for "a PDF" of one of the first row, the page still comes first.** It is where they read it and correct a
word of it; the PDF is printed from it (§5), so the two never differ. Filling in a PDF form somebody else made is not
done here: say so.

## This machine

The page is a file you write: light, on a 512 MB board as anywhere. Its PDF needs a browser (about 220 MB for a page,
measured on a Linux box), which the `browser-automation` skill's step 1 decides for this machine. Where it says no,
the page on the dashboard is the document: say the PDF was not made here, and offer another of the person's machines
(the `network-reach` skill reaches it).

## 1. What to assume, and what never to invent

- **Never invent a fact of the document**: a name, an address, a tax number, a bank account, an invoice number, a
  date, a price, a rate, a clause. What they did not give is a blank that says what goes there
  (`<span class="blank">[Bank account]</span>`), seen on the page, and listed in your answer.
- **Ask one question at most**, and only where the document is nothing without the answer (an invoice with no
  amounts). Anything else: write it with its blanks, and say which.
- **Nothing is asked about its look.** Their brand's colours, logo and fonts where they gave them; otherwise black on
  white with one quiet accent. A document is read and signed, not admired.
- **Its language is its reader's**, as the person says; otherwise the person's own. Dates, numbers and money in that
  language's form (`12 March 2026`, `Rp 18.432.000`, `€1,250.00`), the same form in every line.
- **Paper**: A4; Letter where the reader is in the United States or Canada.

## 2. The page, written for paper

One HTML file, its style in it. The page is the paper: on screen a sheet of its width on a grey ground, in print
the sheet alone.

```html
<style>
  @page { size: A4; margin: 18mm; }
  body { margin: 0; font: 11pt/1.5 system-ui, sans-serif; color: #1a1a1a; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }                 /* the heading row again on every page */
  tr, .totals, .sign { break-inside: avoid; }            /* never half a row at a page's foot */
  h2, h3 { break-after: avoid; }                         /* never a heading alone at a page's foot */
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .blank { background: #fff3bf; }
  @media screen {
    body { background: #e9e9e9; }
    .sheet { width: 210mm; min-height: 297mm; margin: 24px auto; padding: 18mm; box-sizing: border-box; background: #fff; }
  }
  @media print { .blank { background: none; } }
</style>
<body><div class="sheet"> ... </div></body>
```

- **`@page` with a margin is not optional.** Without it the words print to the paper's edge, and a printer cuts them.
- **Body text 10 to 12pt, nothing under 8pt**, the small print too. Lengths in `pt` and `mm`: this is paper.
- **Figures in a column are right-aligned** with `tabular-nums`, so the digits line up and a total can be added by eye.
- **A coloured band or a tinted row** prints only with `print-color-adjust: exact` on it; a document that reads
  without its colours needs none.
- **Page numbers** on a document of several pages: `@page { @bottom-right { content: counter(page) " / " counter(pages); } }`.
  A browser older than the rule prints none: the drawn pages (§5) show which.
- **A long document is still one file.** A second document of the same subject (the invoice after its quote) is a
  page added to the same artifact, each linked from the other, as the `artifacts` skill says.
- A script is not needed for a document. Its amounts are in the file as it loads (§3), where the person can read and
  correct them.

## 3. What each kind holds

**An invoice, a quote, a receipt.** Its number, the date it is issued, the date it is due (a quote: until when it
holds), who it is from and who it is to, the lines (what, how many, the price of one, the amount), the subtotal, a
discount where there is one, tax with its rate, the total, how to pay, and its notes.

- **Every amount is computed by a command, never in your head.** Write the lines to `data/lines.json` in the
  artifact's folder and a short script in its `scripts/` folder (`totals.py`, with `Decimal`) that multiplies, sums
  and prints each figure, and stops where they do not agree: quantity times price is the amount, the amounts add up to
  the subtotal, the subtotal less the discount plus the tax is the total. Run it, and write the figures it printed
  into the page. The element that shows one says so: `<td class="num" data-computed="scripts/totals.py">`.
- **Tax is the rate they gave.** None given: no tax line, and your answer says the amounts are without tax. Never a
  rate from your own knowledge of a country.
- **Rounded as the currency is**: no decimals for rupiah or yen, two for dollars and euros, and rounded once, at the
  amount, not again at the total.
- An amount they dictated that the lines do not add up to: say the difference, and ask which is right.

**A proposal, a report.** What is asked or found comes first, in a short summary: what is proposed, what it costs, by
when. Then the sections, with a table where the reader compares (scope, timeline, cost) and prose where they are
persuaded. Its figures are computed as an invoice's are; a fact from outside names its source beside it, found and
quoted the `research` skill's way. Figures from a file of theirs get a `sources.json`, as the `artifacts` skill says.

**A letter, a memo.** One page. The sender, the date, the addressee, a subject line, the body, the closing and the
name, with room above the name for a signature. No signature is drawn and no letterhead invented.

**An email template.** A mail program is not a browser, and what a browser forgives it drops:

- the layout is `<table>`s, 600px wide at most, centred, one column where it can be;
- every style is `style="..."` on its own element: no `<style>` to rely on, no `<link>`, no script, no web font;
- a background colour is on a `<td>`; a button is a link in a padded `<td>`, never a picture of one;
- a picture has `alt` words and a set `width`, and is a file in the artifact's folder while the mail is drafted, so
  the page shows it. A picture from the artifact's folder shows in the dashboard and in nobody's inbox: name each
  picture they have to host and the `src` to change to its address, and use none where words do;
- what changes per reader is a named blank in the form their mail service takes (`{{first_name}}`); list them;
- the first line of the body is the line an inbox shows beside the subject: write it for that;
- `plain.txt` beside the page is the same mail as plain words, for the readers who get that.

Its subject is the page's `<title>` and is said in your answer. It is not printed and has no PDF (§5 is not for
it); what they take away is the file, sent with `send_file` when they ask for it.

## 4. Before it is shown

- every amount is one the script printed in this turn, and the script ended without a complaint;
- every name, date and number they gave is in the page as they gave it;
- nothing is left of what you started from (`Lorem`, a sample name, last time's date), and every blank is one you
  mean and have listed;
- where you hold the `nouride` tool, `nouride artifact check`, as the `artifacts` skill says.

Then answer: what the document is, what you assumed, and which blanks are theirs to fill. The dashboard shows the
page under your answer.

## 5. The PDF, when they want the file

For a person who asks for a PDF or a file to send on, and in a chat app (Telegram, WhatsApp, Discord), where no card
is drawn. The SKILLS list gave you this file's path, ending in `documents/SKILL.md`; the script is
`scripts/print.mjs` in that directory. Below, `PRINT` stands for its full path, and `<private>` for your own folder.

```sh
ls <private>/browser/node_modules/playwright-core >/dev/null 2>&1 && echo "browser: set up" || echo "browser: not set up"
node PRINT <private>/artifacts/<name>/index.html --browser-dir <private>/browser --out "$TMPDIR/<name>/<name>.pdf"
```

`browser: not set up`: the `browser-automation` skill's steps 1 and 2 set one up, where this machine can carry it
(*This machine*, above). The PDF is written outside the artifact's folder, always: that folder is what a Share
serves. `--paper Letter` for Letter, where the page's own `@page` names no size.

It prints the page as a printer would, and says what it measured:

| Finding | What is wrong | Fix, in the page |
|---|---|---|
| `margin` | no `@page` margin | the `@page` line of §2 |
| `outside` | something is wider than the paper leaves room for, and is cut at the right edge | a table with fewer or narrower columns, a long word allowed to break (`overflow-wrap: anywhere`), a picture with `max-width: 100%` |
| `small` | text under 8pt | a larger size, and less of it |
| `missing` | a file the page asks for did not load | the file in the artifact's folder, or the line that asks for it gone |

Exit `0` nothing measured, `4` a PDF with findings, `2` the page did not load, `3` no browser.

**`findings: none` is half of done. Nothing is sent before it is looked at.** The script drew each page and printed
the paths (`pages: …`): `read` every one. A measure cannot see a heading alone at a page's foot, a table whose last
row went to a page of its own, a total on a page with nothing else, a blank left yellow in your head and white on
paper. Fix it in the page, print again, and **read the pages again**: the PDF you send is the one you looked at last.
Where it says the pages were not drawn (`pdftoppm` is not here), say when you send it that the PDF was not looked at.

Send it with `send_file`, named for what it is (`Invoice-INV-0042.pdf`), with a line on what it is and what you
assumed.

## 6. When they change it

**An artifact's own rules hold**: read its `changes.jsonl` first and say what you took from it, keep every
`data-mid`, and keep a copy of what they saw before you write over it. A word they corrected on the page is theirs:
it stays, and the next PDF is printed from that page, never from an older copy of yours. A line or a price changed
means the script is run again and every figure after it written again; an invoice keeps its number through a
correction unless they say it is a new one.
