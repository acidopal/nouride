/**
 * The Skills Workshop's Built-ins: every skill Nouride ships, on and off alike, each with its switch. They were spread
 * over Live and Off among everything the agents wrote, so what Nouride brings could not be seen in one place, nor one
 * switched off be told from one that never was. One whose copy in the pool is used in its place is listed as that copy:
 * the daemon gives the two one row, and left out, the list would be short of a skill Nouride ships.
 */

import { describe, expect, test } from "bun:test";
import type { CatalogSkill } from "@nouride/wire";
import { answer, overrides, press, renderPage, type, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

type Agent = CatalogSkill["agents"][number];
const agent = (id: string, enabled: boolean, more: Partial<Agent> = {}): Agent => ({ id, displayName: id[0]!.toUpperCase() + id.slice(1), enabled, decided: true, missingTools: [], offered: enabled, ...more });
const skill = (name: string, more: Partial<CatalogSkill> = {}): CatalogSkill => ({
  name, description: `What ${name} is for`, scope: "builtin", path: `/opt/nouride/skills/${name}/SKILL.md`,
  requires: [], missing: [], needsTools: [], offGlobally: false, agents: [agent("nouva", true), agent("nix", false)], lastUsedAt: null, reads: 0, readsSinceChange: 0, ...more,
});
const ON = skill("research");
const OFF_FOR_EVERY = skill("slides", { offGlobally: true, agents: [agent("nouva", true, { offered: false }), agent("nix", true, { offered: false })] });
const ON_FOR_NONE = skill("diagrams", { agents: [agent("nouva", false), agent("nix", false)] });
const COPY = skill("documents", { scope: "shared", replacesBuiltin: true, path: "/srv/skills/documents/SKILL.md" });
const OWN = skill("deploy-k8s", { scope: "shared", path: "/srv/skills/deploy-k8s/SKILL.md" });
const ALL = [COPY, OWN, ON, OFF_FOR_EVERY, ON_FOR_NONE];

const catalog = (skills: CatalogSkill[]) => ({ status: 200, body: { skills, software: {}, poolDir: "/srv/skills", editable: true } });
const daemon = (skills: CatalogSkill[]) => answer({ "/skills/catalog": catalog(skills), "/skills/drafts": { status: 200, body: { enabled: true, pending: [], recent: [] } } });
const tabs = (host: HTMLElement) => [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim());
const rows = (host: HTMLElement) => [...host.querySelectorAll("li")].map((row) => row.querySelector("span.font-medium")?.textContent).filter(Boolean);
const rowOf = (host: HTMLElement, name: string) => [...host.querySelectorAll("li")].find((row) => row.querySelector("span.font-medium")?.textContent === name)!;
const badges = (host: HTMLElement, name: string) => [...rowOf(host, name).querySelectorAll("span.badge")].map((badge) => badge.textContent?.trim());

async function openBuiltins(host: HTMLElement) {
  await eventually(() => host.querySelectorAll('[role="tab"]').length > 0, 3_000, "the tabs");
  ([...host.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent?.trim().startsWith("Built-ins")) as HTMLElement).click();
  await eventually(() => (host.textContent ?? "").includes("Every skill Nouride ships, on or off."), 3_000, "the Built-ins list");
}

describe("the Built-ins", () => {
  test("lists every skill Nouride ships, on and off alike, and nothing the agents wrote", async () => {
    daemon(ALL);
    let seen = { tabs: [] as unknown[], rows: [] as unknown[], copy: [] as unknown[], shipped: [] as unknown[] };
    const html = await renderPage("/skills", async (host) => {
      await openBuiltins(host);
      seen = { tabs: tabs(host), rows: rows(host), copy: badges(host, "documents"), shipped: badges(host, "slides") };
    });
    expect(seen.tabs).toEqual(["Live3", "Off2", "Built-ins4", "Pending0", "Explore"]);
    expect(seen.rows).toEqual(["documents", "research", "slides", "diagrams"]);
    // Which of them is somebody's own copy, and which one no agent is given, are on the row.
    expect(seen.copy).toContain("Replaces a built-in");
    expect(seen.copy).not.toContain("Built in");
    expect(seen.shipped).toEqual(expect.arrayContaining(["Built in", "Off for every agent"]));
    expect(html).toContain("4 built-in skills");
  });

  test("a switch leaves its row where it is, for one agent and for all of them", async () => {
    daemon(ALL);
    overrides["/skills/research/agents/nouva"] = { status: 200, body: { ok: true, skill: "research", agentId: "nouva", enabled: false } };
    overrides["/skills/slides/global"] = { status: 200, body: { ok: true, skill: "slides", off: false } };
    const seen: unknown[] = [];
    await renderPage("/skills", async (host) => {
      await openBuiltins(host);
      const off = skill("research", { agents: [agent("nouva", false), agent("nix", false)] });
      overrides["/skills/catalog"] = catalog([COPY, OWN, off, OFF_FOR_EVERY, ON_FOR_NONE]);
      ([...rowOf(host, "research").querySelectorAll("button")].find((button) => button.getAttribute("title")?.startsWith("On for Nouva")) as HTMLElement).click();
      await eventually(() => tabs(host).includes("Off3"), 3_000, "the counts after the switch");
      seen.push(rows(host));
      overrides["/skills/catalog"] = catalog([COPY, OWN, off, skill("slides"), ON_FOR_NONE]);
      (host.querySelector('button[aria-label="Switch on slides for every agent"]') as HTMLElement).click();
      await eventually(() => host.querySelector("dialog[open]") !== null, 3_000, "the question");
      press(host, "Switch on");
      await eventually(() => host.querySelector('button[aria-label="Switch off slides for every agent"]') !== null, 3_000, "slides back on");
      seen.push(rows(host));
    });
    expect(seen).toEqual([["documents", "research", "slides", "diagrams"], ["documents", "research", "slides", "diagrams"]]);
  });

  test("one Nouride ships is read there and not edited; a copy of one is edited as the pool's own", async () => {
    daemon(ALL);
    for (const [name, scope] of [["research", "builtin"], ["documents", "shared"]] as const) {
      overrides[`/skills/${name}/source`] = { status: 200, body: { name, description: "", scope, path: "", requires: [], missing: [], needsTools: [], source: `---\nname: ${name}\n---\nThe text of ${name}.\n` } };
    }
    const seen: Record<string, { text: boolean; field: boolean; deletes: boolean }> = {};
    await renderPage("/skills", async (host) => {
      await openBuiltins(host);
      for (const name of ["research", "documents"]) {
        (host.querySelector(`button[aria-label="Read ${name}"]`) as HTMLElement).click();
        const field = () => host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${name}: the skill's text"]`);
        await eventually(() => `${rowOf(host, name).textContent}${field()?.value ?? ""}`.includes(`The text of ${name}.`), 3_000, `the text of ${name}`);
        seen[name] = { text: true, field: field() !== null, deletes: host.querySelector(`button[aria-label="Delete ${name}"]`) !== null };
      }
    });
    expect(seen).toEqual({ research: { text: true, field: false, deletes: false }, documents: { text: true, field: true, deletes: true } });
  });

  test("deleting a copy says that the skill Nouride ships is used again; deleting any other does not", async () => {
    daemon(ALL);
    const asked: string[] = [];
    await renderPage("/skills", async (host) => {
      await eventually(() => rows(host).length > 0, 3_000, "the list");
      for (const name of ["documents", "deploy-k8s"]) {
        (host.querySelector(`button[aria-label="Delete ${name}"]`) as HTMLElement).click();
        await eventually(() => host.querySelector("dialog[open]")?.textContent?.includes(`Delete ${name}?`) === true, 3_000, "the question");
        asked.push(host.querySelector("dialog[open]")!.textContent ?? "");
        press(host, "Cancel");
        await eventually(() => host.querySelector("dialog[open]") === null, 3_000, "the question gone");
      }
    });
    expect(asked.map((words) => words.includes("The skill of this name that Nouride ships is used again."))).toEqual([true, false]);
  });

  test("the filter narrows it, and says when nothing matches", async () => {
    daemon(ALL);
    const seen: unknown[] = [];
    await renderPage("/skills", async (host) => {
      await openBuiltins(host);
      const filter = () => host.querySelector('input[aria-label="Filter skills"]') as HTMLInputElement;
      type(filter(), "di");
      await eventually(() => rows(host).length === 1, 3_000, "one left");
      seen.push(rows(host));
      type(filter(), "deploy");
      await eventually(() => rows(host).length === 0, 3_000, "none left");
      seen.push((host.textContent ?? "").includes("Nothing matches “deploy”."));
    });
    expect(seen).toEqual([["diagrams"], true]);
  });
});
