/**
 * The dashboard's words to an artifact's frame in Edit about what the page draws (`ArtifactView`), each once its script
 * is ready: the pins of the rows picked on this load (`pins`, numbered by the list's order; a row from another load has
 * no element here), and, for a page opened from Files or by its address, that it has no conversation whose box would
 * take an Ask (`no-ask`), so the bar draws none.
 */

import { useEffect, type RefObject } from "react";

export function usePageTold(frame: RefObject<HTMLIFrameElement | null>, channel: string | null, editable: number | null, pinned: string, from: string | undefined): void {
  useEffect(() => {
    if (!channel || editable === null) return;
    frame.current?.contentWindow?.postMessage({ nrArtifact: channel, kind: "pins", refs: pinned ? pinned.split(",") : [] }, "*");
  }, [channel, editable, frame, pinned]);
  useEffect(() => {
    if (from || !channel || editable === null) return;
    frame.current?.contentWindow?.postMessage({ nrArtifact: channel, kind: "no-ask" }, "*");
  }, [from, channel, editable, frame]);
}
