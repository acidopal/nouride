/**
 * A path a coding CLI gives a lent tool is its own: relative to the folder it works in, as its own file tools read it.
 * Read from the shared folder a model of ours is told of, `send_file` refused `personal/car/brv-pertalite-qr.jpg` and
 * `scratch/ktp.jpg` as missing, three times on the box, while the file sat in the agent's own folder.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Attachment } from "@nouride/shared";
import { ToolCaller } from "@/modules/llm/executor/tool-caller.ts";
import { createSendFileTool } from "@/modules/tools/builtins/attach.ts";
import { fakeAgent } from "../helpers.ts";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function setup() {
  const root = mkdtempSync(join(tmpdir(), "nouride-lent-path-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const shared = join(root, "shared");
  const own = join(root, "private", "nouva");
  const mission = join(root, "private", "nouva", "missions", "msn_1", "worktree");
  for (const dir of [shared, join(own, "personal", "car"), join(mission, "out")]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(own, "personal", "car", "brv-pertalite-qr.jpg"), JPEG);
  writeFileSync(join(mission, "out", "chart.jpg"), JPEG);
  const sent: Attachment[] = [];
  const sendFile = createSendFileTool({ send: async (_ctx, file) => (sent.push(file), { ids: ["m1"], delivered: true }), maxBytes: 1_000_000, urlPolicy: { allowPrivate: false } });
  const toolset = { definitions: [sendFile.definition], get: () => sendFile, requiresApproval: () => false, parallelSafe: () => false, gate: () => ({ action: "allow" }), blockedPatterns: [] };
  const caller = new ToolCaller({} as never);
  const agent = fakeAgent();
  const run = (path: string, extra: { workdir?: string; lent?: boolean } = {}) => {
    const req = { toolset, agent, sessionId: "s", chatId: "c", gateway: "telegram", gatewayId: "telegram:nouva", senderId: "u", chatType: "dm", workspaceDir: shared, privateDir: own, ...(extra.workdir ? { workdir: extra.workdir } : {}) };
    return caller.run(req as never, { id: "c1", name: "send_file", arguments: { path } }, 4_000, undefined, extra.lent === false ? undefined : { lent: true });
  };
  return { run, sent, mission, shared };
}

describe("a coding CLI's relative path, in a lent tool", () => {
  test("is read from the agent's own folder, where the CLI works", async () => {
    const { run, sent } = setup();
    const result = await run("personal/car/brv-pertalite-qr.jpg");
    expect(result.isError).toBe(false);
    expect(sent.map((file) => file.filename)).toEqual(["brv-pertalite-qr.jpg"]);
  });

  test("in a mission, from the mission's folder", async () => {
    const { run, sent, mission } = setup();
    const result = await run("out/chart.jpg", { workdir: mission });
    expect(result.isError).toBe(false);
    expect(sent.map((file) => file.filename)).toEqual(["chart.jpg"]);
  });

  test("a model of ours: the shared folder first, as its prompt says, then its own, where the file is", async () => {
    // Read against the shared folder alone, a page the daemon's own notes name from the agent's folder
    // (`artifacts/<name>/<page>`) was "does not exist", and the send cost a second call with the full path.
    const { run, sent, shared } = setup();
    const result = await run("personal/car/brv-pertalite-qr.jpg", { lent: false });
    expect(result.isError).toBe(false);
    expect(sent.map((file) => file.size)).toEqual([JPEG.byteLength]);
    // The same name in both: the shared folder's, the one its prompt gives a relative path to.
    mkdirSync(join(shared, "personal", "car"), { recursive: true });
    writeFileSync(join(shared, "personal", "car", "brv-pertalite-qr.jpg"), new Uint8Array([...JPEG, 0, 0]));
    expect((await run("personal/car/brv-pertalite-qr.jpg", { lent: false })).isError).toBe(false);
    expect(sent.map((file) => file.size)).toEqual([JPEG.byteLength, JPEG.byteLength + 2]);
  });
});
