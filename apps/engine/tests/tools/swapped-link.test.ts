/**
 * A link swapped in between a file tool's check and its read. The tools resolved a path inside the agent's
 * folders and then read it by path again: an agent that kept swapping a file of its own for a link to another folder's,
 * or a folder of its own for a link to another, had the daemon read through the link whenever a swap fell between the
 * two. Now each opens the file once, without following a last link, and reads through what it opened, beneath the
 * agent's folders as the kernel says (`openBeneath`).
 *
 * The swaps are made by another process, as fast as it can, while `read`, `edit` and `grep` run: nothing from the
 * other folder may come back, and reads of the file as it is inside still do; nor may `send_file` send it.
 * `memory_write`'s file and a picture `read` opened read through the same `openBeneath`, held here on its own.
 */

import { afterEach, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { closeBeneath, openBeneath, readBeneath } from "@nouride/runtime";
import type { ToolContext } from "@nouride/shared";
import type { Attachment } from "@nouride/shared";
import { createSendFileTool } from "@/modules/tools/builtins/attach.ts";
import { withFileLock } from "@/commons/file-lock.ts";
import { eventually } from "../wait.ts";
import { createReadTool, editTool, writeTool } from "@/modules/tools/builtins/files.ts";
import { grepTool } from "@/modules/tools/builtins/search.ts";

const SECRET = "OUTSIDE-SECRET-4711";
const dirs: string[] = [];
let swapper: ChildProcess | null = null;

/** The swapping process ended, and waited for. */
async function stopSwapping(): Promise<void> {
  const running = swapper;
  swapper = null;
  if (!running || running.exitCode !== null) return;
  const ended = new Promise((resolve) => running.once("exit", resolve));
  running.kill();
  await ended;
}

afterEach(async () => {
  await stopSwapping();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** The agent's folder `ws` with `x` and `d/f.txt`, another folder `out` with the same names holding the secret. */
function world(): { ws: string; out: string; ctx: ToolContext } {
  const base = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "swapped-"));
  dirs.push(base);
  const ws = join(base, "ws");
  const out = join(base, "out");
  mkdirSync(join(ws, "d"), { recursive: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(ws, "x"), "inside\n");
  writeFileSync(join(ws, "d", "f.txt"), "inside\n");
  writeFileSync(join(out, "secret.txt"), `${SECRET}\n`);
  writeFileSync(join(out, "f.txt"), `${SECRET}\n`);
  const ctx = {
    agentId: "nouva", sessionId: "s", chatId: "c", gateway: "web", gatewayId: "web", senderId: "u",
    workspaceDir: ws, agentDir: join(base, "pack"), workspaceRoots: [ws], ownFolders: [], signal: new AbortController().signal,
  } as unknown as ToolContext;
  return { ws, out, ctx };
}

/** What a call came back with, a refusal thrown as the executor would say it, as one text. */
async function answerOf(call: Promise<{ content: unknown }>): Promise<string> {
  try {
    return String((await call).content);
  } catch (err) {
    return String((err as { userMessage?: string }).userMessage ?? err);
  }
}

/**
 * `x` flipped between a file and a link to the secret, renamed over; the folder `d` itself moved aside for a link to
 * `out` and back, so the path a check resolved inside it later leads out. In a process of its own (Bun, so it runs
 * wherever the tests do), as fast as it goes.
 */
function swapping(ws: string, out: string): void {
  const script = `
    const { renameSync, symlinkSync, unlinkSync, writeFileSync } = require("node:fs");
    const at = (name) => ${JSON.stringify(ws)} + "/" + name;
    for (;;) {
      try {
        symlinkSync(${JSON.stringify(`${out}/secret.txt`)}, at(".l")); renameSync(at(".l"), at("x"));
        writeFileSync(at(".f"), "inside\\n"); renameSync(at(".f"), at("x"));
        renameSync(at("d"), at(".dsave")); symlinkSync(${JSON.stringify(out)}, at("d"));
        unlinkSync(at("d")); renameSync(at(".dsave"), at("d"));
      } catch {}
    }`;
  swapper = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
}

test.skipIf(process.platform !== "linux")("nothing a link swapped in points at is read: read, edit and grep, a thousand times", async () => {
  const { ws, out, ctx } = world();
  swapping(ws, out);
  const read = createReadTool();
  let inside = 0;
  for (let i = 0; i < 1000; i += 1) {
    for (const path of ["x", "d/f.txt"]) {
      const answer = await answerOf(read.execute({ path }, ctx));
      expect(answer).not.toContain(SECRET);
      if (answer.includes("inside")) inside += 1;
    }
    if (i % 4 === 0) {
      const found = await answerOf(grepTool.execute({ pattern: "SECRET|inside" }, ctx));
      expect(found).not.toContain(SECRET);
    }
  }
  // An edit is made against what it read: an edit of the other folder's text, read through the link, would write the
  // rest of it ("-SECRET-4711") into the agent's own file. Nothing of it may be found there, nor the other folder changed.
  for (let i = 0; i < 1000; i += 1) {
    const answer = await answerOf(editTool.execute({ path: "d/f.txt", old_string: "OUTSIDE", new_string: "taken" }, ctx));
    expect(answer).not.toContain("4711");
  }
  await stopSwapping();
  const written = spawnSync("grep", ["-rl", "4711", ws]).stdout.toString();
  expect(written).toBe("");
  expect(readFileSync(join(out, "f.txt"), "utf8")).toBe(`${SECRET}\n`);
  // Nor is it sent to a chat.
  const sent: Attachment[] = [];
  const send = createSendFileTool({ send: async (_ctx, file) => (sent.push(file), { ids: ["m"], delivered: true }), maxBytes: 1024 });
  for (let i = 0; i < 300; i += 1) for (const path of ["x", "d/f.txt"]) await answerOf(send.execute({ path }, ctx));
  expect(sent.some((file) => new TextDecoder().decode(file.buffer).includes(SECRET))).toBe(false);
  expect(sent.length).toBeGreaterThan(50);
  // Not a test that passes by reading nothing: the file as it is inside is read, often.
  expect(inside).toBeGreaterThan(200);
}, 120_000);

test("an edit checked while its folder was its own, and read once the folder is a link out, reads nothing there", async () => {
  // Each call checks its path as it is made, then waits for the file's lock; the folder is made a link out meanwhile.
  const { ws, out, ctx } = world();
  const path = realpathSync(join(ws, "d", "f.txt"));
  let release: (() => void) | null = null;
  const held = withFileLock(path, () => new Promise<void>((resolve) => (release = resolve)));
  await eventually(() => release !== null, 2_000, "the file's lock held");
  const editing = answerOf(editTool.execute({ path: "d/f.txt", old_string: "OUTSIDE", new_string: "taken" }, ctx));
  const appending = answerOf(writeTool.execute({ path: "d/f.txt", content: "more", append: true }, ctx));
  renameSync(join(ws, "d"), join(ws, "d-moved"));
  symlinkSync(out, join(ws, "d"));
  release!();
  await held;
  expect(await editing).toContain("changed while it was read");
  expect(await appending).toContain("changed while it was read");
  expect(readFileSync(join(out, "f.txt"), "utf8")).toBe(`${SECRET}\n`);
  expect(spawnSync("grep", ["-rl", "4711", ws]).stdout.toString()).toBe("");
});

test("a file is opened beneath its folders or not at all, and read through what was opened", () => {
  const { ws, out } = world();
  const opened = openBeneath([ws], join(ws, "x"));
  expect(typeof opened).toBe("object");
  if (typeof opened === "object") {
    // Renamed over after it was opened: what was opened is still what is read.
    writeFileSync(join(ws, ".new"), "replaced\n");
    renameSync(join(ws, ".new"), join(ws, "x"));
    expect(new TextDecoder().decode(readBeneath(opened))).toBe("inside\n");
    closeBeneath(opened);
  }
  expect(openBeneath([ws], join(ws, "nothing"))).toBe("missing");
  // A link where a file was: refused, never followed.
  rmSync(join(ws, "x"));
  symlinkSync(join(out, "secret.txt"), join(ws, "x"));
  expect(openBeneath([ws], join(ws, "x"))).toBe("moved");
  // A folder on the way that is a link out: what was opened is outside, and refused.
  rmSync(join(ws, "d"), { recursive: true });
  symlinkSync(out, join(ws, "d"));
  expect(openBeneath([ws], join(ws, "d", "f.txt"))).toBe("moved");
  // The same file, named beneath a folder that holds it: read.
  const there = openBeneath([out], join(out, "f.txt"));
  expect(typeof there).toBe("object");
  if (typeof there === "object") closeBeneath(there);
});
