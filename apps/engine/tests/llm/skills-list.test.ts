/**
 * An agent's list of skills: one line each, the skill's name, its description and its path.
 *
 * The description is the whole line. No other field says when to open a skill, so a `when:` line left in a
 * `SKILL.md` is an unknown key, which the loader keeps in the frontmatter and nothing reads.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listSkills } from "@nouride/persona";
import type { Skill } from "@nouride/shared";
import { renderSkills } from "@/modules/llm/prompt/sections.ts";

const REACH: Skill = {
  name: "network-reach",
  description: "Reach a device that is not this machine. Read it whenever someone asks whether you can access a device of theirs: a phone, a camera, a router.",
  path: "/skills/network-reach/SKILL.md",
  scope: "builtin",
};
const NOTES: Skill = { name: "release-notes", description: "Write the release notes of a version from its commits. Use before a tag.", path: "/pool/release-notes/SKILL.md", scope: "shared" };

const listed = (skills: Skill[], short = false, compact = false) => renderSkills({ agent: { config: { tools: { enabled: [] } }, skills }, gateway: "web", tools: [], harness: { compact } } as never, short);

describe("the line a skill is listed by", () => {
  test("its description, whole, between its name and its path", () => {
    const list = listed([REACH, NOTES]);
    expect(list).toContain(`- network-reach: ${REACH.description} → /skills/network-reach/SKILL.md`);
    expect(list).toContain(`- release-notes: ${NOTES.description} → /pool/release-notes/SKILL.md`);
  });

  test("cut to its first sentence when the prompt has to be made to fit", () => {
    const list = listed([REACH, NOTES], true);
    expect(list).toContain("- network-reach: Reach a device that is not this machine. → /skills/network-reach/SKILL.md");
    expect(list).toContain("- release-notes: Write the release notes of a version from its commits. → /pool/release-notes/SKILL.md");
  });

  test("cut the same way on the compact profile, for a window the whole prompt leaves no room in", () => {
    const list = listed([REACH, NOTES], false, true);
    expect(list).toContain("- network-reach: Reach a device that is not this machine. → /skills/network-reach/SKILL.md");
    expect(list).not.toContain("a camera, a router");
  });
});

describe("a skill's frontmatter", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "nouride-skill-list-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const skill = (name: string, frontmatter: string[]) => {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "SKILL.md"), ["---", `name: ${name}`, ...frontmatter, "---", "", "# Steps", "", "1. Do it.", ""].join("\n"));
  };

  test("a `when:` line left in a file changes nothing in the list: the description is what is shown", async () => {
    skill("reach", ["description: Reach a device. Use when asked whether a phone can be reached.", 'when: "Something else entirely."']);
    const skills = await listSkills(dir, "shared", {});
    const reach = skills.find((one) => one.name === "reach")!;
    expect(reach).not.toHaveProperty("when");
    expect(reach.description).toBe("Reach a device. Use when asked whether a phone can be reached.");
    const list = listed(skills);
    expect(list).toContain("- reach: Reach a device. Use when asked whether a phone can be reached. →");
    expect(list).not.toContain("Something else entirely");
  });
});
