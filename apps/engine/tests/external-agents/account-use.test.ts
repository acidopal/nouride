/**
 * An account's use asked of its maker (`account-use.ts`): with the token where the row says the CLI keeps it, read as
 * the agent whose folder it is in; once in five minutes; and the newer of that and what a CLI on it said while working.
 */

import { describe, expect, test } from "bun:test";
import type { CliRow, CliUse } from "@nouride/acp";
import { AccountUses, USE_FRESH_MS, type RunningOnAccount } from "@/modules/external-agents/account-use.ts";

const NOW = Date.parse("2026-11-27T10:00:00Z");
const USE: CliUse = { limits: [{ id: "five_hour", label: "5-hour", windows: [{ usedPercent: 44, minutes: 300, resetsAt: NOW + 3_600_000 }] }] };

const HTTP: CliRow = {
  id: "maker-cli",
  name: "Maker CLI",
  command: "maker",
  args: [],
  install: "x",
  versionArgs: ["--version"],
  instructionFile: "AGENTS.md",
  profileEnv: "MAKER_HOME",
  sharedLogin: { args: [], env: "MAKER_TOKEN", tokenPrefix: "tok-" },
  readUse: {
    kind: "http",
    method: "POST",
    url: "https://maker.example.test/usage",
    token: [{ env: "MAKER_TOKEN" }, { file: "auth.json", path: ["tokens", "access"] }],
    headers: { "Content-Type": "application/json" },
    fileHeaders: { "Account-Id": { file: "auth.json", path: ["tokens", "account"] } },
    body: "{}",
    parse: (answer) => ((answer as { ok?: boolean }).ok ? USE : null),
  },
};

function harness(options: { shared?: string; files?: Record<string, string>; kept?: Record<string, string>; printed?: Record<string, string | undefined>; status?: number; running?: RunningOnAccount[] } = {}) {
  let now = NOW;
  const asked: { url: string; init: RequestInit }[] = [];
  const read: string[] = [];
  const ran: string[] = [];
  const uses = new AccountUses({
    sharedToken: () => options.shared,
    folderOf: (row, agentId, account) => `/agents/${agentId}/.cli/${row.id}/${account}`,
    readAs: async (agentId, path) => (read.push(`${agentId} ${path}`), options.files?.[path]),
    // The files an account signed in on the Models page keeps for all its agents, by account and path.
    accountFile: async (row, account, file) => (read.push(`account ${row.id}/${account}/${file}`), options.kept?.[`${account}/${file}`]),
    // The CLI's own words, run with the account's sign-in or one agent's own: what they printed, by whose it was.
    runWith: async (row, account, agentId, args) => (ran.push(`${agentId ?? "account"} ${account}: ${row.command} ${args.join(" ")}`), options.printed?.[agentId ?? account]),
    running: () => options.running ?? [],
    fetch: (async (url: string, init: RequestInit) => (asked.push({ url, init }), new Response(JSON.stringify({ ok: true }), { status: options.status ?? 200 }))) as unknown as typeof fetch,
    now: () => now,
  });
  return { uses, asked, read, ran, later: (ms: number) => void (now += ms) };
}

describe("an account's use, asked of its maker", () => {
  test("with a shared account's kept token, as the row asks it, once in five minutes", async () => {
    const { uses, asked, later } = harness({ shared: "tok-shared" });
    expect(await uses.of(HTTP, "work")).toEqual({ use: USE, at: NOW });
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe("https://maker.example.test/usage");
    expect(asked[0]!.init).toMatchObject({ method: "POST", body: "{}", headers: { accept: "application/json", "Content-Type": "application/json", authorization: "Bearer tok-shared" } });
    // Asked again within five minutes: the last read. Past them: asked again.
    later(USE_FRESH_MS - 1);
    expect(await uses.of(HTTP, "work")).toEqual({ use: USE, at: NOW });
    expect(asked).toHaveLength(1);
    later(1);
    await uses.of(HTTP, "work");
    expect(asked).toHaveLength(2);
    // Asked now, for a message just refused: a read of a moment ago does not tell why.
    expect(await uses.of(HTTP, "work", undefined, true)).toEqual({ use: USE, at: NOW + USE_FRESH_MS });
    expect(asked).toHaveLength(3);
  });

  test("a read refused later keeps what was known, and what a CLI said stays once the CLI has stopped", async () => {
    // A 429 emptied what Claude Code had said minutes before, and the chat's limit ring went away with it.
    const options: { shared: string; status?: number; running?: RunningOnAccount[] } = { shared: "tok-shared" };
    const { uses, asked, later } = harness(options);
    expect(await uses.of(HTTP, "work")).toEqual({ use: USE, at: NOW });
    options.status = 429;
    later(USE_FRESH_MS);
    expect(await uses.of(HTTP, "work")).toEqual({ use: USE, at: NOW });
    expect(asked).toHaveLength(2);

    const said: CliUse = { limits: [{ id: "five_hour", label: "5-hour", windows: [{ usedPercent: 51, minutes: 300, resetsAt: NOW + 7_200_000 }] }] };
    later(60_000);
    options.running = [{ ask: async () => null, accountUse: { use: said, at: NOW + USE_FRESH_MS + 60_000 } }];
    expect(uses.known(HTTP, "work")).toEqual({ use: said, at: NOW + USE_FRESH_MS + 60_000, said: true });
    options.running = [];
    expect(uses.known(HTTP, "work")).toEqual({ use: said, at: NOW + USE_FRESH_MS + 60_000, said: true });
    // Its maker is not asked again before five minutes from the last ask: the words kept do not move that.
    expect(await uses.of(HTTP, "work")).toEqual({ use: said, at: NOW + USE_FRESH_MS + 60_000, said: true });
    expect(asked).toHaveLength(2);
  });

  test("an agent signed in by itself: its own sign-in file alone, read as that agent, with the headers beside it, never another's", async () => {
    const auth = JSON.stringify({ tokens: { access: "tok-file", account: "acc-9" } });
    const { uses, asked, read } = harness({ shared: "tok-shared", files: { "/agents/kuro/.cli/maker-cli/default/auth.json": auth } });
    expect((await uses.of(HTTP, "default", "kuro"))?.use).toEqual(USE);
    expect(read).toEqual(["kuro /agents/kuro/.cli/maker-cli/default/auth.json"]);
    expect(asked[0]!.init.headers).toMatchObject({ authorization: "Bearer tok-file", "Account-Id": "acc-9" });
    // Nix on the same account name, with no sign-in of its own: not known, not Kuro's, not the shared token's.
    expect(await uses.of(HTTP, "default", "nix")).toBeNull();
    expect(read.at(-1)).toBe("nix /agents/nix/.cli/maker-cli/default/auth.json");
    expect(asked).toHaveLength(1);
  });

  test("the shared sign-in is read with its kept token alone: an agent's own file is not the account's", async () => {
    const { uses, asked, read } = harness({ files: { "/agents/kuro/.cli/maker-cli/work/auth.json": JSON.stringify({ tokens: { access: "tok-file" } }) } });
    expect(await uses.of(HTTP, "work")).toBeNull();
    // What the account itself keeps is looked for, and it keeps none; Kuro's folder is not opened.
    expect([asked, read]).toEqual([[], ["account maker-cli/work/auth.json"]]);
  });

  test("not known where no token is found, the maker refuses, or a CLI with no reader said nothing; a failed read is not asked again at once", async () => {
    const none = harness({ files: { "/agents/nix/.cli/maker-cli/work/auth.json": "not json" } });
    expect(await none.uses.of(HTTP, "work", "nix")).toBeNull();
    expect(none.asked).toHaveLength(0);
    const refused = harness({ shared: "tok-shared", status: 401 });
    expect(await refused.uses.of(HTTP, "work")).toBeNull();
    expect(await refused.uses.of(HTTP, "work")).toBeNull();
    expect(refused.asked).toHaveLength(1);
    const { readUse: _none, ...silent } = HTTP;
    expect(await harness({ shared: "tok-shared" }).uses.of(silent, "work")).toBeNull();
  });

  test("what is known is had without asking: nothing before the first read, the last read after", async () => {
    const { uses, asked } = harness({ shared: "tok-shared" });
    expect(uses.known(HTTP, "work")).toBeNull();
    expect(asked).toHaveLength(0);
    await uses.of(HTTP, "work");
    expect(uses.known(HTTP, "work")).toEqual({ use: USE, at: NOW });
    expect(asked).toHaveLength(1);
  });

  test("a shared sign-in its maker refuses to read with (a setup token): what the CLI said while it worked, said as such, no failure", async () => {
    const said = { use: USE, at: NOW - 60_000 };
    const { uses, asked } = harness({ shared: "tok-setup", status: 403, running: [{ ask: async () => null, accountUse: said }] });
    expect(await uses.of(HTTP, "work")).toEqual({ ...said, said: true });
    expect(asked).toHaveLength(1);
  });

  test("two asking at once wait for the one read", async () => {
    const { uses, asked } = harness({ shared: "tok-shared" });
    const [first, second] = await Promise.all([uses.of(HTTP, "work"), uses.of(HTTP, "work")]);
    expect(first).toEqual(second);
    expect(asked).toHaveLength(1);
  });

  test("by a method of the CLI's own, asked on a CLI running on the account; none running is not known", async () => {
    const methods: string[] = [];
    const row: CliRow = { ...HTTP, readUse: { kind: "acp", method: "_maker/billing", parse: (answer) => ((answer as { ok?: boolean }).ok ? USE : null) } };
    const running: RunningOnAccount = { ask: async (method) => (methods.push(method), { ok: true }), accountUse: null };
    expect((await harness({ running: [running] }).uses.of(row, "work"))?.use).toEqual(USE);
    expect(methods).toEqual(["_maker/billing"]);
    expect(await harness().uses.of(row, "work")).toBeNull();
  });

  test("what a CLI on the account said while it worked, where it is newer than the last read, said as such", async () => {
    const said = { use: { limits: [] }, at: NOW + 1 };
    const { readUse: _none, ...silent } = HTTP;
    expect(await harness({ running: [{ ask: async () => null, accountUse: said }] }).uses.of(silent, "work")).toEqual({ ...said, said: true });
    expect(await harness({ shared: "tok-shared", running: [{ ask: async () => null, accountUse: { ...said, at: NOW - 1 } }] }).uses.of(HTTP, "work")).toEqual({ use: USE, at: NOW });
  });
});

describe("an account signed in once for all its agents by the files its sign-in wrote", () => {
  /** A CLI whose sign-in is files: no token it hands out, as every built-in but Claude Code's. */
  const FILES: CliRow = { ...HTTP, id: "files-cli", sharedLogin: undefined as never, readUse: { ...(HTTP.readUse as Extract<NonNullable<CliRow["readUse"]>, { kind: "http" }>), token: [{ file: "auth.json", path: ["tokens", "access"] }] } };
  const AUTH = JSON.stringify({ tokens: { access: "tok-account", account: "acct_1" } });

  test("its use is read once, with the files the account keeps, by the daemon: no agent's folder is opened for it", async () => {
    const { uses, asked, read } = harness({ kept: { "work/auth.json": AUTH }, files: { "/agents/kuro/.cli/files-cli/work/auth.json": JSON.stringify({ tokens: { access: "tok-kuro" } }) } });
    expect(await uses.of(FILES, "work")).toEqual({ use: USE, at: NOW });
    expect(asked[0]!.init).toMatchObject({ headers: { authorization: "Bearer tok-account", "Account-Id": "acct_1" } });
    expect(read).toEqual(["account files-cli/work/auth.json"]);
  });

  test("an account that keeps none is not known for all its agents, and one agent's own sign-in is still read as that agent's", async () => {
    const { uses, asked, read } = harness({ files: { "/agents/kuro/.cli/files-cli/work/auth.json": JSON.stringify({ tokens: { access: "tok-kuro" } }) } });
    expect(await uses.of(FILES, "work")).toBeNull();
    expect(asked).toEqual([]);
    expect(await uses.of(FILES, "work", "kuro")).toEqual({ use: USE, at: NOW });
    expect(asked[0]!.init).toMatchObject({ headers: { authorization: "Bearer tok-kuro" } });
    expect(read).toEqual(["account files-cli/work/auth.json", "kuro /agents/kuro/.cli/files-cli/work/auth.json"]);
  });
});

describe("by words of the CLI's own that print its use", () => {
  const COMMAND: CliRow = { ...HTTP, id: "words-cli", command: "wcli", sharedLogin: undefined as never, readUse: { kind: "command", args: ["--print", "/usage"], parse: (printed) => (printed === "full" ? USE : null) } };

  test("run with the account's sign-in, once in five minutes; with one agent's own where each signs in by itself; no request of ours to its maker", async () => {
    const { uses, ran, asked, later } = harness({ printed: { work: "full", kuro: "full" } });
    expect(await uses.of(COMMAND, "work")).toEqual({ use: USE, at: NOW });
    expect(await uses.of(COMMAND, "work")).toEqual({ use: USE, at: NOW });
    expect(await uses.of(COMMAND, "work", "kuro")).toEqual({ use: USE, at: NOW });
    expect(ran).toEqual(["account work: wcli --print /usage", "kuro work: wcli --print /usage"]);
    later(USE_FRESH_MS);
    await uses.of(COMMAND, "work");
    expect(ran).toHaveLength(3);
    expect(asked).toEqual([]);
  });

  test("words that did not end well, or printed what says no use, are not known, and not run again at once", async () => {
    const { uses, ran } = harness({ printed: { work: undefined, home: "something else" } });
    expect([await uses.of(COMMAND, "work"), await uses.of(COMMAND, "home"), await uses.of(COMMAND, "work")]).toEqual([null, null, null]);
    expect(ran).toEqual(["account work: wcli --print /usage", "account home: wcli --print /usage"]);
  });
});
