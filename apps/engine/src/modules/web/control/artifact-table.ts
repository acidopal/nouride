/**
 * A data file of an artifact read as a table of text, for the Sources panel and for a guest's view of a page that is
 * a table: a CSV by RFC 4180 (quoted fields, a doubled quote for one, line breaks inside quotes), a JSON file as an
 * array of objects or an object holding one such array. What is shown is what is in the file and nothing is counted
 * here, so the count is the file's own.
 */

export interface Table {
  columns: string[];
  rows: string[][];
}

export type Separator = "," | ";" | "\t";

/**
 * What separates a table file's fields, read from its first line: whichever of a tab, a semicolon (what a spreadsheet
 * set to a decimal comma writes) and a comma that line holds most of outside its quotes; a comma where it holds none.
 */
export function separatorOf(text: string): Separator {
  const counts: Record<Separator, number> = { "\t": 0, ";": 0, ",": 0 };
  let quoted = false;
  for (const char of text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && (char === "\t" || char === ";" || char === ",")) counts[char] += 1;
  }
  return (Object.keys(counts) as Separator[]).reduce((best, one) => (counts[one] > counts[best] ? one : best), ",");
}

/** Every record of a CSV, its header first. A quote left open takes the rest of the text as one field. */
function records(text: string, separator: Separator): string[][] {
  const out: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let started = false;
  const end = () => {
    record.push(field);
    out.push(record);
    record = [];
    field = "";
    started = false;
  };
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (body[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && field === "") {
      quoted = true;
      started = true;
    } else if (char === separator) {
      record.push(field);
      field = "";
      started = true;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i += 1;
      if (started || field !== "" || record.length > 0) end();
    } else {
      field += char;
      started = true;
    }
  }
  if (started || field !== "" || record.length > 0) end();
  return out;
}

export function csvTable(text: string, separator: Separator = ","): Table {
  const [columns = [], ...rows] = records(text, separator);
  return { columns, rows };
}

const cell = (value: unknown): string => (value === null || value === undefined ? "" : typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value));
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** A JSON file's table, or why it is not one. Its columns are the keys of its objects, in the order first met. */
export function jsonTable(text: string): Table | { problem: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { problem: "It is not valid JSON." };
  }
  const arrays = Array.isArray(parsed) ? [parsed] : isObject(parsed) ? Object.values(parsed).filter(Array.isArray) : [];
  const list = arrays.length === 1 ? arrays[0]! : null;
  if (!list || !list.every(isObject)) return { problem: "A JSON data file is a list of objects, or an object holding one such list." };
  const objects = list as Record<string, unknown>[];
  const columns: string[] = [];
  for (const one of objects) for (const key of Object.keys(one)) if (!columns.includes(key)) columns.push(key);
  return { columns, rows: objects.map((one) => columns.map((key) => cell(one[key]))) };
}
