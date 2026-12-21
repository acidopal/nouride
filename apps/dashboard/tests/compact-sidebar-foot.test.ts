/**
 * The menu folded to its icons, on a window too short for all of it. Its pages scrolled under the mark with a bar
 * beside them, and a second bar under them, while Expand, the look, Reload, Sign out and Exit stood whole below. On a
 * short window it shows five, as a phone's tab bar: Home, Chats, Work and Agents, then Expand and under it one More
 * holding the other pages with what waits on each, and under a line the rest of the foot. On a tall one every page
 * and every button stands as before. The pages scroll with no bar drawn, either way.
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
/** The folded menu's pages, by name, in order. */
const pages = (host: HTMLElement) => [...host.querySelectorAll('nav[aria-label="Menu"] a')].map((one) => one.getAttribute("aria-label"));
const menu = () => (dom.document.body as unknown as HTMLElement).querySelector<HTMLElement>('ul[role="menu"]');
/** Nothing waiting on a page More holds: no fact or document to review, no request to talk to the agents, no skill drafted. */
const QUIET = {
  "/memory/proposals": { status: 200, body: { proposals: [] } },
  "/knowledge": { status: 200, body: { collections: [] } },
  "/access": { status: 200, body: { senders: [] } },
  "/skills/drafts": { status: 200, body: { enabled: true, pending: [], recent: [] } },
};
const drafts = (n: number) => ({ "/skills/drafts": { status: 200, body: { enabled: true, pending: Array.from({ length: n }, (_, at) => ({ id: `d${at}`, name: `draft-${at}`, description: "", agent: "nouva", createdAt: 0 })), recent: [] } } });

describe("the folded menu's foot", () => {
  test("on a short window: four pages, then Expand over More; More holds the other pages, a line, then the look, Reload and Sign out", async () => {
    dom.happyDOM.setViewport({ width: 1280, height: 640 });
    const location = dom.window.location as unknown as { reload: () => void };
    const real = Object.getOwnPropertyDescriptor(location, "reload");
    let reloads = 0;
    Object.defineProperty(location, "reload", { configurable: true, writable: true, value: () => void (reloads += 1) });
    answer(QUIET);
    try {
      await renderPage("/chat", async (host, app) => {
        await eventually(() => tiles(host).length > 0, 4_000, "the folded menu");
        // The four of every day, as a phone's tab bar has them; Expand, then More under it.
        expect(pages(host)).toEqual(["Home", "Chats", "Work", "Agents"]);
        expect(tiles(host)).toEqual(["Expand the menu", "More"]);
        const more = host.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
        expect([more.textContent?.trim(), more.getAttribute("aria-expanded"), more.querySelector("[data-more-dot]")]).toEqual(["More", "false", null]);
        more.click();
        await eventually(() => menu() !== null, 2_000, "More's menu");
        expect([menu()!.getAttribute("aria-label"), more.getAttribute("aria-expanded")]).toEqual(["More", "true"]);
        // One menu, in this order: the pages under their name, a line, the foot's buttons.
        expect([...menu()!.children].map((line) => line.getAttribute("role") ?? line.querySelector("[role=menuitem]")?.textContent?.trim())).toEqual(["presentation", "Skills", "Connectors", "Memory", "System", "Settings", "separator", "Night", "Reload", "Sign out"]);
        expect(menu()!.firstElementChild!.textContent?.trim()).toBe("Pages");
        const lines = [...menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")];
        expect(lines.slice(0, 5).map((one) => one.getAttribute("href"))).toEqual(["/dashboard/skills", "/dashboard/mcp", "/dashboard/memories", "/dashboard/system", "/dashboard/settings"]);
        // Beside the rail, its foot level with More's: over More it would cover the tiles it opened from.
        expect([menu()!.style.position, menu()!.style.left !== "", menu()!.style.bottom !== "", menu()!.style.top]).toEqual(["fixed", true, true, ""]);
        lines[6]!.click();
        expect(reloads).toBe(1);
        await eventually(() => menu() === null, 2_000, "More closed once a line is pressed");
        // A page in it is a link: pressed, it is the page, and More is where you are.
        more.click();
        await eventually(() => menu() !== null, 2_000, "More's menu again");
        [...menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")][0]!.click();
        await eventually(() => app.location().endsWith("/skills") && menu() === null, 3_000, "Skills, and More closed");
      });
    } finally {
      if (real) Object.defineProperty(location, "reload", real);
      else delete (location as { reload?: unknown }).reload;
    }
  });

  test("on a tall window every page and every button stands whole, and no More", async () => {
    dom.happyDOM.setViewport({ width: 1280, height: 900 });
    await renderPage("/chat", async (host) => {
      await eventually(() => tiles(host).length > 0, 4_000, "the folded menu");
      expect(pages(host)).toEqual(["Home", "Chats", "Work", "Agents", "Skills", "Connectors", "Memory", "System", "Settings"]);
      expect(tiles(host)).toEqual(["Expand the menu", "Switch to the night look", "Reload the dashboard", "Sign out"]);
    });
  });

  test("the height More comes at is 820: one pixel under it folds, at it nothing does", async () => {
    for (const [height, folded] of [[819, true], [820, false]] as const) {
      dom.happyDOM.setViewport({ width: 1280, height });
      await renderPage("/chat", async (host) => {
        await eventually(() => tiles(host).length > 0, 4_000, "the folded menu");
        expect([height, pages(host).length, tiles(host).includes("More")]).toEqual([height, folded ? 4 : 9, folded]);
      });
    }
  });

  test("what waits on a page in More: a dot on More, never a number, and the page's own count on its line", async () => {
    dom.happyDOM.setViewport({ width: 1280, height: 640 });
    // As the daemon's own fixtures have it: two things to review in Memory, one request on Access; and 120 skills drafted.
    answer(drafts(120));
    await renderPage("/chat", async (host) => {
      await eventually(() => host.querySelector('button[aria-label="More"] [data-more-dot]') !== null, 4_000, "More's dot");
      const more = host.querySelector<HTMLButtonElement>('button[aria-label="More"]')!;
      // The dot says something waits; the tile says "More" and no number.
      expect(more.textContent?.trim()).toBe("More");
      // Work's own count stays on its tile, as on a phone's tab bar.
      expect(host.querySelector('nav[aria-label="Menu"] a[href="/dashboard/work"] [data-tile-count]')).not.toBeNull();
      more.click();
      await eventually(() => menu() !== null, 2_000, "More's menu");
      const counts = [...menu()!.querySelectorAll<HTMLElement>("[role=menuitem]")].map((line) => [line.querySelector("span.truncate")?.textContent ?? line.textContent?.trim(), line.querySelector(".badge")?.textContent ?? null]);
      expect(counts.slice(0, 5)).toEqual([["Skills", "99+"], ["Connectors", null], ["Memory", "2"], ["System", null], ["Settings", "1"]]);
    });
  });

  test("a page's count starts at its icon's middle and grows to the right, off the icon", async () => {
    dom.happyDOM.setViewport({ width: 1280, height: 900 });
    answer(drafts(120));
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
