/**
 * A card that is itself what opens something lifts a little under the pointer (`LIFTS`): a card of Settings, a helper
 * at work on Work's overview. Its transform only, eased; one that opens nothing does not lift, so a lift always means
 * "this opens". A row of a list opens something and does not lift: the Agents list, Helpers. The reduced-motion rule
 * keeps it still (`reduced-motion.test.ts`).
 */

import { describe, expect, test } from "bun:test";
import { renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const LIFT = "hover:-translate-y-0.5";

/** Every element on the page that lifts, by tag, with whether it eases its transform. */
const lifting = (host: HTMLElement) =>
  [...host.querySelectorAll("main *")]
    .filter((element) => (element.getAttribute("class") ?? "").split(/\s+/).includes(LIFT))
    .map((element) => ({ tag: element.tagName.toLowerCase(), eased: /transition-\[translate,/.test(element.getAttribute("class") ?? "") }));

describe("a card that opens something", () => {
  test("on Home, no card lifts: none opens anything, what is inside each does", async () => {
    let found: { tag: string; eased: boolean }[] = [];
    let cards = 0;
    await renderPage("/", async (host) => {
      await eventually(() => host.textContent?.includes("Everything is working") ?? false, 4_000, "Home");
      found = lifting(host);
      cards = host.querySelectorAll("[data-home-card]").length;
    });
    // The three cards were one link to Work each, stretched over them, and a press beside a count opened Work.
    expect(cards).toBe(3);
    expect(found).toEqual([]);
  });

  test("and every card of Settings, each a page", async () => {
    let found: { tag: string; eased: boolean }[] = [];
    await renderPage("/settings", async (host) => {
      await eventually(() => host.textContent?.includes("Models and keys") ?? false, 4_000, "Settings");
      found = lifting(host);
    });
    expect(found.length).toBeGreaterThan(5);
    for (const card of found) expect(card).toEqual({ tag: "a", eased: true });
  });
});

test("a mission's card on the board does not lift: it holds buttons, and its title is what opens the page", async () => {
  let found: { tag: string; eased: boolean }[] = [];
  await renderPage("/missions", async (host) => {
    await eventually(() => host.querySelector('[data-mission="msn_1"]') !== null, 4_000, "the board");
    found = lifting(host);
  });
  expect(found).toEqual([]);
});
