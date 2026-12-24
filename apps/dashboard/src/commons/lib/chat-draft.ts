/**
 * What a conversation's box keeps for its next message besides its words and files (`chat-box.ts`): the elements of a
 * page picked in Edit to ask about (`useChatAsks`), which go with that message as one list (`askText`). They are kept in
 * this browser by the conversation's id, so a reload keeps them and another conversation's box does not show them; the
 * page's pins follow them (`ArtifactView`). Nothing here is sent: the box sends, once.
 */

import { useMemo } from "react";
import { keepNow, useKept } from "@/commons/hooks/use-kept";

/** One element picked on a page, with the person's note for it. `channel` names the load of the page that gave `ref`. */
export interface AskRow {
  ref: string;
  channel: string;
  /** The page it is on, in the agent's folder. */
  page: string;
  /** Its `data-mid`, where the file has one for it. */
  id: string | null;
  tag: string;
  words: string;
  /** Its `data-label`, or "": what the page calls it. */
  label: string;
  /** What it is in: the nearest label around it, else the heading before it, or "". */
  within: string;
  /** The nearest `data-mid` around an element with none of its own: a part a script drew, by what holds it. */
  withinId: string | null;
  note: string;
}

export interface ChatAsks {
  rows: AskRow[];
  add: (row: AskRow) => void;
  setNote: (row: AskRow, note: string) => void;
  remove: (row: AskRow) => void;
  clear: () => void;
}

const NO_ROWS: AskRow[] = [];
const TEXT_KEYS = ["ref", "channel", "page", "tag", "words", "label", "within", "note"];
const isRows = (value: unknown): value is AskRow[] =>
  Array.isArray(value) &&
  value.every((row: Record<string, unknown> | null) => typeof row === "object" && row !== null && TEXT_KEYS.every((key) => typeof row[key] === "string") && [row.id, row.withinId].every((id) => typeof id === "string" || id === null));
const same = (a: AskRow, b: AskRow) => a.ref === b.ref && a.channel === b.channel;
const asksKey = (sessionId: string) => `nouride-page-asks:${sessionId}`;

/** Forgets the elements picked for a conversation that was deleted. */
export const dropAsks = (sessionId: string): void => keepNow(asksKey(sessionId), undefined);

/** The elements picked for a conversation's next message, kept for it in this browser. */
export function useChatAsks(sessionId: string | undefined): ChatAsks {
  const [rows, setRows] = useKept<AskRow[]>(asksKey(sessionId ?? ""), NO_ROWS, isRows);
  return useMemo(
    () => ({
      rows,
      add: (row) => {
        if (sessionId) setRows((was) => (was.some((one) => same(one, row)) ? was : [...was, row]));
      },
      setNote: (row, note) => setRows((was) => was.map((one) => (same(one, row) ? { ...one, note } : one))),
      remove: (row) => setRows((was) => was.filter((one) => !same(one, row))),
      clear: () => setRows(NO_ROWS),
    }),
    [rows, setRows, sessionId],
  );
}

/**
 * The message the list goes in, for any agent to read: the general note, then each element by its number (its pin's), its
 * label or kind, its first words, its `data-mid`, what it is in and the person's note, under the page it is on (again where the page changes).
 */
export function askText(rows: AskRow[], general: string): string {
  const lines: string[] = [];
  let page = "";
  rows.forEach((row, index) => {
    if (row.page !== page) {
      page = row.page;
      lines.push(`${index > 0 ? "\n" : ""}On the page ${page}:`);
    }
    const note = row.note.trim();
    const name = row.label ? `${row.label} (${row.tag})` : row.tag;
    const within = row.within || row.withinId ? ` in ${[row.within && `"${row.within}"`, row.withinId && `(data-mid ${row.withinId})`].filter(Boolean).join(" ")}` : "";
    lines.push(`${index + 1}. ${name}${row.words ? ` "${row.words}"` : ""}${row.id ? ` (data-mid ${row.id})` : ""}${within}${note ? `: ${note}` : ""}`);
  });
  return [general.trim(), lines.join("\n")].filter(Boolean).join("\n\n");
}
