/**
 * Who an agent's prompt names on a box with more agents than the office seats: eighteen here.
 *
 * In a one-to-one chat it is the office's twelve, in the office's order (the orchestrator, the pinned in their
 * order, then A to Z), without the agent itself and without one that is switched off; in a room it is every agent of
 * that room, whatever its place in the order, each with its tag. Under the list one line says how many of how many
 * those are, and that `agent_search` finds the others. The lines together were cut at a count of characters before:
 * the last agents of a long list were named by id alone, then not at all, and nothing said so.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { RoomStore } from "@/modules/rooms/rooms.store.ts";
import { peersFrom } from "@/modules/tools/builtins/ask-agent.ts";
import { createBuiltinTools } from "@/modules/tools/registry.ts";
import { envelope } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";

/** A to Z by name after the orchestrator: `quin` and `pax` are last, and pinned they are second and third. */
const REST = ["ada", "bo", "cy", "dee", "eli", "fay", "gus", "hal", "ivy", "jon", "kit", "lee", "max", "ned", "oli", "pax", "quin"];
const SEATED = ["nouva", "quin", "pax", "ada", "bo", "cy", "dee", "eli", "fay", "gus", "hal", "ivy"];
const TOOLS = '[llm]\nprovider = "test"\n[tools]\nenabled = ["read", "ask_agent"]\n';

let bench: Bench;
let rooms: RoomStore;
afterEach(() => bench?.dispose());

async function box(packs: Record<string, string> = {}): Promise<Bench> {
  bench = await pipelineBench({
    agents: ["nouva", ...REST].map((id) => ({ id, identity: `# IDENTITY\n- **Name:** ${id}\n- **Headline:** Does the ${id} work\n`, ...(packs[id] ? { configToml: packs[id] } : {}) })),
    agentToml: TOOLS,
    config: { daemon: { orchestrator: "nouva" } },
    deps: (made) => ({
      rooms: (rooms = new RoomStore(made.db)),
      tools: createBuiltinTools({ security: DEFAULT_CONFIG.security, askAgent: { run: (async () => ({ content: "" })) as never, ...peersFrom(made.registry, () => true) } }),
    }),
  });
  expect(bench.registry.setPins(["quin", "pax"])).toBeNull();
  return bench;
}

/** The OTHER AGENTS section of the prompt this agent's turn in this chat would be sent. */
async function section(agentId: string, chat: Parameters<typeof envelope>[0]): Promise<string[]> {
  const built = await bench.pipeline.renderPrompt(agentId, envelope({ id: "m1", text: "x", timestamp: Date.now(), ...chat }));
  const lines = (typeof built === "string" ? built : built.text).split("\n");
  const from = lines.indexOf("OTHER AGENTS");
  expect(from).toBeGreaterThan(-1);
  return lines.slice(from, lines.indexOf("", from));
}
/** The ids its lines of who each agent is name, in their order. */
const described = (lines: string[]) => lines.filter((line) => line.startsWith("  - ")).map((line) => line.slice(4).split(/[: ]/)[0]);
const SEARCH = "`agent_search` finds the others, by name, id or what one is for, and gives the id to ask it by.";

describe("a one-to-one chat, on a box of eighteen", () => {
  test("names the office's twelve in the office's order, without the agent itself, and says they are 11 of 17", async () => {
    await box();
    const lines = await section("ada", { chatType: "dm" });
    const others = SEATED.filter((id) => id !== "ada");
    expect(lines[1]).toBe(`- The other agents on this daemon are: nouva (the orchestrator), ${others.slice(1).join(", ")}. They are not in this`);
    expect(described(lines)).toEqual(others);
    expect(lines).toContain("  - quin: Quin. Does the quin work");
    expect(lines).toContain(`- These are 11 of the 17 other agents on this daemon. ${SEARCH}`);
    // The six the office has no seat for are in no line of it.
    for (const away of ["jon", "kit", "lee", "max", "ned", "oli"]) expect(lines.join("\n")).not.toContain(away);
  });

  test("an agent with no seat is told of all twelve; the orchestrator of the eleven beside it", async () => {
    await box();
    const away = await section("oli", { chatType: "dm" });
    expect(described(away)).toEqual(SEATED);
    expect(away).toContain(`- These are 12 of the 17 other agents on this daemon. ${SEARCH}`);
    const lead = await section("nouva", { chatType: "dm" });
    expect(described(lead)).toEqual(SEATED.slice(1));
    expect(lead.join("\n")).not.toContain("(the orchestrator)");
  });

  test("a pin changes who is named, at once: the order is read when the prompt is built", async () => {
    await box();
    expect(described(await section("ada", { chatType: "dm" }))).not.toContain("oli");
    expect(bench.registry.setPins(["oli", "quin", "pax"])).toBeNull();
    const after = described(await section("ada", { chatType: "dm" }));
    // Oli is second now, and the last of the twelve gave up its seat.
    expect(after.slice(0, 4)).toEqual(["nouva", "oli", "quin", "pax"]);
    expect(after).not.toContain("ivy");
    expect(after).toHaveLength(11);
  });

  test("a seated agent that is switched off is not named, and is not one of those that could be asked", async () => {
    await box({ bo: '[agent]\nenabled = false\n[llm]\nprovider = "test"\n' });
    const lines = await section("ada", { chatType: "dm" });
    expect(described(lines)).toEqual(SEATED.filter((id) => id !== "ada" && id !== "bo"));
    expect(lines).toContain(`- These are 10 of the 16 other agents on this daemon. ${SEARCH}`);
  });

  test("an agent whose list leaves `agent_search` and `ask_agent` out is told how many, and of no tool", async () => {
    await box({ ada: '[llm]\nprovider = "test"\n[tools]\nenabled = ["read"]\n' });
    const lines = await section("ada", { chatType: "dm" });
    expect(lines).toContain("- These are 11 of the 17 other agents on this daemon.");
    expect(lines.join("\n")).not.toContain("agent_search");
  });
});

describe("a room, on a box of eighteen", () => {
  const ROOM = { gateway: "web" as const, gatewayId: "web:dashboard", chatId: "r1", chatType: "group" as const, mentions: ["ada"] };

  test("names every agent of the room with its tag, whatever its place in the order: all seventeen, and nothing left to count", async () => {
    await box();
    rooms.create({ gatewayId: "web:dashboard", chatId: "r1", agentIds: ["nouva", ...REST] });
    const lines = await section("ada", ROOM);
    // In the box's order, as every list of agents is: the orchestrator, the two pinned, then A to Z.
    const others = ["nouva", "quin", "pax", ...REST.filter((id) => !["ada", "quin", "pax"].includes(id))];
    expect(described(lines)).toEqual(others);
    expect(lines[1]).toBe(`- You share this chat with: nouva (the orchestrator) (write @nouva), ${others.slice(1).map((id) => `${id} (write @${id})`).join(", ")}.`);
    // The ones with no seat in the office have their line too.
    expect(lines).toContain("  - oli: Oli. Does the oli work");
    expect(lines.join("\n")).not.toContain("These are");
  });

  test("a room of three names its two others, and says they are 2 of the 17 there are", async () => {
    await box();
    rooms.create({ gatewayId: "web:dashboard", chatId: "r1", agentIds: ["ada", "oli", "max"] });
    const lines = await section("ada", ROOM);
    expect(described(lines)).toEqual(["max", "oli"]);
    expect(lines).toContain(`- These are the 2 in this chat, of 17 other agents on this daemon. ${SEARCH}`);
  });

  test("a group with no list of its own (a platform's) names every agent that could answer there, as before", async () => {
    await box();
    const lines = await section("ada", { chatType: "group", chatId: "telegram-group", mentions: ["ada"] });
    expect(described(lines)).toEqual(["nouva", "quin", "pax", ...REST.filter((id) => !["ada", "quin", "pax"].includes(id))]);
    expect(lines.join("\n")).not.toContain("These are");
  });
});
