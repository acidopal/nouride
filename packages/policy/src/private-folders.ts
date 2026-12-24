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
  /** What is beside it now, by name: the other agents' folders. A path to any other name there is nobody's, as an import of `../lib` is. */
  beside: () => readonly string[];
  /** The other folders it works in: one an admin gave it may be in another's, and is not asked about again. */
  folders: readonly string[];
  /** What `~` is in its commands. */
  home?: string;
  /** What a link says it leads to, null where a path is none: one in the agent's own folder may lead into another's. */
  link?: (path: string) => string | null;
}

/** Stands for the folder the private ones are in, whose own path may hold a space that ends a word. */
const THERE = "\u0000";
/** Stands for the folder a command is in, however it is said. */
const HERE = "\u0001";
/** Stand around a quoted text of more than one word: a line for a shell of its own, or words that are no command. */
const QUOTE = "\u0002";
const UNQUOTE = "\u0003";
/** Stands for a space inside a word. */
const SPACE = "\u0004";
/** No system opens a longer path: one is followed no further, so a line that only goes down ends soon. */
const LONGEST = 4_096;

/**
 * Whose private folder a command's words name, by its agent's id: `""` where they name all of them, by the folder they
 * are in or a pattern. Null where they name none but the agent's own, or one it was given.
 */
export function anothersFolder(said: readonly string[], cwd: string | undefined, own: OwnFolders): string | null {
  const all = resolvedFrom(own.privateDir, "..");
  // One that holds them all, a person's home or the workspace, gives nobody's private folder with it.
  const mine = [own.privateDir, ...own.folders.map((folder) => resolvedFrom("/", folder)).filter((folder) => !within(all, folder))];
  let names: readonly string[] | undefined;
  const beside = () => (names ??= own.beside());
  const asSaid = { all, mine, beside };
  const opened = own.link ? opener(own.link) : null;
  const led = opened ? { all: opened({ from: "/", path: all }), mine: mine.map((path) => opened({ from: "/", path })), beside } : null;
  const from = { cwd: cwd === undefined ? undefined : resolvedFrom("/", cwd), home: own.home === undefined ? undefined : resolvedFrom("/", own.home) };
  for (const text of said) {
    for (const place of named(text, all, from.cwd, from.home)) {
      const whose = whoseIs(resolvedFrom(place.from, place.path), asSaid) ?? (opened && led ? whoseIs(opened(place), led) : null);
      if (whose !== null) return whose;
    }
  }
  return null;
}

/** A path as a command says it, and the folder it is said from. */
interface Place {
  from: string;
  path: string;
}

/**
 * Says where a path leads as the system opens it: each link on its way followed, and a `..` after one from where that
 * link led. Each place is looked at once.
 */
function opener(link: (path: string) => string | null): (place: Place) => string {
  const known = new Map([["/", "/"]]);
  const real = (path: string): string => {
    const before = known.get(path);
    if (before !== undefined) return before;
    const cut = path.lastIndexOf("/");
    const parent = cut > 0 ? real(path.slice(0, cut)) : "/";
    const place = `${parent === "/" ? "" : parent}${path.slice(cut)}`;
    // Known before it is followed: a ring of links ends where it began.
    known.set(path, place);
    const to = link(place);
    if (to !== null) known.set(path, opened({ from: to.startsWith("/") ? "/" : parent, path: to }));
    return known.get(path)!;
  };
  const opened = ({ from, path }: Place): string => {
    let at = real(from);
    if (path.length > LONGEST) return at;
    for (const part of path.split("/")) {
      if (part === "" || part === ".") continue;
      at = part === ".." ? at.slice(0, at.lastIndexOf("/")) || "/" : real(`${at === "/" ? "" : at}/${part}`);
    }
    return at;
  };
  return opened;
}

/** Whose private folder a place is in, as `anothersFolder` says it. Letter case is not told apart: a Mac's disk does not. */
function whoseIs(path: string, { all, mine, beside }: { all: string; mine: readonly string[]; beside: () => readonly string[] }): string | null {
  if (!within(path, all) || mine.some((folder) => within(path, folder))) return null;
  const name = path.split("/")[all.split("/").length];
  // The folder they are all in, or a name that only the shell completes.
  if (name === undefined || /[$*?[\]{}~`]/.test(name)) return beside().length > 0 ? "" : null;
  return beside().find((one) => one.toLowerCase() === name.toLowerCase()) ?? null;
}

/** Why a command that names one is asked about, as the question says it. */
export function anothersFolderSaid(whose: string): string {
  return whose === "" ? "names the agents' private folders, each closed to every other agent" : `names ${whose}'s private folder, which is closed to every other agent`;
}

/** What stands between two commands, or around some. The `&` of `2>&1` and `&>` is a stream's, and ends none. */
const BETWEEN = /(&&|\|\||\|&|(?<![<>])&(?!>)|[;|\n()\u0002\u0003])/;

/** Where a line's commands run, as far as it is read: a folder is undefined where only the shell knows it. */
interface Along {
  /** The next command's. */
  here: string | undefined;
  /** What `cd -` goes back to, and each `popd`. */
  before: string | undefined;
  pushed: (string | undefined)[];
  /** Where the line up to an `&` began, and the commands piped into one another: what runs apart moves nobody else. */
  line: string | undefined;
  pipe: string | undefined;
  piped: boolean;
  /** Where the line goes on after `cd app || …`, whose other side is what runs when nobody went there. */
  went: { to: string | undefined } | null;
}

const begun = (here: string | undefined): Along => ({ here, before: here, pushed: [], line: here, pipe: here, piped: false, went: null });

/** Every place a text's words name: from the root, from its home, or from the folder each command in it runs in. */
function* named(text: string, all: string, cwd: string | undefined, home: string | undefined): Generator<Place> {
  let at = begun(cwd);
  const around: { by: string; at: Along }[] = [];
  let moved = false;
  for (const [index, part] of plain(text, all).split(BETWEEN).entries()) {
    if (index % 2 === 0) {
      const words = part.split(/[\s'"`=<>,:]+/).filter((word) => word !== "").map((word) => word.replaceAll(SPACE, " "));
      for (const word of words) {
        const place = placeOf(word, { all, here: at.here, home });
        if (place) yield place;
      }
      moved = follow(words, at, { all, home });
    } else if (part === "(" || part === QUOTE) {
      around.push({ by: part, at });
      at = { ...begun(at.here), before: at.before, pushed: [...at.pushed] };
    } else if (part === ")" || part === UNQUOTE) {
      const opened = around.findLastIndex((one) => one.by === (part === ")" ? "(" : QUOTE));
      // A bracket in a quoted text closes none around that text.
      if (opened >= 0 && (part === UNQUOTE || opened === around.length - 1)) at = around.splice(opened)[0]!.at;
    } else endOf(part, at, moved);
  }
}

/** A command's text with its quotes, its escapes and the folders it can say in more than one way said in one. */
function plain(text: string, all: string): string {
  return text
    .replace(new RegExp(all.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "gi"), THERE)
    .replace(/\\.|"((?:[^"\\]|\\.)*)"|'([^']*)'/gs, (whole: string, double: string | undefined, single: string | undefined, at: number, line: string) => {
      const quoted = double ?? single;
      if (quoted === undefined || !/[\s;|&()]/.test(quoted)) return whole;
      return /\b(?:cd|pushd)\s+$/.test(line.slice(Math.max(0, at - 20), at)) ? quoted.replace(/\s/g, SPACE) : `${QUOTE}${quoted}${UNQUOTE}`;
    })
    .replace(/\\(.)/g, (_whole, letter: string) => (letter === " " ? SPACE : letter))
    .replace(/\$\(\s*pwd\s*\)|`\s*pwd\s*`|\$\{PWD\}|\$PWD\b|~\+(?=\/)/g, HERE);
}

/** Go where a command goes, when it is one that does: whether it is. */
function follow(words: readonly string[], at: Along, { all, home }: Omit<From, "here">): boolean {
  const index = words.findIndex((word, before) => /^(?:cd|pushd|popd)$/.test(word) && (before === 0 || BEFORE_A_COMMAND.test(words[before - 1]!)));
  if (index < 0) return false;
  const left = at.here;
  const to = words.slice(index + 1).find((word) => !/^-[A-Za-z-]/.test(word));
  // With nowhere to go back to, a shell stays where it is.
  if (words[index] === "popd") at.here = at.pushed.length > 0 ? at.pushed.pop() : left;
  else at.here = to === "-" ? at.before : goneTo(to, { all, here: left, home });
  if (words[index] === "pushd") at.pushed.push(left);
  at.before = left;
  return true;
}

/** What the end of a command says of where the next one runs. `moved` is whether the command was a `cd`. */
function endOf(by: string, at: Along, moved: boolean): void {
  if (by.startsWith("|") && by !== "||") {
    at.piped = true;
    at.here = at.pipe;
    return;
  }
  if (at.piped) at.here = at.pipe;
  if (at.went) at.here = at.went.to;
  at.went = null;
  if (by === "&") at.here = at.line;
  if (by === "||" && moved && !at.piped) {
    at.went = { to: at.here };
    at.here = at.before;
  }
  at.pipe = at.here;
  at.piped = false;
  if (by !== "&&" && by !== "||") at.line = at.here;
}

/** What stands before a command's own name on its line. */
const BEFORE_A_COMMAND = /^(?:-[a-z]*c|if|elif|while|until|then|do|else|\{|!|builtin|command)$/;

interface From {
  all: string;
  here: string | undefined;
  home: string | undefined;
}

/** The folder a `cd` goes to: home with nothing said, and undefined where only the shell knows it. */
function goneTo(word: string | undefined, from: From): string | undefined {
  if (word === undefined) return from.home;
  const place = placeOf(word, from);
  if (!place || /[$*?[\]{}~]/.test(place.path)) return undefined;
  const folder = resolvedFrom(place.from, place.path);
  return folder.length > LONGEST ? undefined : folder;
}

/** The place a word names. Any may be one: `private` from the folder it is in, or a link by its bare name. Null where only the shell knows from where. */
function placeOf(word: string, { all, here, home }: From): Place | null {
  const at = word.indexOf(THERE);
  // Another path that ends in the same words (`/backup/srv/…`) is another place: what stands before is a flag, or no part of a path.
  if (at > 0 && !word.startsWith("-") && /[\w.~}]$/.test(word.slice(0, at))) return null;
  if (at >= 0) return { from: "/", path: all + word.slice(at + 1) };
  // A flag's letter or an `@` may stand right before a path: `-C../site`, `@../trip.md`.
  const path = word.replace(/^(?:-{1,2}[\w-]*|[\w.-]*@)(?=\.{0,2}\/|\.\.$|\$\{?HOME|\u0001)/, "");
  const fromHome = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/.exec(path);
  if (fromHome) return home ? { from: home, path: path.slice(fromHome[0].length) } : null;
  if (path.startsWith("/")) return { from: "/", path };
  return here === undefined ? null : { from: here, path: path.startsWith(HERE) ? path.slice(1) : path };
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
