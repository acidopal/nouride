/**
 * A template of what root installs, written with a machine's values (`src/template.ts`).
 *
 * The helper reads the same templates as root (`template.rs`), so what a line may carry is three things and each is
 * held here to one reading. A value a kept line names and the machine never recorded is an error, not an empty
 * string: a unit written with a hole in it starts a root service on whatever the hole left.
 */

import { describe, expect, test } from "bun:test";
import { factsOf, factsText, renderTemplate, type Facts } from "../src/index.ts";

/** The file read as the helper reads it (`facts.rs`): `name=value` a line, a name written again a list. */
function parseFacts(text: string): Facts {
  const facts = new Map<string, string[]>();
  for (const line of text.split("\n")) {
    const match = /^([a-z_]+)=(.*)$/.exec(line);
    if (match) facts.set(match[1]!, [...(facts.get(match[1]!) ?? []), match[2]!]);
  }
  return facts;
}

const facts = factsOf({ user: "nouride", dir: "/srv/nouride", env: ["PORT=18254", "A=b c"], systemd: 252, tmp_size: undefined, privileged: false, key_file: "" });

describe("a template written with a machine's values", () => {
  test("a place takes its value, as often as it is written, and the rest of the text is left as it is", () => {
    expect(renderTemplate("User=@USER@\n# for @USER@ in @DIR@, see nouride-run@.service and \"$@\"\n", facts)).toBe('User=nouride\n# for nouride in /srv/nouride, see nouride-run@.service and "$@"\n');
  });

  test("a guarded line is kept only where its value is there and not empty, or not, for `!`", () => {
    const template = ["?user has a user", "!user has none", "?key_file has a key file", "!key_file has no key file", "?privileged privileged", "!privileged ordinary", "?tmp_size sized"].join("\n");
    expect(renderTemplate(template, facts).split("\n")).toEqual(["has a user", "has no key file", "ordinary"]);
  });

  test("a number guard holds where the value is a whole number of at least that, and fails where there is none", () => {
    const template = ["?systemd>=243 oom", "?systemd>=252 exactly", "?systemd>=257 private", "!systemd>=257 no cgroups line"].join("\n");
    expect(renderTemplate(template, facts).split("\n")).toEqual(["oom", "exactly", "no cgroups line"]);
    expect(renderTemplate(template, factsOf({})).split("\n")).toEqual(["no cgroups line"]);
    expect(renderTemplate("?systemd>=243 oom\nend", factsOf({ systemd: "v252" }))).toBe("end");
  });

  test("guards stack, and a guard alone on its line is an empty line kept or dropped with the rest", () => {
    const template = ["!privileged ?user both", "!privileged ?key_file one fails", "!privileged", "?privileged", "end"].join("\n");
    expect(renderTemplate(template, facts)).toBe("both\n\nend");
  });

  test("a repeated line is written once for each of a list's values, and not at all where it has none", () => {
    expect(renderTemplate("*env Environment=@ENV@ # as @USER@\n*reads --reads @READS@\nend", facts)).toBe("Environment=PORT=18254 # as nouride\nEnvironment=A=b c # as nouride\nend");
    expect(renderTemplate("?user *env E=@ENV@\n!user *env never=@ENV@", facts)).toBe("E=PORT=18254\nE=A=b c");
  });

  test("a value a kept line names and the machine has not recorded is an error that names it, never a hole", () => {
    expect(() => renderTemplate("ExecStart=@EXEC_START@", facts)).toThrow("the template names EXEC_START, a value this install has not recorded");
    // A line that is not kept names what it likes.
    expect(renderTemplate("?privileged ExecStart=@EXEC_START@\nend", facts)).toBe("end");
  });
});

describe("the file of a machine's values", () => {
  test("reads back as it was written, a list a line for each value under its name", () => {
    const text = factsText(facts);
    expect(text).toContain("\nuser=nouride\n");
    expect(text).toContain("\nenv=PORT=18254\nenv=A=b c\n");
    // What is undefined, empty or false is not a value: its guards fail as they do for a name never written.
    expect(text).not.toMatch(/^(tmp_size|privileged|key_file)=/m);
    expect([...parseFacts(text)]).toEqual([...facts]);
  });

  test("a value that would read back as two lines is refused, and so is a name that is not one", () => {
    expect(() => factsText(factsOf({ exec_start: "/srv/nouride/nouride start\nUser=root" }))).toThrow("the value of exec_start holds a line break");
    expect(() => factsText(new Map([["User", ["root"]]]))).toThrow('"User" is not a name a value can have');
  });
});
