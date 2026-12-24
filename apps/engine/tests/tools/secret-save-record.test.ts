/**
 * What is written down of a call that keeps a credential: its name, its handle, what is said about it. Never a value a
 * model sent by itself, in the handle's place or in a field the tool does not have: the call is refused, and its row
 * in the audit log is kept far longer than the turn.
 */

import { expect, test } from "bun:test";
import type { ToolContext } from "@nouride/shared";
import { audited } from "@/modules/tools/audited.ts";
import { createSecretSaveTool } from "@/modules/tools/builtins/secret-save.ts";

const VALUE = "correct horse battery";
const ctx = { agentId: "nouva", gatewayId: "telegram:nouva", chatId: "1", senderId: "1" } as ToolContext;

async function recordOf(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rows: { details?: unknown }[] = [];
  const tool = createSecretSaveTool({ held: { get: () => undefined } as never, keeping: { has: () => false } as never });
  const result = await audited("secret_save", tool, { record: (row) => void rows.push(row) }).execute(args, ctx);
  expect(result.isError).toBe(true);
  expect(rows).toHaveLength(1);
  return (rows[0]!.details as { args: Record<string, unknown> }).args;
}

test("a handle, a name and what is said about it are kept as they were sent", async () => {
  const sent = { name: "shop_login", from: "$TMP_SECRET_3F9A1C2B7D4E", replace: false, fields: { site: "shop.example" } };
  expect(await recordOf(sent)).toEqual(sent);
});

test("a value sent in the handle's place, or in a field of the model's own making, is not", async () => {
  expect(await recordOf({ name: "shop_login", from: VALUE })).toEqual({ name: "shop_login", from: "[not recorded]" });
  const made = await recordOf({ name: "shop_login", from: "$TMP_SECRET_3F9A1C2B7D4E", value: VALUE, password: VALUE });
  expect(made).toEqual({ name: "shop_login", from: "$TMP_SECRET_3F9A1C2B7D4E", value: "[not recorded]", password: "[not recorded]" });
  expect(JSON.stringify(made)).not.toContain(VALUE);
});
