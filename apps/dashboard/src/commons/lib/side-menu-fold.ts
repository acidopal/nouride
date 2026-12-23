/**
 * Whether the side menu is folded to its icons, from a laptop's width up. A person folds or expands it on any page, and
 * that choice is kept in this browser: it is what a reload or a new tab opens with.
 *
 * Two places fold it by themselves, for the width its names take: Chats, for the list beside the conversation, and an
 * automation being made or changed, for its canvas. The list of automations is not one: it is a list as every other
 * page's. An expand there is that visit's alone: it lasts while the person stays in the place and leaves the kept
 * choice as it was. Kept, it would have every other page open the way one conversation was left, and a place that
 * folds for its width would stop folding for good after one look at the menu.
 */

import { useState } from "react";
import { isBoolean, useKept } from "@/commons/hooks/use-kept";
import { onChats } from "@/commons/lib/chat-place";

/** A place that folds the menu by itself. */
export type FoldPlace = "chats" | "automation";

const KEPT = "nouride-menu-folded";

/** The place this page folds the menu for, or null on a page that leaves it as the person keeps it. */
export function foldPlace(pathname: string): FoldPlace | null {
  if (onChats(pathname)) return "chats";
  // An automation's own address, `new` among them: one step under Automations, with nothing after it.
  return /^\/automations\/[^/]+\/?$/.test(pathname) ? "automation" : null;
}

export function useMenuFold(pathname: string): { folded: boolean; expand: () => void; fold: () => void } {
  const place = foldPlace(pathname);
  const [kept, keep] = useKept(KEPT, false, isBoolean);
  /** The place the menu was expanded in, for this visit to it. */
  const [openIn, setOpenIn] = useState<FoldPlace | null>(null);
  // Left: coming back to the place finds it folded again. Forgotten as the next page is drawn, not after it.
  if (openIn !== null && openIn !== place) setOpenIn(null);
  return {
    folded: place === null ? kept : openIn !== place,
    expand: () => (place === null ? keep(false) : setOpenIn(place)),
    fold: () => (place === null ? keep(true) : setOpenIn(null)),
  };
}
