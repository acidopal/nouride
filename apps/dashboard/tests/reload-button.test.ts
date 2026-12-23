/**
 * The menu's Reload: a browser's reload, for where there is none. Nouride Home's window has no reload of its own, nor
 * has a dashboard installed on a phone, and after an update or a job the person had no way to ask for the page again.
 * In the menu's foot beside the theme and Sign out, in More's sheet on a phone, and in the More of the menu folded to icons.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

/** The page's own reload stood in for: how many times it was asked for. */
function watched(): { count: () => number; restore: () => void } {
  const location = dom.window.location as unknown as { reload: () => void };
  const real = Object.getOwnPropertyDescriptor(location, "reload");
  let count = 0;
  Object.defineProperty(location, "reload", { configurable: true, writable: true, value: () => void (count += 1) });
  return { count: () => count, restore: () => (real ? Object.defineProperty(location, "reload", real) : void delete (location as { reload?: unknown }).reload) };
}

afterEach(() => {
  dom.happyDOM.setViewport({ width: 1024, height: 768 });
});

const reloads = (within: ParentNode) => [...within.querySelectorAll<HTMLButtonElement>("button[data-reload]")];

describe("Reload, in the menu", () => {
  test("beside the theme and Sign out at the menu's foot: pressed, the dashboard is loaded again, once", async () => {
    const reload = watched();
    try {
      await renderPage("/missions", async (host) => {
        await eventually(() => reloads(host).length === 1, 4_000, "the button");
        const button = reloads(host)[0]!;
        expect(button.getAttribute("aria-label")).toBe("Reload the dashboard");
        // The three at the foot, in the order a person reads them: how it looks, again, out.
        expect([...button.parentElement!.querySelectorAll("button")].map((one) => one.getAttribute("aria-label"))).toEqual(["Switch to the night look", "Reload the dashboard", "Sign out"]);
        expect(reload.count()).toBe(0);
        button.click();
        expect(reload.count()).toBe(1);
      });
    } finally {
      reload.restore();
    }
  });

  test("on a phone it is in More's sheet, with the rest of the menu's foot", async () => {
    dom.happyDOM.setViewport({ width: 390, height: 844 });
    await renderPage("/missions", async () => {
      await eventually(() => dom.document.querySelector('[data-sheet][aria-label="Menu"]') !== null, 4_000, "More's sheet");
      const sheet = dom.document.querySelector('[data-sheet][aria-label="Menu"]') as unknown as HTMLElement;
      expect(reloads(sheet).map((button) => button.getAttribute("aria-label"))).toEqual(["Reload the dashboard"]);
    });
  });

  test("folded to icons on Chats, it is a line of the menu's More, with its name, and loads the dashboard again too", async () => {
    const reload = watched();
    try {
      await renderPage("/chat", async (host) => {
        await eventually(() => host.querySelector('button[aria-label="More"]') !== null, 4_000, "the folded menu's More");
        // Not a tile of the rail: the rail's height is its pages'.
        expect(reloads(host)).toEqual([]);
        host.querySelector<HTMLElement>('button[aria-label="More"]')!.click();
        const more = () => dom.document.body.querySelector('ul[role="menu"]') as unknown as HTMLElement | null;
        await eventually(() => more() !== null && reloads(more()!).length === 1, 3_000, "More's Reload");
        const line = reloads(more()!)[0]!;
        expect(line.textContent?.trim()).toBe("Reload");
        expect(line.getAttribute("aria-label")).toBe("Reload the dashboard");
        line.click();
        expect(reload.count()).toBe(1);
      });
    } finally {
      reload.restore();
    }
  });
});
