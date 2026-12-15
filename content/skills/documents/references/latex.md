# Typesetting with LaTeX

For a paper, a thesis, a journal's or a venue's own class, two columns, or anything with numbered references and
floats: a document where the typesetting is the requirement. A page printed from HTML cannot do the two-column case
(no browser engine floats a table across both columns), so this is LaTeX, and the templates in `templates/` beside
the skill's `scripts/` are the starting points. An invoice, a quote, a proposal, a letter or a report is the skill's
own page, not this.

## 1. Check the toolchain first

```sh
command -v tectonic || echo "MISSING"
```

**If it is missing, stop and say so.** Do not silently fall back to a worse format. The person asked
for a typeset document and a Markdown file is not one. Tell them:

> This needs `tectonic` (a single-binary LaTeX engine, ~30 MB).
> macOS: `brew install tectonic` · Arch: `pacman -S tectonic` · any other Linux, Alpine included:
> `curl --proto '=https' --tlsv1.2 -fsSL https://drop-sh.fullyjustified.net | sh`, which drops the
> binary in the current directory (run it from the bin directory your instructions name)

Not `cargo install`: that compiles it from source, and needs a Rust and C++ toolchain and a long wait
for a program that ships as one file.

`tectonic` rather than a TeX Live install on purpose: TeX Live full is 2–4 GB, and Nouride is meant to
run on boxes where that is most of the disk. Tectonic downloads only the packages a document actually
uses and caches them, so **the first compile needs network** and later ones do not.

**Memory.** A one-page report compiled at about 170–210 MB, its first build fetching 24 MB of packages (measured on a
Linux box); a long document with many packages takes more. Check before the first build:

```sh
uname -m; free -m 2>/dev/null | awk '/^Mem:/{print "avail_mb", $7}' || echo "total_mb $(( $(sysctl -n hw.memsize) / 1048576 ))"
```

Under 400 MB available, it is not for here: say so, and offer another of the person's machines. The `network-reach`
skill reaches it, and the same commands run there. That limit is a starting guess from the measurement.

## 2. Start from a template (a floor, not a menu)

| File | A reasonable start for |
|---|---|
| `templates/two-column.tex` | papers, journal submissions, anything with an abstract |
| `templates/report.tex` | a chapter, a long report that needs numbered references (single column) |

Copy into the workspace, do not edit in place: they ship with the daemon and an upgrade replaces
them.

**Two files is not the range of what you can produce.** A CV, a poster, a book with
`\chapter`s, a bilingual document. None of those is one of these two, and forcing one into the
nearest template produces something worse than writing the preamble yourself. LaTeX has a class for
each; use it. These two exist because they are the common cases, not the allowed ones.

### Changing the shape is one word, not another template

Almost everything a person asks to change lives on the `\documentclass` line. **Read this before
reaching for the other file.** Swapping templates to get one column throws away the abstract, the
section structure and the table setup that came with it.

```latex
\documentclass[10pt,a4paper,twocolumn]{article}
```

| If asked for | Change |
|---|---|
| one column instead of two | delete `twocolumn` |
| two columns on a report | add `twocolumn` |
| bigger or smaller text | `10pt` → `11pt` / `12pt`. For 9pt or 8pt the class must become `extarticle` (see below) |
| US Letter | `a4paper` → `letterpaper` |
| another language than English | add `\usepackage[<language>]{babel}` (§5) |
| chapters, a thesis, a book | `{article}` → `{report}` or `{book}`, then `\chapter{...}` |
| different margins | the `geometry` line, e.g. `margin=2.5cm` |

**`article` accepts only 10pt, 11pt and 12pt, and lies about the rest.** Asking for `9pt` is not an
error and tectonic prints no warning. The option is silently dropped and you get a 10pt document
that you will hand over believing it is 9pt. Verified: the two PDFs came out one byte apart. Only the
TeX log says it (`Unused global option(s): [9pt]`), and `texbuild.py` reports it as `class options
ignored`. `\documentclass[9pt,...]{extarticle}` is the version that works.

**Run `texbuild.py` (§3) again after changing this line.** Type size and paper size move the measure, and
a table sized for the old one is now the wrong width. Verified on this very template: `10pt` →
`12pt` turns a clean compile into `Overfull \hbox (1.96pt too wide)` on the tabular. That is under 2pt, far
too small to see in a thumbnail, perfectly visible in print, and the log is the only thing that
mentions it.

**A real journal format is a different class, not a lookalike.** `two-column.tex` resembles an IEEE
paper; it is not one, and a submission would be rejected on it. For the real thing:

```latex
\documentclass[conference]{IEEEtran}   % or [journal]
```

Tectonic downloads `IEEEtran` on first use, so nothing has to be installed. The same holds for
`acmart`, `llncs` (Springer) and `elsarticle`. When someone names a venue, use its class.

### What to assume, and when to ask

Asking about formatting the person has no opinion on wastes a round; assuming on something they
care about wastes the document.

- **They said it → do it.** "one column", "A4", "write it in German" is the end of the question.
- **Report, proposal, letter, memo, summary → single column.** Do not ask. Nobody wants a
  two-column memo.
- **Paper, journal article, thesis → two columns**, and say so in one clause when you hand
  it over ("two columns, an article's format. Say so if you want one column"). One sentence, not a question
  that blocks.
- **Named venue or institution → ask for the template or the guidelines**, once. A university has a
  required margin and font size, and guessing them produces a document that has to be redone.
- **Anything else → build it and say what you assumed.** A wrong assumption stated plainly costs one
  correction. An unstated one is found after it has been sent.

## 3. Compile with the helper, and read what it says

`scripts/texbuild.py` in the skill's folder compiles and checks in one command. Below, `TEXBUILD` stands for its
full path. Write the full path each time:

```sh
python3 TEXBUILD paper.tex          # -> build/paper.pdf, its findings, and build/pages/page-N.png to look at
```

It makes the output folder (tectonic does **not**, and fails with `error: output directory "build" does not exist`
before it reads a line), keeps the TeX log, and reads it together with what tectonic printed. Both are needed:
**tectonic's own output leaves out a `\ref` or `\cite` that did not resolve** (the PDF prints `??`), **a float too
large for the page, and a class option the class ignored**. Verified: a document with all three compiled, exited `0`,
and printed none of them. Only the log has them.

**The exit code of a compile is not the review.** A document with content hanging out of the column compiles, writes a
PDF and exits `0`. texbuild's own exit says it: `0` nothing found, `4` a PDF with findings, `5` no PDF.

On an error it prints the line, where LaTeX stopped on it, and the usual cause:

```text
error: paper.tex:4: Missing $ inserted
  4 | Price is 5_000 and \textbf{bold}.
  stopped right after: "Price is 5_"
fix: a character that works only in math is in plain text: write \_ for _, \^{} for ^, or put the formula in $...$
```

LaTeX stops at the first error: fix it and run again. There may be another behind it. With a PDF it lists every
finding, each with its file and line. Fix each and run again until it says `findings: none`:

| Finding | What is actually wrong | Fix |
|---|---|---|
| `overfull: … wider than the column` | something wider than the column, nearly always a table or a long unbroken string | shrink the table (§4), or wrap the string in `\seqsplit` / allow `\-` hyphens |
| `overfull: … taller than the page body` | content taller than the page | move a float, or split the paragraph |
| `float too large` | a `table`/`figure` that fits nowhere | promote it to `table*` (§4), or shrink it |
| `undefined reference` / `undefined citation` | `??` in the PDF: a `\label` missing or spelt differently, a key not in the bibliography | fix the name (tectonic already reruns until references settle, so compiling again does not fix it) |
| `class options ignored` | `9pt` on `article`, which takes only 10, 11 and 12pt (§2) | `extarticle` |
| `missing characters` | an emoji, CJK or a symbol the font has no glyph for: the PDF leaves it out | `\usepackage{fontspec}` and `\setmainfont` a font that has them, or write them another way |
| an error, `Too many unprocessed floats` | floats queued up and never placed | `\clearpage` before the next section |

**`Underfull \hbox` is not a finding and must not be chased.** Justified text in a narrow `p{}` column produces them
by the dozen. A three-column table of prose will emit ten and be perfectly typeset. Only `Overfull` means something
is actually sticking out.

An overfull box of 2pt is invisible in a thumbnail and obvious in print, so **a look at the first page does not
replace `findings: none`**. It is also the check that proves a table's column widths: if they added up to more than
the measure, this is what would say so.

No `python3` here? Compile by hand with `mkdir -p build && tectonic -X compile paper.tex --outdir build --keep-logs`,
and search **both** what it printed and `build/paper.log` for `Overfull`, `undefined`, `Float too large`,
`Missing character` and `Unused global option`.

### Then look at it, before it is sent

`findings: none` is half of done. It cannot see what the document *says*: a title still the template's, a
table that landed pages from where it is discussed, the template's English headings over a body in another language, a page that
came out empty. **Nothing is sent before it is looked at.** texbuild rendered the pages and printed their
paths (`pages: …`). `read` each picture: every page of a short document; of a long one it renders the
first three and the last, and `--pages 4-7` renders the pages a finding named. Rendering needs `pdftoppm`
(poppler, as `pdftotext` is for the `document-reading` skill); texbuild says when it is missing. If your
model cannot see images, say so when you send it.

Once what you saw is fixed and compiled again, **render and read those pages again**: an edit moves
what is around it, and a line added to page 1 can push its last paragraph onto a page 2. The PDF you
send is the one you looked at last. With `findings: none` too, send it with `send_file`, with a line on
what it is and what you assumed (§2).

## 4. Tables: the part that goes wrong

This is where two-column documents actually break.

**A table wider than one column goes in `table*`, not `table`.** The starred float spans both
columns. This is the native mechanism; there is no CSS equivalent, which is the reason a paper is
LaTeX at all.

```latex
\begin{table*}[t]
  \centering
  \caption{Literature matrix}
  \label{tab:lit}
  \begin{tabular}{@{}p{0.5cm}p{2.5cm}p{3cm}@{}}
    \toprule
    No & Author & Title \\
    \midrule
    1 & ... & ... \\
    \bottomrule
  \end{tabular}
\end{table*}
```

Three rules that are not obvious and each cost a debugging round:

1. **`table*` only places at the top of a page.** `[h]` and `[b]` are ignored for starred floats.
   Ask for `[t]`, and expect it to appear on the *next* page if the current one is already committed.
   That is correct behaviour, not a bug to fight.
   In a document only a page or two long (the shipped template, or an early draft), the deferred
   float can end up **alone on an otherwise empty page**, vertically centred. That looks broken and
   is not: there was no body text left to put under it. It resolves itself as the document grows,
   and the wrong reaction is to fight it with `[h!]` or to demote it to an unstarred `table`, which
   silently costs you the full-width span.
2. **`longtable` does not work in two-column mode.** It is not a float and it needs a full-width
   galley. A long table in a two-column paper has exactly three honest options: split it into several
   `table*` floats by hand, move it to an appendix wrapped in `\onecolumn … \twocolumn`, or use
   `supertabular`.
3. **Use `p{width}` columns for prose cells**, never bare `l`/`c`. A `l` column will not wrap, so a
   sentence in a cell becomes one very long line and the first `Overfull \hbox` of the day.

Fixed column widths beat `tabularx` when the total must be exact. Add them up against
`\textwidth` (single column) or `\linewidth`×2 + `\columnsep` (spanning).

## 5. Language

The templates are in English and load no `babel`. For a document in another language, add
`\usepackage[<language>]{babel}` after `inputenc` (`ngerman`, `french`, `spanish`, ...): it changes hyphenation and
the auto-generated words ("Table", "Figure", "References"). Without it a document reads as English typesetting
with another language's words in it, and the hyphenation is visibly wrong. The template's own headings and sample
text are replaced with the document's, in its language.

## 6. A Markdown file to a PDF

Where `pandoc` is here too, `pandoc report.md -o report.pdf --pdf-engine=tectonic` typesets a Markdown report as it
is; `command -v pandoc` first, and say it is missing where it is. The result is read page by page like any other
(§3) before it is sent.
