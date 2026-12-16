/**
 * What a guest reads of a shared artifact's sources: the data files its `sources.json` names and the calculation
 * behind each figure, with the first rows of a small file, as markup the guest's page carries. Read from the link's
 * copy, where every file was looked through for stored secrets when the link was made. Nothing here is worked out: the
 * numbers are the artifact's own words, and a row count is the file's.
 *
 * Every word of it is an agent's, so every word is escaped (`text`), and the whole is kept to a size: a few rows of a
 * file, a number of files and calculations, a length for each cell.
 */

import type { ArtifactSources } from "@nouride/wire";
import { FILE_MAX, type Folder } from "./control/artifact-folder.ts";
import { sourcesOf } from "./control/artifact-sources.ts";
import { csvTable, jsonTable } from "./control/artifact-table.ts";
import { text } from "./artifact-guest-page.ts";

/** A file's first rows are shown where it is at most this large: the page is made on a request anybody may send. */
const TABLE_MAX = 1024 * 1024;
const ROWS = 20;
const COLUMNS = 12;
const FILES = 50;
const CALCULATIONS = 200;

const size = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);
const count = (n: number, one: string, many: string): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** Words cut to a length say they were cut: half a figure reads as another figure. */
const cut = (words: string, most: number): string => ([...words].length > most ? `${text(words, most - 1)}…` : text(words, most));

async function tableOf(folder: Folder, path: string): Promise<string> {
  const read = await folder.read(path.split("/"), Math.min(TABLE_MAX, FILE_MAX));
  if (!("bytes" in read)) return read.why === "too-large" ? '<p class="note">Too large to show its rows here.</p>' : "";
  const words = new TextDecoder("utf-8", { fatal: false }).decode(read.bytes);
  const table = /\.csv$/i.test(path) ? csvTable(words) : jsonTable(words);
  if ("problem" in table) return `<p class="note">${text(table.problem, 200)}</p>`;
  const head = table.columns.slice(0, COLUMNS).map((one) => `<th>${cut(one, 60)}</th>`).join("");
  const rows = table.rows.slice(0, ROWS).map((row) => `<tr>${row.slice(0, COLUMNS).map((cell) => `<td>${cut(cell, 80)}</td>`).join("")}</tr>`).join("");
  const shown = Math.min(ROWS, table.rows.length);
  const said = shown < table.rows.length ? `The first ${shown} of ${count(table.rows.length, "row", "rows")}.` : `${count(table.rows.length, "row", "rows")}.`;
  return `<div class="table"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div><p class="note">${said}</p>`;
}

/** The sources of the copy in `folder` as the guest page's markup, with how many data files it names; null where it names none. */
export async function guestSources(folder: Folder, sizeOf: (path: string) => number): Promise<{ html: string; files: number } | null> {
  const sources: ArtifactSources | null = await sourcesOf(folder, sizeOf, (words) => words);
  if (!sources) return null;
  const problems = sources.problems.length > 0 ? `<ul class="wrong">${sources.problems.slice(0, 20).map((one) => `<li>${text(one, 300)}</li>`).join("")}</ul>` : "";
  const files: string[] = [];
  for (const one of sources.files.slice(0, FILES)) {
    const head = `<b>${text(one.path, 120)}</b><span>${count(one.rows, "row", "rows")} · ${count(one.columns.length, "column", "columns")}${one.there ? ` · ${size(one.bytes)}` : ""}</span>`;
    files.push(one.there ? `<details><summary>${head}</summary>${await tableOf(folder, one.path)}</details>` : `<div class="entry">${head}<span class="wrong">Named, but not in this copy.</span></div>`);
  }
  const calculations = sources.calculations.slice(0, CALCULATIONS).map((one) => {
    const from = [one.from ? `From ${one.from}` : "", one.uses?.length ? `Uses ${one.uses.join(", ")}` : "", one.rows !== undefined ? count(one.rows, "row", "rows") : ""].filter(Boolean).join(" · ");
    return `<details><summary><b>${cut(one.name, 120)}</b><span>${cut(one.result, 400)}</span></summary>${from ? `<p class="note">${text(from, 300)}</p>` : ""}<pre>${text(one.how, 2000, true)}</pre></details>`;
  });
  const more = (shown: number, all: number, what: string) => (all > shown ? `<p class="note">And ${all - shown} more ${what}.</p>` : "");
  const html = [
    '<p class="note">The data files of this page and the calculation behind each figure, as its author wrote them down.</p>',
    problems,
    `<h2>Files</h2>${files.join("") || '<p class="note">No data files are listed.</p>'}${more(FILES, sources.files.length, "files")}`,
    `<h2>Calculations</h2>${calculations.join("") || '<p class="note">No calculations are listed.</p>'}${more(CALCULATIONS, sources.calculations.length, "calculations")}`,
  ].join("");
  return { html, files: sources.files.length };
}
