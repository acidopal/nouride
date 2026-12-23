/**
 * The lists a person picks an agent from, read against a daemon that lists its agents in the box's order (the
 * orchestrator, the pinned in their order, the others A to Z): "Every agent" over a list, a mission's agent, an
 * automation's. None has an order of its own, and a name typed narrows it in the same order.
 */

import { describe, expect, test } from "bun:test";
import { answer, dom, dropdown, renderPage, type, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const BASE = WIRE["/status"] as { agents: Record<string, unknown>[] } & Record<string, unknown>;
/** Zed then Milo are pinned on this box: listed before Abe, Kuro and Nix, whose names sort first. */
const NAMES = [["nouva", "Nouva"], ["zed", "Zed"], ["milo", "Milo"], ["abe", "Abe"], ["kuro", "Kuro"], ["nix", "Nix"]] as const;
const BOX = { ...BASE, orchestrator: "nouva", pins: { ids: ["zed", "milo"], limit: 11 }, agents: NAMES.map(([id, displayName]) => ({ ...BASE.agents[0]!, id, displayName })) };
const ORDER = ["Nouva (orchestrator)", "Zed", "Milo", "Abe", "Kuro", "Nix"];

describe("a list an agent is picked from", () => {
  test('"Every agent" over the missions: the box\'s order, and the same order when a name is typed', async () => {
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

  test("a mission's agent and an automation's: the hooks both pickers are drawn from give the box's order", async () => {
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
      // Who holds a skill, as another route lists them: by id, in no order of the box's.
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
