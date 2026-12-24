/**
 * A picture the agent opened stays the picture it saw, byte for byte, on every request after.
 *
 * `read` kept a picture's path, and every request read that path from disk again. Live, an agent signing in to a site
 * ran a script that wrote its screenshot under one name each time, and opened it after each run: the history then
 * showed the newest picture where the model had reasoned about an older one, and each of those requests wrote the
 * conversation to the provider's cache again from that message on (three of eight calls in one turn). The same path
 * opened twice did the same, by turning the older copy into a line in the middle of the turn.
 *
 * So the bytes are kept when the file is opened, a request sends the kept copy, and older copies leave the
 * conversation only at a turn's start, where old tool output is cleared.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILE_IMAGE_REF, type ChatMessage, type ChatParams, type ContentPart, type ImageRefPart, type LLMProvider, type Tool } from "@nouride/shared";
import { ASSUMED_CACHE_LIFETIME_MS } from "@/modules/llm/cache-breaks.ts";
import { TurnExecutor } from "@/modules/llm/executor/index.ts";
import { foldOlderCopies, OPENED_MARK, withoutOpenedPictures } from "@/modules/llm/opened-pictures.ts";
import { ToolOutputSpill } from "@/modules/llm/spill.ts";
import { createReadTool } from "@/modules/tools/builtins/files.ts";
import { createBuiltinTools, type AgentToolset } from "@/modules/tools/registry.ts";
import { AutoApprovalGate, envelope, fakeAgent } from "../helpers.ts";
import { pipelineBench, type Bench } from "../pipeline-bench.ts";

const benches: Bench[] = [];
const dirs: string[] = [];
afterEach(() => {
  for (const bench of benches.splice(0)) bench.dispose();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A picture a model may be sent (a PNG's signature), told from the others by its last bytes. */
const picture = (tag: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(tag.padEnd(8, "."))]);
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const asData = (tag: string) => `data:image/png;base64,${picture(tag).toString("base64")}`;

type WireMessage = { role: string; content: unknown };
type WireRequest = { messages: WireMessage[] };
/** The pictures a wire request carries, in order, as their data URLs. */
const picturesIn = (messages: WireMessage[]): string[] =>
  messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []) as { type: string; image_url?: { url: string } }[]).flatMap((part) => (part.type === "image_url" ? [part.image_url!.url] : []));

describe("two requests of one turn, the opened file written again between them", () => {
  /**
   * A turn as the live one went: a script writes `shot.png` (`shoot`), the agent opens it, and so on. `shots` is what
   * each run of the script leaves under that one name. Through the real pipeline: `read`, the conversation's kept
   * files, and what goes on the wire.
   */
  async function turnOf(shots: string[], calls: ("shoot" | "read")[]): Promise<WireRequest[]> {
    let shot = 0;
    const shoot: Tool = {
      requiresApproval: false,
      definition: { name: "shoot", description: "runs the script that takes the screenshot", parameters: { type: "object", properties: {} } },
      async execute(_args, ctx) {
        writeFileSync(join(ctx.workspaceDir, "shot.png"), picture(shots[shot]!));
        shot += 1;
        return { content: "wrote shot.png", isError: false };
      },
    };
    const bench = await pipelineBench({
      turns: [...calls.map((name, i) => ({ toolCalls: [{ id: `c${i + 1}`, name, args: name === "read" ? { path: "shot.png" } : {} }] })), { text: "done" }],
      agentToml: '[llm]\nprovider = "test"\n\n[tools]\nenabled = ["shoot", "read"]\n',
      deps: ({ dataDir }) => ({ spill: new ToolOutputSpill(join(dataDir, "tool-output")) }),
    });
    benches.push(bench);
    const tools = createBuiltinTools({ security: bench.config.security });
    tools.set("shoot", shoot);
    tools.set("read", createReadTool({ mode: () => "native", describe: async () => ({ description: "" }), maxBytes: () => 8 * 1024 * 1024 }));
    bench.pipeline.setTools(tools);
    bench.pipeline.attach();
    bench.gateway.receive(envelope({ text: "sign in and show me each step", timestamp: Date.now() }));
    await bench.pipeline.idle();
    return bench.requests as WireRequest[];
  }

  /** Each request begins with the request before it, byte for byte: what a provider's cache is read by. */
  function expectEachExtendsTheLast(requests: WireRequest[], from: number): void {
    for (let n = from; n < requests.length; n += 1) {
      const before = requests[n - 1]!.messages;
      expect(JSON.stringify(requests[n]!.messages.slice(0, before.length))).toBe(JSON.stringify(before));
    }
  }

  test("the picture sent is the one that was opened, and every later request begins with the bytes of the one before", async () => {
    const requests = await turnOf(["FIRST", "SECOND", "THIRD"], ["shoot", "read", "shoot", "read", "shoot", "read"]);
    expect(requests).toHaveLength(7);
    // The request after the first open carries the first picture.
    expect(picturesIn(requests[2]!.messages)).toEqual([asData("FIRST")]);
    // The script has written the file again by now. The first picture is still the first, where it was opened.
    expect(picturesIn(requests[3]!.messages)).toEqual([asData("FIRST")]);
    expect(picturesIn(requests[4]!.messages)).toEqual([asData("FIRST"), asData("SECOND")]);
    expect(picturesIn(requests[6]!.messages)).toEqual([asData("FIRST"), asData("SECOND"), asData("THIRD")]);
    expectEachExtendsTheLast(requests, 3);
  });

  test("the same path opened twice, unchanged: both copies are sent, and the first one's message is not rewritten", async () => {
    const requests = await turnOf(["ONLY"], ["shoot", "read", "read", "read"]);
    expect(requests).toHaveLength(5);
    expect(picturesIn(requests[2]!.messages)).toEqual([asData("ONLY")]);
    expect(picturesIn(requests[4]!.messages)).toEqual([asData("ONLY"), asData("ONLY"), asData("ONLY")]);
    expect(JSON.stringify(requests[4])).not.toContain("opened again further down");
    expectEachExtendsTheLast(requests, 3);
  });
});

describe("the copy kept of a picture", () => {
  const store = (keepsNothingFor?: (agentId: string) => boolean) => {
    const dir = mkdtempSync(join(tmpdir(), "nouride-kept-pictures-"));
    dirs.push(dir);
    return new ToolOutputSpill(join(dir, "tool-output"), keepsNothingFor);
  };
  const scope = { agentId: "nouva", sessionId: "s1" };

  test("is one file per picture in the conversation's kept files, named by the hash of its bytes", async () => {
    const spill = store();
    const first = await spill.keepPicture(scope, picture("A"), "png");
    const again = await spill.keepPicture(scope, picture("A"), "png");
    const other = await spill.keepPicture(scope, picture("B"), "png");
    expect(first).toEqual({ path: join(spill.rootFor(scope), `picture-${sha256(picture("A"))}.png`), sha256: sha256(picture("A")) });
    expect(again).toEqual(first);
    expect(readdirSync(spill.rootFor(scope)).sort()).toEqual([`picture-${sha256(picture("A"))}.png`, `picture-${sha256(picture("B"))}.png`].sort());
    expect(readFileSync(other!.path)).toEqual(picture("B"));
  });

  test("is written again where the file under its name no longer holds its bytes", async () => {
    const spill = store();
    const kept = await spill.keepPicture(scope, picture("A"), "png");
    writeFileSync(kept!.path, picture("TAMPERED"));
    await spill.keepPicture(scope, picture("A"), "png");
    expect(readFileSync(kept!.path)).toEqual(picture("A"));
  });

  test("is not made for an agent nothing is kept of", async () => {
    const spill = store(() => true);
    expect(await spill.keepPicture(scope, picture("A"), "png")).toBeNull();
  });

  test("goes with the conversation's other kept files when the conversation is forgotten", async () => {
    const spill = store();
    const kept = await spill.keepPicture(scope, picture("A"), "png");
    spill.forget(scope);
    expect(() => readFileSync(kept!.path)).toThrow();
  });
});

describe("older copies of a file opened again", () => {
  const opened = (path: string, tag: string): ImageRefPart => ({ type: "image_ref", ref: `${FILE_IMAGE_REF}${path}`, localPath: `/kept/picture-${sha256(picture(tag))}.png`, kept: sha256(picture(tag)), mimeType: "image/png", filename: path.split("/").pop()! });
  const carried = (...parts: ImageRefPart[]): ChatMessage => ({ role: "user", content: [{ type: "text", text: OPENED_MARK }, ...parts], timestamp: 1 });
  const textsOf = (message: ChatMessage) => (message.content as ContentPart[]).flatMap((part) => (part.type === "text" ? [part.text] : []));
  const refsOf = (message: ChatMessage) => (message.content as ContentPart[]).filter((part) => part.type === "image_ref");

  test("are folded into a line before the given message, the newest copy of each path kept wherever it is", () => {
    const history = [carried(opened("/w/shot.png", "A"), opened("/w/other.png", "X")), carried(opened("/w/shot.png", "B")), carried(opened("/w/shot.png", "A")), carried(opened("/w/shot.png", "A"))];
    const { messages, folded, savedTokens } = foldOlderCopies(history, 3);
    expect(folded).toBe(3);
    expect(savedTokens).toBeGreaterThan(0);
    // The same bytes as the newest copy: shown further down. Other bytes: another picture, which the model saw.
    expect(textsOf(messages[0]!)[1]).toBe("[image: /w/shot.png, opened again further down, and shown there]");
    expect(textsOf(messages[1]!)[1]).toBe(
      "[image: /w/shot.png, as it was when you opened it here, cleared to make room: the file was opened again further down, as it was by then. You saw this one when it was opened: what you wrote about it then stands]",
    );
    // A path opened once is never folded, and the newest copy of one stays.
    expect(refsOf(messages[0]!)).toEqual([opened("/w/other.png", "X")]);
    expect(refsOf(messages[3]!)).toEqual([opened("/w/shot.png", "A")]);
    // The caller's own messages are as they were.
    expect(refsOf(history[0]!)).toHaveLength(2);
  });

  test("nobody said a word of the message that carries them, but for what a person sent while they were opened", () => {
    const [folded] = foldOlderCopies([carried(opened("/w/shot.png", "A"), opened("/w/other.png", "X")), carried(opened("/w/shot.png", "A"))], 1).messages;
    expect(withoutOpenedPictures(folded!)).toBeNull();
    const words = { type: "text", text: "make it short" } as const;
    expect(withoutOpenedPictures({ ...folded!, content: [...(folded!.content as ContentPart[]), words] })).toEqual({ role: "user", content: [words], timestamp: 1 });
    // One an older Nouride stored went on in other words. Any other message is as it was, one about such a line too.
    expect(withoutOpenedPictures({ role: "user", content: [{ type: "text", text: "[harness] The pictures you opened are here." }], timestamp: 1 })).toBeNull();
    for (const said of ["[harness] The pictures you opened: what is that?", [{ type: "text", text: "[harness] is what?" }, opened("/w/shot.png", "A")]] as const) {
      const message = { role: "user", content: said, timestamp: 1 } as ChatMessage;
      expect(withoutOpenedPictures(message)).toBe(message);
    }
  });

  test("an attachment opened again is folded the same way, by its ref, and a picture shown once never is", () => {
    const attachment = (name: string): ImageRefPart => ({ type: "image_ref", ref: `att_${name}`, localPath: `/attachments/${name}`, mimeType: "image/png", filename: name });
    const said = (...parts: ImageRefPart[]): ChatMessage => ({ role: "user", content: [{ type: "text", text: "look" }, ...parts], timestamp: 1 });
    const history = [said(attachment("menu.png"), attachment("bill.png")), carried(attachment("menu.png"))];
    const { messages, folded } = foldOlderCopies(history, 1);
    expect(folded).toBe(1);
    expect(textsOf(messages[0]!)).toEqual(["look", "[image: menu.png, shown again further down]"]);
    expect(refsOf(messages[0]!)).toEqual([attachment("bill.png")]);
    expect(refsOf(messages[1]!)).toEqual([attachment("menu.png")]);
  });

  test("are left where they are from that message on, and nothing is copied when nothing is folded", () => {
    const history = [carried(opened("/w/shot.png", "A")), carried(opened("/w/shot.png", "B"))];
    const kept = foldOlderCopies(history, 0);
    expect(kept.folded).toBe(0);
    expect(kept.messages).toBe(history);
  });

  /** One turn over `history`, as the executor's first request sent it. */
  async function firstRequest(history: ChatMessage[], spill: ToolOutputSpill, sessionId: string, executor?: TurnExecutor) {
    const asked: ChatParams[] = [];
    const provider = {
      kind: "anthropic",
      baseUrl: "https://gw.test/v1",
      chat: async (params: ChatParams) => (asked.push(params), { text: "done", toolCalls: [], stopReason: "stop", usage: { inputTokens: 1, outputTokens: 1 }, model: "m" }),
    } as unknown as LLMProvider;
    const agent = fakeAgent();
    agent.config.llm = { provider: "gw", model: "m", maxTokens: 128, temperature: 0.7, contextWindow: 1_000_000, compactAtTokens: 900_000 };
    const toolset: AgentToolset = { definitions: [], get: () => undefined, requiresApproval: () => false, parallelSafe: () => false, gate: () => ({ action: "run", via: "allowlist" }), blockedPatterns: [] };
    const compacted: ChatMessage[][] = [];
    const run =
      executor ??
      new TurnExecutor({
        llm: {
          streaming: { enabled: false, typingIndicator: false, progressInChat: false },
          limits: { maxToolIterations: 2, maxTokensPerTurn: 1024 },
          context: { maxContextRatio: 0.8, truncationStrategy: "summary", preserveRecentTurns: 1, summaryModel: undefined, compactAtRatio: 0.8, preserveRecentToolResults: 3 },
        } as never,
        approvals: new AutoApprovalGate(),
        timezone: "UTC",
        commands: [],
        spill,
        onCompacted: (messages) => void compacted.push(messages),
      });
    await run.run({
      agent, provider, toolset, history,
      userMessage: { role: "user", content: "and now?", timestamp: Date.now() },
      gateway: "telegram", gatewayId: "telegram:main", chatId: "814", chatType: "dm", sessionId, senderId: "814",
    });
    return { sent: asked[0]!.messages, executor: run, compacted };
  }

  /** Four earlier turns, each opening the one screenshot as it was by then, stamped `at`. */
  async function screenshots(spill: ToolOutputSpill, sessionId: string, at: number): Promise<ChatMessage[]> {
    const turns: ChatMessage[] = [];
    for (const [n, tag] of ["A", "B", "C", "D"].entries()) {
      const kept = await spill.keepPicture({ agentId: "nouva", sessionId }, picture(tag), "png");
      turns.push(
        { role: "user", content: `step ${n}`, timestamp: at },
        { role: "assistant", content: "", toolCalls: [{ id: `call_${n}`, name: "read", arguments: { path: "shot.png" } }], timestamp: at },
        { role: "tool", toolCallId: `call_${n}`, content: "Opened shot.png: the picture follows these results.", timestamp: at },
        { role: "user", content: [{ type: "text", text: OPENED_MARK }, { type: "image_ref", ref: `${FILE_IMAGE_REF}/w/shot.png`, localPath: kept!.path, kept: kept!.sha256, mimeType: "image/png", filename: "shot.png" }], timestamp: at },
        { role: "assistant", content: `saw step ${n}`, timestamp: at },
      );
    }
    return turns;
  }
  const sentPictures = (messages: ChatMessage[]) => messages.flatMap((message) => (typeof message.content === "string" ? [] : message.content)).flatMap((part) => (part.type === "image" ? [part.data] : []));
  const spillIn = () => {
    const dir = mkdtempSync(join(tmpdir(), "nouride-opened-pictures-"));
    dirs.push(dir);
    return new ToolOutputSpill(join(dir, "tool-output"));
  };
  const base64 = (tag: string) => picture(tag).toString("base64");

  test("a warm cache: every copy is sent as it was, turn after turn, and the conversation is not rewritten", async () => {
    const spill = spillIn();
    const history = await screenshots(spill, "ses_warm", Date.now() - 60_000);
    const first = await firstRequest(history, spill, "ses_warm");
    const second = await firstRequest(history, spill, "ses_warm", first.executor);
    expect(sentPictures(first.sent)).toEqual([base64("A"), base64("B"), base64("C"), base64("D")]);
    expect(JSON.stringify(second.sent.slice(0, history.length))).toBe(JSON.stringify(first.sent.slice(0, history.length)));
    expect(first.compacted).toEqual([]);
  });

  test("the cache lost anyway: copies older than the newest opening leave, each with its line, and the conversation keeps that", async () => {
    const spill = spillIn();
    const history = await screenshots(spill, "ses_idle", Date.now() - 2 * ASSUMED_CACHE_LIFETIME_MS);
    const { sent, compacted } = await firstRequest(history, spill, "ses_idle");
    // Older than the last two user messages, the picture of the first three steps; the newest opening is shown.
    expect(sentPictures(sent)).toEqual([base64("D")]);
    expect(JSON.stringify(sent)).toContain("[image: /w/shot.png, as it was when you opened it here, cleared to make room");
    // Once folded it stays folded: the stored conversation is the folded one.
    expect(compacted).toHaveLength(1);
    expect(JSON.stringify(compacted[0])).not.toContain(sha256(picture("A")));
    expect(JSON.stringify(compacted[0])).toContain(sha256(picture("D")));
  });
});
