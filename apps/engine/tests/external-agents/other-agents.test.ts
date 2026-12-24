/**
 * The other agents, as a coding CLI is told them (0.8.11, RFC Part C §C.3): the OTHER AGENTS lines a model's prompt has,
 * in its first prompt, said again only when the room's agents change. A CLI had their names alone, after `ask_agent:`
 * in its first line: in a room it did not know the token that tags one — on Discord the id, not the name — so it handed
 * work over through `ask_agent`, which nobody in the room saw, and it was not told the hop limit. Against the fake CLI,
 * started as a real process: its answer is "Done: " and the prompt it was given.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliRow } from "@nouride/acp";
import type { LoadedAgent, ToolDefinition } from "@nouride/shared";
import { privateWorkspace } from "@nouride/persona";
import { ExternalAgents } from "@/modules/external-agents/index.ts";
import { frontDeskOnCli, situationOf, untold } from "@/modules/external-agents/situation.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { clockDeps } from "./fixtures/clock.ts";

const FAKE = join(import.meta.dir, "fixtures/fake-cli.ts");
const services: ExternalAgents[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.stopAll();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ROW: CliRow = {
  id: "fake",
  name: "Fake CLI",
  command: process.execPath,
  args: [FAKE],
  install: "it is a test",
  versionArgs: ["--version"],
  profileEnv: "FAKE_HOME",
  env: { FAKE_MODE: "" },
  modes: { folder: "yolo", risky: "default", all: "default" },
  instructionFile: "AGENTS.md",
};

const tool = (name: string): ToolDefinition => ({ name, description: name, parameters: { type: "object" } });
const toolset = (...names: string[]) => ({ definitions: names.map(tool), get: () => undefined });

/** A Discord room with Nox and Nouva, each tagged by its own bot's id; `frontDesk`: this agent is the orchestrator. */
const ROOM = (names = ["nox", "nouva"], frontDesk = false) => ({
  names,
  mentions: { nox: "<@1100>", nouva: "<@2200>", nexa: "<@3300>" },
  about: { nox: "the infra agent", nouva: "the writer", nexa: "the analyst" },
  maxHops: 4,
  channel: "mention" as const,
  ...(frontDesk ? { frontDesk: true } : {}),
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "external-agents-"));
  dirs.push(dir);
  mkdirSync(privateWorkspace(dir, "coder"), { recursive: true });
  const service = new ExternalAgents({ rows: () => [ROW], workspaceDir: () => dir, secretsFor: () => ({}), sessions: { load: () => ({}), save: () => {} } });
  services.push(service);
  const agent = { config: { id: "coder", displayName: "Coder", external: { cli: "fake" } }, persona: { identity: "" }, dir } as unknown as LoadedAgent;
  const runner = service.runnerFor(agent, { ...clockDeps, onActivity: () => {} } as unknown as ExecutorDeps)!;
  const req = (text: string, extra: Partial<TurnRequest> = {}) =>
    ({
      agent,
      toolset: toolset("ask_agent"),
      history: [],
      userMessage: { role: "user", content: text },
      gateway: "discord",
      gatewayId: "discord:coder",
      chatId: "room-1",
      chatType: "group",
      senderId: "555",
      senderName: "Mira",
      otherAgents: ROOM(),
      ...extra,
    }) as unknown as TurnRequest;
  return { runner, req };
}

describe("in a room", () => {
  test("the first prompt has each agent's own tag, what it is for and the hop limit — and no front desk, for an agent that is not the orchestrator", async () => {
    const { runner, req } = setup();
    const said = (await runner.run(req("ask the infra agent to check the disk"))).text;
    expect(said).toContain("OTHER AGENTS\n- You share this chat with: nox (write <@1100>), nouva (write <@2200>).");
    expect(said).toContain("- nox: the infra agent");
    expect(said).toContain("- After 4 exchanges between agents the mentions stop being delivered");
    expect(said).toContain("- A mention hands the work over: they will see the message and act on it.");
    expect(said).not.toContain("You are the orchestrator");
    expect(said).not.toContain("As the front desk");
  });

  test("the orchestrator is told the room's untagged message is its, in a model orchestrator's words, and that the front desk routes more than it works", async () => {
    // A CLI was never the orchestrator, and was never told this: the turn carried it and it was left out.
    const { runner, req } = setup();
    const said = (await runner.run(req("the disk is full again", { otherAgents: ROOM(undefined, true) } as Partial<TurnRequest>))).text;
    expect(said).toContain(
      "- You are the orchestrator: where this room does not require a mention, a message that tags, names or\n  replies to nobody comes to you alone. Answer it yourself, or hand it to the agent whose line above\n  fits (with its token), and say you did.",
    );
    // The words that carry the rule: which requests are its own, one agent by its tag, one line saying who, the turn
    // ending with that line; and that an answer fetched with `ask_agent` is its own to say.
    expect(frontDeskOnCli(true).join("\n")).toBe(
      "- As the front desk you route more than you work: a short request you answer yourself. Work that is another\n  agent's goes to that one agent by its tag, in one line that says who has it, and your turn ends with that\n  line: its answer comes from it, in this chat.\n" +
        "- What you ask an agent with `ask_agent` instead comes back to you alone, and nobody here sees it: say it here.",
    );
    expect(said).toContain(frontDeskOnCli(true).join("\n"));
    // Not told of a tool its turn does not hold.
    const without = situationOf(req("hello", { toolset: toolset(), otherAgents: ROOM(undefined, true) } as unknown as Partial<TurnRequest>)).agents;
    expect([without.includes("As the front desk you route more than you work"), without.includes("`ask_agent`")]).toEqual([true, false]);
    // After the lines that name the agents and how to reach them, which it reads first.
    expect(said.indexOf("As the front desk")).toBeGreaterThan(said.indexOf("After 4 exchanges between agents"));
    // In a one-to-one chat nobody else is there to hand to in the open: neither is said, as to a model orchestrator.
    const dm = situationOf(req("hello", { chatType: "dm", otherAgents: { ...ROOM(undefined, true), channel: "bus" } } as Partial<TurnRequest>)).agents;
    expect([dm.includes("You are the orchestrator"), dm.includes("As the front desk"), dm.includes("call `ask_agent`")]).toEqual([false, false, true]);
  });

  test("said once a session — and again when the room's agents change", async () => {
    const { runner, req } = setup();
    await runner.run(req("one"));
    const second = (await runner.run(req("two"))).text;
    expect(second).not.toContain("OTHER AGENTS");
    const third = (await runner.run(req("three", { otherAgents: ROOM(["nox", "nouva", "nexa"]) } as Partial<TurnRequest>))).text;
    expect(third).toContain("- You share this chat with: nox (write <@1100>), nouva (write <@2200>), nexa (write <@3300>).");
  });
});

// A box with more agents than the office seats: a one-to-one chat names as many as that, by who the person pinned.
describe("in a one-to-one chat on a box with more agents than are named", () => {
  const OFFICE = (names: string[]) => ({ names, about: { nox: "the infra agent", nouva: "the writer", nexa: "the analyst" }, total: 17, maxHops: 4, channel: "bus" as const });
  const dm = (names: string[], tools = ["ask_agent", "agent_search"]) => ({ chatType: "dm", toolset: toolset(...tools), otherAgents: OFFICE(names) }) as unknown as Partial<TurnRequest>;

  test("it is told how many of how many it was named, and `agent_search` by its own name, where its turn holds it", async () => {
    const { runner, req } = setup();
    const said = (await runner.run(req("who handles the invoices?", dm(["nouva", "nox"])))).text;
    expect(said).toContain("- The other agents on this daemon are: nouva, nox.");
    expect(said).toContain("- These are 2 of the 17 other agents on this daemon. `agent_search` finds the others, by name, id or what one is for, and gives the id to ask it by.");
    // Without the tool, the count alone.
    const without = situationOf(req("hello", dm(["nouva", "nox"], ["ask_agent"]))).agents;
    expect([without.includes("- These are 2 of the 17 other agents on this daemon."), without.includes("agent_search")]).toEqual([true, false]);
  });

  test("said once a session, and again when a pin changes who is named", async () => {
    const { runner, req } = setup();
    await runner.run(req("one", dm(["nouva", "nox"])));
    expect((await runner.run(req("two", dm(["nouva", "nox"])))).text).not.toContain("OTHER AGENTS");
    // The person this chat is with pinned Nexa: it is among the named, and the session is told the list as it stands.
    const pinned = (await runner.run(req("three", dm(["nouva", "nexa", "nox"])))).text;
    expect(pinned).toContain("said again only when it changes");
    expect(pinned).toContain("- The other agents on this daemon are: nouva, nexa, nox.");
    expect(pinned).toContain("- These are 3 of the 17 other agents on this daemon.");
    // The same agents in another order are another list: what changes it is who the orchestrator is, never a pin.
    expect(untold(situationOf(req("x", dm(["nexa", "nouva", "nox"]))), situationOf(req("x", dm(["nouva", "nexa", "nox"]))))).toContain("- The other agents on this daemon are: nexa, nouva, nox.");
    expect(untold(situationOf(req("x", dm(["nouva", "nexa", "nox"]))), situationOf(req("x", dm(["nouva", "nexa", "nox"]))))).toBe("");
  });
});

describe("in a turn the daemon started", () => {
  const job = (extra: Partial<TurnRequest> = {}) =>
    ({ toolset: toolset("ask_agent"), gateway: "discord", gatewayId: "discord:coder", chatId: "room-1", chatType: "group", systemEvent: true, ...extra }) as unknown as TurnRequest;

  test("a job's turn in a room is told the other agents too — nobody is speaking, but they are there", () => {
    expect(situationOf(job({ otherAgents: ROOM() } as Partial<TurnRequest>)).agents).toContain("- You share this chat with: nox (write <@1100>), nouva (write <@2200>).");
  });

  test("one that carries none keeps what the session was told", () => {
    const told = situationOf(job({ systemEvent: false, senderId: "555", otherAgents: ROOM() } as Partial<TurnRequest>));
    expect(situationOf(job(), told).agents).toBe(told.agents);
    expect(told.agents).toContain("OTHER AGENTS");
  });
});

describe("in a DM", () => {
  const dm = (...tools: string[]) =>
    ({ toolset: toolset(...tools), gateway: "telegram", gatewayId: "telegram:coder", chatId: "555", chatType: "dm", otherAgents: { ...ROOM(), channel: "bus" as const } }) as unknown as TurnRequest;

  test("`ask_agent` lent: the bus, not a tag — it is the only voice there", () => {
    const told = untold(situationOf(dm("ask_agent")), undefined);
    expect(told).toContain("- Writing @their-name here does nothing.");
    expect(told).toContain("- To hand work to one of them, call `ask_agent`.");
  });

  test("not lent: that nothing reaches them — and `delegate` named as no way only where it is lent", () => {
    const none = untold(situationOf(dm()), undefined);
    expect(none).toContain("- You have no way to reach them from this conversation. If the work genuinely needs one of");
    expect(none).not.toContain("`delegate` is not it");
    expect(untold(situationOf(dm("delegate")), undefined)).toContain("`delegate` is not it: that runs a");
  });

  test("none where it shares the daemon with no other agent", () => {
    const alone = { ...dm("ask_agent"), otherAgents: { ...ROOM([]), channel: "bus" as const } } as unknown as TurnRequest;
    expect(situationOf(alone).agents).toBe("");
  });
});
