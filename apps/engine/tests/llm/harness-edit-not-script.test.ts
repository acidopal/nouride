/**
 * A change to a file is `edit`'s, said where a model decides it: in the one-`exec` rule, whose "write a multi-line
 * script" read to Sonnet as the way to change one line, and in `edit`'s own description. The prompt bench's `edit1`
 * task measured it: one run of five used `edit` before, six of eight after.
 */

import { describe, expect, test } from "bun:test";
import { renderTools } from "@/modules/llm/prompt/harness-tools.ts";
import { editTool } from "@/modules/tools/builtins/files.ts";
import type { HarnessView } from "@/modules/llm/prompt/types.ts";

const view = (names: string[]) => ({ ctx: { harness: { approvalAvailable: true, approvalRequired: [], approvals: "balanced" }, tools: names.map((name) => ({ name })) }, toolNames: names, gated: [], free: names }) as unknown as HarnessView;

describe("a change to a file is made with `edit`", () => {
  test("the one-`exec` rule says a change to a file is `edit`, not a script", () => {
    const rule = renderTools(view(["exec", "read", "edit"])).find((line) => line.includes("run them in ONE `exec`"));
    expect(rule).toContain("(a change to a file is `edit`, not a script)");
  });

  test("`edit` says it is for every change to a file, instead of `sed` or a script", () => {
    expect(editTool.definition.description).toStartWith("Change a file: replace one exact string with another");
    expect(editTool.definition.description).toContain("Use it for every change to a file instead of `sed` or a script.");
  });
});
