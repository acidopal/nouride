/**
 * What an agent sent into a chat of the dashboard with `send_message`, from another chat, is the agent's turn there
 * (`SENT_MESSAGE`): the chat draws a note saying where it came from, the words as the agent's, and the file as a row
 * to open. Nobody asked there, so no bubble of a person's is drawn for what the agent was told.
 */

import { describe, expect, test } from "bun:test";
import type { ChatTurn, TurnAttachment } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const all = (selector: string) => [...dom.document.querySelectorAll(selector)] as unknown as HTMLElement[];
const one = (selector: string) => dom.document.querySelector(selector) as unknown as HTMLElement | null;
const words = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const transcript = WIRE["/sessions/ses_1/turns"] as { turns: ChatTurn[] } & Record<string, unknown>;
const live = WIRE["/sessions/ses_1/live"] as Record<string, unknown>;

const TOLD = "[system] You sent the message below into this chat with send_message, from a telegram group, with the file `laporan.pdf` (ref `abc123`).";
const FILE: TurnAttachment = { name: "laporan.pdf", mimeType: "application/pdf", kind: "document", bytes: 2048, direction: "out", url: "turns/turn_sent/files/0" };
const SENT: ChatTurn = { ...transcript.turns[0]!, id: "turn_sent", system: true, cause: { via: "sent message" }, prompt: TOLD, reply: "Ini laporannya.", steps: [], attachments: [FILE], startedAt: Date.now() - 60_000, endedAt: Date.now() - 60_000 };

describe("a message an agent sent into a dashboard chat from another chat", () => {
  test("is drawn there: a note of where it came from, its words, and its file to open; what it was told is no person's bubble", async () => {
    answer({
      "/chat/choices?session=ses_1": ok({ model: { own: "gemini-3.8-flash" }, effort: { own: "low" }, efforts: ["low"] }),
      "/chat/models": ok({ models: [] }),
      "/sessions/ses_1/turns": ok({ ...transcript, turns: [SENT] }),
      "/sessions/ses_1/live": ok({ ...live, turn: null }),
    });
    const seen = { note: "", thread: "", rows: [] as string[] };
    await renderPage("/chat/ses_1", async () => {
      await eventually(() => one("[data-system-note]") !== null, 4_000, "the note of a turn nobody asked for");
      seen.note = words(one("[data-system-note]"));
      seen.thread = words(one('[role="region"][aria-label="Conversation"]'));
      seen.rows = all("[data-file-rows] [data-file-open]").map((row) => row.getAttribute("title") ?? row.getAttribute("aria-label") ?? "");
    });
    expect(seen.note).toBe("Sent from another chatNobody asked here · what it was told");
    expect(seen.thread).toContain("Ini laporannya.");
    expect(seen.rows).toEqual(["Open laporan.pdf"]);
    // Folded until opened, and never said as a person: the line the agent was told is not in the thread.
    expect(seen.thread).not.toContain("You sent the message below");
  });
});
