/**
 * What the `browser-automation` skill says of a sign-in another agent has: it is looked for before a person is asked to
 * sign in, asked for once and by the tool itself, let go of at a no, and written down when a person has signed in, so
 * that one sign-in serves every agent allowed it. A skill is read by a model, so these are the words that carry each
 * rule, held to the tool and the places it names.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentCopyTool, type AgentCopyDeps } from "@/modules/tools/builtins/agent-copy.ts";
import { KEPT_LOGINS } from "@/modules/setup/copy-places.ts";
import { WINDOW_OPENED } from "@/modules/setup/sign-in-windows.ts";

const folder = join(import.meta.dir, "../../../../content/skills/browser-automation");
// As one line: where Markdown wraps a sentence is not part of what it says.
const page = (path: string) => readFileSync(join(folder, path), "utf8").replace(/\s+/g, " ");
const skill = page("SKILL.md");
const reference = page("references/virtual-browser.md");
const launcher = join(folder, "scripts/virtual_browser.sh");
const logins = skill.slice(skill.indexOf("## 6. Logins"), skill.indexOf("## 7. A flow that works"));

const { definition } = createAgentCopyTool({} as AgentCopyDeps);
const takes = definition.parameters.properties as Record<string, { enum?: string[] }>;

describe("another agent's sign-in, before a person is asked for theirs", () => {
  test("its own kept login first, then another agent's, then the offer", () => {
    const steps = ["`ls state/ profiles/` in your browser folder", "**None of yours? Another agent may be signed in there.** Look before you ask the person for anything", "The first token comes one of three ways, and the person picks."];
    const at = steps.map((step) => logins.indexOf(step));
    expect(at.every((index) => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The offer itself, which is read first, sends there before anything is said.
    expect(logins).toContain("and no login for it is kept here, by you or by another agent (both looked for below), say so and ask which they want");
    expect(reference).toContain("Offered, never assumed, and only once you have looked whether another agent is signed in there already, as the skill's step 6 says");
  });

  test("asked for by the call itself: the person gets one question, with buttons, and none in words before it", () => {
    expect(logins).toContain("**Then ask for a copy at once**: the action `copy`, with that `site` and `account`. That call is the question, and the person answers it with a button, so ask nothing in words before it.");
    expect(logins).toContain("Only where there are two accounts, and nothing said tells which is meant, you ask that first.");
  });

  test("allowed, the work goes on; refused, it is said and left there", () => {
    expect(logins).toContain("- **Allowed**, it is in your own folder at the place the answer names. Open it as above and go on with what you were asked to do");
    expect(logins).toContain("- **Refused**, nothing was copied. Say plainly what you cannot do without it, and leave it there: in this conversation you ask neither for that copy again nor for a sign-in in its place.");
  });

  test("a login kept before any was written down is asked after, before the person is", () => {
    expect(logins).toContain("- **Nobody has it written down**: ask the agents its answer names, if any, with `ask_agent`. After that, and only then, it is the offer above.");
    expect(logins).toContain("A login of yours that `sign_ins` does not list is written down the next time you open it.");
  });

  test("a copied profile is opened like any other", () => {
    expect(reference).toContain("**A profile you were given a copy of** is one of yours from then on: these same commands, in whichever of the two ways this machine lets you run, and the lines of step 6 kept for it.");
  });
});

describe("a sign-in a person has just made", () => {
  test("is written down in the turn it was made, its browser closed, and offered in one line with nothing asked", () => {
    expect(logins).toContain("**Then write it down**, where you have `agent_copy`: the action `keep_sign_in`, the `site`, the `account` as the person knows it (the handle or the address its page shows) and the `path`, `browser/state/shop.json`.");
    expect(reference).toContain("**3. Write the sign-in down**, where you have the `agent_copy` tool and the browser is closed: the action `keep_sign_in`, the `site`, the `account` as the person knows it (the handle or the address the site shows) and the `path`, `browser/profiles/<account>`.");
    for (const words of [logins, reference]) expect(words).toContain("Tell the person what its answer asks you to, in that one line, and ask nothing.");
    // Closed first: what the browser holds is written out as it closes.
    expect(reference.indexOf("**1. Close it.**")).toBeLessThan(reference.indexOf("**3. Write the sign-in down**"));
  });

  test("made again where one ended: once, for every agent that has it, by the name it was written down by", () => {
    expect(logins).toContain("**A login that has ended** (its sign-in page is back) is signed in to again once, for every agent that has it. First `sign_ins` with the site: where another agent was signed in again since, the newer one is put in your folder, and the answer says so.");
    expect(logins).toContain("Then `keep_sign_in` by the same `site` and `account`: the agents allowed it before get the new one, and nobody is asked.");
    expect(reference).toContain("That one sign-in serves every agent that has it: look with `sign_ins` first");
  });

  test("a window a person can see leaves its mark in the profile, by the name Nouride looks for: however it is closed, or killed, that is known", () => {
    const source = readFileSync(launcher, "utf8");
    expect(/^OPENED=(.*)$/m.exec(source)?.[1]).toBe(WINDOW_OPENED);
    const opens = /^open\(\) \{[\s\S]*?^\}$/m.exec(source)![0];
    const left = opens.indexOf('if [ "$browser" = 1 ]; then touch "$profile/$OPENED" || true; fi');
    // After the last thing that can keep the page from coming up, and before its address is said.
    expect(left).toBeGreaterThan(opens.lastIndexOf("stop_all; die"));
    expect(left).toBeLessThan(opens.indexOf('echo "OPEN http://'));
    expect(source.split("$OPENED")).toHaveLength(2);
  });

  test("the launcher says so where it closes a profile's browser, with the path to write down", () => {
    const state = mkdtempSync(join(tmpdir(), "virtual-browser-"));
    const close = (profile: string | null) => {
      mkdirSync(state, { recursive: true });
      // One whose opener is gone, on a port nothing answers on.
      writeFileSync(join(state, "main.pid"), "999999999\n");
      writeFileSync(join(state, "address"), "127.0.0.1 1\n");
      if (profile) writeFileSync(join(state, "profile"), `${profile}\n`);
      return spawnSync("sh", [launcher, "close"], { encoding: "utf8", timeout: 20_000, env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: state, VIRTUAL_BROWSER_STATE: state } });
    };
    try {
      const signedIn = close("/w/private/nouva/browser/profiles/shop-anna");
      expect(signedIn.stdout).toBe(
        "CLOSED: nothing answers on 127.0.0.1:1, and its password is dead\nIf the person signed in on it, write that down now (step 6): agent_copy, keep_sign_in, path /w/private/nouva/browser/profiles/shop-anna\n",
      );
      expect(signedIn.status).toBe(0);
      // A display with no browser of its own holds no profile, and nothing to write down.
      const shown = close(null);
      expect(shown.stdout).toBe("CLOSED: nothing answers on 127.0.0.1:1, and its password is dead\n");
      expect(shown.status).toBe(0);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });
});

test("the skill names the tool's own actions and fields, and the places it takes for a kept login", () => {
  expect(definition.name).toBe("agent_copy");
  for (const action of ["sign_ins", "copy", "keep_sign_in"]) {
    expect(takes.action!.enum).toContain(action);
    expect(logins).toContain(`\`${action}\``);
  }
  for (const field of ["site", "account", "path"]) expect(Object.keys(takes)).toContain(field);
  for (const place of KEPT_LOGINS) expect(`${logins} ${reference}`).toContain(`\`${place}/`);
});
