/**
 * An install as the release before left it: agents whose `config.toml` names tools by the names they had, and standing
 * grants under those names. It starts on this build (`boot/tool-renames.ts`): its agents load, their lists hold the new
 * names, and each grant is either written over to the tool that does its work or deleted so the person is asked once
 * more. The rows are inserted as raw SQL, as `upgrade.test.ts` does: the store is not what wrote them.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AgentRegistry } from "@nouride/persona";
import { toolGrantKey } from "@nouride/policy";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { migrate } from "@/db/index.ts";
import { renameRetiredTools } from "@/boot/tool-renames.ts";
import { ToolGrantStore } from "@/modules/tools/tool-grants.store.ts";
import { tempDir } from "../temp-dirs.ts";

let db: SqliteDb;
let agentsDir: string;
const WORKSPACE = "/srv/agents/nova/workspace";

beforeEach(async () => {
  const root = tempDir("upgrade-tool-names");
  db = openDatabase(join(root, "nouride.db"));
  await migrate(db);
  agentsDir = join(root, "agents");
  const packs: Record<string, string> = {
    nova: '[llm]\nprovider = "p"\nmodel = "m"\n\n[tools]\nenabled = ["read", "exec", "multi_edit", "memory_search", "memory_read", "send_file", "plan", "update"]\napproval_required = ["exec", "multi_edit", "send_message"]\nblocked = ["send_file"]\n',
    kit: '[llm]\nprovider = "p"\nmodel = "m"\n\n[tools]\nenabled = ["*"]\n',
  };
  for (const [id, toml] of Object.entries(packs)) {
    mkdirSync(join(agentsDir, id), { recursive: true });
    writeFileSync(join(agentsDir, id, "config.toml"), toml);
    writeFileSync(join(agentsDir, id, "IDENTITY.md"), `# IDENTITY\n- Name: ${id}\n`);
  }
});

afterEach(() => db.close());

/** A live grant row as the release before wrote it: its key made from the old tool's name. */
function grant(id: string, agent: string, tool: string, scope = WORKSPACE, key = toolGrantKey({ agentId: agent, tool, scopeDir: scope }), revokedAt: number | null = null): void {
  db.prepare("INSERT INTO tool_grants (id, grant_key, agent_id, tool, scope_dir, created_at, created_by, revoked_at) VALUES (?, ?, ?, ?, ?, 1, 'person', ?)").run(id, key, agent, tool, scope, revokedAt);
}
const rowsOf = () => Object.fromEntries(db.prepare<{ id: string; tool: string; grant_key: string }>("SELECT id, tool, grant_key FROM tool_grants").all().map((row) => [row.id, row]));

describe("an install left by the release before, started on this build", () => {
  test("its agents load with the new names on every list", async () => {
    const llmDefaults = { provider: "p", model: "m", maxTokens: 1000, temperature: 0.5 };
    expect((await AgentRegistry.create({ agentsDir, llmDefaults, knownProviders: ["p"] })).get("nova")).toBeUndefined();
    expect(await renameRetiredTools({ agentsDir, db })).toEqual(["nova"]);
    const nova = (await AgentRegistry.create({ agentsDir, llmDefaults, knownProviders: ["p"] })).get("nova")?.config.tools;
    expect(nova).toMatchObject({ enabled: ["read", "exec", "edit", "memory", "send", "notes"], approvalRequired: ["exec", "edit"], blocked: ["send"] });
  });

  test("a grant for multi_edit becomes the same grant for edit, and every other old tool's is deleted", async () => {
    grant("g_multi", "nova", "multi_edit");
    // Each in a place of its own: a row that was rewritten could not then be taken for a deleted one by a key already held.
    grant("g_file", "nova", "send_file", "/srv/agents/nova/a");
    grant("g_skill", "nova", "skill_create", "/srv/agents/nova/b");
    grant("g_memory", "nova", "memory_search", "/srv/agents/nova/c");
    grant("g_update", "nova", "update", "/srv/agents/nova/d");
    grant("g_other", "kit", "multi_edit", "/srv/agents/kit/workspace");
    grant("g_write", "nova", "write");
    grant("g_revoked", "nova", "send_file", WORKSPACE, "revoked-key", 5);
    await renameRetiredTools({ agentsDir, db });

    const rows = rowsOf();
    expect(Object.keys(rows).sort()).toEqual(["g_multi", "g_other", "g_revoked", "g_write"]);
    expect(rows.g_multi).toMatchObject({ tool: "edit", grant_key: toolGrantKey({ agentId: "nova", tool: "edit", scopeDir: WORKSPACE }) });
    expect(rows.g_other).toMatchObject({ tool: "edit", grant_key: toolGrantKey({ agentId: "kit", tool: "edit", scopeDir: "/srv/agents/kit/workspace" }) });
    // What is not one of the old tools, and what was revoked already, is as it was.
    expect(rows.g_write?.tool).toBe("write");
    expect(rows.g_revoked?.tool).toBe("send_file");
    // The gate asks the store for the keys it holds: the edit one is there, and no key for the old tool is.
    const live = new ToolGrantStore({ db }).liveKeys("nova");
    expect(live.has(toolGrantKey({ agentId: "nova", tool: "edit", scopeDir: WORKSPACE }))).toBe(true);
    expect(live.has(toolGrantKey({ agentId: "nova", tool: "multi_edit", scopeDir: WORKSPACE }))).toBe(false);
    expect(live.has(toolGrantKey({ agentId: "nova", tool: "send", scopeDir: WORKSPACE }))).toBe(false);
  });

  test("a multi_edit grant beside a live edit grant for the same place is deleted, and a row whose key is not its own is deleted", async () => {
    grant("g_multi", "nova", "multi_edit");
    grant("g_edit", "nova", "edit");
    grant("g_forged", "nova", "multi_edit", "/elsewhere", "not-the-key");
    await renameRetiredTools({ agentsDir, db });
    expect(Object.keys(rowsOf())).toEqual(["g_edit"]);
  });

  test("a second start changes nothing", async () => {
    grant("g_multi", "nova", "multi_edit");
    await renameRetiredTools({ agentsDir, db });
    const once = rowsOf();
    expect(await renameRetiredTools({ agentsDir, db })).toEqual([]);
    expect(rowsOf()).toEqual(once);
  });
});
