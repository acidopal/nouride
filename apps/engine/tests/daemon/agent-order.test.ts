/**
 * The one order the box lists its agents in (`persona/agent-order.ts`): the orchestrator first, the pinned agents in
 * the order they were put in, the rest A to Z by the name a person reads. Kept in the database, so a restart lists
 * them the same; a restart here is a second registry on a new connection to the same database.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { openDatabase, removePath } from "@nouride/runtime";
import { AgentRegistry, PINS_MAX } from "@nouride/persona";
import { parseConfig } from "@/modules/config/global/index.ts";
import { migrate } from "@/db/index.ts";
import { agentPinsState } from "@/commons/daemon-state.ts";
import { DaemonStateStore } from "@/commons/daemon-state.store.ts";
import { peersFrom } from "@/modules/tools/builtins/ask-agent.ts";
import { tempDir, writeAgentPack } from "../helpers.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

function dirs() {
  const agentsDir = tempDir("agents");
  const dataDir = tempDir("data");
  cleanup.push(() => removePath(agentsDir), () => removePath(dataDir));
  return { agentsDir, dataDir };
}

function rowsOf(dataDir: string): DaemonStateStore {
  const db = openDatabase(join(dataDir, "nouride.db"));
  void migrate(db);
  cleanup.push(() => db.close());
  return new DaemonStateStore(db);
}

const lead = { id: "nouva" as string | undefined };
async function boot(agentsDir: string, dataDir: string): Promise<AgentRegistry> {
  const config = parseConfig({});
  return await AgentRegistry.create({ agentsDir, llmDefaults: config.llm.defaults, pins: agentPinsState(rowsOf(dataDir)), orchestrator: () => lead.id });
}

/** Five agents: the name a person reads is not always the id, and the rest are listed by the name. */
async function five(agentsDir: string): Promise<void> {
  await writeAgentPack(agentsDir, { id: "nouva" });
  await writeAgentPack(agentsDir, { id: "nix" });
  await writeAgentPack(agentsDir, { id: "nero" });
  await writeAgentPack(agentsDir, { id: "zed", configToml: '[agent]\ndisplay_name = "alpha"\n' });
  await writeAgentPack(agentsDir, { id: "agp", configToml: '[agent]\ndisplay_name = "Zebra Project"\n' });
}
const ids = (registry: AgentRegistry) => registry.all().map((agent) => agent.config.id);

describe("the order agents are listed in", () => {
  test("nothing pinned: the orchestrator, then A to Z by name, whatever the case of its first letter", async () => {
    const { agentsDir, dataDir } = dirs();
    await five(agentsDir);
    lead.id = "nouva";
    const registry = await boot(agentsDir, dataDir);
    // alpha (zed), Nero, Nix, Zebra Project (agp).
    expect(ids(registry)).toEqual(["nouva", "zed", "nero", "nix", "agp"]);
    expect(registry.pins()).toEqual([]);
    lead.id = undefined;
    expect(ids(registry)).toEqual(["zed", "nero", "nix", "nouva", "agp"]);
  });

  test("the pinned come after the orchestrator in the order they were put in, for every list the registry gives, and through a restart", async () => {
    const { agentsDir, dataDir } = dirs();
    await five(agentsDir);
    lead.id = "nouva";
    const registry = await boot(agentsDir, dataDir);
    expect(registry.setPins(["nix", "agp"])).toBeNull();
    expect(ids(registry)).toEqual(["nouva", "nix", "agp", "zed", "nero"]);
    expect(registry.enabled().map((agent) => agent.config.id)).toEqual(["nouva", "nix", "agp", "zed", "nero"]);
    expect(registry.active().map((agent) => agent.config.id)).toEqual(["nouva", "nix", "agp", "zed", "nero"]);
    expect(registry.pins()).toEqual(["nix", "agp"]);
    // Who an agent may ask is read from the same list: `ask_agent` names them in this order, the asker left out.
    expect(peersFrom(registry, () => true).peers("zed")).toEqual(["nouva", "nix", "agp", "nero"]);
    // Put in another order: the list as it stands after is what is sent.
    expect(registry.setPins(["agp", "nix"])).toBeNull();
    expect(ids(registry)).toEqual(["nouva", "agp", "nix", "zed", "nero"]);

    expect(JSON.parse(rowsOf(dataDir).get("agent-pins")!)).toEqual(["agp", "nix"]);
    const after = await boot(agentsDir, dataDir);
    expect(after.pins()).toEqual(["agp", "nix"]);
    expect(ids(after)).toEqual(["nouva", "agp", "nix", "zed", "nero"]);
  });

  test("what cannot be pinned is refused with its reason, and nothing changes: the orchestrator, an agent there is not, one twice, one more than the office seats", async () => {
    const { agentsDir, dataDir } = dirs();
    await five(agentsDir);
    for (let at = 0; at < PINS_MAX; at += 1) await writeAgentPack(agentsDir, { id: `extra-${String(at).padStart(2, "0")}` });
    lead.id = "nouva";
    const registry = await boot(agentsDir, dataDir);
    expect(registry.setPins(["nix"])).toBeNull();

    expect(registry.setPins(["nix", "nouva"])).toBe("nouva is the orchestrator: it is first whatever is pinned");
    expect(registry.setPins(["nix", "nobody"])).toBe('no agent "nobody"');
    expect(registry.setPins(["nix", "nero", "nix"])).toBe("an agent is pinned once");
    const full = Array.from({ length: PINS_MAX }, (_, at) => `extra-${String(at).padStart(2, "0")}`);
    expect(registry.setPins([...full, "nix"])).toBe("at most 11 agents are pinned");
    expect(registry.pins()).toEqual(["nix"]);
    expect(JSON.parse(rowsOf(dataDir).get("agent-pins")!)).toEqual(["nix"]);

    // As many as the office seats beside the orchestrator are taken.
    expect(registry.setPins(full)).toBeNull();
    expect(ids(registry).slice(0, PINS_MAX + 1)).toEqual(["nouva", ...full]);
  });

  test("a pinned agent made the orchestrator is first and no longer counted as pinned; another made it, its pin is where it was", async () => {
    const { agentsDir, dataDir } = dirs();
    await five(agentsDir);
    lead.id = "nouva";
    const registry = await boot(agentsDir, dataDir);
    registry.setPins(["nero", "nix"]);
    lead.id = "nix";
    expect(registry.pins()).toEqual(["nero"]);
    expect(ids(registry)).toEqual(["nix", "nero", "zed", "nouva", "agp"]);
    lead.id = "nouva";
    expect(registry.pins()).toEqual(["nero", "nix"]);
    expect(ids(registry)).toEqual(["nouva", "nero", "nix", "zed", "agp"]);
  });

  test("an agent removed is no longer pinned; one whose pack fails to load keeps its pin for when it is fixed; one gone at a reload is forgotten", async () => {
    const { agentsDir, dataDir } = dirs();
    await five(agentsDir);
    lead.id = "nouva";
    const registry = await boot(agentsDir, dataDir);
    registry.setPins(["nix", "nero", "agp"]);

    expect(registry.remove("nero")).toBe(true);
    expect(JSON.parse(rowsOf(dataDir).get("agent-pins")!)).toEqual(["nix", "agp"]);

    await writeAgentPack(agentsDir, { id: "nix", configToml: "[llm\nbroken" });
    removePath(join(agentsDir, "agp"));
    await registry.reloadAll();
    expect(registry.loadFailures().map((failure) => failure.id)).toEqual(["nix"]);
    expect(JSON.parse(rowsOf(dataDir).get("agent-pins")!)).toEqual(["nix"]);
    expect(registry.pins()).toEqual([]);

    await writeAgentPack(agentsDir, { id: "nix", configToml: '[agent]\ndisplay_name = "Nix"\n' });
    await registry.reloadAll();
    expect(registry.pins()).toEqual(["nix"]);
  });
});
