/**
 * A file on the preview page shown full screen, from a laptop's width up: the side menu folded to its icons and the
 * page's own margins and frame gone, so a PDF or an agent's page takes what the window has. Its bar stays, with Back.
 *
 * Two halves, read by the shell and by the page alike. Whether a person wants it is kept in this browser, so the next
 * PDF opens the way the last was left. Whether the page draws a frame now is said by the page: a picture or a file
 * with no reader here has no button to leave full screen by, so the choice is not applied to it.
 */

import { useSyncExternalStore } from "react";
import { isBoolean, useKept } from "@/commons/hooks/use-kept";

const KEPT = "nouride-view-full";

let framed = false;
const listeners = new Set<() => void>();

/** The page says whether it draws a file in a frame now (a PDF in the browser's reader, an agent's page). */
export function drawsFrame(on: boolean): void {
  if (framed === on) return;
  framed = on;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `full`: applied now, the person's choice on a page that draws a frame; `choose` keeps the choice. */
export function useViewFull(): { full: boolean; framed: boolean; choose: (on: boolean) => void } {
  const [chosen, choose] = useKept(KEPT, false, isBoolean);
  const frame = useSyncExternalStore(subscribe, () => framed, () => false);
  return { full: chosen && frame, framed: frame, choose };
}
