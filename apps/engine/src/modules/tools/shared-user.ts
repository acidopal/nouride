/**
 * What is an agent's own where the agents share one user, for the rule that a command naming another agent's private
 * folder is an admin's question (`packages/policy/src/private-folders.ts`). Nothing where each agent is its own user:
 * the folder's permissions refuse it there.
 */

import type { OthersFolders } from "@nouride/acp";
import type { OwnFolders } from "@nouride/policy";
import { agentCommandsHaveOwnUsers, basename, dirname, listDir, realPath } from "@nouride/runtime";
import type { ToolContext } from "@nouride/shared";

export function sharedUserFolders(ctx: Pick<ToolContext, "privateDir" | "ownFolders">): { own?: OwnFolders } {
  if (!ctx.privateDir || agentCommandsHaveOwnUsers()) return {};
  // The workspace's own links alone, which are what an agent can put there: a look at one elsewhere can wait on a disk that
  // is away, or on a question the system asks about a folder of the person's.
  const workspace = dirname(dirname(ctx.privateDir));
  const real = (path: string) => (`${path}/`.startsWith(`${workspace}/`) ? realPath(path) : path);
  return { own: { privateDir: ctx.privateDir, folders: ctx.ownFolders ?? [], ...(process.env.HOME ? { home: process.env.HOME } : {}), real } };
}

/**
 * The other agents' private folders beside an agent's own, as they are on disk now: what its coding CLI is told to ask
 * about where the agents share one user (`CliRow.asksAbout`). A session keeps what it was opened with, so an agent made
 * later is in the next one.
 */
export function othersBeside(privateDir: string): OthersFolders | undefined {
  if (agentCommandsHaveOwnUsers()) return undefined;
  const all = dirname(privateDir);
  const names = listDir(all).filter((one) => one.isDirectory && one.name !== basename(privateDir)).map((one) => one.name);
  return names.length > 0 ? { all, names } : undefined;
}
