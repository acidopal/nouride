/**
 * `send` decides on the file it opened, and checks the daemon's own secrets as it checks the agent's. It judged a
 * credential file from the path checked before the open: a folder on the way swapped for a link after the check sent
 * `.docker/config.json` to the chat unmasked. And it checked a text file only for the agent's own credentials: a key
 * copied from the shared credentials folder into a text file went as it was.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Attachment, ToolContext } from "@nouride/shared";
import { sendTextFile } from "@/modules/tools/builtins/attach.ts";
import { createSendTool } from "@/modules/tools/builtins/send.ts";
import { everyDaemonValue } from "@/modules/tools/credential-files.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nouride-send-opened-")));
  dirs.push(dir);
  return dir;
};
const ctx = (dir: string): ToolContext =>
  ({ agentId: "nouva", sessionId: "s1", chatId: "c1", gateway: "telegram", gatewayId: "telegram:main", senderId: "u1", workspaceDir: dir, agentDir: dir, workspaceRoots: [dir], signal: new AbortController().signal }) as ToolContext;

function tool(sent: Attachment[], daemonValues?: () => Record<string, string>) {
  return createSendTool({
    send: async (_ctx, attachment) => (sent.push(attachment), { ids: ["m1"], delivered: true }),
    maxBytes: 1024 * 1024,
    urlPolicy: { allowPrivate: false },
    childEnv: () => ({}),
    ...(daemonValues ? { daemonValues } : {}),
  });
}

describe("a credential file", () => {
  test.skipIf(process.platform !== "linux")("judged on the file as opened, when a folder on the way is swapped for a link between the check and the open", async () => {
    // `a/config.json` names nothing secret; `.docker/config.json` is a credential file. With `a` flipping between a
    // folder of its own and a link to `.docker`, a send checked at `a/config.json` may open `.docker/config.json`.
    const dir = folder();
    mkdirSync(join(dir, "a"));
    mkdirSync(join(dir, ".docker"));
    writeFileSync(join(dir, "a", "config.json"), '{"plain": true}\n');
    writeFileSync(join(dir, ".docker", "config.json"), '{"auths": {"ghcr.io": {"auth": "ZG9ja2VyLXRva2VuLTAxMjM0NTY3ODk="}}}\n');
    const script = `
      const { renameSync, symlinkSync, unlinkSync } = require("node:fs");
      const at = (name) => ${JSON.stringify(dir)} + "/" + name;
      for (;;) { try { renameSync(at("a"), at(".save")); symlinkSync(at(".docker"), at("a")); unlinkSync(at("a")); renameSync(at(".save"), at("a")); } catch {} }`;
    const swapper = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
    try {
      const sent: Attachment[] = [];
      const send = tool(sent);
      let refusedAsCredential = 0;
      // On until the swapper is seen at work: 300 sends ended in 21 ms on CI, before its process had started.
      const until = Date.now() + 30_000;
      for (let i = 0; i < 300 || (refusedAsCredential === 0 && Date.now() < until); i += 1) {
        const result = await send.execute({ path: "a/config.json" }, ctx(dir)).then((r) => String(r.content), (err: unknown) => String(err));
        if (result.includes("credential")) refusedAsCredential += 1;
      }
      // Nothing of the credential file reached the chat.
      expect(sent.some((attachment) => new TextDecoder().decode(attachment.buffer).includes("auths"))).toBe(false);
      // Not a test that passes by never reaching the other file.
      expect(refusedAsCredential).toBeGreaterThan(0);
    } finally {
      const ended = new Promise((resolve) => swapper.once("exit", resolve));
      swapper.kill();
      await ended;
    }
  }, 60_000);
});

describe("the daemon's own secrets", () => {
  const KEY = "nr-daemon-key-0123456789abcdef";

  test("a text file holding one of their values is refused, as one holding the agent's own is", async () => {
    const dir = folder();
    writeFileSync(join(dir, "notes.txt"), `copied: ${KEY}\n`);
    const sent: Attachment[] = [];
    const refused = await tool(sent, () => ({ NOUGATE_KEY: KEY })).execute({ path: "notes.txt" }, ctx(dir));
    expect(String(refused.content)).toContain("contains the value of a credential");
    expect(sent).toEqual([]);
    // Without them the same file goes: the check is what refused it.
    expect((await tool(sent).execute({ path: "notes.txt" }, ctx(dir))).isError).toBeFalsy();
  });

  test("its own beside the store's, and what was sent in chat: each refuses a text file holding it", async () => {
    const dir = folder();
    const values = everyDaemonValue(() => ({ STORE_KEY: "nr-store-value-0123456789" }), () => ({ CONTROL_TOKEN: KEY }), { values: () => ({ SENT_1: "nr-sent-value-9876543210" }) });
    const sent: Attachment[] = [];
    for (const held of [KEY, "nr-sent-value-9876543210", "nr-store-value-0123456789"]) {
      writeFileSync(join(dir, "copy.txt"), `pasted ${held}\n`);
      const refused = await tool(sent, values).execute({ path: "copy.txt" }, ctx(dir));
      expect(String(refused.content)).toContain("contains the value of a credential");
    }
    expect(sent).toEqual([]);
  });

  test("an agent's variable named as one of the daemon's hides nothing of the daemon's value", async () => {
    const dir = folder();
    writeFileSync(join(dir, "notes.txt"), `copied: ${KEY}\n`);
    const sent: Attachment[] = [];
    const send = createSendTool({
      send: async (_ctx, attachment) => (sent.push(attachment), { ids: ["m1"], delivered: true }),
      maxBytes: 1024 * 1024,
      urlPolicy: { allowPrivate: false },
      childEnv: () => ({ NOUGATE_KEY: "the-agents-own-value-1234" }),
      daemonValues: () => ({ NOUGATE_KEY: KEY }),
    });
    expect(String((await send.execute({ path: "notes.txt" }, ctx(dir))).content)).toContain("contains the value of a credential");
    expect(sent).toEqual([]);
  });

  test("a key of the daemon's is matched whole: a file holding any PEM block goes, one holding a line of the key does not", async () => {
    // A private key kept whole was matched by its first eight characters, its PEM header's, and every text file with
    // a public certificate in it was refused as holding a credential.
    const line = "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB";
    const key = `-----BEGIN OPENSSH PRIVATE KEY-----\n${line}\n-----END OPENSSH PRIVATE KEY-----`;
    const values = () => ({ "id_ed25519#1": key, "id_ed25519#2": line });
    const dir = folder();
    writeFileSync(join(dir, "cert.txt"), "-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ0VSVA==\n-----END CERTIFICATE-----\n");
    writeFileSync(join(dir, "copied.txt"), `the key: ${line}\n`);
    const sent: Attachment[] = [];
    expect((await tool(sent, values).execute({ path: "cert.txt" }, ctx(dir))).isError).toBeFalsy();
    expect(String((await tool(sent, values).execute({ path: "copied.txt" }, ctx(dir))).content)).toContain("contains the value of a credential");
    expect(sent.map((one) => one.filename)).toEqual(["cert.txt"]);
  });

  test("a report written from text too", async () => {
    const sent: Attachment[] = [];
    const options = { send: async (_ctx: ToolContext, attachment: Attachment) => (sent.push(attachment), { ids: ["m1"], delivered: true }), maxBytes: 1024, daemonValues: () => ({ NOUGATE_KEY: KEY }) };
    expect(await sendTextFile(options, ctx(folder()), "report.md", `the key is ${KEY}`)).toBe("it holds the value of a credential, and a file sent to a chat goes as it is: nothing can mask it there.");
    expect(sent).toEqual([]);
  });
});
