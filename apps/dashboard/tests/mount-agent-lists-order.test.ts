/**
 * The lists a person picks an agent from, read against a daemon that lists its agents in this account's order (the
 * orchestrator, those it pinned in their order, the others A to Z): "Every agent" over a list, a mission's agent, an
 * automation's. None has an order of its own, and a name typed narrows it in the same order. And the lists of agents
 * other pages show, which come from routes that know of nobody's pins: whom a secret is given to, who is on a coding
 * CLI's account, whom a skill comes back to.
 */

import { describe, expect, test } from "bun:test";
import { answer, dom, dropdown, press, renderPage, type, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const BASE = WIRE["/status"] as { agents: Record<string, unknown>[] } & Record<string, unknown>;
/** This account pinned Zed then Milo: listed before Abe, Kuro and Nix, whose names sort first. */
const NAMES = [["nouva", "Nouva"], ["zed", "Zed"], ["milo", "Milo"], ["abe", "Abe"], ["kuro", "Kuro"], ["nix", "Nix"]] as const;
const BOX = { ...BASE, orchestrator: "nouva", pins: { ids: ["zed", "milo"], limit: 11 }, agents: NAMES.map(([id, displayName]) => ({ ...BASE.agents[0]!, id, displayName })) };
const ORDER = ["Nouva (orchestrator)", "Zed", "Milo", "Abe", "Kuro", "Nix"];
/** Three of them as such a route lists them. */
const SOME = [{ id: "abe", name: "Abe" }, { id: "milo", name: "Milo" }, { id: "nouva", name: "Nouva" }, { id: "zed", name: "Zed" }];

describe("a list an agent is picked from", () => {
  test('"Every agent" over the missions: that order, and the same when a name is typed', async () => {
    answer({ "/status": ok(BOX) });
    await renderPage("/missions", async (host) => {
      const agents = dropdown(host, "Agent");
      expect(await agents.open()).toEqual(["Every agent", ...ORDER]);
      type(dom.document.querySelector('input[aria-label="Find an agent"]') as unknown as HTMLInputElement, "i");
      // Milo, pinned, before Nix.
      await eventually(() => dom.document.querySelectorAll('[role="listbox"][aria-label="Agent"] [role="option"]').length === 2, 2_000, "the list narrowed");
      expect([...dom.document.querySelectorAll('[role="listbox"][aria-label="Agent"] [role="option"] span.truncate')].map((row) => row.textContent?.trim())).toEqual(["Milo", "Nix"]);
    });
  });

  test("a mission's agent and an automation's: the hooks both pickers are drawn from give that order", async () => {
    answer({ "/status": ok(BOX) });
    const React = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const { useAgentPicks } = await import("@/commons/hooks/use-agent-picks");
    const { useAgentChoices } = await import("@/modules/automations/hooks/use-agent-choices");
    const { useAgentOrder } = await import("@/commons/components/agents/AgentName");
    function Probe() {
      const picks = useAgentPicks().picks.map((pick) => pick.words ?? pick.name);
      const choices = useAgentChoices().agents.map((agent) => agent.id);
      // Who holds a skill, as another route lists them: A to Z, which knows of nobody's pins.
      const holders = useAgentOrder([{ id: "nix" }, { id: "abe" }, { id: "milo" }, { id: "nouva" }, { id: "zed" }], (one) => one.id).map((one) => one.id);
      return React.createElement("pre", { "data-probe": "" }, JSON.stringify({ picks, choices, holders }));
    }
    const host = dom.document.createElement("div") as unknown as HTMLElement;
    dom.document.body.appendChild(host as never);
    const root = createRoot(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root.render(React.createElement(QueryClientProvider, { client }, React.createElement(Probe)));
    try {
      const read = () => JSON.parse(host.querySelector("[data-probe]")?.textContent ?? "{}") as { picks?: string[]; choices?: string[]; holders?: string[] };
      await eventually(() => read().picks?.length === 6, 3_000, "the agents");
      expect(read()).toEqual({ picks: ORDER, choices: NAMES.map(([id]) => id), holders: ["nouva", "zed", "milo", "abe", "nix"] });
    } finally {
      root.unmount();
      host.remove();
      client.clear();
    }
  });
});

describe("a list of agents from a route that knows of nobody's pins", () => {
  test("whom a secret is given to", async () => {
    answer({ "/status": ok(BOX), "/secrets": ok({ ...(WIRE["/secrets"] as object), secrets: [{ name: "github_token", origin: "store", usedBy: [], shadowed: false, fields: {}, givenTo: SOME.map(({ id }) => ({ agent: id, commands: ["*"] })) }] }) });
    await renderPage("/secrets", async (host) => {
      const given = () => [...host.querySelectorAll("[data-given-agent]")].map((chip) => chip.getAttribute("data-given-agent"));
      await eventually(() => given().length === 4 && given()[0] === "nouva", 3_000, "whom it is given to");
      expect(given()).toEqual(["nouva", "zed", "milo", "abe"]);
    });
  });

  test("who is on a coding CLI's account, each one's own use of it, whose sign-in is refused, and who stops answering without the CLI", async () => {
    const agents = SOME.map((one) => ({ ...one, signedIn: true, refused: "This account's mode is not served." }));
    const cli = { id: "codex", name: "Codex", installed: true, version: "0.9.1", install: "npm i -g codex-acp", shared: false, canLogin: true, uninstalls: true, accounts: [{ name: "work", signedIn: false, agents }] };
    answer({ "/status": ok(BOX), "/cli-accounts": ok({ clis: [cli] }), "/cli-accounts/codex/work/use": ok({ use: null, at: null, agents: SOME.map(({ id }) => ({ id, use: null, at: null })) }) });
    await renderPage("/models?tab=clis&cli=codex", async (host) => {
      const row = () => host.querySelector('[data-cli-row="codex"]');
      await eventually(() => row()?.querySelector("[data-account-use-each]") != null, 3_000, "each one's use");
      expect([...row()!.querySelectorAll("[data-agent-sign-in]")].map((one) => one.textContent?.match(/Nouva|Zed|Milo|Abe/)?.[0])).toEqual(["Nouva", "Zed", "Milo", "Abe"]);
      expect([...row()!.querySelectorAll("[data-account-use-each] p.font-semibold")].map((one) => one.textContent)).toEqual(["Nouva's own sign-in", "Zed's own sign-in", "Milo's own sign-in", "Abe's own sign-in"]);
      expect([...row()!.querySelectorAll("[data-agent-refused]")].map((one) => one.getAttribute("data-agent-refused"))).toEqual(["nouva", "zed", "milo", "abe"]);
      press(host, "Uninstall");
      const question = () => host.querySelector("dialog[open] .modal-box")?.textContent ?? "";
      await eventually(() => question() !== "", 3_000, "the question");
      expect(question()).toContain("Nouva, Zed, Milo, and Abe answer with Codex");
    });
  });

  test("whom a skill comes back to, in the question asked before it does", async () => {
    const agents = SOME.map(({ id, name }) => ({ id, displayName: name, enabled: true, decided: true, missingTools: [], offered: false }));
    const skill = { name: "android-adb", description: "Drives a phone", scope: "shared", path: "/srv/skills/android-adb/SKILL.md", requires: [], missing: [], needsTools: [], offGlobally: true, agents, lastUsedAt: null, reads: 0, readsSinceChange: 0 };
    answer({ "/status": ok(BOX), "/skills/catalog": ok({ skills: [skill], software: {}, poolDir: "/srv/skills", editable: true }), "/skills/drafts": ok({ enabled: true, pending: [], recent: [] }) });
    await renderPage("/skills", async (host) => {
      const off = () => [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find((tab) => tab.textContent?.trim() === "Off1");
      await eventually(() => off() !== undefined, 3_000, "the Off list");
      off()!.click();
      const power = () => host.querySelector<HTMLElement>('button[aria-label="Switch on android-adb for every agent"]');
      await eventually(() => power() !== null, 3_000, "its power button");
      power()!.click();
      const question = () => host.querySelector("dialog[open] .modal-box")?.textContent ?? "";
      await eventually(() => question().includes("Zed"), 3_000, "the question");
      expect(question().match(/Nouva|Zed|Milo|Abe/g)).toEqual(["Nouva", "Zed", "Milo", "Abe"]);
    });
  });
});
