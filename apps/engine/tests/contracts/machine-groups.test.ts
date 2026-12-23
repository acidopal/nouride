/**
 * The groups never given to an agent are refused twice: by the root helper, which holds the rule
 * (`packages/isolation/root/nouride-run/src/groups.rs`), and before it is asked, by the pack's loader and the command
 * (`machineGroupRefusal`). The second is a copy. These hold it to the helper's own list and words, so a name added to
 * one is added to the other, and a person reads one sentence whichever of the two refused.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { machineGroupRefusal, NEVER_AN_AGENTS_GROUPS } from "@nouride/shared";

const helper = readFileSync(join(import.meta.dir, "../../../../packages/isolation/root/nouride-run/src/groups.rs"), "utf-8");

describe("the machine's groups never given to an agent", () => {
  test("the names are the helper's own list", () => {
    const list = /const NEVER: &\[&str\] = &\[([^\]]+)\];/.exec(helper)?.[1];
    expect(list?.split(",").map((name) => name.trim().replace(/"/g, ""))).toEqual([...NEVER_AN_AGENTS_GROUPS]);
    expect(helper).toContain('const OWN_PREFIX: &str = "nr-";');
  });

  test("each is refused in the helper's words, and a group worth giving is left for the helper to answer", () => {
    for (const group of NEVER_AN_AGENTS_GROUPS) expect(machineGroupRefusal(group)).toBe(`${group} is a group that administers this machine, and is never given to an agent`);
    expect(machineGroupRefusal("nr-nouva")).toBe("nr-nouva is one of Nouride's own groups, which it gives by its own rules and never by name");
    expect(machineGroupRefusal("-d")).toBe('"-d" is not a group\'s name');
    for (const said of ["is a group that administers this machine, and is never given to an agent", "is one of Nouride's own groups, which it gives by its own rules and never by name", "is not a group's name"]) {
      expect(helper).toContain(said);
    }
    for (const group of ["docker", "dialout", "video", "kvm", "_ssh", "Domain.Users"]) expect(machineGroupRefusal(group)).toBeNull();
  });
});
