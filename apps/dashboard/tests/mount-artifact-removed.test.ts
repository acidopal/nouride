/**
 * A chat that holds the card of an artifact deleted since asks the daemon nothing about it: the transcript says which
 * of its steps' pages are gone (`TurnStep.pageGone`), the card and the header's list say it was removed and offer
 * nothing to open, and a file the reply sent from it is a row again. Before, each opening of the chat asked
 * `/artifacts/about` for the page and was answered 404.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { ChatTurn, TurnAttachment, TurnStep } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const one = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const transcript = WIRE["/sessions/ses_1/turns"] as { turns: ChatTurn[] } & Record<string, unknown>;
const live = WIRE["/sessions/ses_1/live"] as Record<string, unknown>;

const INDEX = "artifacts/laporan/index.html";
const PDF = "artifacts/laporan/laporan.pdf";
const pageOf = (path: string) => `/artifacts/nouva/${path}`;
let seq = 0;
/** A step that wrote a page, as the transcript hands it: `gone` where its file is not there any more. */
const wrote = (path: string, gone = false): TurnStep => ({ seq: (seq += 1), at: 1_000, kind: "tool_done", text: "write ok", ms: 10, callId: `c${seq}`, name: "write", error: false, outcome: "ok", page: pageOf(path), ...(gone ? { pageGone: true as const } : {}) });
const sent = (name: string, index: number, from?: string): TurnAttachment => ({ name, mimeType: "application/pdf", kind: "document", bytes: 2048, direction: "out", url: `turns/turn_a/files/${index}`, ...(from ? { page: pageOf(from) } : {}) });
const reply = (steps: TurnStep[], attachments: TurnAttachment[] = []): ChatTurn => ({ ...transcript.turns[0]!, id: "turn_a", reply: "Sudah.", steps, attachments, startedAt: Date.now() - 60_000, endedAt: Date.now() - 60_000 });
const about = (pages: string[]) => ok({ ok: true, title: "Laporan Kedai", sha256: "aaa", kind: "html", bytes: 100, picture: null, pages: pages.map((path) => ({ path, kind: path.endsWith(".pdf") ? "pdf" : "html" })) });
const NOT_THERE = { status: 404, body: { error: "That artifact is not there.", plain: "That artifact is not there." } };
const served = (turn: ChatTurn, aboutAnswer: { status: number; body: unknown }) => ({
  "/chat/choices?session=ses_1": ok({ model: { own: "gemini-3.8-flash" }, effort: { own: "low" }, efforts: ["low"] }),
  "/chat/models": ok({ models: [] }),
  "/sessions/ses_1/turns": ok({ ...transcript, turns: [turn] }),
  "/sessions/ses_1/live": ok({ ...live, turn: null }),
  "/sessions/ses_1/artifact": ok({ path: null }),
  "/artifacts/about": aboutAnswer,
});

/** Every question the page asks about an artifact from here on, by the page asked about. */
const undo: (() => void)[] = [];
afterEach(() => {
  for (const one of undo.splice(0)) one();
});
function aboutsAsked(): string[] {
  const asked: string[] = [];
  const spy = globalThis.fetch;
  globalThis.fetch = ((input: unknown, init?: RequestInit) => {
    const url = new URL(String(typeof input === "string" ? input : (input as Request).url), "http://localhost");
    if (url.pathname === "/api/control/artifacts/about") asked.push(url.searchParams.get("path") ?? "");
    return (spy as typeof fetch)(input as RequestInfo, init);
  }) as typeof fetch;
  undo.push(() => void (globalThis.fetch = spy));
  return asked;
}

const card = () => one("[data-artifact-card]");
const rows = () => all("[data-file-rows] [data-file-open]").map((row) => row.getAttribute("title") ?? row.getAttribute("aria-label") ?? "");
const said = (text: string) => eventually(() => words(card()).includes(text), 4_000, `the card saying "${text}"`);

describe("the card of an artifact that was removed", () => {
  test("says so, offers nothing to open, hands its sent file back to the rows, and asks the daemon nothing", async () => {
    answer(served(reply([wrote(INDEX, true), wrote(PDF, true)], [sent("laporan.pdf", 0, PDF)]), NOT_THERE));
    const asked = aboutsAsked();
    const seen = { line: "", open: 1, removed: false, rows: [] as string[], sentLine: 1 };
    await renderPage("/chat/ses_1", async () => {
      await said("This artifact was removed");
      await eventually(() => rows().length === 1, 3_000, "the sent file's row");
      seen.line = words(card());
      seen.open = card()!.querySelectorAll("[data-artifact-open]").length;
      seen.removed = card()!.hasAttribute("data-artifact-removed");
      seen.rows = rows();
      seen.sentLine = all("[data-artifact-sent-line]").length;
    });
    // Two lines, read here as one: its folder's name, since nothing was asked for its title, and what became of it;
    // never "Made 1 min ago" beside a page that is gone.
    expect(seen.line).toBe("laporanThis artifact was removed");
    expect(seen).toMatchObject({ open: 0, removed: true, rows: ["Open laporan.pdf"], sentLine: 0 });
    expect(asked).toEqual([]);
  });

  test("the header's list says the same of it, with no Open, and asks nothing either", async () => {
    answer(served(reply([wrote(INDEX, true)]), NOT_THERE));
    const asked = aboutsAsked();
    const seen = { row: "", opens: 1 };
    await renderPage("/chat/ses_1", async () => {
      await eventually(() => one("[data-chat-artifacts-button]") !== null, 4_000, "the artifacts button");
      one("[data-chat-artifacts-button]")!.click();
      await eventually(() => one("[data-chat-artifacts] [data-chat-artifact]") !== null, 2_000, "the list");
      seen.row = words(one("[data-chat-artifacts] [data-chat-artifact]"));
      seen.opens = all("[data-chat-artifacts] [data-artifact-open]").length;
    });
    expect(seen).toEqual({ row: "laporanThis artifact was removed", opens: 0 });
    expect(asked).toEqual([]);
  });

  test("one page gone and one left: the card stands at the page that is there, and asks about that one", async () => {
    answer(served(reply([wrote(INDEX, true), wrote(PDF)]), about([PDF])));
    const asked = aboutsAsked();
    const seen = { at: "", open: 0, line: "" };
    await renderPage("/chat/ses_1", async () => {
      await said("Laporan Kedai");
      seen.at = card()!.getAttribute("data-artifact-card") ?? "";
      seen.open = card()!.querySelectorAll("[data-artifact-open]").length;
      seen.line = words(card());
    });
    expect(seen.at).toBe(PDF);
    expect(seen.open).toBe(1);
    expect(seen.line).not.toContain("removed");
    expect([...new Set(asked)]).toEqual([PDF]);
  });

  test("one that is there is asked about as before, and one removed while the chat was open says so once the daemon answers", async () => {
    answer(served(reply([wrote(INDEX)]), NOT_THERE));
    const asked = aboutsAsked();
    const seen = { open: 1 };
    await renderPage("/chat/ses_1", async () => {
      await said("This artifact was removed");
      seen.open = card()!.querySelectorAll("[data-artifact-open]").length;
    });
    expect(seen.open).toBe(0);
    expect([...new Set(asked)]).toEqual([INDEX]);
  });
});
