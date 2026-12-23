/**
 * The order agents are listed in (`persona/agent-order.ts`): the orchestrator first, those an account pinned in the
 * order it put them in, the rest A to Z by the name a person reads. Pins are an account's own: they order what that
 * account looks at, and the daemon's own lists have none. Kept in the database, so a restart lists them the same; a
 * restart here is a second registry on a new connection to the same database.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { openDatabase, removePath, type SqliteDb } from "@nouride/runtime";
import { AgentRegistry, PINS_MAX } from "@nouride/persona";
import { parseConfig } from "@/modules/config/global/index.ts";
import { migrate } from "@/db/index.ts";
import { pausedAgentsState } from "@/commons/daemon-state.ts";
import { DaemonStateStore } from "@/commons/daemon-state.store.ts";
import { peersFrom } from "@/modules/tools/builtins/ask-agent.ts";
import { AgentPinStore } from "@/modules/users/agent-pins.store.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { cheapPasswords, tempDir, writeAgentPack } from "../helpers.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const fn of cleanup.splice(0).reverse()) fn();
});

async function openDb(dataDir: string): Promise<SqliteDb> {
  const db = openDatabase(join(dataDir, "nouride.db"));
  await migrate(db);
  cleanup.push(() => db.close());
  return db;
}

/** An install's folders and its database, with two accounts. */
async function install() {
  const agentsDir = tempDir("agents");
  const dataDir = tempDir("data");
  cleanup.push(() => removePath(agentsDir), () => removePath(dataDir));
  const users = new UserStore({ db: await openDb(dataDir), passwords: cheapPasswords });
  const account = async (username: string) => (await users.create({ username, password: "correct horse battery", role: "operator", createdBy: "test" })).id;
  return { agentsDir, dataDir, users, ana: await account("ana"), rio: await account("rio") };
}

const lead = { id: "nouva" as string | undefined };
async function boot(at: { agentsDir: string; dataDir: string }): Promise<AgentRegistry> {
  const db = await openDb(at.dataDir);
  return await AgentRegistry.create({
    agentsDir: at.agentsDir,
    llmDefaults: parseConfig({}).llm.defaults,
    pins: new AgentPinStore(db),
    pauses: pausedAgentsState(new DaemonStateStore(db)),
    orchestrator: () => lead.id,
  });
}

/** What an account has pinned as the database holds it, an agent that did not load among them. */
const kept = async (at: { dataDir: string }, account: string) => new AgentPinStore(await openDb(at.dataDir)).of(account);

/** Five agents: the name a person reads is not always the id, and the rest are listed by the name. */
async function five(agentsDir: string): Promise<void> {
  await writeAgentPack(agentsDir, { id: "nouva" });
  await writeAgentPack(agentsDir, { id: "nix" });
  await writeAgentPack(agentsDir, { id: "nero" });
  await writeAgentPack(agentsDir, { id: "zed", configToml: '[agent]\ndisplay_name = "alpha"\n' });
  await writeAgentPack(agentsDir, { id: "agp", configToml: '[agent]\ndisplay_name = "Zebra Project"\n' });
}
/** alpha (zed), Nero, Nix, Zebra Project (agp), after the orchestrator. */
const BASE = ["nouva", "zed", "nero", "nix", "agp"];
const ids = (agents: { config: { id: string } }[]) => agents.map((agent) => agent.config.id);

describe("the order agents are listed in", () => {
  test("nothing pinned: the orchestrator, then A to Z by name, whatever the case of its first letter", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    expect(ids(registry.all())).toEqual(BASE);
    expect([registry.pins(at.ana), ids(registry.allFor(at.ana))]).toEqual([[], BASE]);
    lead.id = undefined;
    expect(ids(registry.all())).toEqual(["zed", "nero", "nix", "nouva", "agp"]);
  });

  test("two accounts pin differently: each one's lists follow its own, through a restart, and neither sees the other's", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    expect(registry.setPins(at.ana, ["nix", "agp"])).toBeNull();
    expect(ids(registry.allFor(at.ana))).toEqual(["nouva", "nix", "agp", "zed", "nero"]);
    // Nobody else's list moved.
    expect([registry.pins(at.rio), ids(registry.allFor(at.rio))]).toEqual([[], BASE]);

    expect(registry.setPins(at.rio, ["nero"])).toBeNull();
    expect(ids(registry.allFor(at.rio))).toEqual(["nouva", "nero", "zed", "nix", "agp"]);
    // Put in another order: the list as it stands after is what is sent, for that account alone.
    expect(registry.setPins(at.ana, ["agp", "nix"])).toBeNull();
    expect(ids(registry.allFor(at.ana))).toEqual(["nouva", "agp", "nix", "zed", "nero"]);
    expect(registry.pins(at.rio)).toEqual(["nero"]);

    const after = await boot(at);
    expect([after.pins(at.ana), after.pins(at.rio)]).toEqual([["agp", "nix"], ["nero"]]);
    expect(ids(after.allFor(at.ana))).toEqual(["nouva", "agp", "nix", "zed", "nero"]);
    expect(ids(after.allFor(at.rio))).toEqual(["nouva", "nero", "zed", "nix", "agp"]);
  });

  test("what no account looks at has nothing pinned: every list the daemon walks, and who an agent may ask", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    registry.setPins(at.ana, ["nix", "agp"]);
    registry.setPins(at.rio, ["agp"]);
    expect(ids(registry.all())).toEqual(BASE);
    expect(ids(registry.enabled())).toEqual(BASE);
    expect(ids(registry.active())).toEqual(BASE);
    // `ask_agent` names them in this order, the asker left out.
    expect(peersFrom(registry, () => true).peers("zed")).toEqual(["nouva", "nero", "nix", "agp"]);
  });

  test("what cannot be pinned is refused with its reason, and nothing changes: the orchestrator, an agent there is not, one twice, one more than the office seats", async () => {
    const at = await install();
    await five(at.agentsDir);
    for (let extra = 0; extra < PINS_MAX; extra += 1) await writeAgentPack(at.agentsDir, { id: `extra-${String(extra).padStart(2, "0")}` });
    lead.id = "nouva";
    const registry = await boot(at);
    expect(registry.setPins(at.ana, ["nix"])).toBeNull();

    expect(registry.setPins(at.ana, ["nix", "nouva"])).toBe("nouva is the orchestrator: it is first whatever is pinned");
    expect(registry.setPins(at.ana, ["nix", "nobody"])).toBe('no agent "nobody"');
    expect(registry.setPins(at.ana, ["nix", "nero", "nix"])).toBe("an agent is pinned once");
    const full = Array.from({ length: PINS_MAX }, (_, extra) => `extra-${String(extra).padStart(2, "0")}`);
    expect(registry.setPins(at.ana, [...full, "nix"])).toBe("at most 11 agents are pinned");
    expect(registry.pins(at.ana)).toEqual(["nix"]);
    expect(await kept(at, at.ana)).toEqual(["nix"]);

    // As many as the office seats beside the orchestrator are taken.
    expect(registry.setPins(at.ana, full)).toBeNull();
    expect(ids(registry.allFor(at.ana)).slice(0, PINS_MAX + 1)).toEqual(["nouva", ...full]);
  });

  test("a pinned agent made the orchestrator is first and no longer counted as pinned; another made it, its pin is where it was", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    registry.setPins(at.ana, ["nero", "nix"]);
    lead.id = "nix";
    expect(registry.pins(at.ana)).toEqual(["nero"]);
    expect(ids(registry.allFor(at.ana))).toEqual(["nix", "nero", "zed", "nouva", "agp"]);
    lead.id = "nouva";
    expect(registry.pins(at.ana)).toEqual(["nero", "nix"]);
    expect(ids(registry.allFor(at.ana))).toEqual(["nouva", "nero", "nix", "zed", "agp"]);
  });

  test("one whose pack fails to load keeps its place for when it is fixed; one gone at a reload is forgotten by everybody who pinned it", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    registry.setPins(at.ana, ["nix", "agp", "nero"]);
    registry.setPins(at.rio, ["agp"]);

    await writeAgentPack(at.agentsDir, { id: "nix", configToml: "[llm\nbroken" });
    removePath(join(at.agentsDir, "agp"));
    await registry.reloadAll();
    expect(registry.loadFailures().map((failure) => failure.id)).toEqual(["nix"]);
    expect([await kept(at, at.ana), await kept(at, at.rio)]).toEqual([["nix", "nero"], []]);
    expect(registry.pins(at.ana)).toEqual(["nero"]);

    await writeAgentPack(at.agentsDir, { id: "nix", configToml: '[agent]\ndisplay_name = "Nix"\n' });
    await registry.reloadAll();
    expect(registry.pins(at.ana)).toEqual(["nix", "nero"]);
  });

  test("a start that finds no agent at all forgets nothing: its folder may only not be there yet", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    registry.setPins(at.ana, ["nix"]);
    registry.pause("nero");

    const elsewhere = tempDir("not-mounted");
    cleanup.push(() => removePath(elsewhere));
    expect(ids((await boot({ ...at, agentsDir: elsewhere })).all())).toEqual([]);
    const back = await boot(at);
    expect([back.pins(at.ana), back.isPaused("nero")]).toEqual([["nix"], true]);
  });

  test("an account deleted takes its pins with it, and leaves the others'", async () => {
    const at = await install();
    await five(at.agentsDir);
    lead.id = "nouva";
    const registry = await boot(at);
    registry.setPins(at.ana, ["nix"]);
    registry.setPins(at.rio, ["nero", "agp"]);
    expect(at.users.delete(at.ana, "test")).toMatchObject({ ok: true });
    expect([await kept(at, at.ana), await kept(at, at.rio)]).toEqual([[], ["nero", "agp"]]);
  });
});
