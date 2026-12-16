/**
 * How much of a page's frame the chat covers on a phone. There the chat stands along the window's foot (`PageChat`),
 * over the foot of the frame, and the frame's edit script lays an element's bar by the frame's own height: a bar under
 * an element near the foot was drawn under the chat, where nothing reaches it. The chat says how tall it stands at the
 * foot (`setHeight`, 0 where it covers nothing); the script is told how many of the frame's last pixels that covers
 * and keeps its bar above them (`covered`, in the engine's pick script).
 *
 * The height is handed back too: as its field, the chat is given room under the frame (`ArtifactView`), so a page's
 * end is scrolled into view over the field and not under it.
 */

import { useEffect, useState, type RefObject } from "react";

/** How many of the frame's last pixels lie under a chat `height` tall at the window's foot. */
function coveredOf(frame: HTMLElement | null, height: number): number {
  if (!frame || height <= 0) return 0;
  return Math.max(0, Math.round(frame.getBoundingClientRect().bottom - (window.innerHeight - height)));
}

/**
 * `started`: the frame's script has said it runs, so a message reaches it. `laid`: what else moves the frame's foot
 * (a panel under the page), named so the frame is measured again when it changes.
 */
export function useChatCovers({ frame, channel, started, laid }: { frame: RefObject<HTMLIFrameElement | null>; channel: string | null; started: boolean; laid: string }): { height: number; setHeight: (height: number) => void } {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!channel || !started) return;
    frame.current?.contentWindow?.postMessage({ nrArtifact: channel, kind: "covered", bottom: coveredOf(frame.current, height) }, "*");
  }, [frame, channel, started, height, laid]);
  return { height, setHeight };
}
