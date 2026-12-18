/**
 * The foot of the menu folded to its icons, on a window too short for all of it. Its pages scrolled under the mark with a
 * bar beside them, and a second bar under them, while Expand, the look, Reload, Sign out and Exit stood whole below. On a
 * short window the foot is Expand and one More holding the rest; on a tall one every button stands as before. The pages
 * scroll with no bar drawn, either way.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { answer, dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

afterEach(() => {
  dom.happyDOM.setViewport({ width: 1024, height: 768 });
});

const tiles = (host: HTMLElement) => {
  const expand = host.querySelector('button[aria-label="Expand the menu"]');
  return [...(expand?.parentElement?.children ?? [])].map((one) => one.getAttribute("aria-label"));
};

describe("the folded menu's foot", () => {
  test("on a short window: Expand and More, and More holds the look, Reload and Sign out, each doing its work", async () => {
    dom.happyDOM.setViewport({ width: 1280, height: 700 });
    const location = dom.window.location as unknown as { reload: () => void };
    const real = Object.getOwnPropertyDescriptor(location, "reload");
    let reloads = 0;
    Object.defineProperty(location, "reload", { configurable: true, writable: true, value: () => void (reloads += 1) });
    try {
      await renderPage("/chat", async (host) => {
        await eventually(() => tiles(host).length > 0, 4_000, "the folded menu");
        expect(tiles(host)).toEqual(["Expand the menu", "More"]);
        const more = host.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
        expect(more.textContent?.trim()).toBe("More");
        more.click();
        const menu = () => dom.document.body.querySelector('ul[role="menu"]');
        await eventually(() => menu() !== null, 2_000, "More's menu");
        const lines = [...menu()!.querySelectorAll("[role=menuitem]")];
        expect(lines.map((one) => one.textContent?.trim())).toEqual(["Night", "Reload", "Sign out"]);
        (lines[1] as unknown as HTMLButtonElement).click();
        expect(reloads).toBe(1);
        await eventually(() => menu() === null, 2_000, "More closed once a line is pressed");
      });
    } finally {
      if (real) Object.defineProperty(location, "reload", real);
      else delete (location as { reload?: unknown }).reload;
    }
  });

  test("on a tall window every button stands whole, and no More", async () => {
    dom.happyDOM.setViewport({ width: 1280, height: 900 });
    await renderPage("/chat", async (host) => {
      await eventually(() => tiles(host).length > 0, 4_000, "the folded menu");
      expect(tiles(host)).toEqual(["Expand the menu", "Switch to the night look", "Reload the dashboard", "Sign out"]);
    });
  });

  test("a page's count starts at its icon's middle and grows to the right, off the icon", async () => {
    answer({ "/skills/drafts": { status: 200, body: { enabled: true, pending: Array.from({ length: 120 }, (_, n) => ({ id: `d${n}`, name: `draft-${n}`, description: "", agent: "nouva", createdAt: 0 })), recent: [] } } });
    await renderPage("/chat", async (host) => {
      await eventually(() => host.querySelector('nav[aria-label="Menu"] a[href="/dashboard/skills"] [data-tile-count] .badge') !== null, 4_000, "Skills' count");
      const count = host.querySelector('nav[aria-label="Menu"] a[href="/dashboard/skills"] [data-tile-count]')!;
      expect(count.textContent).toBe("99+");
      expect((count.getAttribute("class") ?? "").split(/\s+/)).toEqual(expect.arrayContaining(["left-1/2", "ml-1.5"]));
    });
  });

  test("its pages scroll with no bar drawn, up or across", async () => {
    await renderPage("/chat", async (host) => {
      await eventually(() => host.querySelector('nav[aria-label="Menu"]') !== null, 4_000, "the folded menu's pages");
      const words = (host.querySelector('nav[aria-label="Menu"]')!.getAttribute("class") ?? "").split(/\s+/);
      expect(words).toEqual(expect.arrayContaining(["overflow-y-auto", "overflow-x-hidden", "[scrollbar-width:none]", "[&::-webkit-scrollbar]:hidden"]));
    });
  });
});
