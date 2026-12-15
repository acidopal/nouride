/**
 * A long paste sent as a file, as chat apps do: a log or a document pasted into the composer filled the box, then the
 * person's bubble, and rode along in every turn's history after. As a `.txt` attachment it is a row in the bubble, and
 * the agent opens it when it needs it.
 */

/** Past either, a paste is a file: about a screen of text in the composer. */
const LONGEST_CHARACTERS = 2_000;
const LONGEST_LINES = 40;

/** The pasted text as `pasted-<n>.txt` when it is long enough to be one; null when it stays in the box. */
export function pastedAsFile(text: string, n: number): File | null {
  const lines = text.split("\n").length;
  if (text.length <= LONGEST_CHARACTERS && lines <= LONGEST_LINES) return null;
  return new File([text], `pasted-${n}.txt`, { type: "text/plain" });
}
