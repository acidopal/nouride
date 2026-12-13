/**
 * `folder` — an agent asks for a folder on this machine outside its own, to read and write it or to read it, when a
 * command of its was refused there, or its coding CLI's own tool was (`tools/folder-ask.ts`). Its own file tools ask
 * by themselves when refused; this is for what they do not see. An admin answers; a yes gives the folder the question
 * named and the agent goes on. Only the caller's own folders: the agent is `ctx.agentId`, never a parameter.
 */

import type { GateDecision, Tool, ToolContext, ToolResult } from "@nouride/shared";
import { AFTER_RESTART, type FolderAsks } from "@/modules/tools/folder-ask.ts";

function asked(asks: FolderAsks, args: Record<string, unknown>, ctx: ToolContext): ReturnType<FolderAsks["toAsk"]> {
  const path = typeof args.path === "string" ? args.path.trim() : "";
  if (!path) return { refused: "`path` is required: the folder, or a path in it, as a full path" };
  if (args.access !== "write" && args.access !== "read") return { refused: "`access` is write (read and write) or read" };
  return asks.toAsk(ctx, [{ path, access: args.access }]);
}

export function createFolderTool(asks: FolderAsks): Tool {
  return {
    requiresApproval: true,
    definition: {
      name: "folder",
      description:
        "Ask for a folder on this machine outside your own when a command of yours, or your coding CLI's own tool, was refused there: " +
        "to read and write it, or only to read it. A person answers; once allowed, go on with what you were doing. Ask once, for the folder " +
        "(the repository's root where it is in one), never file by file. Never tell a person to run sudo, change a folder's permissions or edit a file for it.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "The folder, or a path in it, as a full path." },
          access: { type: "string", enum: ["write", "read"], description: "write: read and write it. read: read it only." },
        },
        required: ["path", "access"],
      },
    },

    gate(args, ctx): GateDecision {
      const question = asked(asks, args, ctx);
      if ("refused" in question) return { action: "refuse", reason: question.refused };
      return { action: "ask", grantable: false, hardline: true, hardlineClass: "folder", reason: question.reason };
    },

    async execute(args, ctx): Promise<ToolResult> {
      const question = asked(asks, args, ctx);
      if ("refused" in question) return { content: question.refused, isError: true };
      const given = await asks.give(ctx, question);
      if (!given.ok) return { content: given.error, isError: true };
      return { content: `${given.said} ${given.opens ? AFTER_RESTART : "Go on with what you were doing there."}`, isError: false };
    },
  };
}
