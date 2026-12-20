/**
 * What an agent's MCP row says a request carries: the tools the library marks `core` are sent whole, with their size per
 * request; every other tool is looked up when needed, said as "on request" and never as a size on every request.
 */

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { McpServer, Principal } from "@nouride/wire";
import { AgentMcpRow } from "@/modules/agents/components/AgentMcpRow";
import { ToastProvider } from "@/commons/components/ui/toast";

function row(over: Partial<McpServer>): string {
  const client = new QueryClient();
  client.setQueryData(["me"], { kind: "user", role: "admin", actor: "gading", user: null } satisfies Principal);
  const server: McpServer = { name: "notion", transport: "streamable-http", url: "https://mcp.notion.com/mcp", hasCredential: false, envSecrets: [], connected: true, running: true, tools: 5, schemaBytes: 250_000, on: true, credential: "library", loginAs: "library", ...over };
  const html = renderToString(createElement(QueryClientProvider, { client }, createElement(ToastProvider, null, createElement(AgentMcpRow, { agentId: "nox", admin: true, onChanged: () => {}, server }))));
  return html.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, "");
}

describe("an agent's MCP row", () => {
  test("tools on request are said as that, with no size per request", () => {
    const shown = row({});
    expect(shown).toContain("5 on request");
    expect(shown).not.toContain("per request");
  });

  test("tools sent whole are said with their size per request, beside the ones on request", () => {
    const shown = row({ wholeTools: 2, wholeBytes: 20_000 });
    expect(shown).toContain("20 KB per request");
    expect(shown).toContain("3 on request");
  });

  test("every tool sent whole leaves nothing on request to say", () => {
    const shown = row({ tools: 2, wholeTools: 2, wholeBytes: 3000 });
    expect(shown).toContain("3 KB per request");
    expect(shown).not.toContain("on request");
  });

  test("the size of the tools an agent's list left out is a size, not a cost of each request", () => {
    const shown = row({ chosenTools: ["a"], tools: 1, toolsTotal: 5, withheldBytes: 4096 });
    expect(shown).toContain("4 KB of schema left out");
    expect(shown).not.toContain("per request");
  });
});
