/**
 * `folder` — an agent asks for a folder on this machine outside its own, to read and write it or to read it, when a
 * command of its was refused there, or its coding CLI's own tool was (`tools/folder-ask.ts`). Its own file tools ask
 * by themselves when refused; this is for what they do not see. A person answers; a yes gives it and the agent goes on.
 * Only the caller's own folders: the agent is `ctx.agentId`, never a parameter.
 */

import type { GateDecision, Tool, ToolContext, ToolResult } from "@nouride/shared";
import { AFTER_RESTART, type FolderAsks } from "@/modules/tools/folder-ask.ts";
import type { FolderAccess } from "@/modules/setup/folder-words.ts";

function requestOf(args: Record<string, unknown>): { path: string; access: FolderAccess } | { refused: string } {
  const path = typeof args.path === "string" ? args.path.trim() : "";
  if (!path) return { refused: "`path` is required: the folder, or a path in it, as a full path" };
  if (args.access !== "write" && args.access !== "read") return { refused: "`access` is write (read and write) or read" };
  return { path, access: args.access };
}

export function createFolderTool(asks: FolderAsks): Tool {
  const asked = (args: Record<string, unknown>, ctx: ToolContext) => {
    const request = requestOf(args);
    if ("refused" in request) return request;
    const found = asks.toAsk(ctx, request.path, request.access);
    return "refused" in found ? found : { ...found, access: request.access };
  };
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
      const request = asked(args, ctx);
      if ("refused" in request) return { action: "refuse", reason: request.refused };
      return { action: "ask", grantable: false, hardline: true, hardlineClass: "folder", reason: request.reason };
    },

    async execute(args, ctx): Promise<ToolResult> {
      const request = asked(args, ctx);
      if ("refused" in request) return { content: request.refused, isError: true };
      // Given only on an admin's yes: every level asks this, so a call with no answer behind it was never put to one.
      if (!ctx.approved) return { content: "Nothing was given: no admin's answer to this ask was found. Ask again.", isError: true };
      const given = await asks.give(ctx, request.folder, request.access);
      if (!given.ok) return { content: `Nothing was given: ${given.error}`, isError: true };
      return { content: given.opens ? `${given.said} ${AFTER_RESTART}` : `${given.said} Go on with what you were doing there.`, isError: false };
    },
  };
}
