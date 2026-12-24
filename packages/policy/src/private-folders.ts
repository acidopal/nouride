/**
 * Another agent's private folder, named in a command.
 *
 * Where agents run as one user (Docker, macOS, an install without the helper) nothing below the daemon closes an
 * agent's private folder to the others' shells: `read` refuses a path in one and `agent_copy` asks an admin, while `cp`
 * took the file with nobody asked. There a command that names one is an admin's question too. Where each agent is its
 * own user the folder's permissions refuse it, and nothing here is asked.
 *
 * Read on the command's words alone (`command-places.ts`). A script that puts the path together, or a program told to
 * look everywhere, names no folder and is not seen: this is for what an agent does in the open, and no wall.
 */

import { HALF_SAID, placesIn, resolvedFrom, ROOT, walker, type From, type Links } from "./command-places.ts";

/** What is the asking agent's own, where the agents share one user. */
export interface OwnFolders {
  /** Its private folder. The other agents' are beside it. */
  privateDir: string;
  /** What is beside it now, by name: the other agents' folders. A path to any other name there is nobody's, as an import of `../lib` is. */
  beside: () => readonly string[];
  /** The other folders it works in: one an admin gave it may be in another's, and is not asked about again. */
  folders: readonly string[];
  /** What `~` is in its commands. */
  home?: string;
  /** The links there are: one in the agent's own folder may lead into another's. */
  links?: Links;
}

/**
 * As much as is read of one command, in letters of the paths it names, or a line made to be in many deep folders at once
 * holds the daemon for seconds. The longest a shell takes is a fifth of it, from a folder an agent works in.
 */
const MOST_READ = 32_000_000;
/** Whose a folder is in a command that was not read to its end: it may be anybody's. */
const UNREAD = "?";

/**
 * Whose private folder a command's words name, by its agent's id: `""` where they name all of them, by the folder they
 * are in or a pattern, and `UNREAD` where there is too much to read. Null where they name none but the agent's own, or
 * one it was given.
 */
export function anothersFolder(said: readonly string[], cwd: string | undefined, own: OwnFolders): string | null {
  const walk = walker(own.links);
  const all = walk(ROOT, resolvedFrom("/", `${own.privateDir}/..`));
  // One that holds them all, a person's home or the workspace, gives nobody's private folder with it.
  const given = own.folders.map((folder) => walk(ROOT, folder)).filter((one) => !within(all.said, one.said) && !within(all.opened, one.opened));
  const mine = [walk(ROOT, own.privateDir), ...given];
  let names: readonly string[] | undefined;
  const beside = () => (names ??= own.beside());
  const asSaid = { all: all.said, mine: mine.map((one) => one.said), beside };
  const asOpened = { all: all.opened, mine: mine.map((one) => one.opened), beside };
  const from: From = {
    all: all.said,
    walk,
    home: own.home === undefined ? [] : [walk(ROOT, own.home)],
    here: cwd === undefined ? [] : [walk(ROOT, cwd)],
  };
  let read = 0;
  for (const text of said) {
    for (const place of placesIn(text, from)) {
      const whose = whoseIs(place.said, asSaid) ?? whoseIs(place.opened, asOpened);
      if (whose !== null) return whose;
      read += place.said.length;
      if (read > MOST_READ) return beside().length > 0 ? UNREAD : null;
    }
  }
  return null;
}

/** Whose private folder a place is in, as `anothersFolder` says it. Letter case is not told apart: a Mac's disk does not. */
function whoseIs(path: string, { all, mine, beside }: { all: string; mine: readonly string[]; beside: () => readonly string[] }): string | null {
  if (!within(path, all) || mine.some((folder) => within(path, folder))) return null;
  const name = path.slice(all.length + 1).split("/", 1)[0]!;
  // The folder they are all in, or a name that only the shell completes.
  if (name === "" || HALF_SAID.test(name)) return beside().length > 0 ? "" : null;
  return beside().find((one) => one.toLowerCase() === name.toLowerCase()) ?? null;
}

/** Why a command that names one is asked about, as the question says it. */
export function anothersFolderSaid(whose: string): string {
  if (whose === UNREAD) return "is too long to be read to its end, and may name another agent's private folder";
  return whose === "" ? "names the agents' private folders, each closed to every other agent" : `names ${whose}'s private folder, which is closed to every other agent`;
}

function within(path: string, folder: string): boolean {
  const next = path[folder.length];
  return (next === undefined || next === "/") && path.slice(0, folder.length).toLowerCase() === folder.toLowerCase();
}
