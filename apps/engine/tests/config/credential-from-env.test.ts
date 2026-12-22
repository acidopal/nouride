/**
 * A credential given in the environment is there, wherever a page or a command says whether one is.
 *
 * A secret is read from the environment first and from the store after (`SecretStore.resolve`), and a key in `.env`
 * is one of the two ways an install is told to give one. What the dashboard and `nouride provider list` showed asked
 * the stored names alone: a provider whose key was in `.env` read "No Key Set" while it answered every turn, could not
 * be picked for an agent, and a connection whose token was there read as having none. A header of an MCP server could
 * not name such a secret either. Each now asks what a call asks.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SecretStore } from "@nouride/secrets";
import type { GlobalConfig } from "@nouride/shared";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { SettingsService } from "@/modules/config/settings/index.ts";
import type { McpPacks } from "@/modules/config/settings/mcp.ts";
import { ProviderRegistry } from "@/modules/llm/providers.ts";

let dir: string;
let agentsDir: string;
let secrets: SecretStore;
let providers: ProviderRegistry;
let settings: SettingsService;
let packs: McpPacks;

/** What the install's `.env` gives: a provider's key, a connection's token, a header's key. Nothing of them is stored. */
const ENV = { GATE_KEY: "sk-given-in-the-environment", NOVA_BOT_TOKEN: "5550001111:given-in-the-environment", CRM_KEY: "crm-given-in-the-environment" };

beforeEach(async () => {
  dir = join(tmpdir(), `nouride-env-credential-${Math.floor(performance.now() * 1000)}`);
  agentsDir = join(dir, "agents");
  mkdirSync(join(agentsDir, "nouva"), { recursive: true });
  writeFileSync(join(dir, "config.toml"), "[daemon]\n");
  const config: GlobalConfig = structuredClone(DEFAULT_CONFIG);
  config.daemon.dataDir = dir;
  const profile = (apiKeySecret: string) => ({ kind: "openai" as const, baseUrl: "https://gate.test/v1", apiKeySecret });
  config.providers = { gate: profile("gate_key"), kept: profile("kept_key"), bare: profile("bare_key") };
  const telegram = (name: string, tokenSecret: string) => ({ ...structuredClone(DEFAULT_CONFIG.gateways[0] ?? {}), id: `telegram:${name}`, platform: "telegram" as const, name, enabled: true, tokenSecret });
  config.gateways = [telegram("nova", "nova_bot_token"), telegram("kept", "kept_bot_token"), telegram("bare", "bare_bot_token")] as GlobalConfig["gateways"];
  secrets = await SecretStore.open(dir, ENV);
  await secrets.set("kept_key", "sk-kept-in-the-store");
  await secrets.set("kept_bot_token", "5550002222:kept-in-the-store");
  providers = new ProviderRegistry(config.providers, secrets);
  packs = { agentsDir, agents: () => [{ id: "nouva", dir: join(agentsDir, "nouva"), mcp: {} }], reload: async () => {} };
  settings = new SettingsService({ config, configPath: join(dir, "config.toml"), secrets, providers, gatewayStatus: () => new Map(), retireGateway: async () => ({ stopped: true, loggedOut: true }) });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a credential given in the environment", () => {
  test("is not one of the stored secrets, and is what a call is handed", () => {
    expect(secrets.inventory().map((entry) => entry.name)).toEqual(["kept_bot_token", "kept_key"]);
    expect(secrets.resolve("gate_key")).toBe(ENV.GATE_KEY);
  });

  test("a provider's key: said to be there as one in the store is, and as the daemon's own list of providers says", () => {
    const shown = Object.fromEntries(settings.providerProfiles().map((one) => [one.name, one.hasCredential]));
    expect(shown).toEqual({ gate: true, kept: true, bare: false });
    expect(Object.fromEntries(providers.available().map((one) => [one.name, one.hasCredential]))).toEqual(shown);
  });

  test("a connection's token: said to be there, and one given nowhere is not", () => {
    expect(Object.fromEntries(settings.gateways().map((one) => [one.name, one.hasCredential]))).toEqual({ nova: true, kept: true, bare: false });
  });

  test("an MCP server's header can name it, when the server is saved and when one header is changed; a name given nowhere is still refused", async () => {
    const crm = { name: "crm", transport: "streamable-http" as const, url: "https://crm.example/mcp" };
    expect(await settings.saveLibraryServer({ packs, actor: "test", server: { ...crm, headerSecrets: { "x-app-key": "nowhere_key" } } })).toMatchObject({ ok: false, field: "token", error: expect.stringContaining('no secret "nowhere_key"') });
    expect(await settings.saveLibraryServer({ packs, actor: "test", server: { ...crm, headerSecrets: { "x-app-key": "crm_key" } } })).toMatchObject({ ok: true });
    expect(readFileSync(join(agentsDir, "mcp.toml"), "utf8")).toContain('header_secrets = { x-app-key = "crm_key" }');
    expect(await settings.changeServerHeader({ packs, actor: "test", server: "crm", header: "x-app-second", secret: "nowhere_key" })).toMatchObject({ ok: false, field: "token" });
    expect(await settings.changeServerHeader({ packs, actor: "test", server: "crm", header: "x-app-second", secret: "crm_key" })).toEqual({ ok: true, restartRequired: false });
    expect(readFileSync(join(agentsDir, "mcp.toml"), "utf8")).toContain('x-app-second = "crm_key"');
    // Its value is in no file: the name alone was written.
    expect(readFileSync(join(agentsDir, "mcp.toml"), "utf8")).not.toContain(ENV.CRM_KEY);
  });
});
