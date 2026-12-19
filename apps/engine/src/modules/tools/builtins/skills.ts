/**
 * Skill authoring and switching — an agent writing down how to do something so it does not have to
 * be re-derived next time, and deciding which of the written-down things it carries.
 *
 * A skill is a directory holding `SKILL.md`: frontmatter with a name and a description, then a body
 * of instructions. Only the frontmatter is loaded at boot; the body is read on demand when a task
 * matches, which is what keeps a dozen skills from filling the context window every turn (§6.3 SPEC).
 *
 * **One pool, switched per agent.** Every skill lives in `agents/skills/`, and every agent can see and switch on any
 * of them — there is no per-agent skills folder, so a procedure worked out once is never re-derived per pack. A skill
 * `skill_write` writes is on for the agent that wrote it (`agents:`), as an approved draft is: one agent's lesson in
 * every other agent's prompt, unasked, is how a box ended up with 37 skills in each. It stays approval-gated, and it
 * is checked like a draft (`draft-lint.ts`) — the agent asked to "save this as a skill" is the other door into the pool.
 */

import { createLogger, type ToolContext, type ToolResult } from "@nouride/shared";
import type { AgentRegistry } from "@nouride/persona";
import {
  skillBodyIsEnglish,
  VALID_SKILL_NAME,
  writeNewSkill,
  type SkillFileInput,
} from "@nouride/persona";
import type { AuditPort } from "@/commons/audit.store.ts";
import { pagePath } from "@/modules/web/links.ts";
import { draftRefusal } from "@/modules/reflection/draft-lint.ts";

const log = createLogger("tools.skills");

export interface SkillToolOptions {
  registry: AgentRegistry;
  agentsDir: string;
  audit?: AuditPort;
}

/** `page`: the dashboard page of what the call made or changed (`ToolResult.page`). */
function ok(content: string, metadata?: Record<string, unknown>, page?: string): ToolResult {
  return { content, isError: false, ...(metadata ? { metadata } : {}), ...(page ? { page } : {}) };
}

function fail(content: string): ToolResult {
  return { content, isError: true };
}

/**
 * Write a new SKILL.md into the pool (the half of `skill_write` with no `why`).
 *
 * Refuses to overwrite. A skill someone has been refining is not something to clobber because a
 * model picked the same name twice, and a write that creates should never be destructive. `canCorrect` is whether the
 * tool offers `why`, so the refusal for a taken name points at the way to change it only where that way exists.
 */
export async function createSkill(
  options: SkillToolOptions,
  args: Record<string, unknown>,
  ctx: ToolContext,
  canCorrect: boolean,
): Promise<ToolResult> {
  const name = typeof args.name === "string" ? args.name.trim().toLowerCase() : "";
  if (!VALID_SKILL_NAME.test(name)) {
    return fail(
      `"${name}" is not a valid skill name: lowercase letters, digits and hyphens, starting with a letter, 2–48 characters.`,
    );
  }
  if (typeof args.description !== "string" || !args.description.trim()) {
    return fail("`description` is required: it is how you will find this skill later.");
  }
  if (typeof args.body !== "string" || !args.body.trim()) {
    return fail("`body` is required: a skill with no instructions is not a skill.");
  }
  // Refused rather than accepted-and-flagged: the agent is right here and can rewrite it in one
  // step, which is the cheapest moment this will ever be fixable.
  if (!skillBodyIsEnglish(args.body)) {
    return fail(
      "This skill is not written in English. Skills are always in English, whatever language the conversation is in: every agent here reads them, and so does whoever reviews this one. Rewrite the body in English and call this again.",
    );
  }

  // The checks a draft gets: the agent is here and can rewrite it now, the cheapest moment it will ever be fixable.
  const refusal = draftRefusal({ description: args.description, body: args.body, descriptionChanged: true });
  if (refusal) {
    return fail(
      `Not written: ${refusal}. A skill is the procedure for a kind of task, written so it works the next time: leave out this task's details. Rewrite it and call this again.`,
    );
  }
  // Rendered and written by `skill-writer.ts`, which the RSI approval path also calls — so a
  // skill an agent writes and a skill a human approved are the same file, field for field.
  const files = readFiles(args.files);
  const written = await writeNewSkill(options.agentsDir, {
    name,
    description: args.description,
    ...(typeof args.requires === "string" && args.requires.trim() ? { requires: args.requires } : {}),
    ...(typeof args.needs_tools === "string" && args.needs_tools.trim() ? { needsTools: args.needs_tools } : {}),
    body: args.body,
    author: ctx.agentId,
    agents: ctx.agentId,
    ...(files.length > 0 ? { files } : {}),
  });
  if (!written.ok) {
    // The writer's own words for a taken name, which also serve the reflection path: the way to change a skill that
    // is there belongs to this tool's schema, so it is added here.
    const taken = canCorrect && written.error.includes("already exists");
    return fail(taken ? `${written.error} A correction to it is this same call with \`why\`.` : written.error);
  }
  const path = written.path;

  /**
   * Every agent is reloaded, not only the author: each lists the pool, and a switch for a sibling must find the new
   * skill there to turn it on.
   */
  try {
    await options.registry.reloadAll();
  } catch (err) {
    return fail(`Wrote ${path} but reloading failed: ${String(err)}`);
  }

  options.audit?.record({
    action: "skill_created",
    agentId: ctx.agentId,
    actor: ctx.senderId,
    details: { skill: name, path },
  });
  log.info("skill created", { agent_id: ctx.agentId, skill: name, path });

  return ok(
    `Created skill "${name}" in the shared pool${files.length > 0 ? ` with ${files.length} support file(s)` : ""}, on for you from the next message. For another agent: \`nouride skills on ${name} <agent>\`.`,
    { skill: name, path, ...(files.length > 0 ? { files: files.map((file) => file.path) } : {}) },
    pagePath({ kind: "skills" }),
  );
}

/** The `files` argument, shaped. Anything malformed is dropped; the writer validates the paths. */
export function readFiles(raw: unknown): SkillFileInput[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { path, content } = entry as Record<string, unknown>;
    return typeof path === "string" && typeof content === "string" ? [{ path, content }] : [];
  });
}
