/**
 * Editing `[[servers]]` in the install's MCP library (`agents/mcp.toml`).
 *
 * An array of tables, which the general editor deliberately refuses — so this one is narrow on purpose
 * and the tests pin the narrowness. The property that matters most is the same as everywhere else in
 * this file: the library is hand-edited config-as-code, and an edit that eats the operator's comments is
 * discovered weeks later when nobody remembers what was there.
 */

import { describe, expect, test } from "bun:test";
import { parseToml } from "@nouride/runtime";
import { removeMcpServer, upsertMcpServer } from "@/modules/config/edit-blocks.ts";

/** Any hand-edited TOML: the editor touches the `[[servers]]` blocks and nothing around them. */
const PACK = `# Agent config — hand-edited, keep the comments.

[agent]
name = "nouva"

[llm]
provider = "default"
model = "some-model"

# Which chats this agent answers in.
[channels]
"telegram:bot" = ["123"]
`;

const SERVER = {
  name: "nouva-mcp",
  transport: "stdio" as const,
  command: "python3",
  args: ["/opt/nouva-mcp-server/src/main.py", "--transport", "stdio"],
  cwd: "/opt/nouva-mcp-server",
};

function servers(source: string): { name?: string; cwd?: string; args?: string[] }[] {
  return (parseToml<{ servers?: never[] }>(source).servers ?? []) as never[];
}

describe("adding a server", () => {
  test("appends a block that parses back to what went in", () => {
    const next = upsertMcpServer(PACK, SERVER);
    const [server] = servers(next);

    expect(server?.name).toBe("nouva-mcp");
    expect(server?.cwd).toBe("/opt/nouva-mcp-server");
    expect(server?.args).toEqual([
      "/opt/nouva-mcp-server/src/main.py",
      "--transport",
      "stdio",
    ]);
  });

  test("leaves every other byte alone", () => {
    const next = upsertMcpServer(PACK, SERVER);

    expect(next).toContain("# Agent config — hand-edited, keep the comments.");
    expect(next).toContain("# Which chats this agent answers in.");
    expect(next).toContain('"telegram:bot" = ["123"]');
    const parsed = parseToml<{ llm: { model: string } }>(next);
    expect(parsed.llm.model).toBe("some-model");
  });

  test("writes an env inline table that round-trips", () => {
    const next = upsertMcpServer(PACK, { ...SERVER, env: { MEMORY_DIR: "/data/memory" } });
    const parsed = parseToml<{ servers: { env: Record<string, string> }[] }>(next);
    expect(parsed.servers[0]?.env).toEqual({ MEMORY_DIR: "/data/memory" });
  });
});

describe("updating a server", () => {
  test("replaces the one with that name rather than adding a second", () => {
    const once = upsertMcpServer(PACK, SERVER);
    const twice = upsertMcpServer(once, { ...SERVER, cwd: "/opt/moved" });

    // The bug this catches: two blocks with the same name, where the loader takes one and the operator
    // reads the other.
    expect(servers(twice)).toHaveLength(1);
    expect(servers(twice)[0]?.cwd).toBe("/opt/moved");
  });

  test("a different name is a second server, not a replacement", () => {
    const once = upsertMcpServer(PACK, SERVER);
    const twice = upsertMcpServer(once, { name: "other", transport: "stdio", command: "node" });

    expect(servers(twice).map((s) => s.name)).toEqual(["nouva-mcp", "other"]);
  });

  test("repeated saves do not grow or eat blank lines", () => {
    let next = upsertMcpServer(PACK, SERVER);
    const after = next;
    for (let i = 0; i < 3; i += 1) next = upsertMcpServer(next, SERVER);

    // A file that gains a blank line every time a setting is saved looks corrupted even though it
    // parses.
    expect(next).toBe(after);
  });
});

describe("which tools are sent whole", () => {
  const core = (source: string) => (parseToml<{ servers: { core?: boolean; core_tools?: string[] }[] }>(source).servers[0]);

  test("`core` and `core_tools` are written when sent, and a save that sends neither leaves a block's own", () => {
    const written = upsertMcpServer(PACK, { ...SERVER, coreTools: ["read_file", "list_directory"] });
    expect(core(written)?.core_tools).toEqual(["read_file", "list_directory"]);
    expect(core(upsertMcpServer(written, SERVER))?.core_tools).toEqual(["read_file", "list_directory"]);
    expect(core(upsertMcpServer(PACK, { ...SERVER, core: true }))?.core).toBe(true);
  });

  test("an empty list takes `core_tools` off, and a block written by hand keeps its comment", () => {
    const by_hand = `# filesystem\n[[servers]]\nname = "nouva-mcp"\ntransport = "stdio"\ncommand = "python3"\ncore = true\n`;
    expect(upsertMcpServer(by_hand, { ...SERVER, command: "python3" })).toContain("core = true");
    expect(core(upsertMcpServer(upsertMcpServer(PACK, { ...SERVER, coreTools: ["a"] }), { ...SERVER, coreTools: [] }))?.core_tools).toBeUndefined();
  });
});

describe("removing a server", () => {
  test("takes the block and nothing else", () => {
    const with2 = upsertMcpServer(
      upsertMcpServer(PACK, SERVER),
      { name: "other", transport: "stdio", command: "node" },
    );
    const next = removeMcpServer(with2, "nouva-mcp");

    expect(servers(next).map((s) => s.name)).toEqual(["other"]);
    expect(next).toContain("# Which chats this agent answers in.");
  });

  test("an unknown name changes nothing", () => {
    const once = upsertMcpServer(PACK, SERVER);
    expect(removeMcpServer(once, "not-there")).toBe(once);
  });

  /**
   * Issue #43: `nouride mcp rm` of the last server left an empty file, and its `[servers.identity]` with it. TOML gives a
   * `[servers.<x>]` table to the `[[servers]]` entry right above it, so that block was the removed server's: it goes with
   * it, and only it. Another server's identity, comments and anything else in the file stay.
   */
  const LIBRARY = `# Our servers: hand-edited, keep this.

[[servers]]
name = "docs"
transport = "streamable-http"
url = "https://docs.example/mcp"

[servers.identity]
header = "x-docs-actor"
format = "{account}"

# The CRM resolves the sender itself.
[[servers]]
name = "crm"
transport = "streamable-http"
url = "https://crm.example/mcp"
headers = { x-app-tenant = "acme" }

[servers.identity]
header = "x-actor"
format = "{accounts}"
on_unknown = "omit"
`;

  test("its own [servers.identity] goes with it; another server's identity and every comment stay", () => {
    const next = removeMcpServer(LIBRARY, "crm");
    const parsed = parseToml<{ servers: { name: string; identity?: { header: string } }[] }>(next);
    expect(parsed.servers).toEqual([expect.objectContaining({ name: "docs", identity: { header: "x-docs-actor", format: "{account}" } })]);
    expect(next).toContain("# Our servers: hand-edited, keep this.");
    expect(next).toContain("# The CRM resolves the sender itself.");
    expect(next).not.toContain("x-actor");
  });

  test("removing the first keeps the second whole, its identity included", () => {
    const next = removeMcpServer(LIBRARY, "docs");
    const parsed = parseToml<{ servers: Record<string, unknown>[] }>(next);
    expect(parsed.servers).toEqual([{ name: "crm", transport: "streamable-http", url: "https://crm.example/mcp", headers: { "x-app-tenant": "acme" }, identity: { header: "x-actor", format: "{accounts}", on_unknown: "omit" } }]);
    expect(next).toContain("# Our servers: hand-edited, keep this.");
  });

  test("removing the last one takes only its lines: what is above it stays", () => {
    const last = removeMcpServer(removeMcpServer(LIBRARY, "docs"), "crm");
    expect(last).toContain("# Our servers: hand-edited, keep this.");
    expect(parseToml<{ servers?: unknown }>(last).servers).toBeUndefined();
  });

  test("removing the last one leaves a file that still parses", () => {
    const once = upsertMcpServer(PACK, SERVER);
    const next = removeMcpServer(once, "nouva-mcp");

    expect(servers(next)).toHaveLength(0);
    expect(parseToml<{ agent: { name: string } }>(next).agent.name).toBe("nouva");
  });
});
