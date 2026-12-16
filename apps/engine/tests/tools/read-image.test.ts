/**
 * Pictures an agent did not receive in a message (`tools/builtins/read-image.ts`): a screenshot it took,
 * and an image a tool handed back.
 *
 * `read` refused every image as binary, so the skills that told an agent to look at its screenshot told it
 * to do something that failed. Each case is a way the picture must reach the model — or a way it must
 * say plainly that it did not.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { readFileBytes, realPath, removePath, writeFileAtomic, writeTextFile } from "@nouride/runtime";
import type { ImageRefPart, ToolContext } from "@nouride/shared";
import { ToolOutputSpill } from "@/modules/llm/spill.ts";
import { createReadTool } from "@/modules/tools/builtins/files.ts";
import { lookAtReturned, type ReadImages } from "@/modules/tools/builtins/read-image.ts";
import { tempDir } from "../helpers.ts";

const readTool = createReadTool();

/** A 1×1 PNG. */
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG = Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0));

let dir: string;
const ctx = (): ToolContext =>
  ({
    agentId: "nouva",
    sessionId: "s1",
    chatId: "c1",
    gateway: "web",
    gatewayId: "web:dashboard",
    senderId: "u1",
    chatType: "dm",
    workspaceDir: dir,
    agentDir: dir,
    workspaceRoots: [dir],
    scratchpadDir: join(dir, "scratch"),
    // As the executor hands it: the conversation's kept files, outside the agent's folder.
    keepPicture: (bytes: Uint8Array, extension: string) => new ToolOutputSpill(join(dir, "..", `${dir.split("/").pop()}-kept`)).keepPicture({ agentId: "nouva", sessionId: "s1" }, bytes, extension),
    signal: new AbortController().signal,
  }) as ToolContext;
const keptDir = () => join(dir, "..", `${dir.split("/").pop()}-kept`);
const PNG_SHA256 = createHash("sha256").update(PNG).digest("hex");

const described: string[] = [];
const images = (mode: "native" | "described" | "off", maxBytes = 8 * 1024 * 1024): ReadImages => ({
  mode: () => mode,
  describe: async (_ctx, input) => {
    described.push(input.mimeType);
    return { description: "a single grey pixel" };
  },
  maxBytes: () => maxBytes,
});

beforeEach(async () => {
  dir = tempDir("read-image");
  described.length = 0;
  await writeFileAtomic(join(dir, "shot.png"), PNG);
  await writeTextFile(join(dir, "notes.md"), "the button is top right\n");
});
afterEach(() => {
  removePath(dir);
  removePath(keptDir());
});

describe("read, on a picture, called by a coding CLI over MCP", () => {
  test("answers in words that the CLI's own reader shows it: a reply over MCP carries text alone, and a picture promised would never come", async () => {
    const result = await createReadTool(images("native")).execute({ path: "shot.png" }, { ...ctx(), lent: true } as ToolContext);
    expect(result.isError).toBe(false);
    expect(result.media ?? []).toEqual([]);
    expect(String(result.content)).toContain("is a picture, and a reply to your CLI carries text alone. Open it with your own file-reading tool, which shows a picture as a picture.");
    expect(String(result.content)).not.toContain("the picture follows these results");
  });

  test("a picture this install describes in words is still described to it: that is text", async () => {
    const result = await createReadTool(images("described")).execute({ path: "shot.png" }, { ...ctx(), lent: true } as ToolContext);
    expect(String(result.content)).toContain("a single grey pixel");
  });
});

describe("read, on a picture", () => {
  test("puts it in front of the model, named by its path and held as a copy of the bytes it was", async () => {
    const result = await createReadTool(images("native")).execute({ path: "shot.png" }, ctx());

    expect(result.isError).toBe(false);
    expect(String(result.content)).toContain("the picture follows these results");
    const [picture] = (result.media ?? []) as ImageRefPart[];
    // Resolved, as every path `read` opens is — on macOS the temp dir is a symlink into /private.
    const path = realPath(join(dir, "shot.png"));
    const copy = join(realPath(keptDir()), "nouva", "s1", `picture-${PNG_SHA256}.png`);
    expect(picture).toEqual({ type: "image_ref", ref: `file:${path}`, localPath: copy, kept: PNG_SHA256, mimeType: "image/png", filename: "shot.png" });
    expect(await readFileBytes(copy)).toEqual(PNG);
  });

  test("the file written again under the same name is another picture: the first copy stays what it was", async () => {
    const read = createReadTool(images("native"));
    const [first] = ((await read.execute({ path: "shot.png" }, ctx())).media ?? []) as ImageRefPart[];
    const other = Uint8Array.from([...PNG, 0]);
    await writeFileAtomic(join(dir, "shot.png"), other);
    const [second] = ((await read.execute({ path: "shot.png" }, ctx())).media ?? []) as ImageRefPart[];
    expect(second!.ref).toBe(first!.ref);
    expect(second!.localPath).not.toBe(first!.localPath);
    expect(await readFileBytes(first!.localPath)).toEqual(PNG);
    expect(await readFileBytes(second!.localPath)).toEqual(other);
    // And the same bytes opened again are the copy there is.
    await writeFileAtomic(join(dir, "shot.png"), PNG);
    const [third] = ((await read.execute({ path: "shot.png" }, ctx())).media ?? []) as ImageRefPart[];
    expect(third).toEqual(first);
  });

  test("asks the image model when the conversation model cannot look", async () => {
    const result = await createReadTool(images("described")).execute({ path: "shot.png" }, ctx());

    expect(result.isError).toBe(false);
    expect(result.media).toBeUndefined();
    expect(String(result.content)).toContain("a single grey pixel");
    expect(described).toEqual(["image/png"]);
  });

  test("says it was not read when the daemon reads no images", async () => {
    const result = await createReadTool(images("off")).execute({ path: "shot.png" }, ctx());

    expect(result.isError).toBe(true);
    expect(String(result.content)).toContain("`[media] read_images` switched off");
  });

  test("a picture too heavy to send is refused with how to make a smaller one, not sent and dropped", async () => {
    const result = await createReadTool(images("native", 10)).execute({ path: "shot.png" }, ctx());

    expect(result.isError).toBe(true);
    expect(String(result.content)).toContain("smaller copy");
    expect(result.media).toBeUndefined();
  });

  test("a format no model takes is refused with the conversion, as before", async () => {
    await writeFileAtomic(join(dir, "scan.tiff"), PNG);
    const result = await createReadTool(images("native")).execute({ path: "scan.tiff" }, ctx());

    expect(result.isError).toBe(true);
    expect(String(result.content)).toContain("convert this one first");
  });

  test("several paths at once: the text and the picture, both", async () => {
    const result = await createReadTool(images("native")).execute({ paths: ["notes.md", "shot.png"] }, ctx());

    expect(result.isError).toBe(false);
    expect(String(result.content)).toContain("the button is top right");
    expect((result.media ?? []).map((part) => (part as ImageRefPart).filename)).toEqual(["shot.png"]);
  });

  test("one call opens every picture it is given — there is no count (0.8.12)", async () => {
    // It opened four and named the rest; pictures have no limit.
    const names = Array.from({ length: 8 }, (_, i) => `still-${i}.png`);
    for (const name of names) await writeFileAtomic(join(dir, name), PNG);
    const result = await createReadTool(images("native")).execute({ paths: ["notes.md", ...names] }, ctx());

    expect(result.isError).toBe(false);
    expect((result.media ?? []).map((part) => (part as ImageRefPart).filename)).toEqual(names);
    expect(String(result.content)).toContain("the button is top right");
    expect(String(result.content)).not.toContain("Not opened");
  });

  test("outside the workspace is still outside — a picture is no way around the roots", async () => {
    await expect(createReadTool(images("native")).execute({ path: "/etc/hosts.png" }, ctx())).rejects.toThrow(/escapes workspace|outside/);
  });

  test("a reader built without the daemon's answers refuses it, as it always did", async () => {
    const result = await readTool.execute({ path: "shot.png" }, ctx());

    expect(result.isError).toBe(true);
    expect(result.media).toBeUndefined();
  });
});

describe("a picture a tool returned", () => {
  test("is saved in the scratchpad and shown, so it can be read again later", async () => {
    const shown = await lookAtReturned(images("native"), ctx(), "browser__screenshot", [
      { data: PNG_BASE64, mimeType: "image/png" },
      { data: "AAAA", mimeType: "image/svg+xml" },
    ]);

    expect(shown.media).toHaveLength(1);
    const [picture] = shown.media;
    // Named by the file in the scratchpad, which the agent can open again; sent from the copy kept of it.
    expect(picture!.ref.startsWith(`file:${join(dir, "scratch", "tool-images", "browser__screenshot-")}`)).toBe(true);
    expect(await readFileBytes(picture!.ref.slice("file:".length))).toEqual(PNG);
    expect(picture!.localPath).toBe(join(realPath(keptDir()), "nouva", "s1", `picture-${PNG_SHA256}.png`));
    expect(await readFileBytes(picture!.localPath)).toEqual(PNG);
    expect(shown.lines[0]).toContain("the picture follows these results");
    // A format no model takes is said, not silently dropped.
    expect(shown.lines[1]).toContain("image/svg+xml");
  });
});
