/**
 * Who an agent's prompt names on a box with more agents than the office seats: twenty here.
 *
 * In a one-to-one chat it is as many as the office seats: the orchestrator, what the person the chat is with pinned in
 * their dashboard account, and the places left A to Z. Whose pins is asked of the chat, not of whoever wrote last, and
 * of nobody where that person has no account. Pins say who is among them and never the order, which is the
 * orchestrator and then A to Z in every prompt. In a room or a group it is every agent that can be reached there,
 * whoever pinned what. Under the list one line says how many of how many those are, and that `agent_search` finds the
 * others.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { MISSION_GATEWAY_ID } from "@/modules/missions/gateway.ts";
import { SYSTEM_SENDER } from "@/modules/pipeline/deps.ts";
import { RoomStore } from "@/modules/rooms/rooms.store.ts";
import { peersFrom } from "@/modules/tools/builtins/ask-agent.ts";
import { createBuiltinTools } from "@/modules/tools/registry.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { cheapPasswords, envelope } from "../helpers.ts";
import { pipelineBench, type Bench, type BenchOptions } from "../pipeline-bench.ts";

/** A to Z by name after the orchestrator: with nothing pinned `ada` to `kit` are named, and `lee` to `sol` are not. */
const REST = ["ada", "bo", "cy", "dee", "eli", "fay", "gus", "hal", "ivy", "jon", "kit", "lee", "max", "ned", "oli", "pax", "quin", "rex", "sol"];
const FIRST_ELEVEN = REST.slice(0, 11);
const TOOLS = '[llm]\nprovider = "test"\n[tools]\nenabled = ["read", "ask_agent"]\n';

/** Two people with an account each, and one with none: she only writes from a chat app. */
const MIRA = { gateway: "telegram", gatewayId: "telegram:main", chatId: "mira-dm", senderId: "111", senderName: "Mira", chatType: "dm" } as const;
const RINA = { ...MIRA, chatId: "rina-dm", senderId: "222", senderName: "Rina" } as const;
const NADINE = { ...MIRA, chatId: "nadine-dm", senderId: "333", senderName: "Nadine" } as const;

let bench: Bench;
let rooms: RoomStore;
let users: UserStore;
let mira: string;
let rina: string;
/** Whom each `ask_agent` of a turn reached. */
let asked: string[];
afterEach(() => bench?.dispose());

async function box(options: { agents?: string[]; packs?: Record<string, string>; turns?: BenchOptions["turns"] } = {}): Promise<Bench> {
  asked = [];
  bench = await pipelineBench({
    agents: ["nouva", ...(options.agents ?? REST)].map((id) => ({ id, identity: `# IDENTITY\n- **Name:** ${id}\n- **Headline:** Does the ${id} work\n`, ...(options.packs?.[id] ? { configToml: options.packs[id] } : {}) })),
    agentToml: TOOLS,
    config: { daemon: { orchestrator: "nouva" } },
    configure: async (config, db) => {
      users = new UserStore({ db, passwords: cheapPasswords });
      mira = (await users.create({ username: "mira", role: "admin", createdBy: "test" })).id;
      rina = (await users.create({ username: "rina", role: "operator", createdBy: "test" })).id;
      config.people = [
        { key: "mira", name: "Mira", ids: [`web:${mira}`, "telegram:111"] },
        { key: "rina", name: "Rina", ids: ["telegram:222", `web:${rina}`] },
        { key: "nadine", name: "Nadine", ids: ["telegram:333"] },
      ];
    },
    deps: (made) => ({
      rooms: (rooms = new RoomStore(made.db)),
      tools: createBuiltinTools({
        security: DEFAULT_CONFIG.security,
        askAgent: {
          run: async (request) => {
            asked.push(request.to);
            return { agentId: request.to, status: "success", summary: `${request.to} did it`, files: [], spills: [], metrics: { toolCalls: 0, steps: 1, ms: 1 } };
          },
          ...peersFrom(made.registry, () => true),
        },
      }),
    }),
    ...(options.turns ? { turns: options.turns } : {}),
  });
  return bench;
}

type Chat = Parameters<typeof envelope>[0];
const at = (chat: Chat) => envelope({ id: "m1", text: "x", timestamp: Date.now(), ...chat });
/** The OTHER AGENTS section of a prompt's text. */
function sectionIn(text: string): string[] {
  const lines = text.split("\n");
  const from = lines.indexOf("OTHER AGENTS");
  expect(from).toBeGreaterThan(-1);
  return lines.slice(from, lines.indexOf("", from));
}
/** The same of the prompt this agent's turn in this chat would be sent. */
async function section(agentId: string, chat: Chat): Promise<string[]> {
  const built = await bench.pipeline.renderPrompt(agentId, at(chat));
  return sectionIn(typeof built === "string" ? built : built.text);
}
/** The ids its lines of who each agent is name, in their order. */
const described = (lines: string[]) => lines.filter((line) => line.startsWith("  - ")).map((line) => line.slice(4).split(/[: ]/)[0]!);
const named = async (agentId: string, chat: Chat) => described(await section(agentId, chat));
const pin = (account: string, ids: string[]) => expect(bench.registry.setPins(account, ids)).toBeNull();
/** `ids` as every prompt orders them: the orchestrator, then A to Z. */
const inOrder = (ids: string[]) => ["nouva", ...REST].filter((id) => ids.includes(id));
const SEARCH = "`agent_search` finds the others, by name, id or what one is for, and gives the id to ask it by.";

describe("a one-to-one chat, on a box of twenty: whose pins say who is named", () => {
  test("one with an account, from Telegram: the orchestrator is told of the eleven they pinned, in the order every prompt has", async () => {
    await box();
    const eleven = ["sol", "quin", "pax", "rex", "ned", "max", "oli", "lee", "kit", "ada", "jon"];
    pin(mira, eleven);
    const lines = await section("nouva", MIRA);
    expect(described(lines)).toEqual(inOrder(eleven));
    expect(lines[1]).toBe(`- The other agents on this daemon are: ${inOrder(eleven).join(", ")}. They are not in this`);
    expect(lines).toContain("  - quin: Quin. Does the quin work");
    expect(lines).toContain(`- These are 11 of the 19 other agents on this daemon. ${SEARCH}`);
    // The eight they did not pin are in no line of it.
    for (const away of REST.filter((id) => !eleven.includes(id))) expect([away, described(lines).includes(away), lines[1]!.includes(` ${away},`)]).toEqual([away, false, false]);
  });

  test("fewer than eleven pinned: the places left are filled A to Z, and a pin is followed by the next prompt", async () => {
    await box();
    pin(mira, ["sol", "oli"]);
    expect(await named("nouva", MIRA)).toEqual([...REST.slice(0, 9), "oli", "sol"]);
    pin(mira, ["rex", "sol", "oli"]);
    expect(await named("nouva", MIRA)).toEqual([...REST.slice(0, 8), "oli", "rex", "sol"]);
    // Another order of the same pins is the same prompt.
    pin(mira, ["oli", "sol", "rex"]);
    expect(await named("nouva", MIRA)).toEqual([...REST.slice(0, 8), "oli", "rex", "sol"]);
  });

  test("another with an account: their own pins, and nobody else's have an effect on them", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    expect(await named("nouva", RINA)).toEqual(FIRST_ELEVEN);
    pin(rina, ["max"]);
    expect(await named("nouva", RINA)).toEqual([...REST.slice(0, 10), "max"]);
    expect(await named("nouva", MIRA)).toEqual([...REST.slice(0, 9), "quin", "sol"]);
  });

  test("one with no account: nobody's pins, an admin's neither: the first eleven, A to Z", async () => {
    await box();
    pin(mira, ["sol", "quin", "pax"]);
    pin(rina, ["max"]);
    expect(await named("nouva", NADINE)).toEqual(FIRST_ELEVEN);
    // Somebody People does not know at all is told the same.
    expect(await named("nouva", { ...NADINE, senderId: "999", chatId: "stranger-dm" })).toEqual(FIRST_ELEVEN);
  });

  test("no agent is closed to her for it: in a turn of hers the agent finds one that is not named, and asks it", async () => {
    await box({
      turns: [
        { toolCalls: [{ id: "c1", name: "agent_search", args: { query: "sol work" } }] },
        { toolCalls: [{ id: "c2", name: "ask_agent", args: { agent: "sol", task: "do the sol work" } }] },
        { text: "Sol did it." },
      ],
    });
    pin(mira, ["quin"]);
    bench.pipeline.attach();
    bench.gateway.receive(at({ ...NADINE, text: "who does the sol work? have it done" }));
    await bench.pipeline.idle();
    const requests = bench.requests as { messages: { role: string; content: unknown }[] }[];
    // What the turn's own request names, not a rendering of it.
    expect(described(sectionIn(String(requests[0]!.messages[0]!.content)))).toEqual(FIRST_ELEVEN);
    /** What the last tool called had answered by the `n`th request. */
    const toolSaid = (n: number) => String(requests[n]!.messages.filter((message) => message.role === "tool").at(-1)?.content);
    expect(toolSaid(1)).toContain("- sol: Sol. Does the sol work");
    expect(asked).toEqual(["sol"]);
    expect(toolSaid(2)).toContain("sol did it");
    expect(bench.gateway.lastText()).toBe("Sol did it.");
  });

  test("given an account, she starts with no pins and nothing changes; once she pins, hers are used, on Telegram too", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    const account = (await users.create({ username: "nadine", role: "operator", createdBy: "test" })).id;
    bench.config.people.find((person) => person.key === "nadine")!.ids!.push(`web:${account}`);
    expect(await named("nouva", NADINE)).toEqual(FIRST_ELEVEN);
    pin(account, ["rex"]);
    expect(await named("nouva", NADINE)).toEqual([...REST.slice(0, 10), "rex"]);
  });

  test("one with two accounts: from a chat app the first of them that pinned anything, on the dashboard the one they are signed in with", async () => {
    await box();
    const second = (await users.create({ username: "mira-work", role: "operator", createdBy: "test" })).id;
    bench.config.people.find((person) => person.key === "mira")!.ids!.push(`web:${second}`);
    const signedInAs = (account: string) => ({ gateway: "web", gatewayId: "web:dashboard", chatId: `with-${account}`, chatType: "dm", senderId: account }) as const;
    pin(second, ["sol"]);
    expect([await named("nouva", MIRA), await named("nouva", signedInAs(mira)), await named("nouva", signedInAs(second))]).toEqual([[...REST.slice(0, 10), "sol"], FIRST_ELEVEN, [...REST.slice(0, 10), "sol"]]);
    pin(mira, ["max"]);
    expect([await named("nouva", MIRA), await named("nouva", signedInAs(mira)), await named("nouva", signedInAs(second))]).toEqual([[...REST.slice(0, 10), "max"], [...REST.slice(0, 10), "max"], [...REST.slice(0, 10), "sol"]]);
  });

  test("twelve agents or fewer: all are named, in the same words for everybody, whatever is pinned", async () => {
    await box({ agents: FIRST_ELEVEN });
    pin(mira, ["kit", "jon"]);
    pin(rina, ["hal"]);
    const lines = await section("nouva", NADINE);
    expect(described(lines)).toEqual(FIRST_ELEVEN);
    expect(lines.join("\n")).not.toContain("These are");
    expect([await section("nouva", MIRA), await section("nouva", RINA)]).toEqual([lines, lines]);
  });
});

describe("a one-to-one chat, on a box of twenty: the chat, and the seats", () => {
  test("it is the person the chat is with, not whoever wrote last: an admin writing in another's chat changes nothing in it", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    pin(rina, ["max"]);
    const chat = { gateway: "web", gatewayId: "web:dashboard", chatId: "rina-on-the-dashboard", chatType: "dm" } as const;
    // Its first message, before any row of the chat is written: whoever sends it opens it.
    expect(await named("nouva", { ...chat, senderId: rina })).toEqual([...REST.slice(0, 10), "max"]);
    bench.sessions.keepOpened({ agentId: "nouva", gatewayId: chat.gatewayId, chatId: chat.chatId }, `web:${rina}`);
    expect(await named("nouva", { ...chat, senderId: mira })).toEqual([...REST.slice(0, 10), "max"]);
    // With every agent of it: another one she is handed to there reads the same.
    expect(await named("ada", { ...chat, senderId: mira })).toEqual(["nouva", ...REST.slice(1, 10), "max"]);
  });

  test("a turn nobody's message began follows the chat it is in: an automation in her own chat hers, a mission's own nobody's", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    bench.sessions.keepOpened({ agentId: "nouva", gatewayId: MIRA.gatewayId, chatId: MIRA.chatId }, "telegram:111");
    expect(await named("nouva", { ...MIRA, senderId: SYSTEM_SENDER, senderName: "Nouride" })).toEqual([...REST.slice(0, 9), "quin", "sol"]);
    expect(await named("nouva", { gateway: "web", gatewayId: MISSION_GATEWAY_ID, chatId: "msn_1", chatType: "dm", senderId: SYSTEM_SENDER })).toEqual(FIRST_ELEVEN);
  });

  test("an agent that is one of the twelve is told of the eleven beside it; one that is not, of all twelve", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    const seated = ["nouva", ...REST.slice(0, 9), "quin", "sol"];
    expect(await named("quin", MIRA)).toEqual(seated.filter((id) => id !== "quin"));
    const away = await section("max", MIRA);
    expect(described(away)).toEqual(seated);
    expect(away).toContain(`- These are 12 of the 19 other agents on this daemon. ${SEARCH}`);
    // Marked where it is one of the others, and not told of itself.
    expect(away[1]).toContain("- The other agents on this daemon are: nouva (the orchestrator), ada,");
    expect((await section("nouva", MIRA)).join("\n")).not.toContain("(the orchestrator)");
  });

  test("an agent that is switched off takes no place: the next in line has it, pinned or A to Z", async () => {
    await box({ packs: { bo: '[agent]\nenabled = false\n[llm]\nprovider = "test"\n', sol: '[agent]\nenabled = false\n[llm]\nprovider = "test"\n' } });
    pin(mira, ["sol", "quin"]);
    const lines = await section("nouva", MIRA);
    expect(described(lines)).toEqual([...REST.slice(0, 11).filter((id) => id !== "bo"), "quin"]);
    expect(lines).toContain(`- These are 11 of the 17 other agents on this daemon. ${SEARCH}`);
  });

  test("an agent whose list leaves `agent_search` and `ask_agent` out is told how many, and of no tool", async () => {
    await box({ packs: { ada: '[llm]\nprovider = "test"\n[tools]\nenabled = ["read"]\n' } });
    const lines = await section("ada", NADINE);
    expect(lines).toContain("- These are 11 of the 19 other agents on this daemon.");
    expect(lines.join("\n")).not.toContain("agent_search");
  });
});

describe("a room or a group, on a box of twenty", () => {
  const ROOM = { gateway: "web" as const, gatewayId: "web:dashboard", chatId: "r1", chatType: "group" as const, mentions: ["ada"] };

  test("a room names every agent of it with its tag, whoever speaks and whatever they pinned: all nineteen, and nothing left to count", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    rooms.create({ gatewayId: "web:dashboard", chatId: "r1", agentIds: ["nouva", ...REST] });
    const lines = await section("ada", { ...ROOM, senderId: mira });
    const others = ["nouva", ...REST.slice(1)];
    expect(described(lines)).toEqual(others);
    expect(lines[1]).toBe(`- You share this chat with: nouva (the orchestrator) (write @nouva), ${others.slice(1).map((id) => `${id} (write @${id})`).join(", ")}.`);
    expect(lines.join("\n")).not.toContain("These are");
    expect(await section("ada", { ...ROOM, senderId: rina })).toEqual(lines);
  });

  test("a room of three names its two others, and says they are 2 of the 19 there are", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    rooms.create({ gatewayId: "web:dashboard", chatId: "r1", agentIds: ["ada", "oli", "max"] });
    const lines = await section("ada", { ...ROOM, senderId: mira });
    expect(described(lines)).toEqual(["max", "oli"]);
    expect(lines).toContain(`- These are the 2 in this chat, of 19 other agents on this daemon. ${SEARCH}`);
  });

  test("a group on a chat app, which has no list of its own, names every agent that can answer there, whoever speaks", async () => {
    await box();
    pin(mira, ["sol", "quin"]);
    const group = { chatType: "group" as const, chatId: "telegram-group", mentions: ["ada"] };
    const lines = await section("ada", { ...MIRA, ...group });
    expect(described(lines)).toEqual(["nouva", ...REST.slice(1)]);
    expect(lines.join("\n")).not.toContain("These are");
    expect(await section("ada", { ...NADINE, ...group })).toEqual(lines);
  });
});
