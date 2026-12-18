/**
 * A shared artifact's page that is words or a table, as a guest reads it: a markdown file drawn by the reader the
 * chat apps' messages go through (`@nouride/gateways`: headings, bold, code, links, quotes, tables; a list stays as
 * it is written), a CSV or a TSV as its first rows. A page of its own for the frame of the page around it, since that
 * page runs no script and neither does this one.
 *
 * Every word is an agent's, so every word is escaped (`text`); a link opens in a tab of its own with nothing said of
 * where it came from, and only to the web (`safeHref`).
 */

import { parseMarkdown, safeHref, type MarkdownNode } from "@nouride/gateways";
import { csvTable, separatorOf } from "./control/artifact-table.ts";
import { text } from "./artifact-guest-page.ts";

/** A table's first rows and columns are drawn, and a cell to a length: the page is made on a request anybody may send. */
const ROWS = 1000;
const COLUMNS = 60;
const CELL = 300;
const ALL = Number.MAX_SAFE_INTEGER;

const STYLE = [
  "*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#fff;color:#1f1b16}",
  "main{max-width:46rem;margin:0 auto;padding:24px 20px 48px;white-space:pre-wrap;overflow-wrap:anywhere}",
  // Room over a heading, but for the page's first: written right under a list's last line, it stood against that line.
  "h1,h2,h3,h4{margin:.7em 0 0;line-height:1.3}main>:first-child{margin-top:0}h1{font-size:1.6em}h2{font-size:1.3em}h3,h4{font-size:1.1em}",
  "pre,code{font:0.875em/1.5 ui-monospace,monospace;background:#f6f4f1;border-radius:6px}code{padding:1px 4px}pre{margin:0;padding:12px;overflow:auto}",
  "blockquote{margin:0;padding-left:12px;border-left:3px solid #e6e1da;color:#6b645c}a{color:#1d4ed8}",
  ".table{overflow:auto;white-space:normal}table{border-collapse:collapse;font-size:14px}th,td{border-bottom:1px solid #e6e1da;padding:6px 10px;text-align:left;white-space:nowrap;vertical-align:top}",
  "th{position:sticky;top:0;background:#fff}td.n,th.n{color:#6b645c;text-align:right}.note{color:#6b645c;font-size:14px}",
  ".wide{max-width:none}",
].join("");

/** The policy of such a page: no script, its one style by its nonce, a link's tab let out, framed by this origin's pages alone. */
export const wordsPolicy = (nonce: string): string => `sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'`;

const page = (nonce: string, title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${text(title)}</title><style nonce="${nonce}">${STYLE}</style></head><body>${body}</body></html>`;

function drawn(nodes: readonly MarkdownNode[]): string {
  const row = (cells: MarkdownNode[][], tag: "th" | "td") => `<tr>${cells.slice(0, COLUMNS).map((cell) => `<${tag}>${drawn(cell)}</${tag}>`).join("")}</tr>`;
  return nodes
    .map((node): string => {
      switch (node.type) {
        case "text":
          return text(node.value, ALL, true);
        case "bold":
          return `<b>${drawn(node.children)}</b>`;
        case "italic":
          return `<i>${drawn(node.children)}</i>`;
        case "strike":
          return `<s>${drawn(node.children)}</s>`;
        case "code":
          return `<code>${text(node.value, ALL, true)}</code>`;
        case "pre":
          return `<pre>${text(node.value, ALL, true)}</pre>`;
        case "heading":
          return `<h${Math.min(Math.max(node.level, 1), 4)}>${drawn(node.children)}</h${Math.min(Math.max(node.level, 1), 4)}>`;
        case "quote":
          return `<blockquote>${drawn(node.children)}</blockquote>`;
        case "table":
          return `<div class="table"><table><thead>${row(node.header, "th")}</thead><tbody>${node.rows.slice(0, ROWS).map((cells) => row(cells, "td")).join("")}</tbody></table></div>`;
        case "link": {
          const href = safeHref(node.href);
          return href ? `<a href="${text(href, 2000)}" target="_blank" rel="noopener noreferrer">${drawn(node.children)}</a>` : drawn(node.children);
        }
      }
    })
    .join("");
}

/** A markdown file's words as a page. */
export function markdownPage(nonce: string, title: string, words: string): string {
  return page(nonce, title, `<main>${drawn(parseMarkdown(words))}</main>`);
}

/** A CSV's or a TSV's first rows as a page: its header kept in view, each row numbered, and how many of its rows these are. */
export function tablePage(nonce: string, title: string, words: string): string {
  const table = csvTable(words, separatorOf(words));
  const cell = (value: string) => ([...value].length > CELL ? `${text(value, CELL - 1)}…` : text(value, CELL));
  const head = `<tr><th class="n">#</th>${table.columns.slice(0, COLUMNS).map((one) => `<th>${cell(one)}</th>`).join("")}</tr>`;
  const rows = table.rows.slice(0, ROWS).map((one, i) => `<tr><td class="n">${i + 1}</td>${one.slice(0, COLUMNS).map((value) => `<td>${cell(value)}</td>`).join("")}</tr>`);
  const all = table.rows.length.toLocaleString("en-US");
  const said = table.rows.length > ROWS ? `${ROWS.toLocaleString("en-US")} of ${all} rows. Download the file for the rest.` : `${all} ${table.rows.length === 1 ? "row" : "rows"}.`;
  return page(nonce, title, `<main class="wide"><p class="note">${said}</p><div class="table"><table><thead>${head}</thead><tbody>${rows.join("")}</tbody></table></div></main>`);
}

/** The page that stands where the file is too large to draw, or could not be read. */
export function notDrawnPage(nonce: string, title: string, why: string): string {
  return page(nonce, title, `<main><p class="note">${text(why, 300)}</p></main>`);
}
