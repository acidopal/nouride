/**
 * An HTML artifact's zoom (`use-frame-zoom.ts`, the bar's Zoom in `ArtifactBar.tsx`): a page of a fixed width, a deck
 * or a mockup, was cut at the edge of the panel beside a chat and could not be made smaller. Held here: the control is
 * an HTML page's and no other kind's; out lays the frame out wider and draws it smaller, in the other way, between a
 * quarter and twice the size, and the level pressed is 100% again, all on the one frame, never loaded again; at
 * Phone's width it is the phone that is drawn smaller; the level is kept for the page by this browser and read again,
 * and only for the pages it was last set on; and a phone's bar has it as a line of More that stays open.
 *
 * happy-dom lays nothing out: what is held is what the frame and its box are given. That a page is seen whole, and
 * that a pick in Edit lands on the element under the pointer, is a real browser's (`artifact-script-browser.test.ts`,
 * and the walk).
 */

import { expect, test } from "bun:test";
import { answer, dom, recordPosts, renderPage, useMountHarness, viewsAsked } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const SHOP = "/artifacts/nova/artifacts/shop/index.html";
const DECK = "/artifacts/nova/artifacts/deck/index.html";
const KEY = "nouride-artifact-zoom";
const LEVELS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
const REST = { "/artifacts/check": ok({ ok: true, textElements: 0, findings: [], note: "0", plain: "" }), "/sessions/ses_1/live": ok({ turn: null, jobs: [] }) };

const page = () => dom.document as unknown as Document;
const one = <T extends HTMLElement = HTMLElement>(selector: string) => page().querySelector(selector) as T | null;
const frame = () => one<HTMLIFrameElement>("[data-artifact-frame]");
const box = () => frame()!.parentElement!;
const level = () => Number(one("[data-zoom]")?.getAttribute("data-zoom"));
const kept = () => JSON.parse(dom.localStorage.getItem(KEY) ?? "null") as Record<string, number> | null;
/** The frame as it is laid out and drawn: its width and height in its box, and its scale. */
const laid = () => `${frame()!.style.width} ${frame()!.style.height} ${frame()!.style.transform || "none"} ${frame()!.style.transformOrigin || "-"}`;
const off = (selector: string) => one<HTMLButtonElement>(selector)!.disabled;

async function opened(): Promise<void> {
  await eventually(() => frame() !== null && one("[data-zoom]") !== null, 3_000, "the frame and its zoom");
}
/** A press on one of the control's buttons, and the level it leaves. */
async function press(which: "out" | "in" | "level", leaves: number): Promise<void> {
  one(`[data-zoom-${which}]`)!.click();
  await eventually(() => level() === leaves, 2_000, `zoom at ${leaves}%`);
}

test("an HTML page's bar has the zoom, out, the level and in; a page of another kind has none", async () => {
  const seen = { names: [] as string[], titles: [] as string[], group: "", after: "", others: [] as (boolean | string)[] };
  await renderPage(SHOP, async () => {
    await opened();
    const buttons = [...one("[data-zoom]")!.querySelectorAll("button")];
    seen.names = buttons.map((button) => `${button.getAttribute("aria-label")} [${button.textContent}]`);
    seen.titles = buttons.map((button) => button.getAttribute("title") ?? "");
    seen.group = `${one("[data-zoom]")!.getAttribute("role")} ${one("[data-zoom]")!.getAttribute("aria-label")}`;
    // After Desktop and Phone, which also say how the page is laid out.
    seen.after = one("[data-zoom]")!.previousElementSibling?.getAttribute("aria-label") ?? "";
  });
  for (const [kind, path, drawn] of [["markdown", "artifacts/exam/index.md", "[data-artifact-words]"], ["table", "artifacts/exam/marks.csv", "[data-artifact-words]"], ["pdf", "artifacts/exam/paper.pdf", "[data-artifact-shown]"], ["picture", "artifacts/exam/chart.png", "[data-artifact-shown]"]] as const) {
    answer({ ...REST, "/artifacts/about": ok({ ok: true, title: null, kind, bytes: 2048, pages: [{ path, kind }], sha256: "aaa", picture: null }), "/artifacts/text": ok({ ok: true, text: kind === "table" ? "a,b\n1,2\n" : "# Note\n", sha256: "s1", masked: false }) });
    await renderPage(`/artifacts/nova/${path}`, async () => {
      await eventually(() => one(drawn) !== null, 3_000, `the ${kind} drawn`);
      seen.others.push(one("[data-zoom]") !== null || one("[data-zoom-box]") !== null ? kind : false);
    });
  }
  expect(seen.names).toEqual(["Zoom out []", "Zoom 100% [100%]", "Zoom in []"]);
  expect(seen.titles).toEqual(["Zoom out", "Back to 100%", "Zoom in"]);
  expect(seen.group).toBe("group Zoom");
  expect(seen.after).toBe("Width");
  expect(seen.others).toEqual([false, false, false, false]);
});

test("out lays the frame out wider and draws it smaller, in narrower and larger, the level is 100% again: one frame throughout, loaded once", async () => {
  const seen = { start: "", box: "", out: [] as string[], floor: [] as boolean[], reset: "", into: [] as string[], top: [] as boolean[], same: false, loads: 0, srcs: 0 };
  const record = recordPosts();
  await renderPage(SHOP, async () => {
    await opened();
    const first = frame();
    const src = first!.getAttribute("src");
    seen.start = `${level()} ${laid()}`;
    seen.box = `${box().getAttribute("data-zoom-box")} ${box().className.includes("overflow-hidden")} ${box().style.width || "-"}`;
    for (const next of [...LEVELS.slice(0, 7)].reverse()) {
      await press("out", next);
      seen.out.push(`${one("[data-zoom-level]")!.textContent} ${laid()}`);
    }
    seen.floor = [off("[data-zoom-out]"), off("[data-zoom-in]")];
    await press("level", 100);
    seen.reset = laid();
    for (const next of LEVELS.slice(8)) {
      await press("in", next);
      seen.into.push(`${one("[data-zoom-level]")!.textContent} ${laid()}`);
    }
    seen.top = [off("[data-zoom-out]"), off("[data-zoom-in]")];
    seen.same = frame() === first && frame()!.getAttribute("src") === src;
  });
  record.restore();
  seen.loads = viewsAsked(record.posts).length;
  expect(seen.start).toBe("100 100% 100% none -");
  expect(seen.box).toBe("100 true -");
  // The frame is its box divided by the level, drawn at the level from its top left corner: it fills its box.
  expect(seen.out).toEqual([
    "90% 111.1111% 111.1111% scale(0.9) 0 0",
    "80% 125% 125% scale(0.8) 0 0",
    "75% 133.3333% 133.3333% scale(0.75) 0 0",
    "67% 149.2537% 149.2537% scale(0.67) 0 0",
    "50% 200% 200% scale(0.5) 0 0",
    "33% 303.0303% 303.0303% scale(0.33) 0 0",
    "25% 400% 400% scale(0.25) 0 0",
  ]);
  expect(seen.floor).toEqual([true, false]);
  expect(seen.reset).toBe("100% 100% none -");
  expect(seen.into).toEqual([
    "110% 90.9091% 90.9091% scale(1.1) 0 0",
    "125% 80% 80% scale(1.25) 0 0",
    "150% 66.6667% 66.6667% scale(1.5) 0 0",
    "175% 57.1429% 57.1429% scale(1.75) 0 0",
    "200% 50% 50% scale(2) 0 0",
  ]);
  expect(seen.top).toEqual([false, true]);
  expect(seen.same).toBe(true);
  expect(seen.loads).toBe(1);
});

test("at Phone's width it is the phone that is drawn smaller: its box narrower, its window still a phone's", async () => {
  const seen = { phone: "", half: "", desktop: "" };
  await renderPage(SHOP, async () => {
    await opened();
    one('[data-width="phone"]')!.click();
    await eventually(() => box().style.width === "390px", 2_000, "the phone's width");
    seen.phone = `${box().style.width} ${frame()!.style.width} ${box().className.includes("max-w-full")}`;
    for (const next of [90, 80, 75, 67, 50]) await press("out", next);
    // A box 195px wide holding a frame twice its width: 390px laid out, drawn at half.
    seen.half = `${box().style.width} ${laid()}`;
    one('[data-width="desktop"]')!.click();
    await eventually(() => box().style.width === "", 2_000, "the room's width");
    seen.desktop = `${box().className.includes("w-full")} ${laid()}`;
  });
  expect(seen.phone).toBe("390px 100% true");
  expect(seen.half).toBe("195px 200% 200% scale(0.5) 0 0");
  expect(seen.desktop).toBe("true 200% 200% scale(0.5) 0 0");
});

test("the level is kept for the page and read again when it is opened; another page is at 100%, and 100% is not kept", async () => {
  const seen = { kept: null as unknown, again: "", other: "", both: null as unknown, back: null as unknown };
  await renderPage(SHOP, async () => {
    await opened();
    await press("out", 90);
    await press("out", 80);
    seen.kept = kept();
  });
  await renderPage(SHOP, async () => {
    await opened();
    seen.again = `${level()} ${laid()}`;
  });
  await renderPage(DECK, async () => {
    await opened();
    seen.other = `${level()} ${laid()}`;
    await press("in", 110);
    seen.both = kept();
    await press("level", 100);
    seen.back = kept();
  });
  expect(seen.kept).toEqual({ "nova/artifacts/shop/index.html": 80 });
  expect(seen.again).toBe("80 125% 125% scale(0.8) 0 0");
  expect(seen.other).toBe("100 100% 100% none -");
  expect(seen.both).toEqual({ "nova/artifacts/shop/index.html": 80, "nova/artifacts/deck/index.html": 110 });
  expect(seen.back).toEqual({ "nova/artifacts/shop/index.html": 80 });
});

test("a level that is no step of the control is 100%, and levels are kept for the hundred pages set last", async () => {
  const seen = { odd: "", pages: [] as string[] };
  dom.localStorage.setItem(KEY, JSON.stringify({ "nova/artifacts/shop/index.html": 42 }));
  await renderPage(SHOP, async () => {
    await opened();
    seen.odd = `${level()} ${laid()}`;
  });
  dom.localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`nova/artifacts/old-${i}/index.html`, 50]))));
  await renderPage(SHOP, async () => {
    await opened();
    await press("out", 90);
    seen.pages = Object.keys(kept()!);
  });
  expect(seen.odd).toBe("100 100% 100% none -");
  expect(seen.pages.length).toBe(100);
  expect(seen.pages[0]).toBe("nova/artifacts/old-1/index.html");
  expect(seen.pages.at(-1)).toBe("nova/artifacts/shop/index.html");
});

test("a phone's bar has the zoom as a line of More, which stays open while it is pressed", async () => {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const { FullBar } = await import("@/commons/components/artifacts/ArtifactBar");
  dom.happyDOM.setViewport({ width: 390, height: 844 });
  const host = page().createElement("div");
  page().body.appendChild(host);
  const root = createRoot(host);
  const pressed: string[] = [];
  const seen = { inBar: true, line: "", buttons: [] as string[], roomy: [] as boolean[], open: false, wideHas: false, held: [] as string[], menuWide: "" };
  const zoom = { level: 50, onOut: () => pressed.push("out"), onIn: () => pressed.push("in"), onReset: () => pressed.push("reset") };
  const bar = (actions: Record<string, unknown>) => React.createElement(FullBar, { at: { agentId: "nova", path: "artifacts/shop/index.html" }, title: "Shop", line: "Nova", actions: { width: { phone: false, setPhone: () => {} }, zoom, reload: { onPress: () => {} }, ...actions } as never });
  try {
    root.render(bar({}));
    await eventually(() => host.querySelector("[data-artifact-bar]") !== null, 2_000, "the bar");
    seen.inBar = host.querySelector("[data-zoom]") !== null;
    (host.querySelector('button[aria-label="More"]') as HTMLButtonElement).click();
    const menu = () => page().querySelector('ul[role="menu"]');
    await eventually(() => menu()?.querySelector("[data-zoom-line]") != null, 2_000, "Zoom in More");
    seen.line = (menu()!.querySelector("[data-zoom-line] span")?.textContent ?? "").trim();
    // On a phone in a real browser the line was 234 px in a 226 px row and stayed lit after a press, as a pressed
    // button would: the menu colours a row's hover and press unless the row is a title to it.
    seen.held = (menu()!.querySelector("[data-zoom-line]") as HTMLElement).className.split(" ").filter((name) => name === "menu-title" || name.includes("hover:") || name.includes("active:"));
    seen.menuWide = (menu() as HTMLElement).style.width;
    const buttons = [...menu()!.querySelectorAll<HTMLButtonElement>("[data-zoom-line] button")];
    seen.buttons = buttons.map((button) => button.getAttribute("aria-label") ?? "");
    seen.roomy = buttons.map((button) => button.className.split(" ").includes("min-h-11"));
    // Drawn again at once after each press: a menu the press closed is gone before it is looked for.
    for (const button of buttons) flushSync(() => button.click());
    seen.open = menu() !== null;
    dom.happyDOM.setViewport({ width: 1440, height: 900 });
    root.render(bar({}));
    await eventually(() => host.querySelector("[data-zoom]") !== null, 2_000, "the zoom in a wide bar");
    seen.wideHas = host.querySelector('button[aria-label="More"]') === null;
  } finally {
    root.unmount();
    host.remove();
    dom.happyDOM.setViewport({ width: 1024, height: 768 });
  }
  expect(seen.inBar).toBe(false);
  expect(seen.line).toBe("Zoom");
  expect(seen.buttons).toEqual(["Zoom out", "Zoom 50%", "Zoom in"]);
  expect(seen.roomy).toEqual([true, true, true]);
  expect(pressed).toEqual(["out", "reset", "in"]);
  expect(seen.open).toBe(true);
  expect(seen.held).toEqual(["menu-title"]);
  expect(seen.menuWide).toBe("256px");
  expect(seen.wideHas).toBe(true);
});
