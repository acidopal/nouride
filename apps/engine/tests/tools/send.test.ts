/**
 * `send`, the one tool: a file into the chat the call is in, or a message into another, told apart by `to`.
 *
 * Two tools did this before, and a line of the prompt said which to take. Asked in the dashboard to send a PDF to a
 * WhatsApp group, an agent reached for the one that asks nobody, which reaches the chat it is in and no other. Each
 * test here is one way the single call is read: where it goes, who is asked, and what is refused before anybody is.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Attachment, Tool, ToolContext } from "@nouride/shared";
import { RETIRED_TOOLS } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { filesToSend } from "@/modules/tools/builtins/attach.ts";
import { createSendTool } from "@/modules/tools/builtins/send.ts";
import type { ReachableChat } from "@/modules/tools/builtins/send-message.ts";
import { resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent } from "../helpers.ts";

const DIR = mkdtempSync(join(tmpdir(), "nouride-send-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));
writeFileSync(join(DIR, "laporan.pdf"), "%PDF-1.4 laporan");

const family: ReachableChat = { gatewayId: "whatsapp:main", chatId: "1203@g.us", platform: "whatsapp", kind: "group", title: "Keluarga Besar", people: [{ name: "Budi" }], lastActive: 250 };
const ctx = { agentId: "nouva", gatewayId: "telegram:main", chatId: "814", gateway: "telegram", senderId: "814", chatType: "dm", workspaceRoots: [DIR], callId: "c1" } as ToolContext;

/** The tool with both halves, and what each was handed. */
function both() {
  const here: Attachment[] = [];
  const there: { chat: string; text: string; files: string[] }[] = [];
  const tool = createSendTool(
    { send: async (_ctx, file) => (here.push(file), { ids: ["m1"], delivered: true }), maxBytes: 1024 * 1024, documentFile: () => ({ refused: "no such document" }) },
    {
      targets: () => ({ chats: [family], othersGateways: [] }),
      post: async (_ctx, chat, text, files) => (there.push({ chat: `${chat.gatewayId}:${chat.chatId}`, text, files: files.map((file) => file.filename ?? "") }), { ok: true }),
      readFiles: (paths, toolCtx) => filesToSend(paths, toolCtx, { maxBytes: 1024 * 1024 }),
    },
  );
  return { tool, here, there };
}

const toolset = (tool: Tool, approvalRequired: string[]) =>
  resolveToolset(fakeAgent({ config: { ...fakeAgent().config, tools: { enabled: ["send"], approvalRequired, blocked: [] } } }), new Map([["send", tool]]), DEFAULT_CONFIG.security);

describe("where a call goes", () => {
  test("a file with no `to` goes into this chat under `text`, and nothing goes anywhere else", async () => {
    const { tool, here, there } = both();
    const result = await tool.execute({ path: join(DIR, "laporan.pdf"), text: "Laporan minggu ini." }, ctx);
    expect(result.isError).toBe(false);
    expect(here.map((file) => [file.filename, file.caption])).toEqual([["laporan.pdf", "Laporan minggu ini."]]);
    expect(there).toEqual([]);
  });

  test("the same file with `to` goes to that chat with the words, and nothing into this one", async () => {
    const { tool, here, there } = both();
    const result = await tool.execute({ to: "keluarga besar", path: join(DIR, "laporan.pdf"), text: "Laporan minggu ini." }, ctx);
    expect(result.isError).toBe(false);
    expect(there).toEqual([{ chat: "whatsapp:main:1203@g.us", text: "Laporan minggu ini.", files: ["laporan.pdf"] }]);
    expect(here).toEqual([]);
  });

  test("words alone with no `to` send nothing: the answer is the chats there are", async () => {
    const { tool, here, there } = both();
    const result = await tool.execute({ text: "Halo semua." }, ctx);
    expect(result).toMatchObject({ isError: false });
    expect(result.content).toStartWith("Nothing was sent: there was no `to`.");
    expect(result.content).toContain("Keluarga Besar");
    expect([here, there]).toEqual([[], []]);
  });

  test("a `url` or a kept `document` with `to` is refused before anybody is asked, and nothing is sent", async () => {
    const { tool, here, there } = both();
    for (const file of [{ url: "https://example.com/a.png" }, { document: "knowledge:prices/list.pdf#0" }]) {
      const args = { to: "keluarga besar", text: "Ini.", ...file };
      const decision = tool.gate!(args, ctx);
      expect(decision.action).toBe("refuse");
      expect((decision as { reason: string }).reason).toContain("reaches this chat only");
      expect(await tool.execute(args, ctx)).toMatchObject({ isError: true });
    }
    expect([here, there]).toEqual([[], []]);
  });

  test("`to` naming the chat the call is in says how a file goes there", () => {
    const { tool } = both();
    const mine = createSendTool(
      { send: async () => ({ ids: [], delivered: true }), maxBytes: 1024 },
      { targets: () => ({ chats: [family, { ...family, gatewayId: "telegram:main", chatId: "814", platform: "telegram", kind: "dm", title: undefined, people: [{ key: "gading", name: "Gading" }] } as ReachableChat], othersGateways: [] }), post: async () => ({ ok: true }), readFiles: async () => ({ files: [] }) },
    );
    expect(mine.gate!({ to: "telegram:main:814", text: "Ini.", path: "laporan.pdf" }, ctx)).toEqual({
      action: "refuse",
      reason: "that is the chat you are in: answer there in your reply, and send a file there with no `to`",
    });
    expect(tool.definition.name).toBe("send");
  });
});

describe("who is asked", () => {
  const path = join(DIR, "laporan.pdf");

  test("a file into this chat is the agent's own list's to decide: nobody is asked unless it names `send`", () => {
    const { tool } = both();
    expect(toolset(tool, []).gate("send", { path }, ctx)).toEqual({ action: "run", via: "ceiling" });
    expect(toolset(tool, ["send"]).gate("send", { path }, ctx)).toMatchObject({ action: "ask" });
  });

  test("a message to another chat is asked about whatever the list says, and never granted for good", () => {
    const { tool } = both();
    for (const list of [[], ["send"]]) {
      expect(toolset(tool, list).gate("send", { to: "keluarga besar", text: "Rapat jam 7." }, ctx)).toMatchObject({ action: "ask", grantable: false });
    }
  });

  test("the call for the list sends nothing, so nobody is asked even where the list names `send`", () => {
    const { tool } = both();
    expect(toolset(tool, ["send"]).gate("send", {}, ctx)).toEqual({ action: "run", via: "ceiling" });
    expect(toolset(tool, ["send"]).gate("send", { text: "Halo." }, ctx)).toEqual({ action: "run", via: "ceiling" });
  });
});

describe("where no other chat is reached", () => {
  const sent: Attachment[] = [];
  const alone = createSendTool({ send: async (_ctx, file) => (sent.push(file), { ids: ["m1"], delivered: true }), maxBytes: 1024 * 1024 });
  const properties = Object.keys((alone.definition.parameters as { properties: Record<string, unknown> }).properties);

  test("the tool has no `to`, and its words name no other chat", () => {
    expect(properties).not.toContain("to");
    expect(properties).toEqual(expect.arrayContaining(["text", "path", "paths", "url"]));
    expect(alone.definition.description).not.toContain("another");
  });

  test("a `to` given all the same sends nothing: its file is not put in this chat for the one it named", async () => {
    const result = await alone.execute({ to: "keluarga besar", path: join(DIR, "laporan.pdf"), text: "Ini." }, ctx);
    expect(result).toMatchObject({ isError: true });
    expect(result.content).toStartWith("Nothing was sent: you reach no other chat from here");
    expect(await alone.execute({}, ctx)).toMatchObject({ isError: true });
    expect(sent).toEqual([]);
  });
});

test("the two names it had are answered with how each is made now", () => {
  expect(RETIRED_TOOLS.send_file).toEqual({ now: "send", how: "`send` with the file and no `to`" });
  expect(RETIRED_TOOLS.send_message).toEqual({ now: "send", how: "`send` with `to`" });
});
