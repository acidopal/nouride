/**
 * How much of a page's frame the chat covers. On a phone the chat stands along the window's foot (`PageChat`), over
 * the foot of the frame; from a tablet's width it is a card moved along the foot, over part of it. The frame's edit
 * script lays an element's bar by the frame's own height: a bar under an element near the foot was drawn under the
 * chat, where nothing reaches it. The chat says where it stands (`setFoot`, null where it covers nothing); the script is
 * told how many of the frame's last pixels that covers and, for a card, between which columns, and keeps its bar out of
 * it (`covered`, in the engine's pick script). The script counts in the frame's own pixels: drawn at a zoom level
 * (`use-frame-zoom.ts`), a pixel of the window is more or fewer of the frame's, and what it is told is counted so.
 *
 * The phone's height is handed back too: as its field, the chat is given room under the frame (`ArtifactView`), so a
 * page's end is scrolled into view over the field and not under it.
 */

import { useEffect, useState, type RefObject } from "react";
import type { ChatFoot } from "@/commons/components/pane/PageChat";

/** What the frame is told: how many of its last pixels the chat covers and, for a card, between which of its columns. */
function coveredOf(frame: HTMLElement | null, foot: ChatFoot | null, level: number): { bottom: number; left?: number; right?: number } {
  if (!frame || !foot || foot.height <= 0) return { bottom: 0 };
  const box = frame.getBoundingClientRect();
  /** A length of the window in the frame's own pixels. */
  const own = (length: number) => Math.round((length * 100) / level);
  const bottom = Math.max(0, own(box.bottom - (window.innerHeight - foot.height)));
  return foot.card ? { bottom, left: own(foot.left - box.left), right: own(foot.right - box.left) } : { bottom };
}

/**
 * `started`: the frame's script has said it runs, so a message reaches it. `laid`: what else moves the frame's foot
 * (a panel under the page), named so the frame is measured again when it changes. `height` is the phone's chat alone:
 * a card leaves the frame its height. `level`: the zoom the frame is drawn at, in percent.
 */
export function useChatCovers({ frame, channel, started, laid, level }: { frame: RefObject<HTMLIFrameElement | null>; channel: string | null; started: boolean; laid: string; level: number }): { height: number; setFoot: (foot: ChatFoot | null) => void } {
  const [foot, setFoot] = useState<ChatFoot | null>(null);
  useEffect(() => {
    if (!channel || !started) return;
    frame.current?.contentWindow?.postMessage({ nrArtifact: channel, kind: "covered", ...coveredOf(frame.current, foot, level) }, "*");
  }, [frame, channel, started, foot, laid, level]);
  return { height: foot && !foot.card ? foot.height : 0, setFoot };
}
