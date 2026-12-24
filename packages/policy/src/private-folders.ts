/**
 * Another agent's private folder, named in a command.
 *
 * Where agents run as one user (Docker, macOS, an install without the helper) nothing below the daemon closes an
 * agent's private folder to the others' shells: `read` refuses a path in one and `agent_copy` asks an admin, while `cp`
 * took the file with nobody asked. There a command that names one is an admin's question too. Where each agent is its
 * own user the folder's permissions refuse it, and nothing here is asked.
 *
 * Read on the command's words alone. A script that puts the path together, or a program told to look everywhere, names
 * no folder and is not seen: this is for what an agent does in the open, and no wall.
 */

/** What is the asking agent's own, where the agents share one user. */
export interface OwnFolders {
  /** Its private folder. The other agents' are beside it. */
  privateDir: string;
  /** The other folders it works in: one an admin gave it may be in another's, and is not asked about again. */
  folders: readonly string[];
  /** What `~` is in its commands. */
  home?: string;
}

/** Stands for the folder the private ones are in, whose own path may hold a space that ends a word. */
const THERE = "\u0000";

/**
 * Whose private folder a command's words name, by its agent's id: `""` where they name all of them, by the folder they
 * are in or a pattern. Null where they name none but the agent's own, or one it was given.
 */
export function anothersFolder(said: readonly string[], cwd: string | undefined, own: OwnFolders): string | null {
  const all = resolvedFrom(own.privateDir, "..");
  const mine = [own.privateDir, ...own.folders];
  for (const path of said.flatMap((text) => pathsNamed(text, all, cwd, own.home))) {
    if (!within(path, all) || mine.some((folder) => within(path, folder))) continue;
    const whose = path.slice(all.length + 1).split("/")[0]!;
    return /^[a-z0-9][\w-]*$/i.test(whose) ? whose : "";
  }
  return null;
}

/** Why a command that names one is asked about, as the question says it. */
export function anothersFolderSaid(whose: string): string {
  return whose === "" ? "names the agents' private folders, each closed to every other agent" : `names ${whose}'s private folder, which is closed to every other agent`;
}

/** Every path a text's words name, in full: from the root, from its home, or from the folder the command runs in. */
function pathsNamed(text: string, all: string, cwd: string | undefined, home: string | undefined): string[] {
  const words = text.replace(/\\(.)/g, "$1").replaceAll(all, THERE).split(/[\s'"`=;|&<>(),:]+/);
  return words.flatMap((word) => {
    const at = word.indexOf(THERE);
    // Another path that ends in the same words (`/backup/srv/…`) is another place: what stands before is a flag, or no part of a path.
    if (at > 0 && !word.startsWith("-") && /[\w.~}]$/.test(word.slice(0, at))) return [];
    if (at >= 0) return [resolvedFrom("/", all + word.slice(at + 1))];
    const from = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/.exec(word);
    if (from) return home ? [resolvedFrom(home, word.slice(from[0].length))] : [];
    if (word.startsWith("/")) return [resolvedFrom("/", word)];
    return cwd && (word === ".." || word.includes("/")) ? [resolvedFrom(cwd, word)] : [];
  });
}

/** `path` from `from`, `.` and `..` folded: the place a relative path names, as the command would open it. */
export function resolvedFrom(from: string, path: string): string {
  const parts: string[] = [];
  for (const part of `${from}/${path}`.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return `/${parts.join("/")}`;
}

function within(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}
