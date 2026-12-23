/**
 * How tall a panel beside a page's column may be (`commons/lib/panel-room.ts`): measured from where it stands to the
 * window's foot. It was "the window less 13rem", which left a hand's width of nothing under it once the page was
 * scrolled, with its own fields cut off above that.
 */

import { expect, test } from "bun:test";
import { CANVAS_BESIDE, LIST_BESIDE, PANEL_MARGIN, panelRoom, roomBeside } from "@/commons/lib/panel-room";

const panel = { left: 1121, right: 1497 };
const view = (rowTop: number, more: Partial<Parameters<typeof panelRoom>[0]> = {}) => panelRoom({ rowTop, viewHeight: 932, panel, chat: null, ...more });

test("at the page's top it runs from under the page's head to a margin over the window's foot", () => {
  expect(view(144)).toBe(932 - 16 - 144);
});

test("with the page scrolled it stays a margin under the window's top, and is as tall as the window less both margins", () => {
  expect(view(40)).toBe(932 - 16 - 40);
  expect(view(16)).toBe(900);
  expect(view(-600)).toBe(900);
  expect(PANEL_MARGIN).toBe(16);
});

test("under a bar that stays at the window's top it sticks lower, and gives that height back", () => {
  // Above where it sticks the row's own top says, as with no bar.
  expect(view(330, { sticksAt: 84 })).toBe(932 - 16 - 330);
  expect(view(40, { sticksAt: 84 })).toBe(932 - 16 - 84);
  expect(view(-600, { sticksAt: 84 })).toBe(932 - 16 - 84);
});

test("where the chat's button floats over its corner it ends over the button, since Done is at that corner", () => {
  const chat = { left: 1440, right: 1496, top: 860 };
  expect(view(144, { chat })).toBe(860 - 12 - 144);
  expect(view(-600, { chat })).toBe(860 - 12 - 16);
  // Beside the panel, not over it: the button takes nothing from it.
  expect(view(144, { chat: { left: 1577, right: 1633, top: 860 } })).toBe(932 - 16 - 144);
  expect(view(144, { chat: { left: 1000, right: 1056, top: 860 } })).toBe(932 - 16 - 144);
});

test("in a window too short for a few fields it keeps a least height, and the page scrolls to the rest", () => {
  expect(panelRoom({ rowTop: 144, viewHeight: 380, panel, chat: null })).toBe(280);
});

test("it stands beside an automation's canvas from a page of 58rem: what a window of 1280px leaves a page beside the whole menu with a scrollbar drawn, and a window 168px narrower beside the folded one", () => {
  const MENU = 256;
  const FOLDED = 88;
  const MARGINS = 64;
  const pageIn = (view: number, menu: number, scrollbar = 0) => view - menu - MARGINS - scrollbar;
  // Where it has always stood: a window of 1280px with the whole menu, a scrollbar drawn or not.
  expect(roomBeside(pageIn(1280, MENU), 16, CANVAS_BESIDE)).toBe(true);
  expect(roomBeside(pageIn(1280, MENU, 17), 16, CANVAS_BESIDE)).toBe(true);
  // The same window with less: a laptop's, where a panel left the canvas too narrow for its boxes.
  expect(roomBeside(pageIn(1024, MENU), 16, CANVAS_BESIDE)).toBe(false);
  // With the menu folded the page has that room in a narrower window: 1224px with room to spare, down to 1080px.
  expect(roomBeside(pageIn(1224, FOLDED), 16, CANVAS_BESIDE)).toBe(true);
  expect(roomBeside(pageIn(1224, MENU), 16, CANVAS_BESIDE)).toBe(false);
  expect(roomBeside(pageIn(1080, FOLDED), 16, CANVAS_BESIDE)).toBe(true);
  expect(roomBeside(pageIn(1079, FOLDED), 16, CANVAS_BESIDE)).toBe(false);
  // To the pixel, and in the reader's own rems: larger type needs a wider page, as the panel and the boxes are wider.
  expect([roomBeside(928, 16, CANVAS_BESIDE), roomBeside(927.99, 16, CANVAS_BESIDE)]).toEqual([true, false]);
  expect([roomBeside(1160, 20, CANVAS_BESIDE), roomBeside(1159, 20, CANVAS_BESIDE), roomBeside(928, 20, CANVAS_BESIDE)]).toEqual([true, false, false]);
});

test("the list of Helpers needs less: a panel to read in beside it, not a canvas", () => {
  expect([roomBeside(860, 16, LIST_BESIDE), roomBeside(859, 16, LIST_BESIDE)]).toEqual([true, false]);
  // A laptop's window beside the whole menu has no room for two columns: the list, or the one that is open.
  expect(roomBeside(1024 - 256 - 64, 16, LIST_BESIDE)).toBe(false);
  expect(roomBeside(1280 - 256 - 64, 16, LIST_BESIDE)).toBe(true);
});
