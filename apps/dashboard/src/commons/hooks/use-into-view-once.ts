/**
 * An element brought into view once, when a page is arrived at for it (`want`): the Workspace opened at a folder by an
 * artifact's bar shows the folder's files, which stand under another card. Once is not one call: the page is drawn
 * short first, while what is above loads, and an element brought into view then is pushed back down after. So it is
 * tried each frame until the element stands at the scroller's top, for about two seconds at most, and a person moving
 * the page meanwhile ends it: the page is theirs.
 */

import { useEffect, type RefObject } from "react";

/** About two seconds of frames: a design value, longer than a page of the dashboard takes to load what is above. */
const TRIES = 120;
/** Near enough to the top to stand there: under a page's bar that stays, which is about this tall. */
const NEAR = 120;
const THEIRS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

export function useIntoViewOnce(element: RefObject<HTMLElement | null>, want: boolean): void {
  useEffect(() => {
    if (!want) return;
    let frame = 0;
    let left = TRIES;
    const stop = () => {
      cancelAnimationFrame(frame);
      for (const kind of THEIRS) window.removeEventListener(kind, stop);
    };
    const again = () => {
      element.current?.scrollIntoView({ block: "start" });
      left -= 1;
      const top = element.current?.getBoundingClientRect().top;
      if ((top !== undefined && top <= NEAR) || left <= 0) stop();
      else frame = requestAnimationFrame(again);
    };
    for (const kind of THEIRS) window.addEventListener(kind, stop, { passive: true });
    frame = requestAnimationFrame(again);
    return stop;
    // Arrived at once: a later `want` is the person's own going about the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
