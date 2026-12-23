/**
 * Where what scrolls stands when the place it shows changes: another page, another tab of a page, another step of the
 * setup. The dashboard's pages all scroll one element, which kept where it was: a list scrolled down, then a row
 * pressed, opened that row's page at the same depth, its heading and its first fields above the window. So a place
 * opened new is shown from its top.
 *
 * A place gone back to is not opened new, and is shown where it was left (`entry`, the history's own name for the
 * visit): from a long list a row was opened, and Back put the list at its top, the row to be found again. The depth
 * is what the scroller last said under that visit, kept for as long as the page is open. A visit never seen before
 * (a link pressed, an address typed) has none and opens from its top, the same address or not.
 *
 * What a visit opened beside what was there already (`inPlace`: a row of Helpers, whose panel stands beside the list)
 * is another address of the page on screen, not another place: the list stays where the person is reading it. Gone back
 * to from another page it is a visit like any other.
 *
 * Not on arrival: the first place is drawn where the browser put it. Before the paint, so the page is never seen at
 * the old depth first.
 */

import { useEffect, useLayoutEffect, useRef } from "react";

type Scroller = HTMLElement | "window";

/** The visits whose depth is kept, the oldest let go of first: a design value, more than a person goes back through. */
const KEPT = 100;
/**
 * The frames a depth is tried again for where the page is not yet long enough to stand at it (a list still loading
 * draws short first): a design value, about two seconds of them.
 */
const TRIES = 120;
/** What a person does to move the page themselves, which ends the trying: the page is theirs. */
const THEIRS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/** The page a place is of, by its first word: `/jobs?`, `/jobs/job_1?` and `/jobs?running` are all of one. */
const pageOf = (place: string): string => /^\/[^/?]*/.exec(place)?.[0] ?? "";

const depthOf = (scroller: Scroller): number => (scroller === "window" ? window.scrollY : scroller.scrollTop);

function moveTo(scroller: Scroller, depth: number): void {
  if (scroller === "window") window.scrollTo(0, depth);
  else scroller.scrollTop = depth;
}

/** Stands the scroller at `depth`, again each frame until the page is long enough for it; hands back the way to stop. */
function standAt(scroller: Scroller, depth: number): () => void {
  let frame = 0;
  let left = TRIES;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const kind of THEIRS) window.removeEventListener(kind, stop);
  };
  const again = () => {
    moveTo(scroller, depth);
    left -= 1;
    if (depthOf(scroller) >= depth - 1 || left <= 0) stop();
    else frame = requestAnimationFrame(again);
  };
  for (const kind of THEIRS) window.addEventListener(kind, stop, { passive: true });
  again();
  return stop;
}

/**
 * `entry`: the history's name for the visit on screen, where the place is a page of the history; absent, every change
 * opens from the top. `inPlace`: that visit opened something beside what its page showed already.
 */
export function useTopOnChange(scroller: Scroller | null, place: string, entry?: string, inPlace = false): void {
  const last = useRef(place);
  /** The visit on screen: what the scroller's depth is kept under as it moves. */
  const shown = useRef(entry);
  const depths = useRef(new Map<string, number>());
  const trying = useRef<(() => void) | null>(null);
  const keeps = entry !== undefined;

  /** The depth `visit` is gone back to. */
  const keepDepth = (visit: string, depth: number) => {
    const kept = depths.current;
    // Newest last, so the oldest is the first to go.
    kept.delete(visit);
    kept.set(visit, depth);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value as string);
  };

  useEffect(() => {
    if (!scroller || !keeps) return;
    const target = scroller === "window" ? window : scroller;
    const keep = () => {
      if (shown.current !== undefined) keepDepth(shown.current, depthOf(scroller));
    };
    target.addEventListener("scroll", keep, { passive: true });
    return () => target.removeEventListener("scroll", keep);
  }, [scroller, keeps]);

  useLayoutEffect(() => {
    // From here what the scroller says is the new visit's: set before it is moved, so the move is kept under it.
    const another = shown.current !== entry;
    shown.current = entry;
    const stays = last.current === place || (inPlace && pageOf(last.current) === pageOf(place));
    last.current = place;
    if (stays) {
      // Nothing moves, so nothing says how deep this visit stands: gone back to, it is where it was opened.
      if (another && scroller && entry !== undefined) keepDepth(entry, depthOf(scroller));
      return;
    }
    trying.current?.();
    trying.current = null;
    if (!scroller) return;
    const left = entry === undefined ? undefined : depths.current.get(entry);
    if (left) trying.current = standAt(scroller, left);
    else moveTo(scroller, 0);
  }, [scroller, place, entry, inPlace]);

  useEffect(() => () => trying.current?.(), []);
}
