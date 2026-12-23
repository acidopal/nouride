/**
 * Whether the menu folded to its icons has room for every page, measured on the rail as it is drawn: the height its
 * pages are given, against one tile's height times the pages there are. A fixed window height stood here before, taken
 * when the rail's foot was four buttons: once the foot was two, a laptop with room for every page still had five of
 * them in More. Measured, it also follows what a fixed number cannot: a member's menu a page shorter than an admin's,
 * and a browser's larger type.
 */

import { useLayoutEffect, useState, type RefObject } from "react";

/** The room between the pages of every day and the rest, as the menu with its names has between them. */
export const RAIL_GROUP_GAP = 10;

export interface RailMeasure {
  /** The height the pages are given, their padding in it. */
  room: number;
  /** One page's tile. */
  tile: number;
  /** Between two tiles. */
  gap: number;
  /** Over the first tile and under the last. */
  padding: number;
  /** How many pages the menu has for this person. */
  count: number;
}

export function railFits({ room, tile, gap, padding, count }: RailMeasure): boolean {
  // Not laid out yet: every page, as the menu with its names has them.
  if (room <= 0 || tile <= 0) return true;
  return padding + count * tile + (count - 1) * gap + RAIL_GROUP_GAP <= room;
}

const pixels = (value: string) => Number.parseFloat(value) || 0;

/** `nav` holds the pages, each a link; `count` is how many it holds when it holds them all. */
export function useRailFits(nav: RefObject<HTMLElement | null>, count: number): boolean {
  const [fits, setFits] = useState(true);
  // Before the rail is painted, so a short window never shows the pages it has no room for.
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return undefined;
    let gone = false;
    const measure = () => {
      if (gone) return;
      const style = getComputedStyle(element);
      // The first page stands in the rail however many do, so the room and the tile read the same either way and the
      // answer cannot turn itself over.
      setFits(railFits({ room: element.clientHeight, tile: element.querySelector<HTMLElement>("a")?.offsetHeight ?? 0, gap: pixels(style.rowGap), padding: pixels(style.paddingTop) + pixels(style.paddingBottom), count }));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    // The names' face, once it has come, is what a tile's height is.
    void document.fonts?.ready.then(measure);
    return () => {
      gone = true;
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [nav, count]);
  return fits;
}
