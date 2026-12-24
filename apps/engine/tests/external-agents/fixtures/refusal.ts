/** A refusal of a message the CLI had taken, as the connection marks one: the prompt's own failure. */

import { AcpError, type CliRow } from "@nouride/acp";
import { CliConnection } from "@/modules/external-agents/connection.ts";

export async function refusal(row: CliRow, code: number, words: string, data?: unknown): Promise<AcpError> {
  const error = new AcpError(code, `session/prompt: ${words}`, data);
  const connection = new CliConnection(row, { cmd: [], env: {}, cwd: "/" }, "nix", (() => undefined) as never);
  (connection as unknown as { client: unknown }).client = { promptAnswer: async () => Promise.reject(error) };
  await connection.prompt("s1", [], () => {}, (async () => ({ outcome: "cancelled" })) as never).catch(() => undefined);
  return error;
}
