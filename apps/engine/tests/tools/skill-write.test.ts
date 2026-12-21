/**
 * `skill_write`, the one tool: a new skill with no `why`, a correction to one there is with it.
 *
 * Two tools did this, and a model chose between them before it knew which its case was. Each test here is one way the
 * single call is read: who is asked, what is written, and what the schema offers where no review is wired.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Tool, ToolContext } from "@nouride/shared";
import { RETIRED_TOOLS } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { createSkillWriteTool } from "@/modules/tools/builtins/skill-write.ts";
import { resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent } from "../helpers.ts";

const DIR = mkdtempSync(join(tmpdir(), "nouride-skill-write-"));
afterAll(() => rmSync(DIR, { recursive: true, force: true }));

const ctx = { agentId: "nouva", gatewayId: "telegram:main", chatId: "814", senderId: "814", callId: "c1" } as ToolContext;
const NEW = { name: "release-checklist", description: "Use when tagging a release.", body: "1. Run the tests.\n2. Check the changelog." };
const CORRECTION = { name: "release-checklist", why: "the changelog step was missing and I hit it", body: "1. Run the tests.\n2. Check the changelog.\n3. Tag." };

/** The tool over its own pool, and the proposals the review was handed. */
function built(withReview: boolean) {
  const dir = mkdtempSync(join(DIR, "pool-"));
  const proposed: Record<string, unknown>[] = [];
  const reflection = withReview ? { propose: async (input: Record<string, unknown>) => (proposed.push(input), { ok: true, draft: { id: "drf_1" } }) } : undefined;
  const tool = createSkillWriteTool({ registry: { reloadAll: async () => {} } as never, agentsDir: dir }, reflection as never);
  return { tool, dir, proposed };
}

const toolset = (tool: Tool, approvalRequired: string[]) =>
  resolveToolset(fakeAgent({ config: { ...fakeAgent().config, tools: { enabled: ["skill_write"], approvalRequired, blocked: [] } } }), new Map([["skill_write", tool]]), DEFAULT_CONFIG.security);

describe("a call without `why` is a new skill", () => {
  test("it writes the skill, and the agent's own list decides who is asked", async () => {
    const { tool, dir } = built(true);
    expect(toolset(tool, []).gate("skill_write", NEW, ctx)).toEqual({ action: "run", via: "ceiling" });
    expect(toolset(tool, ["skill_write"]).gate("skill_write", NEW, ctx)).toMatchObject({ action: "ask" });
    const result = await tool.execute(NEW, ctx);
    expect(result.isError).toBe(false);
    expect(existsSync(join(dir, "skills", "release-checklist", "SKILL.md"))).toBe(true);
  });

  test("a taken name is refused, and the refusal says a correction is the same call with `why`", async () => {
    const { tool } = built(true);
    await tool.execute(NEW, ctx);
    const again = await tool.execute({ ...NEW, body: "different" }, ctx);
    expect(again.isError).toBe(true);
    expect(again.content).toContain("already exists");
    expect(again.content).toContain("this same call with `why`");
  });

  test("where no review is wired the refusal does not point at a `why` it does not have", async () => {
    const { tool } = built(false);
    await tool.execute(NEW, ctx);
    const again = await tool.execute(NEW, ctx);
    expect(again.isError).toBe(true);
    expect(again.content).not.toContain("`why`");
  });
});

describe("a call with `why` is a correction", () => {
  test("it proposes a draft, writes nothing and asks nobody, even where the list names `skill_write`", async () => {
    const { tool, dir, proposed } = built(true);
    const result = await tool.execute(CORRECTION, ctx);
    expect(result.isError).toBe(false);
    expect(result.page).toBe("/skills");
    expect(proposed).toMatchObject([{ target: "release-checklist", why: CORRECTION.why, agentId: "nouva" }]);
    expect(existsSync(join(dir, "skills"))).toBe(false);
    for (const list of [[], ["skill_write"]]) {
      expect(toolset(tool, list).gate("skill_write", CORRECTION, ctx)).toEqual({ action: "run", via: "ceiling" });
    }
  });
});

describe("where no review is wired", () => {
  test("`why` is not in the schema or the description, and a call with it is refused in one sentence", async () => {
    const { tool, dir } = built(false);
    const schema = JSON.stringify(tool.definition);
    expect(schema).not.toContain("why");
    expect(schema).not.toContain("replaces");
    expect((tool.definition.parameters as { required: string[] }).required).toEqual(["name", "description", "body"]);
    const result = await tool.execute(CORRECTION, ctx);
    expect(result).toMatchObject({ isError: true });
    expect(result.content).toContain("nothing is kept for review");
    expect(existsSync(join(dir, "skills"))).toBe(false);
  });

  test("where it is wired, `why` and `replaces` are in both", () => {
    const { tool } = built(true);
    const properties = Object.keys((tool.definition.parameters as { properties: object }).properties);
    expect(properties).toEqual(expect.arrayContaining(["why", "replaces"]));
    expect(tool.definition.description).toContain("`why`");
  });
});

test("the two names it had are answered with how each is made now", () => {
  expect(RETIRED_TOOLS.skill_create).toEqual({ now: "skill_write", how: "`skill_write`" });
  expect(RETIRED_TOOLS.skill_improve).toEqual({ now: "skill_write", how: "`skill_write` with `why`" });
});
