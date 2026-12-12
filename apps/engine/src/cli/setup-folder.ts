/**
 * `nouride setup`'s project folder for the first agent: "A project folder for it? (optional)", as the dashboard's New
 * Agent asks it. Let in by the root helper where each agent is its own user and the helper answers this account (root
 * or Nouride's own); written into the pack's `[workspace] roots` either way, and said in the card's sentences. Where the
 * helper does not answer this account, the folder is named and its card's Fix lets the agent in once Nouride runs.
 */

import { expandHome, fileExists, folderReach, isAbsolute, join, resolve, runCommand } from "@nouride/runtime";
import { grantCommand, grantOf } from "@nouride/isolation";
import { findHelper, helperFolders } from "@/boot/agent-users.ts";
import { keptFolders } from "@/boot/kept-folders.ts";
import { editPackFile } from "@/modules/config/config-file.ts";
import { upsertTomlTable } from "@/modules/config/edit.ts";
import { canSentence, containerSentence, missingSentence } from "@/modules/setup/folder-words.ts";
import type { GlobalConfig } from "@nouride/shared";

/** What was said of the folder, and whether it was written into the pack. */
export async function setupFolder(
  config: GlobalConfig,
  agentId: string,
  displayName: string,
  given: string,
  find: typeof findHelper = findHelper,
): Promise<{ written: boolean; said: string }> {
  const expanded = expandHome(given.trim());
  if (!isAbsolute(expanded)) return { written: false, said: `"${given}" is not a full path: name the folder as it is on this machine, from /.` };
  let path = resolve(expanded);
  let said = canSentence(displayName, path, "write");
  const users = (await find(helperFolders(config, keptFolders(config)))).users;
  if (users) {
    const granted = grantOf(await runCommand(grantCommand(users, agentId, path, false), { cwd: "/", env: { PATH: "/usr/bin:/bin" }, timeoutMs: 15 * 60_000, maxOutputBytes: 64 * 1024 }));
    if (granted.how === "refused" && !/is not the daemon's|not answering/.test(granted.why)) return { written: false, said: granted.why };
    if (granted.how === "given" || granted.how === "opens") path = granted.folder;
    else said = `${path} is named for ${displayName}: its Folders card lets it in (Fix) once Nouride runs.`;
  } else {
    const reach = folderReach(path);
    const inContainer = (await fileExists("/.dockerenv")) || (await fileExists("/run/.containerenv"));
    if (reach === "missing" || reach === "file") return { written: false, said: inContainer ? containerSentence(path) : missingSentence(path) };
  }
  const saved = await editPackFile({ path: join(config.daemon.agentsDir, agentId, "config.toml"), edit: (text) => upsertTomlTable(text, "workspace", { roots: [path] }), reload: async () => {} });
  return saved.ok ? { written: true, said } : { written: false, said: saved.error };
}
