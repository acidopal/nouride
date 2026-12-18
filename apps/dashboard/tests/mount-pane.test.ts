/**
 * The pane beside a chat (`commons/components/pane`), as a module that knows nothing of what it shows: it draws a kind
 * the page gave it by its id, with the kind's title, pages and buttons in a bar of its own, steps through the pages,
 * closes, says when what is open was written again, and is the whole screen with
 * the way back to the chat below a laptop's width. Its address is `?pane=<kind>:<id>`; the address it replaced opens
 * nothing. And nothing under it imports from the artifact's components: 0.9's kinds join this module, not that one.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { answer, dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
afterEach(() => dom.happyDOM.setViewport({ width: 1440, height: 900 }));

const ok = (body: unknown) => ({ status: 200, body });
const page = () => dom.document as unknown as Document;
const one = (selector: string) => page().querySelector(selector) as HTMLElement | null;
const text = (selector: string) => one(selector)?.textContent ?? "";

interface Held {
  opened: { kind: string; id: string }[];
  closed: number;
  show: (open: { kind: string; id: string }, mode?: "beside" | "full") => void;
}

/** The pane alone, with one kind of the test's own: three pages, a button, and a change where the test says one. */
async function withPane(first: { kind: string; id: string }, during: (held: Held) => Promise<void>, changed?: () => { by: string; at: number } | null): Promise<void> {
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { Pane, PaneFrame } = await import("@/commons/components/pane/Pane");
  const Note = ({ id }: { id: string }) => {
    return React.createElement(PaneFrame, { title: `Note ${id}`, line: "a note", pages: ["a", "b", "c"], buttons: React.createElement("button", { type: "button", "data-note-button": "" }, "Its own"), changed: changed?.() ?? null, children: React.createElement("p", { "data-note-body": id }, `body of ${id}`) });
  };
  const host = page().createElement("div");
  page().body.appendChild(host);
  const root = createRoot(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const held: Held = {
    opened: [],
    closed: 0,
    show: (open, mode = "beside") =>
      root.render(React.createElement(QueryClientProvider, { client }, React.createElement(Pane, { open, kinds: { note: Note }, mode, from: "ses_1", onOpen: (next) => held.opened.push(next), onClose: () => (held.closed += 1) }))),
  };
  held.show(first);
  try {
    await eventually(() => one("[data-pane]") !== null, 2_000, "the pane");
    await during(held);
  } finally {
    root.unmount();
    host.remove();
  }
}

describe("the pane draws what a kind gives it", () => {
  test("its title, its line and its own buttons stand in the pane's bar, over its body, with Close", async () => {
    const seen = { pane: "", title: "", line: "", own: false, body: "", bar: [] as string[] };
    await withPane({ kind: "note", id: "a" }, async () => {
      seen.pane = `${one("[data-pane]")!.getAttribute("data-pane")} ${one("[data-pane]")!.getAttribute("data-pane-kind")}`;
      seen.title = text("[data-pane-bar] [data-pane-title]");
      seen.line = text("[data-pane-bar] [data-pane-line]");
      seen.own = one("[data-pane-bar] [data-note-button]") !== null;
      seen.body = text("[data-note-body]");
      seen.bar = [...page().querySelectorAll("[data-pane-bar] button")].map((button) => button.getAttribute("aria-label") ?? button.textContent ?? "");
    });
    expect(seen).toEqual({ pane: "beside note", title: "Note a", line: "a note", own: true, body: "body of a", bar: ["Previous", "Next", "Its own", "Close"] });
  });

  test("‹ 1 / n › steps through its pages: each step asks for that page, and the ends go no further", async () => {
    const seen = { first: "", prevOff: false, second: "", last: "", nextOff: false };
    await withPane({ kind: "note", id: "a" }, async (held) => {
      seen.first = text("[data-pane-at]");
      seen.prevOff = (one("[data-pane-prev]") as HTMLButtonElement).disabled;
      one("[data-pane-next]")!.click();
      expect(held.opened).toEqual([{ kind: "note", id: "b" }]);
      held.show({ kind: "note", id: "b" });
      await eventually(() => text("[data-note-body]") === "body of b", 2_000, "the second page");
      seen.second = text("[data-pane-at]");
      one("[data-pane-prev]")!.click();
      expect(held.opened.at(-1)).toEqual({ kind: "note", id: "a" });
      held.show({ kind: "note", id: "c" });
      await eventually(() => text("[data-note-body]") === "body of c", 2_000, "the last page");
      seen.last = text("[data-pane-at]");
      seen.nextOff = (one("[data-pane-next]") as HTMLButtonElement).disabled;
    });
    expect(seen).toEqual({ first: "1 / 3", prevOff: true, second: "2 / 3", last: "3 / 3", nextOff: true });
  });

  test("Close asks the page to put it away", async () => {
    let closed = 0;
    await withPane({ kind: "note", id: "a" }, async (held) => {
      one("[data-pane-bar] [data-close]")!.click();
      closed = held.closed;
    });
    expect(closed).toBe(1);
  });

  test("a kind the page was not given opens as a pane that says so, with the way out", async () => {
    const seen = { said: "", close: false, body: true };
    await withPane({ kind: "browser", id: "x" }, async () => {
      seen.said = text("[data-pane]");
      seen.close = one("[data-pane-bar] [data-close]") !== null;
      seen.body = one("[data-note-body]") !== null;
    });
    expect(seen.said).toContain("does not open beside a chat");
    expect(seen).toMatchObject({ close: true, body: false });
  });

  test("written again while it is open, its line says by whom, just now; a change a minute old is not said", async () => {
    let now: { by: string; at: number } | null = { by: "Nova", at: Date.now() };
    const seen = { fresh: "", mark: "", old: "" };
    await withPane({ kind: "note", id: "a" }, async (held) => {
      seen.fresh = text("[data-pane-line]");
      seen.mark = one("[data-pane-line]")!.getAttribute("data-pane-line") ?? "";
      now = { by: "Nova", at: Date.now() - 61_000 };
      held.show({ kind: "note", id: "b" });
      await eventually(() => text("[data-note-body]") === "body of b", 2_000, "the page drawn again");
      seen.old = text("[data-pane-line]");
    }, () => now);
    expect(seen).toEqual({ fresh: "Changed by Nova just now", mark: "changed", old: "a note" });
  });

  test("below a laptop's width it is the whole screen: the way back to the chat in its bar, and no Close", async () => {
    const seen = { pane: "", back: "", close: true, closed: 0 };
    await withPane({ kind: "note", id: "a" }, async (held) => {
      dom.happyDOM.setViewport({ width: 390, height: 844 });
      held.show({ kind: "note", id: "a" }, "full");
      await eventually(() => one('[data-pane="full"]') !== null, 2_000, "the pane full screen");
      seen.pane = one("[data-pane]")!.className;
      seen.back = one("[data-pane-bar] [data-to-chat]")!.getAttribute("aria-label") ?? "";
      seen.close = one("[data-pane-bar] [data-close]") !== null;
      one("[data-pane-bar] [data-to-chat]")!.click();
      seen.closed = held.closed;
    });
    expect(seen.pane.split(" ")).toContain("h-dvh");
    expect(seen).toMatchObject({ back: "Back to the chat", close: false, closed: 1 });
  });
});

describe("its address", () => {
  test("round-trips a kind and its id, whatever the id holds; what names no kind and id names nothing", async () => {
    const { paneOf, paneValue } = await import("@/commons/components/pane/address");
    for (const open of [{ kind: "artifact", id: "nouva/artifacts/pempek/index.html" }, { kind: "file", id: "turn_1/0" }, { kind: "file", id: "a:b/c d?e" }]) expect(paneOf(paneValue(open))).toEqual(open);
    expect(paneValue({ kind: "artifact", id: "nouva/artifacts/pempek/index.html" })).toBe("artifact:nouva/artifacts/pempek/index.html");
    for (const none of [undefined, "", "artifact", "artifact:", ":x", "Artifact:x", "nouva/artifacts/pempek/index.html", "a b:x"]) expect(paneOf(none)).toBeNull();
  });

  test("opens the kind it names beside the conversation; the address it replaced opens nothing", async () => {
    answer({ "/artifacts/about": ok({ ok: true, title: "Pempek Cek Ayu", sha256: "aaa", kind: "html", bytes: 100, pages: [{ path: "artifacts/pempek/index.html", kind: "html" }] }), "/artifacts/check": ok({ ok: true, textElements: 4, findings: [], note: "0", plain: "" }), "/sessions/ses_1/live": ok({ turn: null, jobs: [] }) });
    const seen = { pane: "", region: false, old: true };
    await renderPage("/chat/ses_1?pane=artifact:nouva/artifacts/pempek/index.html", async () => {
      await eventually(() => one('[data-pane="beside"] iframe') !== null, 3_000, "the pane beside the chat");
      seen.pane = `${one("[data-pane]")!.getAttribute("data-pane-kind")} ${text("[data-pane-bar] [data-pane-title]")}`;
      seen.region = one('[role="region"][aria-label="Open beside the chat"]') !== null;
    });
    await renderPage("/chat/ses_1?artifact=nouva/artifacts/pempek/index.html", async () => {
      await eventually(() => one('[role="region"][aria-label="Conversation"]') !== null, 3_000, "the conversation");
      seen.old = one("[data-pane]") !== null || one("[data-artifact-view]") !== null;
    });
    expect(seen).toEqual({ pane: "artifact Pempek Cek Ayu", region: true, old: false });
  });

  test("on a phone the pane is the whole screen: an artifact named there is its own full screen, back to the chat", async () => {
    answer({ "/artifacts/about": ok({ ok: true, title: "Pempek Cek Ayu", sha256: "aaa", kind: "html", bytes: 100, pages: [{ path: "artifacts/pempek/index.html", kind: "html" }] }), "/artifacts/check": ok({ ok: true, textElements: 4, findings: [], note: "0", plain: "" }), "/sessions/ses_1/live": ok({ turn: null, jobs: [] }) });
    dom.happyDOM.setViewport({ width: 390, height: 844 });
    const seen = { view: "", back: "", conversation: true };
    await renderPage("/chat/ses_1?pane=artifact:nouva/artifacts/pempek/index.html", async () => {
      await eventually(() => one("[data-artifact-view] iframe") !== null, 3_000, "the page full screen");
      seen.view = one("[data-artifact-view]")!.getAttribute("data-artifact-view") ?? "";
      seen.back = one("[data-artifact-view] [data-to-chat]")?.getAttribute("href") ?? "";
      seen.conversation = one('[role="region"][aria-label="Conversation"]') !== null;
    });
    expect(seen).toEqual({ view: "full", back: "/dashboard/chat/ses_1", conversation: false });
  });
});

describe("the module's line", () => {
  /** Every source file under a folder. */
  const filesUnder = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesUnder(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []));
  const PANE = join(import.meta.dir, "..", "src", "commons", "components", "pane");
  /** What a file imports, in any spelling: `from "…"`, `import("…")`, a bare `import "…"`. */
  const importsOf = (source: string) => [...source.matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g)].map((match) => match[1]!);
  const ofArtifacts = (specifier: string) => /(?:^|\/)artifacts(?:\/|$)/.test(specifier);

  test("nothing under the pane imports from the artifact's components", () => {
    const files = filesUnder(PANE);
    expect(files.map((file) => file.slice(PANE.length + 1)).sort()).toEqual(expect.arrayContaining(["Pane.tsx", "address.ts", "open.ts", "SideDivider.tsx", "side-width.ts"]));
    const crossing = files.flatMap((file) => importsOf(readFileSync(file, "utf8")).filter(ofArtifacts).map((specifier) => `${file.slice(PANE.length + 1)} imports ${specifier}`));
    expect(crossing).toEqual([]);
  });

  test("the reader of that line sees an import of them in every spelling", () => {
    const planted = ['import { ArtifactView } from "@/commons/components/artifacts/ArtifactView";', 'import type { ArtifactAt } from "../artifacts/beside";', 'const view = await import("@/commons/components/artifacts/ArtifactView");', 'import "../artifacts/side";'];
    for (const line of planted) expect(importsOf(line).filter(ofArtifacts)).toHaveLength(1);
    expect(importsOf('import { api } from "@/commons/lib/api.artifacts";').filter(ofArtifacts)).toEqual([]);
  });
});
