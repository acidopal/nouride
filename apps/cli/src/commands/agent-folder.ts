import { expandHome, resolve } from "@nouride/runtime";
import { DIM, GREEN, RESET, YELLOW, emit, say, usageError } from "@nouride/cli-kit";
import type { Client } from "@nouride/cli-kit";
import type { AgentFolders, FolderChanged } from "@nouride/wire";

const USAGE = "Usage: nouride agent folder add <id> <path> [--read-only] | rm <id> <path> [--now-at <path> | --gone | --drive-gone] | list <id>";

/**
 * `nouride agent folder add|rm|list`: the folders an agent works in beside its own, as its Folders card does it — let
 * in where each agent is its own user, written into its pack, and said in the same sentences (`setup/folders.ts`). A
 * relative path is the one this command runs in; the daemon is told the full path.
 */
export async function folderCommand(client: Client, args: string[]): Promise<void> {
  const readOnly = args.includes("--read-only");
  const gone = args.includes("--gone");
  const driveGone = args.includes("--drive-gone");
  // Where a folder moved and not found is now: `rm`'s alone, as is `--gone`.
  const atFlag = args.indexOf("--now-at");
  const nowAt = atFlag >= 0 ? args[atFlag + 1] : undefined;
  const [verb, id, path] = args.filter((arg, i) => arg !== "--read-only" && arg !== "--gone" && arg !== "--drive-gone" && (atFlag < 0 || (i !== atFlag && i !== atFlag + 1)));
  if (verb !== "add" && verb !== "rm" && verb !== "list") usageError(verb ? `\`nouride agent folder\` has no "${verb}".` : "Add, remove or list?", USAGE);
  if (!id) usageError("Which agent?", USAGE);
  if (atFlag >= 0 && !nowAt) usageError("Where is the folder now?", USAGE);
  if ((atFlag >= 0 || gone || driveGone) && verb !== "rm") usageError("--now-at, --gone and --drive-gone say where a folder that is taken away went.", USAGE);
  if ([atFlag >= 0, gone, driveGone].filter(Boolean).length > 1) usageError("Say one of them: --now-at <path>, --gone, or --drive-gone.", USAGE);
  if (nowAt && gone) usageError("Where it is now, or gone: one of the two.", USAGE);
  if (verb === "list") return list(client, id);
  if (!path) usageError("Which folder?", USAGE);
  const full = resolve(process.cwd(), expandHome(path));
  const now = nowAt ? `&now-at=${encodeURIComponent(resolve(process.cwd(), expandHome(nowAt)))}` : gone ? "&gone=1" : driveGone ? "&drive-gone=1" : "";
  const answer =
    verb === "add"
      ? await client.post<FolderChanged>(`/agents/${id}/folders`, { path: full, access: readOnly ? "read" : "write" })
      : await client.del<FolderChanged>(`/agents/${id}/folders?path=${encodeURIComponent(full)}${now}`);
  emit(answer);
  say(`${GREEN}✓${RESET} ${answer.said}`);
  for (const inner of answer.replaced) say(`${DIM}  ${inner} is part of it now, and off the list${RESET}`);
}

async function list(client: Client, id: string): Promise<void> {
  const answer = await client.get<AgentFolders>(`/agents/${id}/folders`);
  emit(answer);
  if (answer.folders.length === 0) {
    say(`${DIM}${id} works in its own folder alone. Add one with \`nouride agent folder add ${id} <path>\`.${RESET}`);
    return;
  }
  for (const folder of answer.folders) {
    const how = folder.access === "write" ? "read and write" : "read only";
    say(`${folder.state === "ready" ? `${GREEN}●` : `${YELLOW}●`}${RESET} ${folder.path} ${DIM}${how}${RESET}`);
    if (!folder.said) continue;
    // The card's Fix and Check, as this command's own.
    const way =
      folder.fix === "grant"
        ? ` Let it in again: nouride agent folder add ${id} ${folder.path}${folder.access === "read" ? " --read-only" : ""}`
        : folder.state === "offline"
          ? ` Take it back once it is connected: nouride agent folder rm ${id} ${folder.path} (with --drive-gone if the drive is gone for good)`
          : folder.state === "moved"
            ? ` Take it back: nouride agent folder rm ${id} ${folder.path}`
            : "";
    say(`    ${DIM}${folder.said.replace("then press Check", `then run nouride agent folder list ${id} again`).replace(" Remove looks for where it went.", "")}${way}${RESET}`);
  }
}
