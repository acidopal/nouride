/**
 * A CSV or a TSV read as a table, for wherever the dashboard draws one (`files/TableShown.tsx`): quoted fields, a
 * doubled quote for one, the separator and line breaks inside quotes. What separates its fields is read from its
 * first line. A file that is not a table is not made into one: a row longer than the header's, or a quote left open,
 * and it is shown as the text it is.
 */

type Separator = "," | ";" | "\t";

/** How many rows are drawn at most: past them the file is one to download. */
export const ROWS_DRAWN = 1_000;

export interface FileTable {
  columns: string[];
  rows: string[][];
}

/** A file drawn as a table, by its name. */
export const isTableFile = (name: string): boolean => /\.[ct]sv$/i.test(name);

/**
 * What separates a file's fields: whichever of a tab, a semicolon (what a spreadsheet set to a decimal comma writes)
 * and a comma its first line holds most of outside its quotes; a comma where it holds none.
 */
export function separatorOf(text: string): Separator {
  const counts: Record<Separator, number> = { "\t": 0, ";": 0, ",": 0 };
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && (char === "\t" || char === ";" || char === ",")) counts[char] += 1;
  }
  return (Object.keys(counts) as Separator[]).reduce((best, one) => (counts[one] > counts[best] ? one : best), ",");
}

/**
 * The table a file's text holds, its first row the header, or null where it is not one. `cut`: the text is only the
 * beginning of the file, so a row its end breaks off is left out and is no fault of the file's.
 */
export function tableOf(text: string, cut = false): FileTable | null {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const separator = separatorOf(body);
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let begun = false;
  const end = () => {
    records.push([...record, field]);
    record = [];
    field = "";
    begun = false;
  };
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (body[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && field === "") {
      quoted = begun = true;
    } else if (char === separator) {
      record.push(field);
      field = "";
      begun = true;
    } else if (char === "\n" || char === "\r") {
      // A line with nothing on it is no row, which is also what the second half of a two-character line end is.
      if (begun) end();
    } else {
      field += char;
      begun = true;
    }
  }
  if (begun && !cut) {
    if (quoted) return null;
    end();
  }
  const [columns, ...rows] = records;
  if (!columns || rows.some((row) => row.length > columns.length)) return null;
  return { columns, rows: rows.map((row) => (row.length < columns.length ? [...row, ...Array<string>(columns.length - row.length).fill("")] : row)) };
}
