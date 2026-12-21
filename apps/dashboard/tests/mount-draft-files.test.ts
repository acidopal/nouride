/**
 * A file attached to the message being written opens before it is sent (`draft-file.ts`, `files/DraftPane.tsx`): on
 * the Chats page at a laptop's width, beside the chat, drawn as a sent file is and read from the browser, under a bar
 * that says it is not sent yet. A file the dashboard does not draw is a row with no Open, and one taken out of the
 * message while it is open is said to be no longer waiting.
 */

import { describe, expect, test } from "bun:test";
import type { ChatChoices, ChatTurn } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const page = () => dom.document as unknown as Document;
const one = (selector: string) => page().querySelector(selector) as HTMLElement | null;
const text = (selector: string) => (one(selector)?.textContent ?? "").replace(/\s+/g, " ").trim();

const OWN: ChatChoices = { model: { own: "gemini-3.8-flash" }, effort: { own: "low" }, efforts: ["low", "medium", "high"] };
const transcript = WIRE["/sessions/ses_1/turns"] as { turns: ChatTurn[] } & Record<string, unknown>;
const live = WIRE["/sessions/ses_1/live"] as Record<string, unknown>;
const PICKED = [
  new File([new Uint8Array(4)], "shot.png", { type: "image/png" }),
  new File(["ringkas dulu\n"], "brief.txt", { type: "text/plain" }),
  new File([new Uint8Array(8)], "letter.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
];
const stored = PICKED.map((file) => ({ path: `/srv/uploads/${file.name}`, name: file.name, mimeType: file.type, bytes: file.size }));

/** The files pasted into the message box, as a screenshot is. */
function paste(files: File[]): void {
  const event = new (dom as unknown as typeof globalThis).Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { files, getData: () => "" } });
  one("textarea")!.dispatchEvent(event);
}

const opener = (name: string) => one(`[aria-label="Open ${name}"]`);

describe("a file attached and not sent yet", () => {
  test("opens beside the chat as what it is, said to be not sent; one the dashboard does not draw has no Open; taken out, it is said to be gone", async () => {
    answer({
      "/chat/choices?session=ses_1": ok(OWN),
      "/chat/models": ok({ models: [] }),
      "/sessions/ses_1/turns": ok({ ...transcript, turns: [] }),
      "/sessions/ses_1/live": ok({ ...live, turn: null }),
      "/chat/upload": ok({ files: stored }),
    });
    const seen: Record<string, unknown> = {};
    await renderPage("/chat/ses_1", async () => {
      await eventually(() => one("textarea") !== null, 4_000, "the message box");
      paste(PICKED);
      await eventually(() => opener("shot.png") !== null && opener("brief.txt") !== null, 4_000, "the files attached");
      seen.docx = opener("letter.docx") !== null;

      opener("shot.png")!.click();
      await eventually(() => one("[data-draft-pane] img") !== null, 4_000, "the picture drawn");
      seen.picture = { title: text("[data-pane-title]"), line: text("[data-pane-line]"), blob: (one("[data-draft-pane] img")!.getAttribute("src") ?? "").startsWith("blob:") };

      opener("brief.txt")!.click();
      await eventually(() => text("[data-draft-pane] pre").includes("ringkas dulu"), 4_000, "the words drawn");
      seen.words = text("[data-pane-title]");

      one('[aria-label="Remove brief.txt"]')!.click();
      await eventually(() => text("[data-pane-title]") === "Not waiting to be sent", 4_000, "the pane saying so");
      seen.gone = text("[data-pane-title]");
    });
    expect(seen).toEqual({
      docx: false,
      picture: { title: "shot.png", line: "4 B · Not sent yet", blob: true },
      words: "brief.txt",
      gone: "Not waiting to be sent",
    });
  });
});
