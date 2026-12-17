/**
 * A conversation's name (`conversation-name.ts`): a few words a model gives it after its first answer, in place of the
 * first thing asked, cut, which is what the chat list said (a pasted address, half a sentence). Every agent names its
 * own: one on a provider asks its small model, one a coding CLI answers asks its CLI, on the CLI's small model.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { ChatParams, ChatResponse, LLMProvider, LoadedAgent } from "@nouride/shared";
import type { ExecutorDeps, TurnBrain } from "@/modules/llm/executor/types.ts";
import { asName, NAME_CHARS, NAMING_ASK } from "@/modules/pipeline/conversation-name.ts";
import { envelope } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";
import { eventually } from "../wait.ts";

let bench: Bench | undefined;
afterEach(() => {
  bench?.dispose();
  bench = undefined;
});

const named = (b: Bench) => b.sessions.list({}).find((session) => session.chatId === "chat-1")?.title;
const answers = (b: Bench) => b.gateway.sent.map((message) => message.text);

async function said(b: Bench, id: string, text: string, more: Parameters<typeof envelope>[0] = {}) {
  b.gateway.receive(envelope({ id, text, timestamp: Date.now(), ...more }));
  await eventually(() => b.turns.forChat("telegram:main", more.chatId ?? "chat-1").filter((turn) => turn.status !== "running").length >= Number(id.slice(1)), 4_000, `the answer to ${id}`);
  await b.pipeline.idle();
}

describe("a person's private conversation", () => {
  test("is named after its first answer, by one more call that nobody sees, and not again after the next", async () => {
    bench = await pipelineBench({ turns: [{ text: "Menu hari ini: kopi susu, roti bakar." }, { text: "Ada, 18 ribu." }], names: [{ text: '"Menu Kopi Senja hari ini."\n' }] });
    bench.pipeline.attach();
    await said(bench, "m1", "menu kopi senja hari ini apa aja?");
    await eventually(() => named(bench!) !== undefined, 4_000, "the name");
    expect(named(bench)).toBe("Menu Kopi Senja hari ini");
    const ask = JSON.stringify(bench.namings[0]!.messages);
    expect(ask).toContain(NAMING_ASK);
    expect(ask).toContain("menu kopi senja hari ini apa aja?");
    expect(ask).toContain("Menu hari ini: kopi susu");
    await said(bench, "m2", "roti bakarnya berapa?");
    // Two answers to the person, the name in neither; one call for the name: the second answer asked for none.
    expect(answers(bench)).toEqual(["Menu hari ini: kopi susu, roti bakar.", "Ada, 18 ribu."]);
    expect([bench.requests.length, bench.namings.length]).toEqual([2, 1]);
    expect(named(bench)).toBe("Menu Kopi Senja hari ini");
  });

  test("a name that fails leaves none, and the list keeps the first thing asked", async () => {
    bench = await pipelineBench({ turns: [{ text: "Done." }], names: [{ refuse: 500 }], maxAttempts: 1 });
    bench.pipeline.attach();
    await said(bench, "m1", "cek disk dong");
    await eventually(() => bench!.namings.length === 1, 4_000, "the naming call");
    await bench.pipeline.idle();
    expect(answers(bench)).toEqual(["Done."]);
    expect(named(bench)).toBeUndefined();
  });

  test("starting again (/new) takes its name away, and its next first answer names it again", async () => {
    bench = await pipelineBench({ turns: [{ text: "Done." }, { text: "Done again." }], names: [{ text: "Cek disk" }, { text: "Resep pempek" }] });
    bench.pipeline.attach();
    await said(bench, "m1", "cek disk dong");
    await eventually(() => named(bench!) === "Cek disk", 4_000, "the first name");
    bench.sessions.clear({ agentId: "nouva", gatewayId: "telegram:main", chatId: "chat-1" });
    expect(named(bench)).toBeUndefined();
    await said(bench, "m2", "resep pempek?");
    await eventually(() => named(bench!) === "Resep pempek", 4_000, "the name after /new");
  });
});

describe("what is not named", () => {
  test("a group's conversation keeps the name its platform gave it: no call for one", async () => {
    bench = await pipelineBench({ turns: [{ text: "Done." }] });
    bench.pipeline.attach();
    bench.gateway.receive(envelope({ id: "m1", chatType: "group", chatId: "grp-1", text: "@nouva halo", mentions: ["nouva"], timestamp: Date.now() }));
    await eventually(() => answers(bench!).length === 1, 4_000, "the answer");
    await bench.pipeline.idle();
    expect([bench.requests.length, bench.namings.length]).toEqual([1, 0]);
  });
});

describe("an agent a coding CLI answers, with no model provider", () => {
  const NO_COMPACTION = { threshold: 1e15, limit: 1e15, totalLimit: 1e15, source: "external agent", summaryModel: "", summarizerWindow: 0 };
  const cli = {
    runnerFor: (_agent: LoadedAgent, d: ExecutorDeps): TurnBrain => ({
      run: async (req) => {
        d.onText?.("Done.");
        const said = [req.userMessage, { role: "assistant" as const, content: "Done.", timestamp: Date.now() }];
        return { text: "Done.", messages: [...req.history, ...said], turnMessages: said, usage: { inputTokens: 0, outputTokens: 0 }, toolCalls: 0, iterations: 1, approvalsRefused: 0, toolSteps: [], stopReason: "stop", contextTokens: 0, truncated: false, compaction: NO_COMPACTION, tokenScale: 1 };
      },
    }),
  };

  test("names it through its CLI, on the CLI's small model", async () => {
    const asked: ChatParams[] = [];
    bench = await pipelineBench({
      config: { providers: {}, llm: { defaults: { provider: "", model: "" } } },
      agents: [{ id: "nouva", configToml: '[external]\ncli = "claude-code"\nmodel = "opus"\nsmall_model = "haiku"\n' }],
      deps: { externalAgents: cli },
    });
    bench.providers.throughCli = () =>
      ({
        kind: "cli",
        chat: async (params: ChatParams): Promise<ChatResponse> => (asked.push(params), { text: "Disk di box", toolCalls: [], stopReason: "stop", usage: { inputTokens: 5, outputTokens: 3 }, model: params.model }),
      }) as unknown as LLMProvider;
    bench.pipeline.attach();
    await said(bench, "m1", "cek disk dong");
    await eventually(() => named(bench!) === "Disk di box", 4_000, "the name");
    expect(asked.map((params) => params.model)).toEqual(["haiku"]);
  });
});

describe("the model's answer, as a name", () => {
  test("its first line, without quotes, marks, a label or a closing stop", () => {
    expect(asName('"Menu Kopi Senja."\nThis names it.')).toBe("Menu Kopi Senja");
    expect(asName("\n\n**Title: Resep pempek**")).toBe("Resep pempek");
    expect(asName("# Judul: Cek disk di box!")).toBe("Cek disk di box");
    expect(asName("   ")).toBe("");
  });

  test(`at most ${NAME_CHARS} characters, cut at a word`, () => {
    const long = asName("Merapikan sidebar yang collapsed supaya tidak ada scroll horizontal di jendela pendek Mac");
    expect(long.length).toBeLessThanOrEqual(NAME_CHARS);
    expect("Merapikan sidebar yang collapsed supaya tidak ada scroll horizontal".startsWith(long)).toBe(true);
    expect(long.endsWith(" ")).toBe(false);
  });
});
