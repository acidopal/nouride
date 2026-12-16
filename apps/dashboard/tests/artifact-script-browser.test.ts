/**
 * The engine's edit script (`artifact-script.ts`) in a real browser, in a frame under a parent that records what the
 * frame says, as the dashboard receives it: one outline and one bar however many elements are hovered, a click holding
 * them while the pointer crosses other elements on its way to the bar, Ask's message,
 * Edit words only where the file's words are the element's, pins numbered by the parent's list, a message from another
 * window or channel ignored, and a page's own link and form that go nowhere. Runs only where a browser is given
 * (`NOURIDE_TEST_BROWSER_DIR`: a folder with `node_modules/playwright`, and `NOURIDE_TEST_CHROMIUM`: its executable),
 * as the skills' own page checks do; the script's text and the dashboard's side run everywhere.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { editScript } from "../../engine/src/modules/web/control/artifact-script.ts";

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
  evaluate: <R>(run: () => R) => Promise<R>;
  waitForFunction: (run: () => boolean) => Promise<unknown>;
}
interface Tab {
  setContent: (html: string) => Promise<void>;
  evaluate: <A, R>(run: (arg: A) => R, arg?: A) => Promise<R>;
  waitForFunction: (run: () => boolean) => Promise<unknown>;
  waitForTimeout: (ms: number) => Promise<void>;
  keyboard: { press: (key: string) => Promise<void> };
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
  async function open(touch = false, body = PAGE, root = ""): Promise<Page> {
    const context = await browser.newContext({ hasTouch: touch, isMobile: touch, viewport: { width: 800, height: 600 } });
    const page = await context.newPage();
    await page.setContent('<iframe id="f" style="width:760px;height:560px;border:0"></iframe><iframe id="other" srcdoc=""></iframe>');
    await page.evaluate(() => {
      (window as unknown as { told: unknown[] }).told = [];
      window.addEventListener("message", (event) => (window as unknown as { told: unknown[] }).told.push(event.data));
    });
    const html = `<!doctype html><html ${root}><script>${editScript(CHANNEL)}</script><body>${body}</body></html>`;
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
        const bar = document.querySelector("[data-nr-bar]")!.getBoundingClientRect();
        const element = document.getElementById("foot")!.getBoundingClientRect();
        return { top: bar.top, bottom: bar.bottom, under: bar.top >= element.bottom, over: bar.bottom <= element.top, frame: window.innerHeight };
      });
    const free = await laid();
    expect(free.under).toBe(true);
    // The chat over the frame's last 150px: the bar as it stood would reach into it.
    expect(free.bottom).toBeGreaterThan(free.frame - 150);
    await page.say({ nrArtifact: CHANNEL, kind: "covered", bottom: 150 });
    await page.frame.waitForFunction(() => document.querySelector("[data-nr-bar]")!.getBoundingClientRect().bottom <= window.innerHeight - 150);
    const covered = await laid();
    expect(covered.over).toBe(true);
    expect(covered.top).toBeGreaterThanOrEqual(0);
    await page.say({ nrArtifact: CHANNEL, kind: "covered", bottom: 0 });
    await page.frame.waitForFunction(() => document.querySelector("[data-nr-bar]")!.getBoundingClientRect().top >= document.getElementById("foot")!.getBoundingClientRect().bottom);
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
