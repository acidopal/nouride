/**
 * `core` and `core_tools` in a library server's block (`agents/mcp.toml`): which of its tools are sent to a model whole,
 * where every other MCP tool is behind `use_tool` (`McpServerConfig.core`, `coreTools`).
 */

import { ConfigError, type McpServerConfig } from "@nouride/shared";

/** The two keys, read strictly: a mistake is said with where, and the two together are refused as two answers. */
export function parseMcpCore(server: Record<string, unknown>, at: string): Pick<McpServerConfig, "core" | "coreTools"> {
  const { core, core_tools: list } = server;
  if (core !== undefined && typeof core !== "boolean") throw new ConfigError(`${at} core must be true or false`);
  if (core === true && list !== undefined) throw new ConfigError(`${at} core = true and core_tools are two answers to which tools are sent whole: keep one`);
  if (list !== undefined && !(Array.isArray(list) && list.every((name) => typeof name === "string" && name.trim() !== ""))) {
    throw new ConfigError(`${at} core_tools must be a list of the server's tool names, e.g. core_tools = ["search", "fetch"]`);
  }
  return { ...(core === undefined ? {} : { core }), ...(list === undefined ? {} : { coreTools: [...new Set(list as string[])] }) };
}
