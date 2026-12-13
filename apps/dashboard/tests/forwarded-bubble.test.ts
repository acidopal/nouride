/**
 * A line a person forwarded into a group from another chat says so on its bubble: a small "Forwarded" above the words,
 * as the chat apps show one, and nothing on a line they wrote. The daemon keeps the mark on the room's line
 * (`RoomMessage.forwarded`); the group's page and a chat app's conversation both draw a line as `RoomLine`.
 */

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RoomMessage } from "@nouride/wire";
import { RoomLine } from "@/commons/components/chat/PersonMessage";
import { groupStream } from "@/commons/lib/group-stream";

const line = (id: string, text: string, at: number, forwarded?: true): RoomMessage => ({
  id,
  gatewayId: "telegram:nova",
  chatId: "-100",
  senderId: "777",
  senderName: "Rina",
  text,
  at,
  ...(forwarded ? { forwarded } : {}),
});

const drawn = (messages: RoomMessage[]) =>
  groupStream([], [], messages).flatMap((entry) => (entry.kind === "message" ? [renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(RoomLine, { message: entry.message })))] : []));

describe("a forwarded line in a group", () => {
  test("says Forwarded above its words; the sender's own line does not", () => {
    const [forwarded, own] = drawn([line("1", "Oke Kak, aku cek dulu ya", 1_000, true), line("2", "itu dari DM aku", 2_000)]);
    expect(forwarded).toContain("data-forwarded");
    expect(forwarded).toContain(">Forwarded<");
    expect(forwarded!.indexOf("Forwarded")).toBeLessThan(forwarded!.indexOf("Oke Kak, aku cek dulu ya"));
    // Under the sender's name, not in its place: whose message it is in this group is still said.
    expect(forwarded!.indexOf(">Rina<")).toBeLessThan(forwarded!.indexOf("Forwarded"));
    expect(own).not.toContain("Forwarded");
    expect(own).not.toContain("data-forwarded");
  });
});
