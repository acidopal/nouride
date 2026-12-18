/**
 * An artifact's bar in the room it has (`ArtifactBar.tsx`): beside a chat, with a panel open, the page's part of a
 * laptop's window is narrower than the bar's words, and the bar broke in two rows. Its own width decides what its
 * buttons draw. Each case is a way that would be lost: a bar that asks the window and not itself, a word that is
 * dropped where it should only not be drawn (a button with no name), a count that goes with its word, a button with
 * no title once it is an icon, a reason for a mode that waits replaced by the mode's name, a phone's row of words
 * made icons, or a phone's Sources and Share drawn in words that wrap its row.
 *
 * happy-dom lays nothing out and reads no container query: what is held here is what the rules hang on. The widths
 * themselves are measured in a browser, in the walk.
 */

import { expect, test } from "bun:test";
import { answer, dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const BESIDE = "/chat/ses_1?pane=artifact:nouva/artifacts/pempek/index.html";
const AT_REST = { "/artifacts/about": ok({ ok: true, title: "Pempek Cek Ayu", sha256: "aaa", kind: "html", bytes: 100, pages: [{ path: "artifacts/pempek/index.html", kind: "html" }] }), "/artifacts/check": ok({ ok: true, textElements: 4, findings: [], note: "0", plain: "" }), "/sessions/ses_1/live": ok({ turn: null, jobs: [] }) };
/** Under these widths of the bar a word is read and not drawn: the modes keep theirs longest. */
const WORD = "@max-4xl/bar:sr-only";
const MODE_WORD = "@max-2xl/bar:sr-only";

/** The page as the browser's own types name it. */
const page = () => dom.document as unknown as Document;
const classes = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(" ");
const has = (element: Element | null | undefined, ...names: string[]) => names.every((name) => classes(element).includes(name));
/** A button as the bar draws it: its title, its word and the rule on it, what stays drawn beside the word. */
function drawn(button: Element): { title: string; word: string; rule: string; stays: string; icons: number } {
  const word = button.querySelector("span");
  const stays = [...button.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? "").join("");
  return { title: button.getAttribute("title") ?? "", word: word?.textContent ?? "", rule: classes(word).filter((name) => name.includes("/bar:")).join(" "), stays, icons: button.querySelectorAll("svg").length };
}

async function fullBar(width: number, actions: Record<string, unknown>, read: (host: HTMLElement) => void | Promise<void>): Promise<void> {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { FullBar } = await import("@/commons/components/artifacts/ArtifactBar");
  dom.happyDOM.setViewport({ width, height: 900 });
  const host = page().createElement("div");
  page().body.appendChild(host);
  const root = createRoot(host);
  try {
    root.render(React.createElement(FullBar, { at: { agentId: "nouva", path: "artifacts/pempek/index.html" }, title: "Pempek", line: "Nouva", actions: { width: { phone: false, setPhone: () => {} }, reload: { onPress: () => {} }, ...actions } as never }));
    await eventually(() => host.querySelector("[data-artifact-bar]") !== null && host.querySelector("[data-modes]") !== null, 2_000, "the bar");
    await read(host);
  } finally {
    root.unmount();
    host.remove();
    dom.happyDOM.setViewport({ width: 1024, height: 768 });
  }
}

test("beside a chat the bar asks its own width: the name gives way first, each word is read where it is not drawn, each button has its title", async () => {
  answer(AT_REST);
  const seen = { container: false, wraps: false, name: false, pushed: false, modes: [] as unknown[], widths: [] as unknown[], widthIcons: [] as boolean[], share: {} as unknown, round: [] as string[] };
  await renderPage(BESIDE, async () => {
    await eventually(() => page().querySelector('[data-pane-bar="beside"] [data-share]') !== null, 3_000, "the bar beside the chat");
    const bar = page().querySelector('[data-pane-bar="beside"]')!;
    seen.container = has(bar, "@container/bar");
    seen.wraps = has(bar, "flex-wrap");
    // The name shrinks before the row breaks: a row is filled by what its parts ask for, and the name asks for little.
    seen.name = has(bar.querySelector("[data-bar-name]"), "min-w-0", "flex-1", "basis-40");
    seen.pushed = classes(bar.querySelector("[data-bar-name]")).includes("mr-auto");
    seen.modes = [...bar.querySelectorAll("[data-mode]")].map(drawn);
    seen.widths = [...bar.querySelectorAll("[data-width]")].map(drawn);
    seen.widthIcons = [...bar.querySelectorAll("[data-width] svg")].map((icon) => has(icon, "hidden", "@max-4xl/bar:block") && icon.getAttribute("aria-hidden") === "true");
    seen.share = drawn(bar.querySelector("[data-share]")!);
    seen.round = ["[data-full-screen]", "[data-close]"].map((one) => bar.querySelector(one)?.getAttribute("title") ?? "");
  });
  expect(seen.container).toBe(true);
  expect(seen.wraps).toBe(true);
  expect(seen.name).toBe(true);
  expect(seen.pushed).toBe(false);
  expect(seen.modes).toEqual([
    { title: "Preview", word: "Preview", rule: MODE_WORD, stays: "", icons: 1 },
    { title: "Edit", word: "Edit", rule: MODE_WORD, stays: "", icons: 1 },
  ]);
  expect(seen.widths).toEqual([
    { title: "Desktop", word: "Desktop", rule: WORD, stays: "", icons: 1 },
    { title: "Phone", word: "Phone", rule: WORD, stays: "", icons: 1 },
  ]);
  expect(seen.widthIcons).toEqual([true, true]);
  expect(seen.share).toEqual({ title: "Share", word: "Share", rule: WORD, stays: "", icons: 1 });
  expect(seen.round).toEqual(["Full screen", "Close"]);
});

test("a count stays drawn beside its icon, and a mode that waits keeps its reason as its title", async () => {
  const seen = { sources: {} as unknown, share: {} as unknown, names: [] as string[], preview: "", edit: "" };
  const panels = { sources: { count: 3, open: false, onPress: () => {} }, share: { live: 2, open: false, onPress: () => {} } };
  await fullBar(1440, { ...panels, mode: { editing: false, onSelect: () => {}, editOff: "Nouva is changing this page" } }, (host) => {
    seen.sources = drawn(host.querySelector("[data-sources]")!);
    seen.share = drawn(host.querySelector("[data-share]")!);
    seen.names = ["[data-sources]", "[data-share]"].map((one) => host.querySelector(one)?.textContent ?? "");
    seen.edit = host.querySelector('[data-mode="edit"]')?.getAttribute("title") ?? "";
  });
  await fullBar(1440, { ...panels, mode: { editing: true, onSelect: () => {}, previewOff: "Save or discard your changes first" } }, (host) => {
    seen.preview = host.querySelector('[data-mode="preview"]')?.getAttribute("title") ?? "";
  });
  expect(seen.sources).toEqual({ title: "Sources", word: "Sources · ", rule: WORD, stays: "3", icons: 1 });
  expect(seen.share).toEqual({ title: "Shared", word: "Shared · ", rule: WORD, stays: "2", icons: 1 });
  expect(seen.names).toEqual(["Sources · 3", "Shared · 2"]);
  expect(seen.edit).toBe("Nouva is changing this page");
  expect(seen.preview).toBe("Save or discard your changes first");
});

test("full screen the row with the buttons asks its own width; on a phone it is one row, the rest of its buttons lines of More", async () => {
  // A short phone's window: the bar in two rows and the chat floating left the page its first lines under them.
  const pressed: string[] = [];
  const actions = {
    mode: { editing: false, onSelect: () => {} },
    sources: { count: 1, open: false, onPress: () => pressed.push("sources") },
    share: { live: 0, open: false, onPress: () => pressed.push("share") },
    reload: { onPress: () => pressed.push("reload") },
  };
  const seen = { wide: [] as boolean[], rows: 0, row: [] as boolean[], buttons: [] as string[], back: "", more: [] as string[], closed: false };
  const asks = (host: HTMLElement, selector: string) => [...host.querySelectorAll(selector)].map((button) => button.closest('[class~="@container/bar"]') !== null);
  await fullBar(1440, actions, (host) => {
    seen.wide = asks(host, "[data-mode], [data-width], [data-sources], [data-share]");
  });
  await fullBar(390, actions, async (host) => {
    const bar = host.querySelector("[data-artifact-bar]")!;
    seen.rows = bar.children.length;
    seen.row = asks(host, "[data-artifact-bar] button, [data-artifact-bar] a");
    seen.buttons = [...bar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label") ?? button.getAttribute("title") ?? "");
    seen.back = (bar.querySelector("[data-back]")?.textContent ?? "x").trim();
    const menu = () => page().querySelector('ul[role="menu"]');
    for (const line of ["[data-sources]", "[data-share]", "[data-artifact-reload]"]) {
      (bar.querySelector('button[aria-label="More"]') as HTMLButtonElement).click();
      await eventually(() => menu()?.querySelector(line) != null, 2_000, `${line} in More`);
      if (!seen.more.length) seen.more = [...menu()!.querySelectorAll('[role="menuitem"]')].map((one) => one.textContent?.trim() ?? "");
      (menu()!.querySelector(line) as HTMLButtonElement).click();
      await eventually(() => menu() === null, 2_000, "More closed by its line");
    }
    seen.closed = menu() === null;
  });
  expect(seen.wide).toEqual([true, true, true, true, true, true]);
  expect(seen.rows).toBe(1);
  expect(seen.row.every(Boolean)).toBe(true);
  expect(seen.buttons).toEqual(["Back", "Preview", "Edit", "More"]);
  expect(seen.back).toBe("");
  expect(seen.more).toEqual(["Sources · 1", "Share", "Reload"]);
  expect(pressed).toEqual(["sources", "share", "reload"]);
  expect(seen.closed).toBe(true);
});
