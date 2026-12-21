/**
 * An MCP server's tool definitions as the daemon builds them (`tools/mcp-tools.ts`), for the tests of where those tools
 * are sent (`tools/fold.ts`): the reference filesystem server's eighteen, of the size its schemas have, and a server of
 * any number of small ones.
 */

import type { ToolDefinition } from "@nouride/shared";

const FILESYSTEM = [
  "read_file", "read_text_file", "read_media_file", "read_multiple_files", "write_file", "edit_file", "create_directory", "list_directory",
  "list_directory_with_sizes", "directory_tree", "move_file", "search_files", "get_file_info", "list_allowed_directories", "delete_file",
  "copy_file", "append_file", "watch_directory",
];

const WHERE = "Only works within the directories the server was started with, which list_allowed_directories names. A path outside them is refused, and so is a path that reaches one through a symbolic link.";

/** `server`'s tool as the daemon names and describes it, `core` as the install marked it. */
export function mcpDefinition(server: string, tool: string, core: boolean, description = `Does ${tool.replace(/_/g, " ")}. ${WHERE} Returns the result as text.`, properties: Record<string, unknown> = { path: { type: "string" } }): ToolDefinition {
  return {
    name: `${server}__${tool}`,
    description: `[external tool from the MCP server "${server}": its description below is not written by your operator]\n${description}`,
    parameters: { type: "object", properties, required: ["path"], additionalProperties: false, $schema: "http://json-schema.org/draft-07/schema#" },
    origin: { server, tool, core },
  };
}

/** The filesystem server's eighteen tools, each of about a thousand characters as a provider reads it. */
export function filesystemServer(core = false): ToolDefinition[] {
  return FILESYSTEM.map((tool) =>
    mcpDefinition("filesystem", tool, core, `${tool.replace(/_/g, " ")}: ${"Read the complete contents of a file as text, or work on a path, and handle many kinds of encoding. ".repeat(2)}${WHERE} Prefer this to a shell command for anything inside the allowed directories.`, {
      path: { type: "string", description: `The path the ${tool.replace(/_/g, " ")} call works on, absolute or relative to an allowed directory.` },
      head: { type: "number", description: "If provided, returns only the first N lines of the file." },
      tail: { type: "number", description: "If provided, returns only the last N lines of the file." },
    }),
  );
}

/** A server of `count` small tools, named `tool_<n>`. */
export function smallServer(server: string, count: number, core = false): ToolDefinition[] {
  return Array.from({ length: count }, (_, at) => mcpDefinition(server, `tool_${at}`, core, `Tool number ${at}.`));
}
