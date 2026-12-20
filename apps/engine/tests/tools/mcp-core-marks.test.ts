/**
 * A server or a tool marked core in the library (`core`, `core_tools`) is sent whole; every other MCP tool is behind
 * `use_tool` (`tools/fold.ts`). The mark travels from the file to the definition a toolset holds: a connected server's
 * tools carry it, and the list a provider is sent follows it.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { removePath } from "@nouride/runtime";
import { addLogSink, type LogEntry } from "@nouride/shared";
import { foldDefinitions } from "@/modules/tools/fold.ts";
import { McpManager } from "@/modules/tools/mcp.ts";
import { buildMcpTools, schemaBytesOf, type McpToolCaller } from "@/modules/tools/mcp-tools.ts";
import { resolveToolset } from "@/modules/tools/registry.ts";
import { fakeAgent, tempDir } from "../helpers.ts";

const TOOLS = [
  { name: "search", description: "Search the workspace." },
  { name: "fetch", description: "Fetch a page." },
  { name: "create", description: "Create a page." },
];
const client: McpToolCaller = { callTool: async () => ({ text: "ok", isError: false }) };
const security = { toolTimeoutMs: 1000, toolMaxOutputBytes: 1024 } as never;

const built = (core?: { all?: boolean; tools?: string[] }) => buildMcpTools({ server: "notion", client, tools: TOOLS, ...(core ? { core } : {}) });
const origins = (tools: ReturnType<typeof built>) => [...tools.values()].map((tool) => [tool.definition.origin?.tool, tool.definition.origin?.core]);

describe("what a built tool says of where it came from", () => {
  test("not core unless the library said so", () => {
    expect(origins(built())).toEqual([["search", false], ["fetch", false], ["create", false]]);
  });

  test("`core` marks every tool of the server, `core_tools` the ones it names by the server's own names", () => {
    expect(origins(built({ all: true }))).toEqual([["search", true], ["fetch", true], ["create", true]]);
    expect(origins(built({ tools: ["fetch"] }))).toEqual([["search", false], ["fetch", true], ["create", false]]);
  });

  test("a tool's size is the definition a provider is sent: the mark the daemon keeps on it is not counted", () => {
    const size = (core?: { all?: boolean }) => schemaBytesOf(built(core).values());
    const sent = [...built().values()].map(({ definition: { origin: _origin, ...rest } }) => rest);
    const bytes = (definition: object) => new TextEncoder().encode(JSON.stringify(definition)).byteLength;
    expect(size()).toBe(sent.reduce((sum, definition) => sum + bytes(definition), 0));
    expect(size({ all: true })).toBe(size());
  });

  test("the list a provider is sent follows the marks, through a toolset", () => {
    const sent = (core?: { all?: boolean; tools?: string[] }) => {
      const agent = fakeAgent({ config: { id: "nox", tools: { enabled: ["read"], approvalRequired: [], blocked: [] } } as never });
      const toolset = resolveToolset(agent, new Map(), security, { mcpTools: () => built(core) });
      return foldDefinitions(toolset.definitions).map((definition) => definition.name);
    };
    expect(sent()).toEqual(["use_tool"]);
    expect(sent({ all: true })).toEqual(["notion__create", "notion__fetch", "notion__search"]);
    expect(sent({ tools: ["fetch"] })).toEqual(["notion__fetch", "use_tool"]);
  });
});

/** Offers the three tools over stdio, the way the daemon starts a server. */
const SERVER = `
const tools = ${JSON.stringify(TOOLS)};
for await (const line of console) {
  const message = JSON.parse(line);
  if (message.id === undefined) continue;
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  if (message.method === "initialize") reply({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "notion", version: "1" } });
  else if (message.method === "tools/list") reply({ tools });
  else reply({});
}
`;

describe("a connected server of the library", () => {
  let dir = "";
  const lines: LogEntry[] = [];
  addLogSink((entry) => void (entry.component === "tools.mcp" && lines.push(entry)));
  beforeEach(() => {
    dir = tempDir("mcp-core");
    writeFileSync(join(dir, "server.js"), SERVER);
    lines.length = 0;
  });
  afterEach(() => removePath(dir));

  const connect = async (marks: { core?: boolean; coreTools?: string[] }) => {
    const manager = new McpManager({ connectWaitMs: 10_000 });
    const config = { name: "notion", transport: "stdio" as const, command: process.execPath, args: [join(dir, "server.js")], ...marks };
    await manager.connectAgent(fakeAgent({ config: { id: "nox", mcpServers: [config] } as never }));
    return manager;
  };

  test("its tools carry the library's marks, and a name `core_tools` has that the server does not is said, not fatal", async () => {
    const manager = await connect({ coreTools: ["fetch", "renamed"] });
    try {
      const marks = [...manager.toolsFor("nox").values()].map((tool) => [tool.definition.origin?.tool, tool.definition.origin?.core]);
      expect(marks).toEqual([["search", false], ["fetch", true], ["create", false]]);
      expect(lines.find((entry) => entry.message.includes("core_tools"))?.data).toMatchObject({ server: "notion", unknown: ["renamed"] });
    } finally {
      await manager.close();
    }
  });

  test("its state says how many tools are sent whole and their size, and nothing when all stand behind use_tool", async () => {
    const behind = await connect({});
    try {
      const [status] = behind.status();
      expect(status).toMatchObject({ tools: 3 });
      expect(status?.schemaBytes).toBeGreaterThan(0);
      expect(status).not.toHaveProperty("wholeTools");
      expect(status).not.toHaveProperty("wholeBytes");
      expect(behind.toolList("nox", "notion")?.map((row) => row.whole)).toEqual([false, false, false]);
    } finally {
      await behind.close();
    }
    const marked = await connect({ coreTools: ["fetch"] });
    try {
      const [status] = marked.status();
      const fetch = [...marked.toolsFor("nox").values()].filter((tool) => tool.definition.origin?.tool === "fetch");
      expect(status?.wholeTools).toBe(1);
      expect(status?.wholeBytes).toBe(schemaBytesOf(fetch));
      expect(status!.wholeBytes!).toBeLessThan(status!.schemaBytes);
      expect(marked.toolList("nox", "notion")?.map((row) => row.whole)).toEqual([false, true, false]);
    } finally {
      await marked.close();
    }
  });

  test("`core = true` marks them all", async () => {
    const manager = await connect({ core: true });
    try {
      expect([...manager.toolsFor("nox").values()].every((tool) => tool.definition.origin?.core === true)).toBe(true);
    } finally {
      await manager.close();
    }
  });
});
