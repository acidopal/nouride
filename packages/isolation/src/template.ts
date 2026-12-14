/**
 * The templates of what root installs, and the values they are written with (`root/set/`, the helper's `template.rs`).
 *
 * A unit's text depends on the machine: the service account, the install directory, the folders the helper serves, the
 * memory it was sized for. So a release cannot sign the units themselves, and a daemon that handed root a unit it wrote
 * would be root. A release signs the templates instead, `install.sh` writes this machine's values once to a file that
 * is root's (`FACTS_FILE`), and the helper writes the units from those two alone. The daemon writes them from the same
 * templates here, for the first install and to say what an installed unit is behind by.
 *
 * A template is its text, line by line, with three things a line may carry and nothing else, so that the two programs
 * that read it (this one, and the helper as root) cannot come to read it differently:
 *
 *   `?name ` / `!name `      at its start: the line is kept only where the value is there and not empty (`!`: is not).
 *   `?name>=7 `              … only where the value is a whole number of at least that (`!`: is not).
 *   `*name `                 after those: the line once for each of a value's several, none where it has none.
 *   `@NAME@`                 anywhere: the value, or within a `*name` line each of them in turn.
 *
 * A name a kept line uses and the values do not have is an error, never an empty string: a release whose template
 * needs a value this install never recorded says so, and `install.sh` is what records it.
 */

/** A machine's values: each name's, one for most, several for a list. */
export type Facts = ReadonlyMap<string, readonly string[]>;

/** Root's file of this machine's values, written by `install.sh` from what `nouride service install` worked out. */
export const FACTS_FILE = "/etc/nouride/install.conf";

/** A number is at most nine digits, so this reader and the helper's hold the same one exactly. */
const GUARD = /^([?!])([a-z_]+)(?:>=(\d{1,9}))?(?: |$)/;
const REPEAT = /^\*([a-z_]+) /;
const PLACE = /@([A-Z_]+)@/g;

/** Whether a guard holds: the value there and not empty, or a whole number of at least `least`. */
function holds(facts: Facts, name: string, least: string | undefined): boolean {
  const value = facts.get(name)?.[0] ?? "";
  if (least === undefined) return value !== "";
  return /^\d{1,9}$/.test(value) && Number(value) >= Number(least);
}

/** A line's places filled: `each` is the value of the list the line repeats for, under its own name. */
function fill(line: string, facts: Facts, each: { name: string; value: string } | null): string {
  return line.replace(PLACE, (_, place: string) => {
    const name = place.toLowerCase();
    if (each && each.name === name) return each.value;
    const value = facts.get(name)?.[0];
    if (value === undefined) throw new Error(`the template names ${place}, a value this install has not recorded`);
    return value;
  });
}

/** The template written with these values. Throws where a line it keeps names a value they do not have. */
export function renderTemplate(template: string, facts: Facts): string {
  const out: string[] = [];
  for (const whole of template.split("\n")) {
    let line = whole;
    let kept = true;
    for (let guard = GUARD.exec(line); guard; guard = GUARD.exec(line)) {
      if (holds(facts, guard[2]!, guard[3]) !== (guard[1] === "?")) kept = false;
      line = line.slice(guard[0].length);
    }
    if (!kept) continue;
    const repeat = REPEAT.exec(line);
    if (!repeat) {
      out.push(fill(line, facts, null));
      continue;
    }
    const name = repeat[1]!;
    for (const value of facts.get(name) ?? []) out.push(fill(line.slice(repeat[0].length), facts, { name, value }));
  }
  return out.join("\n");
}

/** Values as a `Facts`: a string is one value, a list its several; what is undefined, empty or false is left out. */
export function factsOf(values: Record<string, string | number | boolean | readonly string[] | undefined>): Facts {
  const facts = new Map<string, readonly string[]>();
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === false || value === "") continue;
    const list = Array.isArray(value) ? [...value] : [value === true ? "1" : String(value)];
    if (list.length > 0) facts.set(name, list);
  }
  return facts;
}

/**
 * The file's text: `name=value` a line, a list's values a line each under its name. A value with a line break in it is
 * refused: it would be read back as two.
 */
export function factsText(facts: Facts): string {
  const lines = ["# What this machine's units are written with. Root's: install.sh writes it, and running install.sh again is how it changes."];
  for (const [name, values] of facts) {
    if (!/^[a-z_]+$/.test(name)) throw new Error(`"${name}" is not a name a value can have`);
    for (const value of values) {
      if (/[\n\r\0]/.test(value)) throw new Error(`the value of ${name} holds a line break`);
      lines.push(`${name}=${value}`);
    }
  }
  return `${lines.join("\n")}\n`;
}
