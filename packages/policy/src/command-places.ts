/**
 * Every place a command's words name, each from the folder its command runs in.
 *
 * A line is followed as a shell follows it, as far as words go: `cd`, `cd -`, `pushd` and `popd` move what comes after
 * them, but in brackets, in a pipe or left in the background. Where the line itself goes one way or another (`||`, `if`,
 * `case`, a loop) what follows is read from each. A quoted text, a comment and what stands under a `<<EOF` are each a
 * text of its own, and a `cd` in one ends with it. Where only the shell knows the folder (`cd "$DIR"`), a relative path
 * names no place.
 *
 * For a rule that adds a reason to ask (`private-folders.ts`), never for one that allows: it does not see everything.
 */

/** Stands for the folder that is known by its whole path (`From.all`). */
const THERE = "\u0000";
/** Stands for the folder a command is in, however it is said. */
const HERE = "\u0001";
/** Stand around a text of its own in a command: a line for another shell, or words that are no command. */
const QUOTE = "\u0002";
const UNQUOTE = "\u0003";
/** Stands for a space inside a word. */
const SPACE = "\u0004";
/** What stands for something here is nothing a command said. */
const OURS = /[\u0000-\u0004]/g;
/** Nobody works deeper, and a Mac opens no longer path: one is followed no further, so a line that only goes down ends soon. */
const LONGEST = 1_024;
/** As many links, one from another, as the system follows: a ring of them ends here. */
const LINKS = 40;
/** The folders one command may be in that are read, at most: a line of nothing but `cd a || cd b` doubles them each time. */
const FOLDERS = 8;
/** How many texts deep, each in another, one is still read as a line of its own. */
const TEXTS = 4;

/** A place as a command says it, and as the system opens it: a link on the way leads elsewhere, and a `..` after one goes up from there. */
export interface Place {
  said: string;
  opened: string;
}

export const ROOT: Place = { said: "/", opened: "/" };

/** Each folder a command may run in: none where only the shell knows it. */
type Folders = readonly Place[];

/** Says where a path leads from a place. */
export type Walk = (from: Place, path: string) => Place;

/** What the places a command names are read from. */
export interface From {
  /** A folder whose own path may hold a space: known by it wherever it stands. */
  all: string;
  walk: Walk;
  home: Folders;
  here: Folders;
}

/** What stands between two commands, or around some. The `&` of `2>&1` and `&>` is a stream's, and ends none. */
const BETWEEN = /(&&|\|\||\|&|(?<![<>])&(?!>)|[;|\n()\u0002\u0003])/;

/** Where a shell is, and where it goes back to: `cd -`, and each `popd`. */
interface Spot {
  here: Folders;
  before: Folders;
  pushed: Pushed | null;
  /** The shell has ended there (`exit`): nothing goes on from it. */
  over?: true;
}

interface Pushed {
  to: Folders;
  then: Pushed | null;
}

/** A line as far as it is read, or a text, a bracket or a group in it: each goes its own way from where it began. */
interface Along {
  now: Spot;
  /** Where the line up to an `&` began, and the commands piped into one another: what runs apart moves nobody else. */
  line: Spot;
  pipe: Spot;
  piped: boolean;
  /** Where each command joined by `&&` began: any of them may be the one that fails, and what stands after an `||` runs from there. */
  tried: Spot;
  /** The same of the last line that ended, for an `if` whose test it was, and whether that asks for the opposite (`!`). */
  failed: Spot;
  not: boolean;
  /** Where what stands before an `||` left off: the line goes on from there, or from where its other side did. */
  went: Spot | null;
  /** What began it, what it stands in, and the bracket or text it is or stands in, past the groups. */
  by: string;
  up: Along | null;
  inside: Along | null;
  /** Of a group: where its next branch begins, whether it is sure to take one, and where any before this one left off. */
  branch: Spot;
  sure: boolean;
  left: Spot;
}

/** Nothing goes on from here, so the line goes on from the other one there is. */
const NOWHERE: Spot = { here: [], before: [], pushed: null, over: true };

/** A group is one command of its line, and runs in the line's own shell: what ends each, by what begins it. */
const GROUPS = new Map([["{", "}"], ["if", "fi"], ["for", "done"], ["while", "done"], ["until", "done"], ["case", "esac"]]);

function begun(by: string, now: Spot, up: Along | null): Along {
  // A loop may not run at all, and a `case` may match nothing.
  const sure = by === "{";
  const at: Along = { now, line: now, pipe: now, piped: false, tried: now, failed: now, not: false, went: null, by, up, inside: up?.inside ?? null, branch: now, sure, left: NOWHERE };
  if (by === "(" || by === QUOTE) at.inside = at;
  return at;
}

/** Every place a text's words name: from the root, from its home, or from the folder each command in it runs in. */
export function* placesIn(text: string, from: From): Generator<Place> {
  let at = begun("", { here: from.here, before: from.here, pushed: null }, null);
  const parts = plain(text, from.all).split(BETWEEN);
  for (const [index, part] of parts.entries()) {
    if (index % 2 === 0) {
      const words = part.split(/[\s`=<>,:]+/).filter((word) => word !== "").map((word) => word.replaceAll(SPACE, " "));
      at = inGroups(words, at, parts[index - 1] === ")");
      for (const word of words) for (const one of waysToRead(word)) yield* placesOf(one, { ...from, here: at.now.here });
      follow(words.map(joined), at, from);
    } else if (part === "(") at = begun(part, at.now, at);
    else if (part === QUOTE) at = begun(part, { ...at.now, pushed: null }, at);
    else if (part === UNQUOTE) {
      // With the brackets left open in it.
      while (at.inside && at.inside.by !== QUOTE) at = at.inside.up!;
      at = at.inside?.up ?? at;
    } else if (part !== ")") endOf(part, at);
    else if (at.by === "case") at = turned(at, false);
    // A bracket in a text ends none around that text.
    else if (at.inside?.by === "(") at = at.inside.up!;
  }
}

/** Each word before a command that begins, turns or ends a group: `then if`, `else`, `fi`. A `{` right after a `)` is a function's, which is only said there. */
function inGroups(words: readonly string[], at: Along, isFunction: boolean): Along {
  for (const word of words) {
    if (GROUPS.has(word)) {
      at = begun(word, at.now, at);
      at.sure &&= !isFunction;
    } else if (at.up && word === GROUPS.get(at.by)) {
      const { now, left, branch, sure } = at;
      at = at.up;
      at.now = either(now, sure ? left : either(left, branch));
      // One that fails may have gone somewhere before it did.
      at.tried = either(at.tried, at.now);
    } else if (word === "!") at.not = true;
    // `if ! cd app; then exit; fi` is `cd app || exit`.
    else if (at.by === "if" && word === "then") [at.now, at.branch] = at.not ? [at.failed, at.now] : [at.now, at.failed];
    else if (at.by === "if" && (word === "else" || word === "elif")) at = turned(at, word === "else");
    else if (word !== "do") break;
  }
  return at;
}

/** On to a group's next branch, which begins where none was taken yet. */
const turned = (at: Along, sure: boolean): Along => ({ ...begun(at.by, at.branch, at.up), sure, left: either(at.now, at.left) });

/** A word as the shell joins it: `../ni"x"` is `../nix`. */
const joined = (word: string): string => word.replace(/['"]+/g, "");

/** That, and what stands between its quotes, for a text that is code: `r"../nix"` joins nothing there. */
const waysToRead = (word: string): Iterable<string> => (/['"]/.test(word) ? new Set([joined(word), ...word.split(/['"]+/)].filter((one) => one !== "")) : [word]);

/** What a text is told apart by, in its order: an escape, a quoted text, backticks, a comment, the start of a `<<EOF`, a line's end. */
const MARKS = /\\.|"((?:[^"\\]|\\.)*)"|'([^']*)'|`((?:[^`\\]|\\.)*)`|(?<![^\s;|&()])#[^\n]*|(?<!<)<<-?[ \t]*[\\"']?([A-Za-z_][\w.-]*)["']?|\n/gs;

/** A command's text with its quotes, its escapes and the folders it can say in more than one way said in one. */
function plain(text: string, all: string): string {
  return apart(
    text
      .replace(OURS, " ")
      .replace(new RegExp(all.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "gi"), THERE)
      .replace(/\$\(\s*pwd\s*\)|`\s*pwd\s*`|\$\{PWD\}|\$PWD\b|~\+(?=\/)/g, HERE),
    0,
  );
}

/** A text with each one in it set apart, as a shell tells them apart: quoted, in a comment, or under a `<<EOF`. */
function apart(text: string, depth: number): string {
  const inside = (one: string, by = QUOTE, end = UNQUOTE) => `${by}${depth < TEXTS ? apart(one, depth + 1) : one}${end}`;
  const marks = new RegExp(MARKS);
  let read = "";
  let from = 0;
  let ends: string | undefined;
  for (let mark = marks.exec(text); mark; mark = marks.exec(text)) {
    const [whole, double, single, ticked, word] = mark;
    const quoted = double?.replace(/\\(["\\$`])/g, "$1") ?? single;
    read += text.slice(from, mark.index);
    if (quoted !== undefined) {
      const name = text[marks.lastIndex] === "/" || /(?:\/|\b(?:cd|pushd)\s+(?:-\S*\s+)*)$/.test(text.slice(Math.max(0, mark.index - 20), mark.index));
      if (!/[\s;|&()]/.test(quoted)) read += `'${quoted}'`;
      else read += name ? quoted.replace(/[\s;|&()]/g, SPACE) : inside(quoted);
    } else if (ticked !== undefined) read += inside(ticked, "(", ")");
    else if (word !== undefined) {
      ends = word;
      read += " ";
    } else if (whole === "\n" && ends !== undefined) {
      // As far as the line that is that word alone, or to the end.
      const last = new RegExp(`^[ \\t]*${ends.replaceAll(".", "\\.")}$`, "gm");
      last.lastIndex = marks.lastIndex;
      const end = last.exec(text);
      read += `\n${inside(text.slice(marks.lastIndex, end?.index))}`;
      marks.lastIndex = end ? last.lastIndex : text.length;
      ends = undefined;
    } else if (whole.startsWith("#")) read += `${QUOTE}${whole.replace(/['"]/g, " ")}${UNQUOTE}`;
    else if (whole.startsWith("\\")) read += whole === "\\ " ? SPACE : whole === "\\\n" ? " " : whole.slice(1);
    else read += whole;
    from = marks.lastIndex;
  }
  return read + text.slice(from);
}

/** Go where a command goes, when it is one that does. */
function follow(words: readonly string[], at: Along, from: From): void {
  const index = words.findIndex((word, before) => GOES.test(word) && (before === 0 || BEFORE_A_COMMAND.test(words[before - 1]!)));
  if (index < 0) return;
  const { here, before, pushed } = at.now;
  const to = words.slice(index + 1).find((word) => !/^-[A-Za-z-]/.test(word));
  const by = words[index];
  if (by === "cd" || by === "pushd") {
    at.now = { here: to === "-" ? before : goneTo(to, { ...from, here }), before: here, pushed: by === "pushd" ? { to: here, then: pushed } : pushed };
  } else if (by !== "popd") at.now = { ...at.now, over: true };
  else if (pushed) at.now = { here: pushed.to, before: here, pushed: pushed.then };
}

const GOES = /^(?:cd|pushd|popd|exit|return|break|continue)$/;

/** What the end of a command says of where the next one runs. */
function endOf(by: string, at: Along): void {
  const piped = by.startsWith("|") && by !== "||";
  if (at.piped || piped) at.now = at.pipe;
  at.piped = piped;
  if (piped) return;
  if (at.went) at.now = either(at.went, at.now);
  at.went = null;
  if (by === "&") at.now = at.line;
  const tried = either(at.tried, at.pipe);
  if (by === "||") {
    at.went = at.now;
    at.now = tried;
  }
  at.tried = by === "&&" ? tried : at.now;
  at.pipe = at.now;
  if (by === "&&" || by === "||") at.not = false;
  else [at.line, at.failed] = [at.now, tried];
}

/** After `cd app || cd site` in either; after `cd app || exit` in `app`. */
function either(one: Spot, other: Spot): Spot {
  if (one === other || other.over) return one;
  if (one.over) return other;
  return { here: both(one.here, other.here), before: both(one.before, other.before), pushed: one.pushed ?? other.pushed };
}

const both = (one: Folders, other: Folders): Folders =>
  [...one, ...other.filter(({ said, opened }) => !one.some((known) => known.said === said && known.opened === opened))].slice(0, FOLDERS);

/** What stands before a command's own name on its line. */
const BEFORE_A_COMMAND = /^(?:if|elif|while|until|then|do|else|\{|!|builtin|command)$/;

const AT_HOME = /^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/;

/** The folder a `cd` goes to: home with nothing said, and none where only the shell knows it. */
function goneTo(word: string | undefined, from: From): Folders {
  if (word === undefined) return from.home;
  if (/[$*?[\]{}~]/.test(word.replace(AT_HOME, ""))) return [];
  return placesOf(word, from).filter((one) => one.said.length <= LONGEST && one.opened.length <= LONGEST);
}

/** The places a word names. Any may name one: `private` from the folder it is in, or a link by its bare name. */
function placesOf(word: string, { all, walk, home, here }: From): Folders {
  const at = word.indexOf(THERE);
  // What stands before is no part of a path, or the word is another path that goes on in the same words (`/backup/srv/…`).
  if (at >= 0 && !/[\w.~}]$/.test(word.slice(0, at))) return [walk(ROOT, all + word.slice(at + 1))];
  // A flag's letter or an `@` may stand right before a path: `-C../site`, `@../trip.md`.
  const path = word.replaceAll(THERE, all).replace(/^(?:-{1,2}[\w-]*|[\w.-]*@)(?=\.{0,2}\/|\.\.$|\$\{?HOME|\u0001)/, "");
  if (AT_HOME.test(path)) return home.map((one) => walk(one, path.replace(AT_HOME, "")));
  if (path.startsWith("/")) return [walk(ROOT, path)];
  return here.map((one) => walk(one, path.startsWith(HERE) ? path.slice(1) : path));
}

/** Each link on the way is followed as the system does, and each name in a folder is looked at once. */
export function walker(link: ((path: string) => string | null) | undefined): Walk {
  const known = new Map<string, Map<string, string | null>>();
  const into = (folder: string, name: string, links: number): string => {
    const place = `${folder === "/" ? "" : folder}/${name}`;
    let names = known.get(folder);
    if (!names) known.set(folder, (names = new Map()));
    if (!names.has(name) && links < LINKS) {
      const to = link?.(place) ?? null;
      names.set(name, to === null ? null : open(to.startsWith("/") ? "/" : folder, to, links + 1));
    }
    return names.get(name) ?? place;
  };
  const open = (from: string, path: string, links: number): string => {
    let at = from;
    for (const part of path.split("/")) {
      if (part === "" || part === ".") continue;
      at = part === ".." ? at.slice(0, at.lastIndexOf("/")) || "/" : into(at, part, links);
    }
    return at;
  };
  return (from, path) => ({ said: resolvedFrom(from.said, path), opened: path.length > LONGEST ? from.opened : open(from.opened, path, 0) });
}

/**
 * `path` from `from`, `.` and `..` folded: the place a relative path names, as the command would open it. `from` is
 * folded already, and only its end is read: a line may name thousands of places from one deep folder.
 */
export function resolvedFrom(from: string, path: string): string {
  const parts: string[] = [];
  let end = from === "/" ? 0 : from.length;
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length > 0) parts.pop();
    else end = Math.max(0, from.lastIndexOf("/", end - 1));
  }
  return parts.length > 0 ? `${from.slice(0, end)}/${parts.join("/")}` : from.slice(0, end) || "/";
}
