/**
 * A new line in a Markdown list carries the list on: the next number or the same bullet, at the same indent. A new
 * line on an item with nothing after its marker ends the list instead, leaving that line empty, as a document editor
 * does. Inside a code fence a line is code, never a list item.
 *
 * Only for the key that makes a new line (Shift+Enter with a keyboard, Enter on a phone): what is typed stays plain
 * text, the message box draws nothing of its own.
 */

// What to put where: the text from `from` to `to` becomes `insert`.
export interface ListEdit {
  from: number;
  to: number;
  insert: string;
}

const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(\[[ xX]\]\s+)?/;

export function listEdit(text: string, start: number, end: number): ListEdit | null {
  if (start !== end) return null;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  if (insideFence(text.slice(0, lineStart))) return null;
  const nextBreak = text.indexOf("\n", start);
  const lineEnd = nextBreak === -1 ? text.length : nextBreak;
  const line = text.slice(lineStart, lineEnd);
  const item = ITEM.exec(line);
  if (!item || start < lineStart + item[0].length) return null;
  if (line.slice(item[0].length).trim() === "") return { from: lineStart, to: lineEnd, insert: "" };
  const [, indent, marker, gap, box] = item;
  return { from: start, to: start, insert: `\n${indent}${nextMarker(marker!)}${gap}${box ? "[ ] " : ""}` };
}

function nextMarker(marker: string): string {
  const number = /^(\d+)([.)])$/.exec(marker);
  return number ? `${Number(number[1]) + 1}${number[2]}` : marker;
}

/** Whether the lines before this one leave a ``` or ~~~ fence open. */
function insideFence(before: string): boolean {
  return before.split("\n").filter((line) => /^\s*(```|~~~)/.test(line)).length % 2 === 1;
}

/**
 * The message box's side of it: makes the edit as typing would (`insertText`, so Undo takes it back and the box's own
 * change handler runs). Called for an Enter that does not send.
 */
export function continueListOnNewLine(event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; nativeEvent: { isComposing: boolean }; currentTarget: HTMLTextAreaElement; preventDefault: () => void }): void {
  if (event.key !== "Enter" || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
  const box = event.currentTarget;
  const edit = listEdit(box.value, box.selectionStart, box.selectionEnd);
  if (!edit) return;
  event.preventDefault();
  box.setSelectionRange(edit.from, edit.to);
  document.execCommand(edit.insert ? "insertText" : "delete", false, edit.insert);
}
