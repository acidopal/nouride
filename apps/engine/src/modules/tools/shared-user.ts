/**
 * What is an agent's own where the agents share one user, for the rule that a command naming another agent's private
 * folder is an admin's question (`packages/policy/src/private-folders.ts`). Nothing where each agent is its own user:
 * the folder's permissions refuse it there.
 */

import type { OwnFolders } from "@nouride/policy";
import { agentCommandsHaveOwnUsers } from "@nouride/runtime";
import type { ToolContext } from "@nouride/shared";

export function sharedUserFolders(ctx: Pick<ToolContext, "privateDir" | "ownFolders">): { own?: OwnFolders } {
  if (!ctx.privateDir || agentCommandsHaveOwnUsers()) return {};
  return { own: { privateDir: ctx.privateDir, folders: ctx.ownFolders ?? [], ...(process.env.HOME ? { home: process.env.HOME } : {}) } };
}
