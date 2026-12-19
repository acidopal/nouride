/**
 * `skill_write` — a new skill, or a correction to one there is, told apart by `why`.
 *
 * Two tools did this, and a model had to choose between them before it knew which its case was:
 *
 * - **No `why`: a new skill** (`skills.ts`), written into the pool at once. It lands in every agent's list, so a
 *   person is asked as the agent's own `approval_required` says.
 * - **`why`: a correction** (`skill-correct.ts`). It writes nothing: it raises a draft a person decides on later, so
 *   nobody is asked at the call. Only where the reflection loop is wired: without somewhere for drafts to go, the tool
 *   would report success for a proposal nobody could ever see, so `why` is not in the schema there.
 */

import type { Tool, ToolContext } from "@nouride/shared";
import { given } from "@/modules/tools/arguments.ts";
import { proposeCorrection } from "@/modules/tools/builtins/skill-correct.ts";
import { createSkill, type SkillToolOptions } from "@/modules/tools/builtins/skills.ts";
import type { ReflectionEngine } from "@/modules/reflection/index.ts";

const NOTHING_KEPT = "`why` is a correction to a skill, and nothing is kept for review on this install: leave it out to write a new skill.";

export function createSkillWriteTool(options: SkillToolOptions, reflection?: ReflectionEngine): Tool {
  const corrects = reflection !== undefined;
  const ifCorrects = (text: string) => (corrects ? text : "");

  return {
    requiresApproval: true,
    definition: {
      name: "skill_write",
      description:
        "Write a new skill: the procedure for a kind of task, for the next time work like this comes up, never one task and never where a task stands. A body naming an address, an account or a past session is refused: those belong in memory. On for you; other agents can switch it on, so write it for a reader who is not you. Fails if the name is taken." +
        ifCorrects(
          " With `why`, propose a correction to a skill there is instead, the moment you find it outdated, incomplete or wrong. This changes no skill: it raises a draft a person decides on later, so send one complete proposal. A skill a person wrote by hand cannot be corrected: say what is wrong in your reply.",
        ),
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: `Directory name: lowercase, hyphens, e.g. release-checklist.${ifCorrects(" With `why`, the skill to correct, as named.")}`,
          },
          description: {
            type: "string",
            description: `One line starting "Use when" saying which tasks this applies to: what you match against later, not a title, not what you changed.${ifCorrects(" With `why`, left out keeps the current one.")}`,
          },
          body: {
            type: "string",
            description: `The instructions, in markdown, **in English**: every agent here and whoever reviews it reads them. Write what you would need to be told to do this well, including the mistakes worth avoiding.${ifCorrects(" With `why`, the whole corrected body: keep what is still true.")}`,
          },
          requires: {
            type: "string",
            description:
              'Host software the procedure runs, comma-separated (e.g. "kubectl, dig"), checked against THIS host\'s PATH: a command run on a remote machine over ssh needs `ssh` here. Shown in the dashboard and by `nouride doctor`. Leave empty only if it runs no programs.',
          },
          needs_tools: {
            type: "string",
            description:
              "Nouride tools the procedure calls, comma-separated: `exec` for any shell command, plus each other tool by name (e.g. read, write, edit, send, web_search, web_fetch, delegate, session, nouride, memory). Not `requires`: that is the machine, this is what an agent may do, and without the tool it fails partway.",
          },
          files: {
            type: "array",
            description: `Files beside SKILL.md${ifCorrects(" (with `why`, added or replaced)")}: references/<name> for detail too bulky for the body, scripts/<name> to re-run, templates/<name> to copy. Add only a script you ran and saw work, and point at each from the body.`,
            items: {
              type: "object",
              properties: {
                path: { type: "string", description: "references/foo.md, scripts/check.py, templates/config.toml" },
                content: { type: "string" },
              },
              required: ["path", "content"],
            },
          },
          ...(corrects
            ? {
                why: {
                  type: "string",
                  description: "A correction: one line for the person who decides on it, what was wrong or missing and how you found out. Left out, the call writes a new skill.",
                },
                replaces: {
                  type: "string",
                  description: "With `why`: the id of a draft already waiting for this skill, when your body contains what it said. You are told the id; you cannot guess it.",
                },
                remove_files: {
                  type: "array",
                  description: "With `why`: support files to delete.",
                  items: { type: "string" },
                },
              }
            : {}),
        },
        required: corrects ? ["name", "body"] : ["name", "description", "body"],
      },
    },

    // A new skill is the agent's own list's to decide, as for a tool with no gate of its own.
    gateApplies: (args) => given(args.why),

    // A correction writes nothing, so nobody is asked.
    gate: () => ({ action: "run", via: "ceiling" }),

    async execute(args: Record<string, unknown>, ctx: ToolContext) {
      if (!given(args.why)) return await createSkill(options, args, ctx, corrects);
      if (!reflection) return { content: NOTHING_KEPT, isError: true };
      return await proposeCorrection(reflection, args, ctx);
    },
  };
}
