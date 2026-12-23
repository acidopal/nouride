/**
 * The room of a panel that stands beside a page's own column: the fields beside an automation's canvas, the open one
 * beside the list of Helpers. Whether it stands there at all is the page's own width to say (`roomBeside`;
 * `hooks/use-room-beside.ts` measures the page). How tall it may be: from where it stands to the window's foot, less a
 * margin (`panelRoom`; `hooks/use-panel-room.ts` reads the page and writes the answer). Both pure
 * (`tests/panel-room.test.ts`).
 *
 * The panel was as tall as "the window less 13rem", a guess at the page's head over it. With the page scrolled the
 * head was gone and the guess left a hand's width of nothing under the panel, while the panel's own fields were cut
 * off above it. So the room is measured: the panel stands at its row's top until that scrolls past, then stays where
 * it sticks under the window's top, and ends a margin over the window's foot. Where the chat's button floats over the
 * panel's corner, it ends over the button: a panel's last button is at that corner.
 */

export interface Span {
  left: number;
  right: number;
  top: number;
}

/** The margin kept at the window's foot, and at its top where nothing of the page stays there. */
export const PANEL_MARGIN = 16;
/** Never shorter than a few fields: in a window too short for that, the page scrolls to the rest. */
const LEAST = 280;
const CLEAR = 12;

export function panelRoom(at: {
  /** The top of the row the panel stands in, in the window. */
  rowTop: number;
  /** Where the panel stays once the page is scrolled past its row's top (its own `top`): under a bar that stays, or the margin. */
  sticksAt?: number;
  viewHeight: number;
  panel: Pick<Span, "left" | "right">;
  /** The chat's button, where it is drawn. */
  chat: Span | null;
}): number {
  const top = Math.max(at.rowTop, at.sticksAt ?? PANEL_MARGIN);
  const over = at.chat && at.chat.left < at.panel.right && at.chat.right > at.panel.left ? at.chat.top - CLEAR : at.viewHeight - PANEL_MARGIN;
  return Math.max(LEAST, Math.round(over - top));
}

/**
 * Whether a page that wide has room for a panel beside its column: `rems` of it, each page's own to say. Asked of the
 * page and not of the window: the rule was a window of 1280px, set while the whole menu stood beside every page. With
 * the menu folded to its icons a page has the same room in a window 168px narrower.
 */
export function roomBeside(pageWidth: number, rem: number, rems: number): boolean {
  return pageWidth >= rems * rem;
}

/**
 * An automation's canvas and its panel: what a window of 1280px leaves a page beside the whole menu, 960px, less a
 * scrollbar where one is drawn (some 17px at its widest), in whole rems. A narrower page opens a pressed box's fields
 * inside the box.
 */
export const CANVAS_BESIDE = 58;
/** Helpers' list and the one that is open: under it a row is too narrow for its title beside a panel wide enough to read in. */
export const LIST_BESIDE = 53.75;
