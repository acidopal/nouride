/**
 * The engine's script in a page served for editing (`artifact-script.ts`, its pick in `artifact-script-pick.ts`), run
 * in a DOM as the frame runs it: nothing marked until an element is picked, then one outline and one bar with Ask and
 * Edit words; Ask's message; Edit words only where the file's words are the element's; pins numbered by the list the
 * dashboard sends, and only for a message from its parent with this load's channel; and a page's own click, link and
 * form that do nothing.
 */

import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { editScript } from "../../engine/src/modules/web/control/artifact-script.ts";

const CHANNEL = "abc123".repeat(4);
const PAGE = [
  '<main data-mid="m1"><h1 data-mid="t1">Kopi  Senja</h1>',
  '<p data-mid="p1" data-nr-masked>secret words</p>',
  '<p data-mid="p2" data-nr-scripted>from a script</p>',
  '<div id="plain">no id here   with   spaces</div>',
  '<img id="pic" alt="A cup of coffee" src="x.png">',
  '<p id="long">' + "word ".repeat(40) + "</p>",
  '<a id="link" href="https://example.com/">go</a>',
  '<form id="form"><button id="send" type="submit">Send</button></form></main>',
].join("");

interface Loaded {
  win: Window;
  told: Record<string, unknown>[];
  parent: object;
  el: (selector: string) => HTMLElement;
  over: (selector: string) => void;
  say: (data: unknown, from?: object) => void;
  ui: (what: "outline" | "bar" | "pin") => HTMLElement[];
}

function load(coarse = false, html = PAGE, root: Record<string, string> = {}): Loaded {
  const win = new Window();
  const told: Record<string, unknown>[] = [];
  const parent = { postMessage: (message: Record<string, unknown>) => told.push(message) };
  Object.defineProperty(win, "parent", { value: parent });
  if (coarse) (win as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: true });
  // A browser has `body` and `head` on `Document.prototype`, where the script takes them from; happy-dom keeps them on the instance.
  for (const name of ["body", "head"]) Object.defineProperty(win.Document.prototype, name, { get(this: Document) { return this.querySelector(name); } });
  win.document.body.innerHTML = html;
  for (const [name, value] of Object.entries(root)) win.document.documentElement.setAttribute(name, value);
  // happy-dom draws nothing, so it scrolls nothing into view: the call is counted, with the element it was made on.
  (win as unknown as { into: unknown[] }).into = [];
  win.Element.prototype.scrollIntoView = function (this: unknown) {
    (win as unknown as { into: unknown[] }).into.push(this);
  };
  win.eval(editScript(CHANNEL));
  const el = (selector: string) => win.document.querySelector(selector) as unknown as HTMLElement;
  return {
    win,
    told,
    parent,
    el,
    over: (selector) => void el(selector).dispatchEvent(new win.Event("pointerover", { bubbles: true }) as never),
    say: (data, from = parent) => void win.dispatchEvent(new win.MessageEvent("message", { data, source: from as never }) as never),
    ui: (what) => [...win.document.querySelectorAll(`[data-nr-${what}]`)] as unknown as HTMLElement[],
  };
}

const buttons = (bar: HTMLElement) => [...bar.querySelectorAll("button")].map((button) => button.textContent);
const press = (page: Loaded, label: string) => ([...page.ui("bar")[0]!.querySelectorAll("button")].find((button) => button.textContent === label) as unknown as HTMLElement).click();

describe("picking an element", () => {
  test("nothing is outlined until the pointer is over an element, then one outline and one bar, however many are picked", () => {
    const page = load();
    expect(page.ui("outline")).toHaveLength(0);
    expect(page.ui("bar")).toHaveLength(0);
    page.over("#plain");
    page.over("h1");
    page.over("#plain");
    expect(page.ui("outline")).toHaveLength(1);
    expect(page.ui("bar")).toHaveLength(1);
    expect(page.ui("bar")[0]!.textContent).toContain("div");
  });

  test("the page's body and html are not picked, and the script's own bar is never picked itself", () => {
    const page = load();
    page.win.document.body.dispatchEvent(new page.win.Event("pointerover", { bubbles: true }) as never);
    page.win.document.documentElement.dispatchEvent(new page.win.Event("pointerover", { bubbles: true }) as never);
    expect(page.ui("bar")).toHaveLength(0);
    page.over("#plain");
    const bar = page.ui("bar")[0]!;
    bar.dispatchEvent(new page.win.Event("pointerover", { bubbles: true }) as never);
    bar.querySelector("button")!.dispatchEvent(new page.win.Event("pointerover", { bubbles: true }) as never);
    expect(page.ui("bar")[0]).toBe(bar);
    expect(page.ui("outline")).toHaveLength(1);
  });

  test("Ask tells the dashboard the element: a handle, its id or null, its tag and its first words", () => {
    const page = load();
    page.over("h1");
    press(page, "Ask");
    page.over("#plain");
    press(page, "Ask");
    page.over("#pic");
    press(page, "Ask");
    page.over("#long");
    press(page, "Ask");
    const asks = page.told.filter((message) => message.kind === "ask");
    expect(asks.map((ask) => ask.nrArtifact)).toEqual([CHANNEL, CHANNEL, CHANNEL, CHANNEL]);
    expect(asks[0]).toMatchObject({ kind: "ask", id: "t1", tag: "h1", words: "Kopi Senja" });
    expect(asks[1]).toMatchObject({ id: null, tag: "div", words: "no id here with spaces" });
    expect(asks[2]).toMatchObject({ tag: "img", words: "A cup of coffee" });
    expect((asks[3]!.words as string).length).toBe(80);
    expect(new Set(asks.map((ask) => ask.ref)).size).toBe(4);
    // The same element again is the same handle.
    page.over("h1");
    press(page, "Ask");
    expect(page.told.filter((message) => message.kind === "ask").at(-1)!.ref).toBe(asks[0]!.ref);
  });

  test("Edit words is offered where the file's words are the element's, and elsewhere the bar says why", () => {
    const page = load();
    page.over("h1");
    expect(buttons(page.ui("bar")[0]!)).toEqual(["Ask", "Edit words"]);
    for (const [selector, said] of [
      ["#plain", "ask for a change"],
      ["p[data-nr-masked]", "kept secret"],
      ["p[data-nr-scripted]", "A script writes its words"],
    ] as const) {
      page.over(selector);
      expect(buttons(page.ui("bar")[0]!), selector).toEqual(["Ask"]);
      expect(page.ui("bar")[0]!.textContent, selector).toContain(said);
    }
  });

  test("Edit words makes the picked element editable and tells each change, as the edit has always been told", () => {
    const page = load();
    expect(page.el("h1").getAttribute("contenteditable")).toBeNull();
    page.over("h1");
    press(page, "Edit words");
    expect(page.el("h1").getAttribute("contenteditable")).toBe("plaintext-only");
    expect(page.el("#plain").getAttribute("contenteditable")).toBeNull();
    page.el("h1").textContent = "Kopi Baru";
    page.el("h1").dispatchEvent(new page.win.Event("input", { bubbles: true }) as never);
    expect(page.told.find((message) => message.kind === "edit")).toMatchObject({ id: "t1", before: ["Kopi  Senja"], after: ["Kopi Baru"], nrArtifact: CHANNEL });
    // The two elements Edit words is not offered for count in neither list: ready says one editable element and one more.
    expect(page.told.find((message) => message.kind === "ready")).toMatchObject({ count: 2 });
  });

  test("a button of the bar is at least 44px high on a touch screen", () => {
    const page = load(true);
    page.el("h1").click();
    const bar = page.ui("bar")[0]!;
    expect(buttons(bar)).toEqual(["Ask", "Edit words"]);
    for (const button of bar.querySelectorAll("button")) expect(button.getAttribute("style")).toContain("min-height:44px");
    const mouse = load();
    mouse.over("h1");
    expect(mouse.ui("bar")[0]!.querySelector("button")!.getAttribute("style")).toContain("min-height:28px");
  });

  test("a tap picks, and a pointer over does not pick on a touch screen", () => {
    const page = load(true);
    page.over("h1");
    expect(page.ui("bar")).toHaveLength(0);
    page.el("#plain").click();
    expect(page.ui("bar")).toHaveLength(1);
  });
});

describe("pins", () => {
  const asked = (page: Loaded) => {
    for (const selector of ["h1", "#plain", "#pic"]) {
      page.over(selector);
      press(page, "Ask");
    }
    return page.told.filter((message) => message.kind === "ask").map((message) => message.ref as string);
  };
  const numbers = (page: Loaded) => page.ui("pin").map((pin) => pin.textContent);

  test("a numbered pin on each element listed, by the list's order, and the ones not listed removed", () => {
    const page = load();
    const [h1, plain, pic] = asked(page);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [h1, plain, pic] });
    expect(numbers(page)).toEqual(["1", "2", "3"]);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [h1, pic] });
    expect(numbers(page)).toEqual(["1", "2"]);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [pic, h1] });
    expect(numbers(page)).toEqual(["1", "2"]);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [] });
    expect(numbers(page)).toEqual([]);
  });

  test("a handle the script did not give is no pin", () => {
    const page = load();
    const [h1] = asked(page);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: ["r99", "<b>", h1] });
    expect(numbers(page)).toEqual(["3"]);
  });

  test("a message from another source, or with another channel, is ignored", () => {
    const page = load();
    const [h1] = asked(page);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [h1] }, {});
    page.say({ nrArtifact: "z".repeat(24), kind: "pins", refs: [h1] });
    page.say({ kind: "pins", refs: [h1] });
    expect(numbers(page)).toEqual([]);
    page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [h1] });
    expect(numbers(page)).toEqual(["1"]);
  });
});

describe("the page's own controls", () => {
  test("a click on a link, a form's submit and Enter on a control do nothing; the bar's button is the script's and works", () => {
    const page = load();
    const win = page.win;
    const click = new win.MouseEvent("click", { bubbles: true, cancelable: true });
    page.el("#link").dispatchEvent(click as never);
    expect(click.defaultPrevented).toBe(true);
    const submit = new win.Event("submit", { bubbles: true, cancelable: true });
    page.el("#form").dispatchEvent(submit as never);
    expect(submit.defaultPrevented).toBe(true);
    const key = new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    page.el("#send").dispatchEvent(key as never);
    expect(key.defaultPrevented).toBe(true);
    // A press on a page's button picks it and reaches nothing of the page.
    expect(page.ui("bar")).toHaveLength(1);
    const ask = page.ui("bar")[0]!.querySelector("button")!;
    const own = new win.MouseEvent("click", { bubbles: true, cancelable: true });
    ask.dispatchEvent(own as never);
    expect(own.defaultPrevented).toBe(false);
    expect(page.told.some((message) => message.kind === "ask" && message.tag === "a")).toBe(true);
  });
});

describe("a mark of the script's own on the page's element", () => {
  test("is taken off before anything is drawn: the element is the page's, stopped and picked like any other", () => {
    const page = load(false, `${PAGE}<a id="fake" data-nr-ui href="https://example.com/out"><b id="inner">mine</b></a>`);
    expect(page.el("#fake").hasAttribute("data-nr-ui")).toBe(false);
    const click = new page.win.MouseEvent("click", { bubbles: true, cancelable: true });
    page.el("#inner").dispatchEvent(click as never);
    expect(click.defaultPrevented).toBe(true);
    expect(page.ui("bar")).toHaveLength(1);
    expect(page.ui("bar")[0]!.textContent).toContain("b");
  });
});

describe("what Sources asks to see", () => {
  const FIGURES = `${PAGE}<p id="a" data-source="total">97</p><p id="b" data-source="total">97 again</p><p id="c" data-source="count">3</p>`;
  const lit = (page: Loaded) => [...page.win.document.querySelectorAll("[data-nr-lit]")].map((one) => one.id);
  const into = (page: Loaded) => (page.win as unknown as { into: { id: string }[] }).into.map((one) => one.id);

  test("every element of a calculation is outlined and the first brought into view; another replaces it, and none clears it", () => {
    const page = load(false, FIGURES);
    page.say({ nrArtifact: CHANNEL, kind: "outline", source: "total" });
    expect(lit(page)).toEqual(["a", "b"]);
    expect(into(page)).toEqual(["a"]);
    page.say({ nrArtifact: CHANNEL, kind: "outline", source: "count" });
    expect(lit(page)).toEqual(["c"]);
    page.say({ nrArtifact: CHANNEL, kind: "outline", source: "nothing-of-that-name" });
    expect(lit(page)).toEqual([]);
    page.say({ nrArtifact: CHANNEL, kind: "outline", source: "total" });
    page.say({ nrArtifact: CHANNEL, kind: "outline", source: null });
    expect(lit(page)).toEqual([]);
    expect(into(page)).toEqual(["a", "c", "a"]);
  });

  test("asked by another window, or with another channel, nothing is outlined", () => {
    const page = load(false, FIGURES);
    page.say({ nrArtifact: CHANNEL, kind: "outline", source: "total" }, {});
    page.say({ nrArtifact: "z".repeat(24), kind: "outline", source: "total" });
    page.say({ kind: "outline", source: "total" });
    expect(lit(page)).toEqual([]);
  });
});

describe("a page made from what Preview drew", () => {
  test("is scrolled to where it was left, by two plain numbers and nothing else", () => {
    const at = (value: string) => {
      const page = load(false, PAGE, { "data-nr-scroll": value });
      return [page.win.scrollX, page.win.scrollY];
    };
    expect(at("12,240")).toEqual([12, 240]);
    for (const bad of ["", "240", "1,2,3", "-1,5", "1e3,5", "a,b", "12345678,1"]) expect(at(bad), bad).toEqual([0, 0]);
  });

  test("a canvas's picture is taken from its mark, which is removed; a mark that is not a PNG in the attribute loads nothing", () => {
    const loaded: string[] = [];
    const page = (mark: string) => {
      const win = new Window();
      Object.defineProperty(win, "parent", { value: { postMessage: () => {} } });
      for (const name of ["body", "head"]) Object.defineProperty(win.Document.prototype, name, { get(this: Document) { return this.querySelector(name); } });
      win.Element.prototype.scrollIntoView = () => {};
      (win as unknown as { Image: unknown }).Image = class {
        set src(value: string) {
          loaded.push(value);
        }
      };
      win.document.body.innerHTML = `<canvas id="c" width="4" height="4" data-nr-drawn="${mark}"></canvas>`;
      win.eval(editScript(CHANNEL));
      return win.document.querySelector("#c")!;
    };
    const png = "data:image/png;base64,iVBORw0KGgo=";
    expect(page(png).hasAttribute("data-nr-drawn")).toBe(false);
    expect(loaded).toEqual([png]);
    for (const bad of ["https://example.com/x.png", "data:image/svg+xml;base64,PHN2Zz4=", "data:text/html,x", "javascript:alert(1)", " data:image/png;base64,AAAA"]) expect(page(bad).hasAttribute("data-nr-drawn"), bad).toBe(false);
    expect(loaded).toEqual([png]);
  });
});
