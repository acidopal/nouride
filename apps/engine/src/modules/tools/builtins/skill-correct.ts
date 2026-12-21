/**
 * The half of `skill_write` with a `why`: an agent saying, mid-task, that a skill it just used is wrong.
 *
 * The reflection pass looks *after* a turn and has to infer what was learned from a transcript; this fires *during*
 * one, from the agent that just read the file and found the step that was missing.
 *
 * It **proposes**; it never writes. The pool is one directory shared by every agent, so one of them rewriting a file
 * silently changes how the others behave. What it raises is the same draft the reflection pass raises, decided by the
 * same person on the same screen. That is also why the call asks nobody: it writes nothing and blocks nothing, and the
 * permission is asked once, later, about the thing that actually changes.
 */

import { createLogger, type ToolContext, type ToolResult } from "@nouride/shared";
import { skillBodyIsEnglish } from "@nouride/persona";
import type { ReflectionEngine } from "@/modules/reflection/index.ts";
import { readFiles } from "@/modules/tools/builtins/skills.ts";
import { pagePath } from "@/modules/web/links.ts";

const log = createLogger("tools.skills");

export async function proposeCorrection(reflection: ReflectionEngine, args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  const why = typeof args.why === "string" ? args.why.trim() : "";
  const body = typeof args.body === "string" ? args.body.trim() : "";

  if (!name) return fail("`name` is required: which skill are you correcting?");
  if (!body) return fail("`body` is required, and it is the whole corrected body, not a fragment.");
  if (!skillBodyIsEnglish(body)) {
    return fail(
      "The corrected body is not in English. Skills are always in English, whatever language this conversation is in. Rewrite it and call this again.",
    );
  }

  const files = readFiles(args.files);
  const removeFiles = readPaths(args.remove_files);
  const result = await reflection.propose({
    agentId: ctx.agentId,
    gatewayId: ctx.gatewayId,
    chatId: ctx.chatId,
    target: name,
    why,
    body,
    ...(typeof args.description === "string" && args.description.trim() ? { description: args.description } : {}),
    ...(typeof args.requires === "string" ? { requires: args.requires } : {}),
    ...(typeof args.needs_tools === "string" ? { needsTools: args.needs_tools } : {}),
    ...(files.length > 0 ? { files } : {}),
    ...(removeFiles.length > 0 ? { removeFiles } : {}),
    ...(typeof args.replaces === "string" && args.replaces.trim() ? { replaces: args.replaces.trim() } : {}),
  });

  if (!result.ok) return fail(result.error);

  log.info("skill correction proposed", { agent_id: ctx.agentId, skill: name });
  return {
    content: `Proposed a correction to "${name}". It is waiting for a human. Nothing has changed on disk, and you do not need to wait for it. Carry on with the task.`,
    isError: false,
    metadata: { skill: name, draft: result.draft.id },
    // Where the draft waits for its answer.
    page: pagePath({ kind: "skills" }),
  };
}

function fail(content: string): ToolResult {
  return { content, isError: true };
}

function readPaths(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string") : [];
}
