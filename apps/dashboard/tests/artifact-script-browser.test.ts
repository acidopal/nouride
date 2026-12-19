/**
 * The engine's edit script (`artifact-script.ts`) in a real browser, in a frame under a parent that records what the
 * frame says, as the dashboard receives it: one outline and one bar however many elements are hovered, a click holding
 * them while the pointer crosses other elements on its way to the bar, Ask's message and no Ask where the dashboard says so,
 * Edit words only where the file's words are the element's, pins numbered by the parent's list, a message from another
 * window or channel ignored, a page's own link and form that go nowhere, and a page whose own styles cover the window
 * and restyle every button, under what the script draws; and the frame drawn at half its size by the dashboard's zoom
 * (`use-frame-zoom.ts`), where the element under the pointer is the one picked and the bar keeps its size on the
 * screen. Runs only where a browser is given
 * (`NOURIDE_TEST_BROWSER_DIR`: a folder with `node_modules/playwright`, and `NOURIDE_TEST_CHROMIUM`: its executable),
 * as the skills' own page checks do; the script's text and the dashboard's side run everywhere.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { editScript } from "../../engine/src/modules/web/control/artifact-script.ts";
import { frameZoomStyle } from "@/commons/components/artifacts/use-frame-zoom";

const BROWSER = process.env.NOURIDE_TEST_BROWSER_DIR;
const CHROMIUM = process.env.NOURIDE_TEST_CHROMIUM;
const CHANNEL = "abc123".repeat(4);

// Room between the elements: the bar stands under the one picked, over whatever is there.
const PAGE = [
  '<style>main>*{display:block;margin:0 0 64px}</style>',
  '<main data-mid="m1"><h1 data-mid="t1">Kopi  Senja</h1>',
  '<p data-mid="p1" data-nr-masked>secret words</p>',
  '<p data-mid="p2" data-nr-scripted>from a script</p>',
  '<div id="plain">no id here   with   spaces</div>',
  '<a id="link" href="https://example.invalid/away">go</a>',
  '<form id="form" action="https://example.invalid/post"><button id="send" type="submit">Send</button></form></main>',
].join("");

/**
 * What the script draws is in a closed shadow root, where neither Playwright nor a script of the frame can look. For
 * the tests the root is attached open, with how the script asked for it kept (`__layerMode`): styles and the top
 * layer are the same for both, and that it is closed is asserted on what the script asked.
 */
const OPENED = '(function(){var attach=Element.prototype.attachShadow;Element.prototype.attachShadow=function(how){window.__layerMode=how.mode;return attach.call(this,{mode:"open"})}})()';
/** The root, from a script run in the frame. */
declare function layer(): ShadowRoot;
const LAYER = 'function layer(){return document.querySelector("[data-nr-layer]").shadowRoot}';

/** What the test uses of Playwright, which is not a dependency of this repository: it is lent by the folder named above. */
interface Locator {
  hover: () => Promise<void>;
  click: () => Promise<void>;
  tap: () => Promise<void>;
  dispatchEvent: (type: string) => Promise<void>;
  fill: (text: string) => Promise<void>;
  count: () => Promise<number>;
  allTextContents: () => Promise<string[]>;
  evaluateAll: <T>(run: (list: Element[]) => T) => Promise<T>;
  getAttribute: (name: string) => Promise<string | null>;
}
interface Frame {
  locator: (selector: string) => Locator;
  getByRole: (role: string, options: { name: string }) => Locator;
  url: () => string;
  evaluate: <A, R>(run: (arg: A) => R, arg?: A) => Promise<R>;
  waitForFunction: (run: () => boolean) => Promise<unknown>;
}
interface Tab {
  setContent: (html: string) => Promise<void>;
  evaluate: <A, R>(run: (arg: A) => R, arg?: A) => Promise<R>;
  waitForFunction: (run: () => boolean) => Promise<unknown>;
  waitForTimeout: (ms: number) => Promise<void>;
  screenshot: (options: { clip: { x: number; y: number; width: number; height: number } }) => Promise<Buffer>;
  keyboard: { press: (key: string) => Promise<void> };
  mouse: { move: (x: number, y: number) => Promise<void>; click: (x: number, y: number) => Promise<void> };
  $: (selector: string) => Promise<{ contentFrame: () => Promise<Frame | null> } | null>;
}
interface Browser {
  newContext: (options: Record<string, unknown>) => Promise<{ newPage: () => Promise<Tab>; close: () => Promise<void> }>;
  close: () => Promise<void>;
}

interface Page {
  frame: Frame;
  tab: Tab;
  told: () => Promise<Record<string, unknown>[]>;
  say: (data: unknown) => Promise<void>;
  count: (what: "outline" | "bar" | "pin") => Promise<number>;
}

describe.skipIf(!BROWSER || !CHROMIUM)("in a real browser (NOURIDE_TEST_BROWSER_DIR, NOURIDE_TEST_CHROMIUM)", () => {
  let browser: Browser;

  beforeAll(async () => {
    const { chromium } = (await import(join(BROWSER!, "node_modules", "playwright", "index.mjs"))) as { chromium: { launch: (options: Record<string, unknown>) => Promise<Browser> } };
    browser = await chromium.launch({ executablePath: CHROMIUM!, args: ["--no-sandbox"] });
  });
  afterAll(async () => void (await browser?.close()));

  /** The page in a frame (its own script as the engine serves it first in the document), under a parent that records messages. */
  async function open(touch = false, body = PAGE, root = "", head = "", level = 100): Promise<Page> {
    const context = await browser.newContext({ hasTouch: touch, isMobile: touch, viewport: { width: 800, height: 600 } });
    const page = await context.newPage();
    // The frame in its box as the dashboard draws it at a zoom level: laid out at the box divided by the level.
    const zoom = frameZoomStyle(level);
    const drawnAt = `width:${zoom.width};height:${zoom.height};${zoom.transform ? `transform:${zoom.transform};transform-origin:${zoom.transformOrigin};` : ""}`;
    await page.setContent(`<div id="box" style="width:760px;height:560px;overflow:hidden"><iframe id="f" style="display:block;border:0;${drawnAt}"></iframe></div><iframe id="other" srcdoc=""></iframe>`);
    await page.evaluate(() => {
      (window as unknown as { told: unknown[] }).told = [];
      window.addEventListener("message", (event) => (window as unknown as { told: unknown[] }).told.push(event.data));
    });
    const html = `<!doctype html><html ${root}><script>${OPENED};${LAYER}</script><script>${editScript(CHANNEL)}</script>${head}<body>${body}</body></html>`;
    await page.evaluate((srcdoc) => ((document.getElementById("f") as HTMLIFrameElement).srcdoc = srcdoc), html);
    await page.waitForFunction(() => (window as unknown as { told: { kind: string }[] }).told.some((message) => message.kind === "ready"));
    const frame = (await (await page.$("#f"))!.contentFrame())!;
    return {
      frame,
      tab: page,
      told: () => page.evaluate(() => (window as unknown as { told: Record<string, unknown>[] }).told),
      say: (data) => page.evaluate((message) => void (document.getElementById("f") as HTMLIFrameElement).contentWindow!.postMessage(message, "*"), data),
      count: (what) => frame.locator(`[data-nr-${what}]`).count(),
    };
  }

  /** The asks the parent has heard, once `n` have come: a message crosses the frame a moment after the press. */
  async function asks(page: Page, n = 1) {
    for (let waited = 0; waited < 2_000; waited += 25) {
      const heard = (await page.told()).filter((message) => message.kind === "ask");
      if (heard.length >= n) return heard;
      await page.tab.waitForTimeout(25);
    }
    return (await page.told()).filter((message) => message.kind === "ask");
  }

  test("one outline and one bar however many elements are hovered, and none before", async () => {
    const page = await open();
    expect([await page.count("outline"), await page.count("bar")]).toEqual([0, 0]);
    await page.frame.locator("#plain").hover();
    await page.frame.locator("h1").hover();
    await page.frame.locator("#plain").hover();
    expect([await page.count("outline"), await page.count("bar")]).toEqual([1, 1]);
  });

  test("a click holds the bar: the pointer crosses other elements to reach it, and the close button lets go", async () => {
    const page = await open();
    const tag = () => page.frame.locator("[data-nr-bar] > div > div").evaluateAll((list) => list[0]?.textContent ?? null);
    const width = () => page.frame.locator("[data-nr-outline]").evaluateAll((list) => getComputedStyle(list[0]!).borderTopWidth);
    await page.frame.locator("h1").hover();
    expect(await page.frame.locator("[data-nr-close]").count()).toBe(0);
    expect(await width()).toBe("2px");
    await page.frame.locator("h1").click();
    expect(await width()).toBe("3px");
    expect(await page.frame.locator("[data-nr-bar] button").allTextContents()).toEqual(["Ask", "Edit words", "×"]);
    // Over two other elements, as a pointer on its way does, and the bar is still the heading's.
    await page.frame.locator("#plain").hover();
    await page.frame.locator("p[data-nr-scripted]").hover();
    expect(await tag()).toBe("h1");
    // The close button is at the right end of the bar's row, and pressing it puts both away.
    const ends = await page.frame.locator("[data-nr-bar] button").evaluateAll((list) => list.map((one) => one.getBoundingClientRect().right));
    expect(ends[2]).toBeGreaterThan(ends[1]!);
    await page.frame.locator("[data-nr-close]").click();
    // The browser says at once that the pointer is over what stood under the button: nothing is picked where it rests.
    expect([await page.count("outline"), await page.count("bar")]).toEqual([0, 0]);
    // Ask on a held element puts both away the same way, wherever in the button the press fell.
    await page.frame.locator("h1").click();
    await page.frame.getByRole("button", { name: "Ask" }).click();
    expect([await page.count("outline"), await page.count("bar")]).toEqual([0, 0]);
    await page.frame.locator("#plain").hover();
    expect(await tag()).toBe("div");
    expect(await page.frame.locator("[data-nr-close]").count()).toBe(0);
    // Escape lets go too, with the frame holding the keys after a click in it.
    await page.frame.locator("#plain").click();
    expect(await page.frame.locator("[data-nr-close]").count()).toBe(1);
    await page.tab.keyboard.press("Escape");
    expect([await page.count("outline"), await page.count("bar")]).toEqual([0, 0]);
  });

  test("Ask tells the dashboard the element; Edit words is offered only for words the file holds", async () => {
    const page = await open();
    await page.frame.locator("h1").hover();
    expect(await page.frame.locator("[data-nr-bar] button").allTextContents()).toEqual(["Ask", "Edit words"]);
    await page.frame.getByRole("button", { name: "Ask" }).click();
    expect((await asks(page, 1))[0]).toMatchObject({ kind: "ask", nrArtifact: CHANNEL, id: "t1", tag: "h1", words: "Kopi Senja" });
    for (const selector of ["#plain", "p[data-nr-masked]", "p[data-nr-scripted]"]) {
      await page.frame.locator(selector).hover();
      expect(await page.frame.locator("[data-nr-bar] button").allTextContents(), selector).toEqual(["Ask"]);
    }
    await page.frame.locator("#plain").hover();
    await page.frame.getByRole("button", { name: "Ask" }).click();
    expect((await asks(page, 2))[1]).toMatchObject({ id: null, tag: "div", words: "no id here with spaces" });
  });

  test("told the page has no conversation, the bar draws no Ask, the one already drawn included", async () => {
    const page = await open();
    await page.frame.locator("h1").click();
    await page.say({ nrArtifact: CHANNEL, kind: "no-ask" });
    await page.frame.waitForFunction(() => !document.querySelector("[data-nr-layer]")!.shadowRoot!.querySelector("[data-nr-bar] button:first-of-type")?.textContent?.startsWith("Ask"));
    expect(await page.frame.locator("[data-nr-bar] button").allTextContents()).toEqual(["Edit words", "\u00d7"]);
    await page.frame.locator("#plain").hover();
    await page.frame.locator("#plain").click();
    expect(await page.frame.locator("[data-nr-bar] button").allTextContents()).toEqual(["\u00d7"]);
  });

  test("Edit words makes the element editable and tells its change", async () => {
    const page = await open();
    await page.frame.locator("h1").hover();
    await page.frame.getByRole("button", { name: "Edit words" }).click();
    await page.frame.locator("h1").fill("Kopi Baru");
    await page.frame.locator("#plain").hover();
    expect((await page.told()).find((message) => message.kind === "edit")).toMatchObject({ id: "t1", after: ["Kopi Baru"] });
  });

  test("pins by the parent's list, renumbered; another window's or channel's message ignored", async () => {
    const page = await open();
    for (const selector of ["h1", "#plain"]) {
      await page.frame.locator(selector).hover();
      await page.frame.getByRole("button", { name: "Ask" }).click();
    }
    const [first, second] = (await asks(page, 2)).map((message) => message.ref);
    await page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [first, second] });
    expect(await page.frame.locator("[data-nr-pin]").allTextContents()).toEqual(["1", "2"]);
    await page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [second] });
    expect(await page.frame.locator("[data-nr-pin]").allTextContents()).toEqual(["1"]);
    await page.say({ nrArtifact: "z".repeat(24), kind: "pins", refs: [] });
    expect(await page.count("pin")).toBe(1);
    // From a window that is not the frame's parent: the sibling frame says it.
    await page.tab.evaluate(() => {
      const target = (document.getElementById("f") as HTMLIFrameElement).contentWindow!;
      const other = (document.getElementById("other") as HTMLIFrameElement).contentWindow as unknown as { eval: (code: string) => void };
      (other as unknown as { __t: Window }).__t = target;
      other.eval(`__t.postMessage({ nrArtifact: "${"abc123".repeat(4)}", kind: "pins", refs: [] }, "*")`);
    });
    await page.tab.waitForTimeout(100);
    expect(await page.count("pin")).toBe(1);
  });

  test("the page's own link and form go nowhere, and the bar's button is the script's", async () => {
    const page = await open();
    const before = page.frame.url();
    // Pressed as the page's own script would press them: the bar, drawn under the element picked, may cover a real pointer's way.
    await page.frame.locator("#link").dispatchEvent("click");
    await page.frame.locator("#send").dispatchEvent("click");
    await page.tab.waitForTimeout(150);
    expect(page.frame.url()).toBe(before);
    expect(await page.frame.locator("#plain").count()).toBe(1);
    expect((await page.told()).some((message) => message.kind === "ask")).toBe(false);
    await page.frame.getByRole("button", { name: "Ask" }).click();
    expect((await asks(page, 1))[0]).toMatchObject({ tag: "button" });
  });

  /**
   * The colour of one pixel of the tab as it is drawn, by its place in the frame: a screenshot one pixel large, whose
   * one row is that pixel whatever filter the picture was written with.
   */
  async function drawn(page: Page, x: number, y: number): Promise<string> {
    const frame = await page.tab.evaluate(() => {
      const box = document.getElementById("f")!.getBoundingClientRect();
      return { left: box.left, top: box.top };
    });
    const png = await page.tab.screenshot({ clip: { x: Math.round(frame.left + x), y: Math.round(frame.top + y), width: 1, height: 1 } });
    const data: Buffer[] = [];
    for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12) {
      if (png.toString("latin1", at + 4, at + 8) === "IDAT") data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
    }
    return `rgb(${[...inflateSync(Buffer.concat(data)).subarray(1, 4)].join(", ")})`;
  }

  test("a page with a fixed header over everything and a rule on every button and div: what the script draws is over the header, and as it is", async () => {
    const styles = [
      "#top{position:fixed;top:0;left:0;right:0;height:160px;z-index:2147483647;background:rgb(10, 120, 10)}",
      "button{background:rgb(255, 0, 0)!important;color:rgb(0, 255, 0)!important;font-size:40px!important;min-height:90px!important;border-radius:0!important}",
      "div{background:rgb(255, 255, 0)!important;padding:30px!important;border:5px solid #000!important;position:static!important}",
      "[popover],[data-nr-ui]{opacity:.2!important;transform:translate(300px,300px)!important}",
      "::backdrop{background:rgb(0, 0, 0)!important}",
      // An important rule in a layer of the page's outranks every important rule of a sheet that is in none.
      "@layer page{html [data-nr-layer][data-nr-ui]::backdrop{display:block!important;background:rgb(200, 0, 0)!important}}",
    ].join("");
    // The page's sheet in its head, where a page has it: a layer of the script's declared after it would lose to it.
    const page = await open(false, `<header id="top"><h1 id="brand" data-mid="b1" style="margin:24px;font:20px/30px sans-serif;color:#fff">Kopi Senja</h1></header><p style="margin-top:220px">below</p>`, "", `<style>${styles}</style>`);
    await page.frame.locator("#brand").click();
    const seen = await page.frame.evaluate(() => {
      const host = document.querySelector("[data-nr-layer]")!;
      const [bar, outline] = [layer().querySelector("[data-nr-bar]")!, layer().querySelector("[data-nr-outline]")!];
      const [ask, row] = [bar.querySelector("button")!, bar.firstElementChild!];
      const [button, rowStyle, hostStyle] = [getComputedStyle(ask), getComputedStyle(row), getComputedStyle(host)];
      const box = (one: Element) => one.getBoundingClientRect().toJSON() as { left: number; top: number; right: number; bottom: number; width: number; height: number };
      const at = box(ask);
      return {
        mode: (window as unknown as { __layerMode: string }).__layerMode,
        inPage: document.querySelectorAll("[data-nr-bar],[data-nr-outline],[data-nr-pin]").length,
        open: host.matches(":popover-open"),
        host: { opacity: hostStyle.opacity, transform: hostStyle.transform, display: hostStyle.display, events: hostStyle.pointerEvents },
        button: { background: button.backgroundColor, color: button.color, size: button.fontSize, least: button.minHeight, radius: button.borderRadius },
        row: { background: rowStyle.backgroundColor, padding: rowStyle.padding, border: rowStyle.borderTopWidth, display: rowStyle.display },
        position: getComputedStyle(bar).position,
        ask: at,
        outline: box(outline),
        brand: box(document.getElementById("brand")!),
        // What a pointer at the middle of Ask meets: the layer, which is all a document is told of its root.
        under: document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2) === host,
      };
    });
    expect(seen.mode).toBe("closed");
    expect(seen.inPage).toBe(0);
    expect(seen.open).toBe(true);
    // The page's rule on what is a popover and on the script's mark changes nothing of the layer.
    expect(seen.host).toEqual({ opacity: "1", transform: "none", display: "block", events: "none" });
    // The bar as the script draws it: none of the page's rules on a button or a div reached it.
    expect(seen.button).toEqual({ background: "rgb(91, 72, 208)", color: "rgb(255, 255, 255)", size: "12px", least: "28px", radius: "8px" });
    expect(seen.row).toEqual({ background: "rgb(38, 35, 58)", padding: "6px 8px", border: "0px", display: "flex" });
    expect(seen.position).toBe("fixed");
    // Where it stands: the outline on the heading, the bar right under it, both inside the header's 160px.
    expect(Math.round(seen.outline.top)).toBe(Math.round(seen.brand.top));
    expect(seen.ask.top).toBeGreaterThanOrEqual(seen.brand.bottom);
    expect(seen.ask.bottom).toBeLessThan(160);
    expect(seen.under).toBe(true);
    // As it is drawn: the outline's own colour on its left edge and the button's on its face, over the header's green,
    // and no backdrop over the page beside them.
    expect(await drawn(page, seen.outline.left + 1, seen.outline.top + seen.outline.height / 2)).toBe("rgb(91, 72, 208)");
    expect(await drawn(page, seen.ask.left + 4, seen.ask.top + seen.ask.height / 2)).toBe("rgb(91, 72, 208)");
    expect(await drawn(page, 700, 150)).toBe("rgb(10, 120, 10)");
    expect(await drawn(page, 700, 400)).toBe("rgb(255, 255, 255)");
    // A pin too, once the element was asked about; and the press reached the button.
    await page.frame.getByRole("button", { name: "Ask" }).click();
    const [asked] = await asks(page, 1);
    expect(asked).toMatchObject({ id: "b1", tag: "h1" });
    await page.say({ nrArtifact: CHANNEL, kind: "pins", refs: [asked!.ref] });
    await page.frame.waitForFunction(() => layer().querySelectorAll("[data-nr-pin]").length === 1);
    const pin = await page.frame.evaluate(() => layer().querySelector("[data-nr-pin]")!.getBoundingClientRect().toJSON() as { left: number; top: number });
    expect(pin.top).toBeLessThan(160);
    expect(await drawn(page, pin.left + 3, pin.top + 11)).toBe("rgb(91, 72, 208)");
  });

  test("a page that zooms its body to a twentieth and its content back, written right to left: the bar is its own size, where it belongs, in its own order", async () => {
    const heading = '<h1 id="brand" data-mid="b1" style="margin:100px 0 0 100px;font:20px/30px sans-serif;width:300px">Kopi Senja</h1><p>below</p>';
    const read = (page: Page) =>
      page.frame.evaluate(() => {
        const box = (one: Element) => {
          const at = one.getBoundingClientRect();
          return [at.left, at.top, at.width, at.height].map(Math.round);
        };
        const bar = layer().querySelector("[data-nr-bar]")!;
        return { bar: box(bar), outline: box(layer().querySelector("[data-nr-outline]")!), brand: box(document.getElementById("brand")!), order: [...bar.querySelectorAll("button")].map((one) => [one.textContent, Math.round(one.getBoundingClientRect().left)]) };
      });
    const held = async (styles: string, root = "") => {
      const page = await open(false, `<style id="page">${styles}</style>${heading}`, root);
      await page.frame.locator("#brand").click();
      return page;
    };
    const measured = async (styles: string, root = "") => read(await held(styles, root));
    const plain = await measured("");
    // The page looks as ever: its content is zoomed back. What stands in the body beside it is a twentieth.
    const zoomed = await measured("body{zoom:.05;margin:160px}body>:not([data-nr-layer]){zoom:20}");
    expect(zoomed.brand).toEqual(plain.brand);
    expect(zoomed.outline).toEqual(zoomed.brand);
    expect(zoomed.bar).toEqual(plain.bar);
    expect(plain.bar[2]).toBeGreaterThan(150);
    // A zoom that changes while the bar is held, as a rule on `:hover` changes it by no script: measured again each
    // time the bar is placed.
    const page = await held("body{zoom:.05;margin:160px}body>:not([data-nr-layer]){zoom:20}");
    await page.frame.evaluate(() => {
      document.getElementById("page")!.textContent = "body{zoom:.25;margin:32px}body>:not([data-nr-layer]){zoom:4}";
      window.dispatchEvent(new Event("scroll"));
    });
    expect((await read(page)).bar).toEqual(plain.bar);
    // And one an animation of the page's brings with no event at all, after the bar is placed: measured at every
    // frame while the bar is drawn. Before, the bar stayed a dot until the next scroll.
    const moving = await held("@keyframes z{to{zoom:.05;margin:160px}}@keyframes back{to{zoom:20}}body{animation:z .1s .2s forwards}body>:not([data-nr-layer]){animation:back .1s .2s forwards}");
    await moving.frame.waitForFunction(() => document.getAnimations().length > 1 && document.getAnimations().every((one) => one.playState === "finished"));
    await moving.frame.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const moved = await read(moving);
    expect(moved.brand).toEqual(plain.brand);
    expect(moved.bar).toEqual(plain.bar);
    expect(moved.outline).toEqual(moved.brand);
    // Ask before Edit words, left to right, in a page whose own words run the other way.
    const rtl = await measured("", 'dir="rtl" style="direction:rtl"');
    expect(rtl.order.map(([name]) => name)).toEqual(["Ask", "Edit words", "\u00d7"]);
    expect(rtl.order.map(([, left]) => left)).toEqual([...rtl.order.map(([, left]) => left as number)].sort((a, b) => a - b));
  });

  test("drawn at half its size by the dashboard's zoom: the element under the pointer is picked and asked about, the outline lies on it, the bar and a pin keep their size on the screen", async () => {
    type Box = { left: number; top: number; width: number; height: number };
    const inFrame = (page: Page, what: "plain" | "outline" | "bar" | "ask" | "pin") =>
      page.frame.evaluate((which: string) => {
        const one = which === "plain" ? document.getElementById("plain")! : which === "ask" ? layer().querySelector("[data-nr-bar] button")! : layer().querySelector(`[data-nr-${which}]`)!;
        const at = one.getBoundingClientRect();
        return { left: at.left, top: at.top, width: at.width, height: at.height };
      }, what) as Promise<Box>;
    const whole = await open();
    await whole.frame.locator("#plain").click();
    const usualBar = await inFrame(whole, "bar");
    // A pin is of an element asked about: Ask gives it its handle.
    await whole.frame.getByRole("button", { name: "Ask" }).click();
    await whole.say({ nrArtifact: CHANNEL, kind: "pins", refs: ["r0"] });
    await whole.frame.waitForFunction(() => layer().querySelector("[data-nr-pin]") !== null);
    const usual = { bar: usualBar, pin: await inFrame(whole, "pin") };

    const page = await open(false, PAGE, "", "", 50);
    await page.say({ nrArtifact: CHANNEL, kind: "drawn", scale: 0.5 });
    // Laid out twice as wide as its box, and drawn in it at half.
    expect(await page.frame.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([1520, 1120]);
    const box = await page.tab.evaluate(() => document.getElementById("box")!.getBoundingClientRect().toJSON() as Box);
    /** A place of the frame's own, as the window's: where a person's pointer is. */
    const onScreen = (at: Box) => [box.left + (at.left + at.width / 2) / 2, box.top + (at.top + at.height / 2) / 2] as const;
    const plain = await inFrame(page, "plain");
    await page.tab.mouse.move(...onScreen(plain));
    await page.frame.waitForFunction(() => layer().querySelector("[data-nr-outline]") !== null);
    expect(await page.frame.locator("[data-nr-bar] > div > div").evaluateAll((list) => list[0]?.textContent ?? null)).toBe("div");
    const outline = await inFrame(page, "outline");
    for (const side of ["left", "top", "width", "height"] as const) expect(outline[side]).toBeCloseTo(plain[side], 0);
    // Held by a press at the same place, then asked about by a press on the bar's own button where it is drawn.
    await page.tab.mouse.click(...onScreen(plain));
    expect(await page.frame.locator("[data-nr-close]").count()).toBe(1);
    const bar = await inFrame(page, "bar");
    // The bar is twice its size in the frame's pixels, which is its usual size on the screen; so is a pin.
    expect(bar.height / 2).toBeCloseTo(usual.bar.height, 0);
    // It stands where it does at the usual size: under its element, from its left edge.
    expect([bar.left, bar.top].map(Math.round)).toEqual([plain.left, plain.top + plain.height].map(Math.round));
    expect(Math.abs(bar.width / 2 - usual.bar.width)).toBeLessThan(3);
    await page.tab.mouse.click(...onScreen(await inFrame(page, "ask")));
    expect(await asks(page)).toEqual([{ nrArtifact: CHANNEL, kind: "ask", ref: "r0", id: null, tag: "div", words: "no id here with spaces", label: "", within: "Kopi Senja", withinId: "m1" }]);
    await page.say({ nrArtifact: CHANNEL, kind: "pins", refs: ["r0"] });
    await page.frame.waitForFunction(() => layer().querySelector("[data-nr-pin]") !== null);
    const pin = await inFrame(page, "pin");
    expect([pin.width / 2, pin.height / 2]).toEqual([usual.pin.width, usual.pin.height]);
    // The pin sits on its element's corner, as it does at the usual size.
    expect(pin.left + pin.width / 2).toBeCloseTo(plain.left + plain.width, 0);
    // Back at the usual size, what is drawn is too.
    await page.frame.locator("#plain").click();
    await page.say({ nrArtifact: CHANNEL, kind: "drawn", scale: 1 });
    await page.frame.waitForFunction(() => layer().querySelector("[data-nr-bar]")!.getBoundingClientRect().height < 80);
    expect((await inFrame(page, "bar")).height).toBeCloseTo(usual.bar.height * 1, 0);
  });

  test("drawn at half its size, the field for an SVG's words lies over those words", async () => {
    const page = await open(false, '<svg width="600" height="300" style="display:block;margin:120px 0 0 200px"><text id="label" data-mid="s1" x="40" y="80" font-size="40">Omzet</text></svg>', "", "", 50);
    await page.say({ nrArtifact: CHANNEL, kind: "drawn", scale: 0.5 });
    await page.frame.locator("#label").click();
    await page.frame.getByRole("button", { name: "Edit words" }).click();
    const at = await page.frame.evaluate(() => {
      const field = layer().querySelector("input")!.getBoundingClientRect();
      const words = document.getElementById("label")!.getBoundingClientRect();
      return { field: [field.left, field.top].map(Math.round), words: [words.left, words.top].map(Math.round) };
    });
    expect(at.field).toEqual(at.words);
  });

  test("on a touch screen a tap picks and the bar's buttons are at least 44px high", async () => {
    const page = await open(true);
    await page.frame.locator("h1").tap();
    const heights = await page.frame.locator("[data-nr-bar] button").evaluateAll((list) => list.map((one) => one.getBoundingClientRect().height));
    expect(heights).toHaveLength(3);
    for (const height of heights) expect(height).toBeGreaterThanOrEqual(44);
    // A tap holds, so the bar ends in its close button: 44px wide too, and a tap on it puts the bar away.
    expect(await page.frame.locator("[data-nr-close]").evaluateAll((list) => list[0]!.getBoundingClientRect().width)).toBeGreaterThanOrEqual(44);
    await page.frame.locator("[data-nr-close]").tap();
    expect(await page.count("bar")).toBe(0);
  });

  test("told how much of the frame's foot the chat covers, the bar is laid over its element and not under the chat", async () => {
    const page = await open(true, '<div style="height:330px">tall</div><p id="foot" data-mid="f1">Near the foot</p>');
    await page.frame.locator("#foot").tap();
    const laid = () =>
      page.frame.evaluate(() => {
        const bar = layer().querySelector("[data-nr-bar]")!.getBoundingClientRect();
        const element = document.getElementById("foot")!.getBoundingClientRect();
        return { top: bar.top, bottom: bar.bottom, under: bar.top >= element.bottom, over: bar.bottom <= element.top, frame: window.innerHeight };
      });
    const free = await laid();
    expect(free.under).toBe(true);
    // The chat over the frame's last 150px: the bar as it stood would reach into it.
    expect(free.bottom).toBeGreaterThan(free.frame - 150);
    await page.say({ nrArtifact: CHANNEL, kind: "covered", bottom: 150 });
    await page.frame.waitForFunction(() => layer().querySelector("[data-nr-bar]")!.getBoundingClientRect().bottom <= window.innerHeight - 150);
    const covered = await laid();
    expect(covered.over).toBe(true);
    expect(covered.top).toBeGreaterThanOrEqual(0);
    await page.say({ nrArtifact: CHANNEL, kind: "covered", bottom: 0 });
    await page.frame.waitForFunction(() => layer().querySelector("[data-nr-bar]")!.getBoundingClientRect().top >= document.getElementById("foot")!.getBoundingClientRect().bottom);
    expect((await laid()).top).toBe(free.top);
  });
});

describe.skipIf(!BROWSER || !CHROMIUM)("a page made from what Preview drew, in a real browser", () => {
  let browser: Browser;
  beforeAll(async () => {
    const { chromium } = (await import(join(BROWSER!, "node_modules", "playwright", "index.mjs"))) as { chromium: { launch: (options: Record<string, unknown>) => Promise<Browser> } };
    browser = await chromium.launch({ executablePath: CHROMIUM!, args: ["--no-sandbox"] });
  });
  afterAll(async () => void (await browser?.close()));

  test("a canvas has its picture back, the window its scroll, Sources' figure its outline, and the page's own mark is no way past the script", async () => {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
    const tab = await context.newPage();
    await tab.setContent('<iframe id="f" style="width:760px;height:400px;border:0"></iframe>');
    // A red square, as Preview's script hands a canvas over: a PNG in an attribute.
    const png = await tab.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 8;
      const pen = canvas.getContext("2d")!;
      pen.fillStyle = "#ff0000";
      pen.fillRect(0, 0, 8, 8);
      return canvas.toDataURL("image/png");
    });
    const body = [
      `<canvas id="c" width="8" height="8" data-nr-drawn="${png}"></canvas>`,
      '<a id="fake" data-nr-ui href="https://example.com/out">out</a>',
      '<div style="height:1500px">tall</div>',
      // A figure as a page writes one: a small label 3px over it.
      '<div id="label" style="font:12px/1.2 sans-serif;margin:0 0 3px">Total sales</div>',
      '<p id="total" data-source="total" style="font:24px/1.2 sans-serif;margin:0">97</p>',
    ].join("");
    await tab.evaluate(() => {
      (window as unknown as { told: unknown[] }).told = [];
      window.addEventListener("message", (event) => (window as unknown as { told: unknown[] }).told.push(event.data));
    });
    const html = `<!doctype html><html data-nr-scroll="0,300"><script>${editScript(CHANNEL)}</script><body>${body}</body></html>`;
    await tab.evaluate((srcdoc) => ((document.getElementById("f") as HTMLIFrameElement).srcdoc = srcdoc), html);
    await tab.waitForFunction(() => (window as unknown as { told: { kind: string }[] }).told.some((message) => message.kind === "ready"));
    const frame = (await (await tab.$("#f"))!.contentFrame())!;

    await frame.waitForFunction(() => (document.getElementById("c") as HTMLCanvasElement).getContext("2d")!.getImageData(4, 4, 1, 1).data[0] === 255);
    expect(await frame.evaluate(() => [...(document.getElementById("c") as HTMLCanvasElement).getContext("2d")!.getImageData(4, 4, 1, 1).data])).toEqual([255, 0, 0, 255]);
    expect(await frame.locator("#c").getAttribute("data-nr-drawn")).toBeNull();
    expect(await frame.evaluate(() => window.scrollY)).toBe(300);

    const before = frame.url();
    await frame.locator("#fake").dispatchEvent("click");
    await tab.waitForTimeout(150);
    expect(frame.url()).toBe(before);
    expect(await frame.locator("#fake").getAttribute("data-nr-ui")).toBeNull();

    await tab.evaluate((channel) => void (document.getElementById("f") as HTMLIFrameElement).contentWindow!.postMessage({ nrArtifact: channel, kind: "outline", source: "total" }, "*"), CHANNEL);
    await frame.waitForFunction(() => document.getElementById("total")!.hasAttribute("data-nr-lit"));
    // The ring is drawn, the figure washed, and the ring ends before the words of the label over the figure begin.
    const ring = await frame.evaluate(() => {
      const figure = document.getElementById("total")!;
      const style = getComputedStyle(figure);
      const words = document.createRange();
      words.selectNodeContents(document.getElementById("label")!);
      return { width: style.outlineWidth, wash: style.boxShadow.includes("inset"), reach: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset), room: figure.getBoundingClientRect().top - words.getBoundingClientRect().bottom };
    });
    expect(ring.width).toBe("2px");
    expect(ring.wash).toBe(true);
    expect(ring.room).toBeGreaterThan(2);
    expect(ring.room).toBeLessThan(4);
    expect(ring.reach).toBeLessThan(ring.room);
    // Brought into view: it was below the fold of a frame 400px high.
    const top = await frame.evaluate(() => document.getElementById("total")!.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(top).toBeLessThan(400);
    await context.close();
  });
});

describe("the script's text", () => {
  test("has the channel written in, takes the browser's functions from the prototypes, and refuses a channel that is not one", () => {
    const script = editScript(CHANNEL);
    expect(script).toStartWith(`(function(){var CH="${CHANNEL}";`);
    expect(script).toContain("Object.getOwnPropertyDescriptor(o,k).get");
    for (const bad of ['x";alert(1)//', "short", "A".repeat(24), ""]) expect(() => editScript(bad)).toThrow("not a channel id");
    // Nothing of the page, or a channel, can end the script early: the only text outside its own is the channel.
    expect(script.replace(CHANNEL, "")).not.toContain("</script");
  });
});
