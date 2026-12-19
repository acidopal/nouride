/**
 * What the harness tells an agent a skill is (0.7.27).
 *
 * It used to say "when you work something out that took effort and will recur, write it as a skill rather than only
 * answering" — and agents asked to save one task's steps wrote a skill named after the task. A prompt is behaviour, so
 * the words that carry the rule are asserted: a procedure for a kind of task, not one task; where a task stands and
 * facts about hosts, accounts and people go elsewhere.
 */

import { expect, test } from "bun:test";
import { renderCli } from "@/modules/llm/prompt/harness-cli.ts";
import { renderMemory } from "@/modules/llm/prompt/harness-memory.ts";
import { renderSkillPolicy } from "@/modules/llm/prompt/harness-skills.ts";
import type { HarnessView } from "@/modules/llm/prompt/types.ts";

function memory(toolNames: string[]): string {
  const view = {
    ctx: { harness: { approvalAvailable: true, approvalRequired: [], keepsNotes: toolNames.includes("notes") }, tools: toolNames.map((name) => ({ name })) },
    toolNames,
    gated: [],
    free: toolNames,
  } as unknown as HarnessView;
  return renderMemory(view).join("\n");
}

test("the harness names no skill tool and says no rule of writing one: `skill_write`'s own description does", () => {
  // The two lines were under OPERATING THE HARNESS, beside each tool's entry that says what it does, and said again how
  // to use them: a procedure for a kind of task, not one task and not where it stands (`harness-lines-moved.test.ts`).
  for (const names of [["nouride", "skill_write", "memory_write", "notes"], ["skill_write", "memory_write", "notes"]]) {
    const text = memory(names);
    expect(text).not.toContain("`skill_write`");
    expect(text).not.toContain("Write a skill when you worked out the procedure");
    expect(text).not.toContain("rather than only answering");
  }
  expect(memory(["nouride", "skill_write", "memory_write"])).not.toContain("OPERATING THE HARNESS");
});

/** The parts of a view the CLI and the skill sections read. */
const view = (toolNames: string[]): HarnessView =>
  ({
    ctx: {
      harness: { approvalAvailable: true, approvalRequired: [], installDir: "/srv/nouride", commands: [] },
      tools: toolNames.map((name) => ({ name })),
      agent: { config: { id: "nouva", skillRoots: [], tools: { enabled: toolNames } }, skills: [] },
    },
    toolNames,
    gated: [],
    free: toolNames,
  }) as unknown as HarnessView;

test("the CLI section sends what a dedicated tool does to that tool, as the model can call it", () => {
  expect(renderCli(view(["nouride", "agent_configure", "persona"])).join("\n")).toContain("your own provider and model goes to `use_tool` with tool `agent_configure`");
  expect(renderCli(view(["nouride", "agent_configure"])).join("\n")).toContain("your own provider and model goes to `agent_configure`");
});

test("looking on the hubs names the entry and its actions where the tools are folded", () => {
  const folded = renderSkillPolicy(view(["read", "skill_search", "skill_install", "skill_root"])).join("\n");
  expect(folded).toContain("look on the public hubs first: `skill` with action `search`, then `skill` with action `install` with the ref it gives");
});

test("nothing has an agent look for a project's skills itself: the daemon says them where it works", () => {
  // With every tool the lines were written for, and with none of the hubs' tools, where they were the section's only lines.
  for (const tools of [["read", "exec", "skill_search", "skill_install", "skill_root"], ["read", "exec", "skill_root"]]) {
    const text = renderSkillPolicy(view(tools)).join("\n");
    expect(text).not.toContain(".agents/skills");
    expect(text).not.toContain("skill_roots");
    expect(text).not.toContain("look for that folder");
    expect(text).not.toContain("project");
  }
  // The section with nothing to say is not there at all.
  expect(renderSkillPolicy(view(["read", "exec", "skill_root"]))).toEqual([]);
});
