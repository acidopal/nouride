/**
 * A PDF or an agent's page full screen on the preview page, from a laptop's width up: asked for in Telegram after a
 * PDF sat in a card with the whole side menu and the page's margins around it. Full Screen folds the menu to its icons
 * and gives the margins to the file; the bar stays, with Back, Download and Exit full screen. The choice is kept in
 * this browser, so the next PDF opens the way the last was left.
 *
 * Each case is a way it would let a person down: no button where a frame is drawn, a button where nothing is framed, a
 * full screen with no way out (a picture, where no button shows; Esc; the folded menu's Expand), a choice forgotten
 * at the next file, and a phone given a button for a page that is the screen's width already.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { answer, dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const KEPT = "nouride-view-full";
/** The side menu folded, as a person keeps it (`side-menu-fold.ts`). */
const MENU_FOLDED = "nouride-menu-folded";
const FILE = "/api/control/sessions/ses_1/turns/turn_1/files/0";
const at = (name: string) => `/view?${new URLSearchParams({ src: FILE, name }).toString()}`;
const sent = (type: string, body = "x") => ({ [FILE.replace("/api/control", "")]: { status: 200, body, type } });
const opened = (host: HTMLElement, kind: string) => eventually(() => host.querySelector<HTMLElement>("[data-view-page]")?.dataset.viewPage === kind, 3_000, `the file opened as ${kind}`);
const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>("button[data-full-screen]");
const folded = (host: HTMLElement) => host.querySelector('button[aria-label="Expand the menu"]') !== null;
const isFull = (host: HTMLElement) => host.querySelector("[data-view-page][data-full]") !== null;

let reader: PropertyDescriptor | undefined;
beforeEach(() => {
  reader = Object.getOwnPropertyDescriptor(navigator, "pdfViewerEnabled");
  Object.defineProperty(navigator, "pdfViewerEnabled", { configurable: true, value: true });
});
afterEach(() => {
  if (reader) Object.defineProperty(navigator, "pdfViewerEnabled", reader);
  else delete (navigator as unknown as Record<string, unknown>).pdfViewerEnabled;
  dom.localStorage.removeItem(KEPT);
  dom.happyDOM.setViewport({ width: 1440, height: 900 });
});

describe("a PDF full screen", () => {
  test("Full screen folds the menu and keeps the bar; Exit and Esc each give it back; the choice is kept for the next file", async () => {
    const seen: Record<string, unknown> = {};
    answer(sent("application/pdf", "%PDF-1.7"));
    await renderPage(at("report.pdf"), async (host) => {
      await opened(host, "pdf");
      await eventually(() => button(host) !== null, 2_000, "the Full screen button");
      seen.before = [button(host)!.textContent?.trim(), folded(host), isFull(host)];
      button(host)!.click();
      await eventually(() => folded(host) && isFull(host), 2_000, "full screen");
      seen.during = [button(host)!.textContent?.trim(), button(host)!.getAttribute("aria-pressed"), dom.localStorage.getItem(KEPT)];
      // The bar stays: the way back and the download are there while it is full screen.
      seen.bar = [[...host.querySelectorAll("main button")].some((b) => b.textContent?.trim() === "Back"), host.querySelector("main a[data-keep]") !== null];
      button(host)!.click();
      await eventually(() => !folded(host) && !isFull(host), 2_000, "back from full screen");
      button(host)!.click();
      await eventually(() => isFull(host), 2_000, "full screen again");
      dom.document.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await eventually(() => !isFull(host) && !folded(host), 2_000, "Esc leaves it");
      button(host)!.click();
      await eventually(() => isFull(host), 2_000, "full screen once more");
    });
    await renderPage(at("next.pdf"), async (host) => {
      await opened(host, "pdf");
      await eventually(() => isFull(host) && folded(host), 2_000, "the next PDF opens full screen");
      seen.next = true;
      (host.querySelector('button[aria-label="Expand the menu"]') as HTMLElement).click();
      await eventually(() => !isFull(host) && !folded(host), 2_000, "Expand leaves full screen");
      seen.expanded = dom.localStorage.getItem(KEPT);
    });
    expect(seen.before).toEqual(["Full screen", false, false]);
    expect(seen.during).toEqual(["Exit full screen", "true", "true"]);
    expect(seen.bar).toEqual([true, true]);
    expect(seen.next).toBe(true);
    expect(seen.expanded).toBe("false");
  });

  test("with the menu kept folded, Expand on a file full screen leaves full screen and gives the menu its names: one press, not two", async () => {
    // Leaving full screen alone left the menu folded as kept, and Expand, pressed, had expanded nothing.
    dom.localStorage.setItem(KEPT, "true");
    dom.localStorage.setItem(MENU_FOLDED, "true");
    answer(sent("application/pdf", "%PDF-1.7"));
    try {
      await renderPage(at("report.pdf"), async (host) => {
        await opened(host, "pdf");
        await eventually(() => isFull(host) && folded(host), 2_000, "the PDF full screen");
        (host.querySelector('button[aria-label="Expand the menu"]') as HTMLElement).click();
        await eventually(() => !isFull(host) && !folded(host), 2_000, "out of full screen, the menu with its names");
      });
      expect([dom.localStorage.getItem(KEPT), dom.localStorage.getItem(MENU_FOLDED)]).toEqual(["false", "false"]);
    } finally {
      dom.localStorage.removeItem(MENU_FOLDED);
    }
  });

  test("an agent's page has it too; a picture has no button, and a full screen chosen before is not put on it", async () => {
    dom.localStorage.setItem(KEPT, "true");
    const seen: Record<string, unknown> = {};
    answer({ "/preview/file": { status: 200, body: "<h1>Menu</h1>", type: "text/html" }, ...sent("image/png") });
    await renderPage(`/view?${new URLSearchParams({ src: "/api/control/preview/file?path=menu.html", name: "menu.html" }).toString()}`, async (host) => {
      await opened(host, "page");
      await eventually(() => isFull(host), 2_000, "the page full screen");
      seen.page = [button(host)?.textContent?.trim(), folded(host)];
    });
    await renderPage(at("shot.png"), async (host) => {
      await opened(host, "picture");
      seen.picture = [button(host), folded(host), isFull(host)];
    });
    expect(seen.page).toEqual(["Exit full screen", true]);
    expect(seen.picture).toEqual([null, false, false]);
  });

  test("a phone has no button: the page is the screen's width already", async () => {
    dom.happyDOM.setViewport({ width: 390, height: 844 });
    answer(sent("application/pdf", "%PDF-1.7"));
    let shown: unknown = "unread";
    await renderPage(at("report.pdf"), async (host) => {
      await opened(host, "pdf");
      await eventually(() => host.querySelector("main iframe[data-pdf]") !== null, 2_000, "the reader");
      shown = button(host);
    });
    expect(shown).toBeNull();
  });
});
