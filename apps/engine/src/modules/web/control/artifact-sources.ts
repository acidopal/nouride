/**
 * What an artifact's `sources.json` says, read beside its page as the agent (`agentFolder`): the data files it names and
 * the calculation behind each figure. The shape is held strictly and each thing wrong is said in words in `problems`:
 * a file the folder does not have, a calculation from a file nobody listed, a use of one that is not there. Nothing
 * wrong is left out silently, and nothing is worked out here: rows, columns and results are the agent's own words,
 * and only a file's size and whether it is there come from the file.
 */

import { statFile } from "@nouride/runtime";
import type { ArtifactCalculation, ArtifactSourceFile, ArtifactSources } from "@nouride/wire";
import type { ArtifactPlace } from "./artifact-place.ts";
import { agentFolder, type Folder } from "./artifact-folder.ts";

type Placed = Extract<ArtifactPlace, { ok: true }>;

const SOURCES_FILE = "sources.json";
/** `sources.json` is read whole: a list of figures, never data. A choice. */
const SOURCES_MAX = 1024 * 1024;
const KINDS = /\.(csv|json)$/i;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;
const isWords = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** A data file's path as `sources.json` writes it: in `data/` beside the page, climbing nowhere. */
export function dataPath(path: string): string | null {
  const parts = path.split("/");
  if (parts[0] !== "data" || parts.length < 2) return "is not in data/ beside the page";
  if (!parts.every((part) => part !== "" && part !== "." && part !== "..")) return "is not a plain path inside data/";
  return KINDS.test(path) ? null : "is not a CSV or JSON file";
}

/** `sources.json`'s text: nothing where the artifact names none; or why it could not be read. */
async function sourcesText(folder: Folder): Promise<{ text: string } | { missing: true } | { problem: string }> {
  const read = await folder.read([SOURCES_FILE], SOURCES_MAX);
  if ("bytes" in read) return { text: new TextDecoder("utf-8", { fatal: false }).decode(read.bytes) };
  if (read.why === "too-large") return { problem: `${SOURCES_FILE} is larger than 1 MB: it lists figures, so it is not read.` };
  if (read.why === "missing") return { missing: true };
  return { problem: `${SOURCES_FILE} could not be read.` };
}

function fileOf(raw: unknown, at: number, problems: string[]): Omit<ArtifactSourceFile, "bytes" | "there"> | null {
  const label = `files[${at}]`;
  if (!isObject(raw) || !isWords(raw.path)) {
    problems.push(`${label} has no path.`);
    return null;
  }
  const wrong = dataPath(raw.path);
  if (wrong) problems.push(`${raw.path} ${wrong}: a data file is a CSV or JSON file under data/.`);
  if (!isCount(raw.rows)) problems.push(`${raw.path} says no number of rows.`);
  if (!Array.isArray(raw.columns) || !raw.columns.every((one) => typeof one === "string")) problems.push(`${raw.path} says no list of columns.`);
  if (wrong || !isCount(raw.rows) || !Array.isArray(raw.columns) || !raw.columns.every((one) => typeof one === "string")) return null;
  return { path: raw.path, rows: raw.rows, columns: raw.columns as string[] };
}

function calculationOf(raw: unknown, at: number, problems: string[]): ArtifactCalculation | null {
  const label = isObject(raw) && isWords(raw.id) ? `The calculation ${raw.id}` : `calculations[${at}]`;
  if (!isObject(raw)) {
    problems.push(`${label} is not an object.`);
    return null;
  }
  const fails = [
    !isWords(raw.id) || !ID.test(raw.id) ? "has no id of letters, digits, - and _" : "",
    !isWords(raw.name) ? "has no name" : "",
    !isWords(raw.result) ? "has no result" : "",
    !isWords(raw.how) ? "says no how" : "",
    raw.from !== undefined && !isWords(raw.from) ? "has a from that is not a path" : "",
    raw.uses !== undefined && !(Array.isArray(raw.uses) && raw.uses.every(isWords)) ? "has a uses that is not a list of ids" : "",
    raw.rows !== undefined && !isCount(raw.rows) ? "has rows that is not a number" : "",
  ].filter(Boolean);
  for (const fail of fails) problems.push(`${label} ${fail}.`);
  if (fails.length > 0) return null;
  const one = raw as { id: string; name: string; result: string; how: string; from?: string; uses?: string[]; rows?: number };
  return { id: one.id, name: one.name, result: one.result, how: one.how, ...(one.from !== undefined ? { from: one.from } : {}), ...(one.uses ? { uses: one.uses } : {}), ...(one.rows !== undefined ? { rows: one.rows } : {}) };
}

/** What the text of `sources.json` names, and each way it is wrong. Files are not yet looked for in the folder. */
function readShape(text: string): { files: Omit<ArtifactSourceFile, "bytes" | "there">[]; calculations: ArtifactCalculation[]; problems: string[] } {
  const none = { files: [], calculations: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ...none, problems: [`${SOURCES_FILE} is not valid JSON.`] };
  }
  if (!isObject(parsed) || !Array.isArray(parsed.files) || !Array.isArray(parsed.calculations)) {
    return { ...none, problems: [`${SOURCES_FILE} is an object with a "files" list and a "calculations" list.`] };
  }
  const problems: string[] = [];
  const files = parsed.files.map((one, at) => fileOf(one, at, problems)).filter((one): one is NonNullable<typeof one> => one !== null);
  const seen = new Set<string>();
  for (const one of files) {
    if (seen.has(one.path)) problems.push(`${one.path} is listed twice.`);
    seen.add(one.path);
  }
  const calculations = parsed.calculations.map((one, at) => calculationOf(one, at, problems)).filter((one): one is NonNullable<typeof one> => one !== null);
  const ids = new Set<string>();
  for (const one of calculations) {
    if (ids.has(one.id)) problems.push(`Two calculations are called ${one.id}.`);
    ids.add(one.id);
  }
  for (const one of calculations) {
    if (one.from !== undefined && !seen.has(one.from)) problems.push(`The calculation ${one.id} is from ${one.from}, which is not in the files listed.`);
    for (const used of one.uses ?? []) if (!ids.has(used)) problems.push(`The calculation ${one.id} uses ${used}, which is not one of the calculations.`);
  }
  return { files, calculations, problems };
}

/** The sources of a page in an agent's folder. Null where it names none. */
export function readSources(place: Placed, mask: (words: string) => string): Promise<ArtifactSources | null> {
  return sourcesOf(agentFolder(place), (path) => statFile([place.under, place.folder, path].filter(Boolean).join("/"))?.size ?? 0, mask);
}

/**
 * The sources a folder names: the shape, and each listed file looked for in it. `sizeOf` says a file's size by its path
 * in the folder. Null where the folder names none.
 */
export async function sourcesOf(folder: Folder, sizeOf: (path: string) => number, mask: (words: string) => string): Promise<ArtifactSources | null> {
  const found = await sourcesText(folder);
  if ("missing" in found) return null;
  if ("problem" in found) return { files: [], calculations: [], problems: [found.problem] };
  const shape = readShape(found.text);
  const problems = [...shape.problems];
  // Asked for with room for nothing: a file that is there says it is too large, and only one that is not says so.
  const files = await Promise.all(
    shape.files.map(async (one): Promise<ArtifactSourceFile> => {
      const read = await folder.read(one.path.split("/"), 0);
      const there = "bytes" in read || read.why === "too-large";
      if (!there) problems.push(`${one.path} is named, but it is not in the artifact's folder.`);
      const size = there ? sizeOf(one.path) : 0;
      return { ...one, columns: one.columns.map(mask), bytes: size, there };
    }),
  );
  const calculations = shape.calculations.map((one) => ({ ...one, name: mask(one.name), result: mask(one.result), how: mask(one.how) }));
  return { files, calculations, problems: problems.map(mask) };
}

/** What `nouride artifact check` says of `sources.json`: nothing where there is none. */
export async function sourcesProblems(place: Placed): Promise<string[]> {
  const read = await readSources(place, (words) => words);
  return read?.problems ?? [];
}
