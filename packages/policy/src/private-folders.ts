/**
 * Another agent's private folder, named in a command.
 *
 * Where agents run as one user (Docker, macOS, an install without the helper) nothing below the daemon closes an
 * agent's private folder to the others' shells: `read` refuses a path in one and `agent_copy` asks an admin, while `cp`
 * took the file with nobody asked. There a command that names one is an admin's question too. Where each agent is its
 * own user the folder's permissions refuse it, and nothing here is asked.
 *
 * Read on the command's words alone, each from the folder a `cd` before it went to. A script that puts the path
 * together, or a program told to look everywhere, names no folder and is not seen: this is for what an agent does in the
 * open, and no wall.
 */

/** What is the asking agent's own, where the agents share one user. */
export interface OwnFolders {
  /** Its private folder. The other agents' are beside it. */
  privateDir: string;
  /** The other folders it works in: one an admin gave it may be in another's, and is not asked about again. */
  folders: readonly string[];
  /** What `~` is in its commands. */
  home?: string;
  /** Where a path leads once a link on its way is followed: one in the agent's own folder may lead into another's. */
  real?: (path: string) => string;
}

/** Stands for the folder the private ones are in, whose own path may hold a space that ends a word. */
const THERE = "\u0000";
/** Stands for the folder a command is in, however it is said. */
const HERE = "\u0001";

/**
 * Whose private folder a command's words name, by its agent's id: `""` where they name all of them, by the folder they
 * are in or a pattern. Null where they name none but the agent's own, or one it was given.
 */
export function anothersFolder(said: readonly string[], cwd: string | undefined, own: OwnFolders): string | null {
  const all = resolvedFrom(own.privateDir, "..");
  const mine = [own.privateDir, ...own.folders];
  const real = own.real;
  for (const path of said.flatMap((text) => pathsNamed(text, all, cwd, own.home))) {
    const whose = whoseIs(path, all, mine) ?? (real ? whoseIs(real(path), real(all), mine.map(real)) : null);
    if (whose !== null) return whose;
  }
  return null;
}

/** Whose private folder a place is in, as `anothersFolder` says it. Letter case is not told apart: a Mac's disk does not. */
function whoseIs(path: string, all: string, mine: readonly string[]): string | null {
  if (!within(path, all) || mine.some((folder) => within(path, folder))) return null;
  const whose = path.split("/")[all.split("/").length] ?? "";
  return /^[a-z0-9][\w-]*$/i.test(whose) ? whose : "";
}

/** Why a command that names one is asked about, as the question says it. */
export function anothersFolderSaid(whose: string): string {
  return whose === "" ? "names the agents' private folders, each closed to every other agent" : `names ${whose}'s private folder, which is closed to every other agent`;
}

/** Every path a text's words name, in full: from the root, from its home, or from the folder each command in it runs in. */
function pathsNamed(text: string, all: string, cwd: string | undefined, home: string | undefined): string[] {
  const said = text
    .replace(/\\(.)/g, "$1")
    .replace(new RegExp(all.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "gi"), THERE)
    .replace(/\$\(\s*pwd\s*\)|`\s*pwd\s*`|\$\{PWD\}|\$PWD\b|~\+(?=\/)/g, HERE);
  const paths: string[] = [];
  /** Where the command being read runs, and where the ones around it in brackets do. Not known after a `cd` to a variable. */
  let here = cwd;
  const around: (string | undefined)[] = [];
  for (const part of said.split(/([;|&\n()])/)) {
    if (part === "(") around.push(here);
    if (part === ")" && around.length > 0) here = around.pop();
    const words = part.split(/[\s'"`=<>,:]+/).filter((word) => word !== "");
    for (const word of words) {
      const path = pathOf(word, { all, here, home });
      if (path !== null) paths.push(path);
    }
    const at = words.findIndex((word, index) => /^(?:cd|pushd)$/.test(word) && (index === 0 || BEFORE_A_COMMAND.test(words[index - 1]!)));
    if (at >= 0) here = goneTo(words.slice(at + 1).find((word) => !/^-[A-Za-z-]/.test(word)), { all, here, home });
  }
  return paths;
}

/** What stands before a command's own name on its line. */
const BEFORE_A_COMMAND = /^(?:-[a-z]*c|then|do|else|\{|!|builtin|command)$/;

interface From {
  all: string;
  here: string | undefined;
  home: string | undefined;
}

/** The folder a `cd` goes to: home with nothing said, and undefined where only the shell knows it. */
function goneTo(word: string | undefined, from: From): string | undefined {
  if (word === undefined) return from.home;
  const path = pathOf(word, from);
  if (path !== null) return path;
  return from.here !== undefined && !/^-$|[$*?[\]{}~]/.test(word) ? resolvedFrom(from.here, word) : undefined;
}

/** The place a word names, or null where it names none. */
function pathOf(word: string, { all, here, home }: From): string | null {
  const at = word.indexOf(THERE);
  // Another path that ends in the same words (`/backup/srv/…`) is another place: what stands before is a flag, or no part of a path.
  if (at > 0 && !word.startsWith("-") && /[\w.~}]$/.test(word.slice(0, at))) return null;
  if (at >= 0) return resolvedFrom("/", all + word.slice(at + 1));
  // A flag's letter or an `@` may stand right before a path: `-C../site`, `@../trip.md`.
  const path = word.replace(/^(?:-{1,2}[\w-]*|[\w.-]*@)(?=\.{0,2}\/|\.\.$|\$\{?HOME|\u0001)/, "");
  if (path.startsWith(HERE)) return here === undefined ? null : resolvedFrom(here, path.slice(1));
  const from = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/.exec(path);
  if (from) return home ? resolvedFrom(home, path.slice(from[0].length)) : null;
  if (path.startsWith("/")) return resolvedFrom("/", path);
  if (here === undefined) return null;
  // A bare name is a word like any other, but for the one folder this is about, said from the folder it is in.
  const place = resolvedFrom(here, path);
  return path === ".." || path.includes("/") || within(all, place) && within(place, all) ? place : null;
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
  return `${path}/`.toLowerCase().startsWith(`${folder}/`.toLowerCase());
}
