/**
 * A harness line that names a tool says it as the model is sent it: a tool behind `use_tool` is reached through the
 * entry, and a line that gave its own name would name a tool the model was never sent. Each case holds one section
 * that builds such a line from the tools the agent holds.
 */

import { describe, expect, test } from "bun:test";
import { renderOpenHarness } from "@/modules/llm/prompt/harness-open.ts";
import { renderTiers } from "@/modules/llm/prompt/harness-tiers.ts";
import { renderFiles } from "@/modules/llm/prompt/harness-files.ts";
import type { HarnessView, PromptContext } from "@/modules/llm/prompt/types.ts";

const held = (...names: string[]) => names.map((name) => ({ name, description: "", parameters: {} }));

describe("a tool behind `use_tool` is named through it", () => {
  test("the open harness names the attachment tool through the entry", () => {
    const text = renderOpenHarness({ tools: held("attachment_read", "ask_choice") } as Pick<PromptContext, "tools">);
    expect(text).toContain("`use_tool` with tool `attachment_read` reads a file this chat sent you.");
  });

  test("the tiers sentence names the helper through the entry", () => {
    const tools = held("delegate", "ask_choice");
    const view = { ctx: { tools, harness: { modelTiers: { small: "a", default: "b", high: "c" } } }, toolNames: tools.map((tool) => tool.name) } as unknown as HarnessView;
    expect(renderTiers(view).join("\n")).toContain("`use_tool` with tool `delegate`");
  });

  test("the files section names the attachment tool through the entry", () => {
    const tools = held("attachment_read", "ask_choice");
    const view = { ctx: { tools, gateway: "telegram", harness: { approvals: "balanced", approvalRequired: [], workspace: { dir: "/w/shared", privateDir: "/w/private", roots: ["/w/shared", "/w/private"] } } }, toolNames: tools.map((tool) => tool.name) } as unknown as HarnessView;
    expect(renderFiles(view).join("\n")).toContain("`use_tool` with tool `attachment_read` lists what exists");
  });
});
