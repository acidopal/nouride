/**
 * A file a reply sent that is a page of the artifact the same reply made is drawn once, in the artifact's card: the
 * card says how many pages it has and names the file, a press on the name opens the panel at that page, and the file
 * is no row of its own (`use-sent-in-cards.ts`). Every other sent file keeps its row: one from no artifact, one from
 * an artifact this reply has no card for, and one whose artifact, or whose page in it, is not there any more.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { ChatTurn, TurnAttachment, TurnStep } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();
afterEach(() => dom.happyDOM.setViewport({ width: 1440, height: 900 }));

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
const wrote = (path: string): TurnStep => ({ seq: (seq += 1), at: 1_000, kind: "tool_done", text: "write ok", ms: 10, callId: `c${seq}`, name: "write", error: false, outcome: "ok", page: pageOf(path) });
/** A file the agent sent, at its place among the turn's files; `from`, the page of its artifact the daemon recorded. */
const sent = (turn: string, index: number, name: string, mimeType: string, from?: string): TurnAttachment => ({ name, mimeType, kind: "document", bytes: 2048, direction: "out", url: `turns/${turn}/files/${index}`, ...(from ? { page: pageOf(from) } : {}) });
const reply = (id: string, steps: TurnStep[], attachments: TurnAttachment[]): ChatTurn => ({ ...transcript.turns[0]!, id, reply: "Sudah.", steps, attachments, startedAt: Date.now() - 60_000, endedAt: Date.now() - 60_000 });
const about = (pages: string[]) => ok({ ok: true, title: "Laporan Kedai", sha256: "aaa", kind: "html", bytes: 100, picture: null, pages: pages.map((path) => ({ path, kind: path.endsWith(".pdf") ? "pdf" : "html" })) });
const served = (turns: ChatTurn[], aboutAnswer: { status: number; body: unknown }) => ({
  "/chat/choices?session=ses_1": ok({ model: { own: "gemini-3.8-flash" }, effort: { own: "low" }, efforts: ["low"] }),
  "/chat/models": ok({ models: [] }),
  "/sessions/ses_1/turns": ok({ ...transcript, turns }),
  "/sessions/ses_1/live": ok({ ...live, turn: null }),
  "/artifacts/about": aboutAnswer,
});

/** The rows the chat draws, by the file each opens, and what the card says of the files it names. */
const rows = () => all("[data-file-rows] [data-file-open]").map((row) => row.getAttribute("title") ?? row.getAttribute("aria-label") ?? "");
const cardLine = () => `${words(one("[data-artifact-pages]"))} ${all("[data-artifact-sent]").map(words).join(", ")}`;
const settled = (text: string) => eventually(() => words(one("[data-artifact-card]")).includes(text), 4_000, `the card saying "${text}"`);

/** The reply that made the report and sent its PDF, and a log from no artifact. */
const MADE_AND_SENT = reply("turn_a", [wrote(INDEX), wrote(PDF)], [sent("turn_a", 0, "laporan.pdf", "application/pdf", PDF), sent("turn_a", 1, "log.txt", "text/plain")]);

describe("a file a reply sent from the artifact it made", () => {
  test("is named in the artifact's card, with its count of pages, and is no row; a file from elsewhere keeps its row", async () => {
    answer(served([MADE_AND_SENT], about([INDEX, PDF])));
    const seen = { rows: [] as string[], line: "", names: [] as string[], cards: [] as string[], at: "" };
    await renderPage("/chat/ses_1", async (_host, app) => {
      await settled("2 pages");
      seen.rows = rows();
      seen.line = cardLine();
      seen.names = all("[data-artifact-sent]").map((name) => `${name.getAttribute("data-artifact-sent")} ${name.getAttribute("title")}`);
      // The card itself stands at the artifact's first page, as it did.
      seen.cards = all("[data-artifact-card]").map((card) => card.getAttribute("data-artifact-card") ?? "");
      one("[data-artifact-sent]")!.click();
      await eventually(() => String(app.search().pane ?? "").includes("laporan.pdf"), 3_000, "the panel at the PDF");
      seen.at = String(app.search().pane);
    });
    expect(seen.rows).toEqual(["Open log.txt"]);
    expect(seen.line).toBe("2 pages · laporan.pdf");
    expect(seen.names).toEqual([`${PDF} Open laporan.pdf`]);
    expect(seen.cards).toEqual([INDEX]);
    // The panel at that page of the artifact, not at the copy the chat keeps.
    expect(seen.at).toBe(`artifact:nouva/${PDF}`);
  });

  test("an artifact of one page says so", async () => {
    answer(served([reply("turn_a", [wrote(PDF)], [sent("turn_a", 0, "laporan.pdf", "application/pdf", PDF)])], about([PDF])));
    const seen = { rows: ["?"], line: "" };
    await renderPage("/chat/ses_1", async () => {
      await settled("1 page");
      seen.rows = rows();
      seen.line = cardLine();
    });
    expect(seen).toEqual({ rows: [], line: "1 page · laporan.pdf" });
  });

  test("keeps its row where this reply has no card for that artifact: a page made in an earlier turn, sent now", async () => {
    const earlier = reply("turn_a", [wrote(INDEX), wrote(PDF)], []);
    const later = reply("turn_b", [], [sent("turn_b", 0, "laporan.pdf", "application/pdf", PDF)]);
    answer(served([earlier, later], about([INDEX, PDF])));
    const seen = { rows: [] as string[], lines: 0 };
    await renderPage("/chat/ses_1", async () => {
      await settled("Laporan Kedai");
      await eventually(() => rows().length > 0, 3_000, "the file's row");
      seen.rows = rows();
      seen.lines = all("[data-artifact-sent-line]").length;
    });
    expect(seen).toEqual({ rows: ["Open laporan.pdf"], lines: 0 });
  });

  test("is a row again once its artifact is not there any more, and once it is no page of it", async () => {
    answer(served([MADE_AND_SENT], { status: 404, body: { error: "not_found" } }));
    const gone = { rows: [] as string[], lines: 0 };
    await renderPage("/chat/ses_1", async () => {
      await settled("This artifact was removed");
      await eventually(() => rows().length === 2, 3_000, "both rows");
      gone.rows = rows();
      gone.lines = all("[data-artifact-sent-line]").length;
    });
    expect(gone).toEqual({ rows: ["Open laporan.pdf", "Open log.txt"], lines: 0 });

    // The artifact stands, and the PDF was taken out of it: the copy the chat keeps is the only one, and has its row.
    answer(served([MADE_AND_SENT], about([INDEX])));
    const removed = { rows: [] as string[], lines: 0 };
    await renderPage("/chat/ses_1", async () => {
      await settled("Laporan Kedai");
      await eventually(() => rows().length === 2, 3_000, "both rows");
      removed.rows = rows();
      removed.lines = all("[data-artifact-sent-line]").length;
    });
    expect(removed).toEqual({ rows: ["Open laporan.pdf", "Open log.txt"], lines: 0 });
  });

  test("on a phone its name leads to that page full screen, with the conversation it came from", async () => {
    dom.happyDOM.setViewport({ width: 390, height: 844 });
    answer(served([MADE_AND_SENT], about([INDEX, PDF])));
    const seen = { at: "", rows: "" };
    await renderPage("/chat/ses_1", async (_host, app) => {
      await settled("2 pages");
      seen.rows = words(one("[data-file-rows]"));
      one("[data-artifact-sent]")!.click();
      await eventually(() => app.location().startsWith("/artifacts/"), 3_000, "full screen");
      seen.at = `${app.location()} ${String(app.search().from)}`;
    });
    expect(seen.at).toBe(`/artifacts/nouva/${PDF} ses_1`);
    expect(seen.rows).toContain("log.txt");
    expect(seen.rows).not.toContain("laporan.pdf");
  });
});
