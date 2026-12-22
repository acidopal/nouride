/**
 * `nouride agent machine-group add|rm|list`: the group sent with the agent, what the daemon said printed as it said
 * it, the list as the pack has it, and a missing word no request at all.
 */

import { describe, expect, test } from "bun:test";
import type { Client } from "@nouride/cli-kit";
import { machineGroupCommand } from "../src/commands/agent-machine-group.ts";

function fakeClient(listed: { groups: string[]; given: boolean } = { groups: [], given: true }): Client & { sent: unknown[] } {
  const sent: unknown[] = [];
  const changed = (group: string, said: string) => ({ ok: true, group, groups: [group], said });
  return {
    sent,
    get: async <T>(path: string) => (sent.push(["GET", path]), listed as T),
    post: async <T>(path: string, body: { group: string }) => (sent.push(["POST", path, body]), changed(body.group, `Nadine is in this machine's ${body.group} group now.`) as T),
    del: async <T>(path: string) => (sent.push(["DELETE", path]), changed("docker", "Nadine is out of this machine's docker group.") as T),
  } as unknown as Client & { sent: unknown[] };
}

/** What the command printed, and whether it ended in a usage error instead. */
async function run(client: Client, args: string[]): Promise<{ lines: string; refused: boolean }> {
  const lines: string[] = [];
  const log = console.log;
  const error = console.error;
  const exit = process.exit;
  console.log = (...parts: unknown[]) => void lines.push(parts.join(" "));
  console.error = () => {};
  process.exit = ((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as typeof process.exit;
  try {
    await machineGroupCommand(client, args);
    return { lines: lines.join("\n"), refused: false };
  } catch (err) {
    if (!String(err).includes("exit")) throw err;
    return { lines: lines.join("\n"), refused: true };
  } finally {
    console.log = log;
    console.error = error;
    process.exit = exit;
  }
}

describe("nouride agent machine-group", () => {
  test("add and rm send the group for the agent, and say what the daemon said", async () => {
    const client = fakeClient();
    expect((await run(client, ["add", "nadine", "docker"])).lines).toContain("Nadine is in this machine's docker group now.");
    expect((await run(client, ["rm", "nadine", "docker"])).lines).toContain("Nadine is out of this machine's docker group.");
    expect(client.sent).toEqual([
      ["POST", "/agents/nadine/machine-groups", { group: "docker" }],
      ["DELETE", "/agents/nadine/machine-groups?group=docker"],
    ]);
  });

  test("list: each group Nouride gave; none, with the way to give one; and an install where no agent has groups of its own", async () => {
    expect((await run(fakeClient({ groups: ["docker", "video"], given: true }), ["list", "nadine"])).lines).toMatch(/docker[\s\S]*video/);
    expect((await run(fakeClient(), ["list", "nadine"])).lines).toContain("nouride agent machine-group add nadine <group>");
    expect((await run(fakeClient({ groups: [], given: false }), ["list", "nadine"])).lines).toContain("the agents run as Nouride's own user");
  });

  test("no verb, a verb it has not, no agent or no group: a usage error and no request", async () => {
    const client = fakeClient();
    for (const args of [[], ["give", "nadine", "docker"], ["add"], ["add", "nadine"], ["rm", "nadine"], ["list"]]) expect({ args, refused: (await run(client, args)).refused }).toEqual({ args, refused: true });
    expect(client.sent).toEqual([]);
  });
});
