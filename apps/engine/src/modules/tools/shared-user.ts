/**
 * What is an agent's own where the agents share one user, for the rule that a command naming another agent's private
 * folder is an admin's question (`packages/policy/src/private-folders.ts`). Nothing where each agent is its own user:
 * the folder's permissions refuse it there.
 */

import type { OthersFolders } from "@nouride/acp";
import type { OwnFolders } from "@nouride/policy";
import { agentCommandsHaveOwnUsers, basename, dirname, linkTarget, listDir } from "@nouride/runtime";
import type { ToolContext } from "@nouride/shared";

export function sharedUserFolders(ctx: Pick<ToolContext, "privateDir" | "ownFolders">): { own?: OwnFolders } {
  const own = agentCommandsHaveOwnUsers() ? undefined : ownFoldersOf(ctx);
  return own ? { own } : {};
}

/** What is an agent's own and what is beside it, whoever its commands run as. */
export function ownFoldersOf({ privateDir, ownFolders }: Pick<ToolContext, "privateDir" | "ownFolders">): OwnFolders | undefined {
  if (!privateDir) return undefined;
  // The workspace's own links alone, which are what an agent can put there: a look at one elsewhere can wait on a disk that
  // is away, or on a question the system asks about a folder of the person's.
  const workspace = dirname(dirname(privateDir));
  const link = (path: string) => (path.startsWith(`${workspace}/`) ? linkTarget(path) : null);
  return { privateDir, beside: () => besideIt(privateDir), folders: ownFolders ?? [], ...(process.env.HOME ? { home: process.env.HOME } : {}), link };
}

/** Each name beside an agent's private folder that may be another's: a link too, as one moved to a larger disk is. */
function besideIt(privateDir: string): string[] {
  return listDir(dirname(privateDir)).filter((one) => !one.isFile && one.name !== basename(privateDir)).map((one) => one.name);
}

/**
 * The other agents' private folders beside an agent's own, as they are on disk now: what its coding CLI is told to ask
 * about where the agents share one user (`CliRow.asksAbout`). A session keeps what it was opened with, so an agent made
 * later is in the next one.
 */
export function othersBeside(privateDir: string): OthersFolders | undefined {
  if (agentCommandsHaveOwnUsers()) return undefined;
  const names = besideIt(privateDir);
  return names.length > 0 ? { all: dirname(privateDir), names } : undefined;
}
