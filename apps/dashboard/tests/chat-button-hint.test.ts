/**
 * A form's hint ends before the chat button.
 *
 * The button floats over the right edge of every page but Chats, and a form's hint, a full line of small words, ran
 * under it: wherever the page was scrolled to, the end of some hint could not be read. On a phone and a tablet the
 * button reaches far into a card; from a laptop's width the page's own edge is wider and it reaches a little, until
 * the window is wider than the page. A hint now keeps room at its end while the button is over its page, as much as
 * the button reaches at that width, and only then: not in a dialog or a sheet, which stand over the button, and not
 * where no button is drawn.
 *
 * What is checked: the classes a hint carries, what this build's Tailwind makes of each with the variant `main.css`
 * writes, which elements that rule takes hold of, and that the room is wider than the button's reach into a card.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Window } from "happy-dom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { compile } from "tailwindcss";
import { Card, Field } from "@/commons/components/ui/ui";

const SRC = join(import.meta.dir, "..", "src");
const read = (...path: string[]) => readFileSync(join(SRC, ...path), "utf8");
const ROOM = "max-lg:under-chat-button:pr-12";
/** From a laptop's width, where the page's edge is wider. */
const ROOM_WIDE = "lg:under-chat-button:pr-6";
/** A spacing step of this build's Tailwind, in rem. */
const STEP = 0.25;

/** A card with one field in it, as a form draws it, parsed. */
function drawn(): { hint: Element; name: Element; body: Element } {
  const markup = renderToStaticMarkup(createElement(Card, { title: "A form", children: createElement(Field, { label: "Name", hint: "What it is called.", children: createElement("input") }) }));
  const page = new Window().document;
  page.body.innerHTML = markup;
  const [name, hint] = [...page.querySelectorAll("label > span")] as unknown as Element[];
  return { hint: hint!, name: name!, body: page.querySelector("label")!.parentElement as unknown as Element };
}

/** The variant as `main.css` writes it, and what this build's Tailwind makes of a hint's class with it. */
async function rule(room = ROOM): Promise<string> {
  const variant = /^@custom-variant under-chat-button .*$/m.exec(read("styles", "main.css"))?.[0] ?? "";
  const built = await compile(`@theme { --spacing: ${STEP}rem; --breakpoint-lg: 64rem; }\n${variant}\n@tailwind utilities;`, {});
  return built.build([room]);
}

describe("a form's hint, under the chat button", () => {
  test("a hint carries the room, and the field's name does not", () => {
    const { hint, name } = drawn();
    expect(hint.textContent).toBe("What it is called.");
    expect([...hint.classList].filter((one) => one.includes("under-chat-button"))).toEqual([ROOM, ROOM_WIDE]);
    expect([...name.classList].filter((one) => one.includes("under-chat-button"))).toEqual([]);
  });

  test("the room is 3rem at its end below a laptop's width and 1.5rem from it, inside a page the button is over", async () => {
    const css = await rule();
    expect(css.slice(css.indexOf("@media")).replace(/\s+/g, " ").trim()).toBe(
      "@media (width < 64rem) { .max-lg\\:under-chat-button\\:pr-12:where(:root:has([data-floating-chat-button]) main *) { padding-right: calc(var(--spacing) * 12); } }",
    );
    // The one rule: nothing of it outside the width.
    expect(css.match(/padding-right/g)).toHaveLength(1);
    const wide = await rule(ROOM_WIDE);
    expect(wide.slice(wide.indexOf("@media")).replace(/\s+/g, " ").trim()).toBe(
      "@media (width >= 64rem) { .lg\\:under-chat-button\\:pr-6:where(:root:has([data-floating-chat-button]) main *) { padding-right: calc(var(--spacing) * 6); } }",
    );
    expect(wide.match(/padding-right/g)).toHaveLength(1);
  });

  test("the rule holds a hint in a page with the button over it, and no other", async () => {
    // What the rule's `:where()` holds: it takes nothing from what a selector matches, and this DOM reads no list inside one.
    const where = /:where\((.*)\)(?= \{)/.exec(await rule())![1]!;
    expect(where).toBe(":root:has([data-floating-chat-button]) main *");
    const page = new Window().document;
    page.body.innerHTML = '<main><label><span>Name</span><input><span id="in-page">hint</span></label></main><dialog open><label><span>Name</span><input><span id="over-page">hint</span></label></dialog>';
    const held = (id: string) => page.getElementById(id)!.matches(where);
    // No button: a viewer's page, the sign-in, the setup.
    expect([held("in-page"), held("over-page")]).toEqual([false, false]);
    page.body.insertAdjacentHTML("beforeend", '<button data-floating-chat-button=""></button>');
    expect([held("in-page"), held("over-page")]).toEqual([true, false]);
    // The mark is the button's own, as the shell draws it.
    expect(read("commons", "components", "floating-chat", "FloatingChat.tsx")).toContain('data-floating-chat-button=""');
  });

  test("the room is wider than the button's reach into a card, on a phone, a tablet and a laptop", () => {
    const steps = (classes: string, name: RegExp) => Number(name.exec(classes)?.[1] ?? Number.NaN) * STEP;
    const place = /const BUTTON_PLACE = "([^"]+)"/.exec(read("commons", "components", "floating-chat", "FloatingChat.tsx"))![1]!;
    // From the window's right edge to the button's left one: where it stands, and how wide it is.
    const reach = steps(place, /(?:^| )right-(\d+)/) + steps(place, /(?:^| )size-(\d+)/);
    expect(reach).toBe(4.5);
    const { hint, body: card } = drawn();
    const room = steps([...hint.classList].find((one) => one.startsWith("max-lg:under-chat-button")) ?? "", /:pr-(\d+)$/);
    const wide = steps([...hint.classList].find((one) => one.startsWith("lg:under-chat-button")) ?? "", /:pr-(\d+)$/);
    const body = card.className;
    // The pages that scroll, each with the same edges.
    const pages = [...read("commons", "components", "layout", "RootLayout.tsx").matchAll(/<main className=\{`([^`]*)`\}/g)].map((found) => found[1]!);
    expect(pages).toHaveLength(2);
    for (const page of pages) {
      const phone = steps(page, /(?:^| )px-(\d+)/) + steps(body, /(?:^| )p-(\d+)/);
      const tablet = steps(page, /(?:^| )sm:px-(\d+)/) + steps(body, /(?:^| )sm:p-(\d+)/);
      // From a laptop's width the page's edge on every side is one class, and a card's is the tablet's.
      const laptop = steps(page, /(?:^| )lg:p-(\d+)/) + steps(body, /(?:^| )sm:p-(\d+)/);
      expect([phone, tablet, laptop]).toEqual([2, 3, 3.5]);
      // A hint's words end this far from the window's edge: past the button, with a little air.
      expect(phone + room).toBeGreaterThanOrEqual(reach + 2 * STEP);
      expect(tablet + room).toBeGreaterThanOrEqual(reach + 2 * STEP);
      expect(laptop + wide).toBeGreaterThanOrEqual(reach + 2 * STEP);
    }
  });
});
