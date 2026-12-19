/**
 * A CSV or a TSV drawn as a table, wherever the dashboard shows one: a file open beside the chat, a page of an
 * artifact, the preview page, Files. Its first row is a header that stays in view, each row carries its number in the
 * file, and the table scrolls sideways in its own box, on a phone too, so a column is never squeezed. A field filters
 * the rows, and Table | Text goes between the table and the file as it is written.
 *
 * At most `ROWS_DRAWN` rows are drawn, with how many there are and the way to download the file past them. A file
 * that does not read as a table (`tableOf`) is shown as its text, with a line saying so.
 */

import { useMemo, useState, type ReactNode } from "react";
import { CodeBlock } from "@/commons/components/ui/CodeBlock";
import { SearchInput } from "@/commons/components/ui/SearchInput";
import { ROWS_DRAWN, tableOf } from "@/commons/lib/files/table";
import { cn } from "@/commons/lib/utils";

const count = (rows: number): string => `${rows.toLocaleString("en")} ${rows === 1 ? "row" : "rows"}`;

/** How many rows are shown, of how many: of the file's, or of those the filter leaves. */
function countWords(all: number, left: number, filtered: boolean): string {
  if (left > ROWS_DRAWN) return `${ROWS_DRAWN.toLocaleString("en")} of ${left.toLocaleString("en")} ${filtered ? "matching rows" : "rows"}`;
  return filtered ? `${left.toLocaleString("en")} of ${count(all)}` : count(all);
}

export function TableShown({ text, cut = false, keep, fill = false }: { text: string; /** The text is only the beginning of the file. */ cut?: boolean; /** The way to download the file, offered where rows are left undrawn. */ keep?: ((primary: boolean) => ReactNode) | undefined; /** In a column of a fixed height: the table takes what is left of it, and scrolls there. */ fill?: boolean }) {
  const table = useMemo(() => tableOf(text, cut), [text, cut]);
  const [written, setWritten] = useState(false);
  const [filter, setFilter] = useState("");
  const numbered = useMemo(() => (table?.rows ?? []).map((cells, index) => ({ number: index + 1, cells })), [table]);
  const left = useMemo(() => {
    const wanted = filter.trim().toLowerCase();
    return wanted ? numbered.filter((row) => row.cells.some((cell) => cell.toLowerCase().includes(wanted))) : numbered;
  }, [numbered, filter]);

  if (!table) {
    return (
      <div className="space-y-3" data-table-shown="text">
        <p className="rounded-xl bg-base-200/50 px-3 py-2 text-xs text-base-content/65" data-table-not>
          This file does not read as a table (a row is longer than its first, or a quote is left open), so it is shown as it is written.
        </p>
        <CodeBlock lang={undefined} text={text} />
      </div>
    );
  }
  const seg = (on: boolean) => cn("inline-flex min-h-11 items-center rounded-full px-3 py-1 text-sm font-medium transition-colors sm:min-h-8", on ? "bg-base-300 text-base-content" : "text-base-content/65 hover:text-base-content");
  const drawn = left.slice(0, ROWS_DRAWN);
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", fill && "min-h-0 flex-1")} data-table-shown={written ? "text" : "table"}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex rounded-full border border-base-content/10 bg-base-100 p-0.5" role="group" aria-label="Shown as">
          <button type="button" className={seg(!written)} aria-pressed={!written} onClick={() => setWritten(false)} data-table-as="table">
            Table
          </button>
          <button type="button" className={seg(written)} aria-pressed={written} onClick={() => setWritten(true)} data-table-as="text">
            Text
          </button>
        </div>
        {written ? null : (
          <>
            <SearchInput value={filter} onChange={setFilter} placeholder="Filter rows" className="w-full max-sm:input-md max-sm:text-base sm:w-56" />
            <p className="text-xs text-base-content/65 tabular-nums" data-table-count>
              {countWords(numbered.length, left.length, filter.trim() !== "")}
            </p>
            {left.length > ROWS_DRAWN && keep ? keep(false) : null}
          </>
        )}
      </div>
      {written ? (
        <div className={cn(fill && "min-h-0 flex-1 overflow-auto overscroll-contain")}>
          <CodeBlock lang={undefined} text={text} />
        </div>
      ) : (
        <div className={cn("overflow-auto overscroll-contain rounded-xl border border-base-content/10 bg-base-100", fill ? "min-h-0 flex-1" : "max-h-[75dvh]")} data-table-box>
          <table className="table table-sm table-pin-rows w-max min-w-full">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 w-px bg-base-100" aria-label="Row" />
                {table.columns.map((name, index) => (
                  <th key={index} scope="col" className="max-w-[48ch] truncate text-base-content" title={name}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {drawn.map((row) => (
                <tr key={row.number} data-table-row={row.number}>
                  <td className="sticky left-0 w-px bg-base-100 text-right text-xs text-base-content/65 tabular-nums select-none">{row.number}</td>
                  {row.cells.map((cell, index) => (
                    <td key={index} className="max-w-[48ch] truncate tabular-nums" {...(cell.length > 40 ? { title: cell } : {})}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
              {drawn.length === 0 ? (
                <tr>
                  <td colSpan={table.columns.length + 1} className="py-6 text-center text-sm text-base-content/65" data-table-none>
                    {numbered.length === 0 ? "This table has no rows." : `No row holds “${filter.trim()}”.`}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
