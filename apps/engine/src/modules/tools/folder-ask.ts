/**
 * An agent asks for a folder outside its own: by its file tools, when one is refused at a path there, and by `folder`,
 * when a command of its was. One question, for the folder (the repository's root where the path is in one), never file
 * by file: "Nouva asks to read and write /home/peb/projects." Asked at every level, `trusted` too, and answered by an
 * admin (`HardlineClass` `folder`), wherever approvals are answered; a yes gives it (`setup/folders.ts`) and the call
 * that asked goes on; a no is not asked again in the conversation.
 *
 * Before, a refused path told the agent to read it with `exec`, which met the same wall where the agent is its own
 * user, and the agent then wrote the person paragraphs on how to change the folder's permissions.
 */

import { resolveWithin } from "@nouride/runtime";
import type { Tool, ToolContext, ToolResult } from "@nouride/shared";
import type { Folders } from "@/modules/setup/folders.ts";
import type { FolderAccess } from "@/modules/setup/folder-words.ts";
import { askSentence } from "@/modules/setup/folder-words.ts";
import { expandAgentHome, rootsFor } from "./builtins/files.ts";

/** How long a person's no stands in a chat: a conversation's day. */
const DENIAL_HOLDS_MS = 24 * 60 * 60_000;

/** What an agent is told when the folder it was given opens for writing only after Nouride's restart. */
export const AFTER_RESTART = "Nothing more can be written there before then: end your turn with what you have done. Once Nouride is back you are told, and go on where you stopped.";

export interface FolderAsks {
  /** For a path refused to the agent: the folder to ask for and the question, or why it is none to ask about. At once. */
  toAsk(ctx: Pick<ToolContext, "agentId" | "gatewayId" | "chatId">, path: string, access: FolderAccess): { folder: string; reason: string } | { refused: string };
  /**
   * After an admin's yes: the folder given, and this turn's own folders widened with it. `opens`: Nouride's own service
   * sees it read-only until the restart it has asked for, so a write there waits for it.
   */
  give(ctx: ToolContext, folder: string, access: FolderAccess): Promise<{ ok: true; said: string; opens: boolean } | { ok: false; error: string }>;
}

export interface FolderAsksDeps {
  folders: Pick<Folders, "look" | "add" | "nameOf">;
  /** The questions of this class a person said no to in a chat since then, by their sentence. */
  denied?: (gatewayId: string, chatId: string, sinceMs: number) => readonly string[];
}

export function createFolderAsks(deps: FolderAsksDeps): FolderAsks {
  return {
    toAsk(ctx, path, access) {
      const found = deps.folders.look(ctx.agentId, path);
      if ("refused" in found) return { refused: found.error };
      // One it reads and now writes too is asked for whole again, read and write.
      const reason = askSentence(deps.folders.nameOf(ctx.agentId), found.folder, found.has === "write" ? "write" : access, false);
      if (deps.denied?.(ctx.gatewayId, ctx.chatId, Date.now() - DENIAL_HOLDS_MS).includes(reason)) {
        return { refused: `A person said no to ${found.folder} earlier in this conversation. Do without it, or ask them in words why it is needed.` };
      }
      return { folder: found.folder, reason };
    },
    async give(ctx, folder, access) {
      const given = await deps.folders.add({
        agentId: ctx.agentId,
        path: folder,
        access,
        actor: `agent:${ctx.agentId}`,
        details: { via: "folder", ...(ctx.approved ? { approval: ctx.approved.id } : {}) },
        ...(ctx.gatewayId && ctx.chatId ? { followUp: { gatewayId: ctx.gatewayId, chatId: ctx.chatId } } : {}),
      });
      if (!given.ok) return { ok: false, error: given.error };
      // This turn's own lists: the next call in it finds the folder, as the next turn's are read from the pack.
      for (const list of access === "write" ? [ctx.workspaceRoots, ctx.ownFolders] : [ctx.readOnlyRoots]) list?.push(given.path);
      if (access === "read" && !ctx.readOnlyRoots) ctx.readOnlyRoots = [given.path];
      return { ok: true, said: given.said, opens: given.opens };
    },
  };
}

/** Each path a file tool's call names, and whether it writes there: `read`'s `paths`, `glob`'s folder. */
const PATHS: Record<string, { keys: readonly string[]; access: FolderAccess }> = {
  read: { keys: ["path", "paths"], access: "read" },
  glob: { keys: ["path"], access: "read" },
  grep: { keys: ["path"], access: "read" },
  write: { keys: ["path"], access: "write" },
  edit: { keys: ["path"], access: "write" },
  multi_edit: { keys: ["path"], access: "write" },
};

/** The file tools that ask for a folder when refused at one. */
export const ASKING_TOOLS: readonly string[] = Object.keys(PATHS);

/** The paths of a call that its agent's folders do not hold, as given. */
function outside(name: string, args: Record<string, unknown>, ctx: ToolContext): { path: string; access: FolderAccess }[] {
  const of = PATHS[name];
  if (!of) return [];
  const given = of.keys.flatMap((key) => (typeof args[key] === "string" ? [args[key]] : Array.isArray(args[key]) ? (args[key] as unknown[]).filter((one): one is string => typeof one === "string") : []));
  const roots = rootsFor(ctx, of.access === "write" ? "write" : "read");
  const held = (raw: string) =>
    roots.some((root) => {
      try {
        resolveWithin(root, expandAgentHome(ctx, raw));
        return true;
      } catch {
        return false;
      }
    });
  return given.filter((raw) => raw.trim() && !held(raw)).map((path) => ({ path: expandAgentHome(ctx, path), access: of.access }));
}

/**
 * A file tool that, refused at a folder outside the agent's own, puts the question itself: on the fixed list for that
 * call, so the turn's approval asks it as any is asked. Answered yes, the folder is given and the call goes on; a path
 * no folder can be asked for is refused with why, in one sentence.
 */
export function withFolderAsk(name: string, tool: Tool, asks: FolderAsks): Tool {
  return {
    ...tool,
    fixedList(args, ctx) {
      const listed = tool.fixedList?.(args, ctx);
      if (listed) return listed;
      for (const { path, access } of outside(name, args, ctx)) {
        const asked = asks.toAsk(ctx, path, access);
        if ("folder" in asked) return { class: "folder", reason: asked.reason };
      }
      return null;
    },
    async execute(args, ctx): Promise<ToolResult> {
      const said: string[] = [];
      for (const { path, access } of outside(name, args, ctx)) {
        const asked = asks.toAsk(ctx, path, access);
        if ("refused" in asked) return { content: `${path} is outside your folders. ${asked.refused}`, isError: true };
        // Asked of a person by `fixedList`; here only once one said yes.
        if (!ctx.approved) return { content: `${path} is outside your folders. Ask for it with \`folder\`.`, isError: true };
        const given = await asks.give(ctx, asked.folder, access);
        if (!given.ok) return { content: `Nothing was given: ${given.error}`, isError: true };
        if (given.opens) return { content: `${given.said} ${AFTER_RESTART}`, isError: false };
        said.push(given.said);
      }
      const result = await tool.execute(args, ctx);
      return said.length > 0 ? { ...result, content: `${said.join(" ")}\n\n${result.content}` } : result;
    },
  };
}
