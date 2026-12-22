/**
 * The machine's groups an agent's user is given, from `nouride agent machine-group add|rm|list`
 * (`setup/machine-groups.ts`): the root helper asked first, then the pack written as the Files tab's save writes it —
 * the version before kept, the agent reloaded with it, audited — and the agent's coding CLI started again. A group the
 * helper refuses, one the machine does not have, one Nouride did not give, an install with no user per agent: refused,
 * the file as it was. Over a real registry, file writer and audit log, the helper a stand-in that keeps what it is asked.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Hono } from "hono";
import { groupsOf } from "@nouride/isolation";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { AgentRegistry } from "@nouride/persona";
import { migrate } from "@/db/index.ts";
import { AuditLog } from "@/commons/audit.store.ts";
import { machineHasGroup } from "@/boot/agent-machine-groups.ts";
import { UserStore } from "@/modules/users/users.store.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { FileService } from "@/modules/setup/files.ts";
import { MachineGroups, type CliRenewal, type MachineGroupsDeps } from "@/modules/setup/machine-groups.ts";
import { mountControlRoutes } from "@/modules/web/control/index.ts";
import type { ControlDeps } from "@/modules/web/control/types.ts";
import { cheapPasswords, tempDir } from "../helpers.ts";

const TOKEN = "control-token-for-tests-0000000000";
const PACK = '[llm]\nprovider = "test"\n\n# what it may reach\n[security]\ncredentials = false\n';
const BARE = '[llm]\nprovider = "test"\n';

let dir = "";
let db: SqliteDb;
let app: Hono;
let registry: AgentRegistry;
let audit: AuditLog;
let users: UserStore;
/** Each list the helper was asked to bring the agent's user to, and what it answers the next one. */
let helper: { asked: string[][]; answer: Awaited<ReturnType<NonNullable<MachineGroupsDeps["set"]>>> };
let renewed: string[] = [];
let renewal: CliRenewal = "none";

async function mount(options: { users?: boolean; machine?: readonly string[] } = {}): Promise<void> {
  const config = structuredClone(DEFAULT_CONFIG);
  const files = new FileService({ agentsDir: join(dir, "agents"), configPath: join(dir, "config.toml"), registry, config, audit });
  const machine = options.machine ?? ["docker", "video", "kvm"];
  app = new Hono();
  mountControlRoutes(app, {
    ctx: { config, db, gateways: new Map(), startedAt: Date.now(), status: "ready", agentCount: 2, providerErrors: new Map() },
    token: TOKEN,
    audit,
    users,
    registry,
    machineGroups: new MachineGroups({
      registry,
      files,
      ...(options.users === false ? {} : { set: async (_agent, groups) => (helper.asked.push([...groups]), helper.answer) }),
      exists: (group) => machine.includes(group),
      renewCli: async (agentId) => (renewed.push(agentId), renewal),
    }),
  } as unknown as ControlDeps);
}

beforeEach(async () => {
  dir = tempDir("machine-groups-route");
  const agentsDir = join(dir, "agents");
  for (const [id, pack] of [["nix", PACK], ["nadine", BARE]] as const) {
    mkdirSync(join(agentsDir, id), { recursive: true });
    writeFileSync(join(agentsDir, id, "IDENTITY.md"), `# IDENTITY\n- Name: ${id[0]!.toUpperCase()}${id.slice(1)}\n`);
    writeFileSync(join(agentsDir, id, "config.toml"), pack);
  }
  db = openDatabase(join(dir, "t.db"));
  await migrate(db);
  users = new UserStore({ db, passwords: cheapPasswords });
  await users.create({ username: "oli", password: "operator-password-1", role: "operator", createdBy: "test" });
  audit = new AuditLog(db);
  registry = await AgentRegistry.create({ agentsDir, llmDefaults: { provider: "test", model: "m", maxTokens: 1000, temperature: 0.5 }, knownProviders: ["test"] });
  helper = { asked: [], answer: { how: "set" } };
  renewed = [];
  renewal = "none";
  await mount();
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (method: string, path: string, body?: unknown, cookie?: string) =>
  app.request(
    `/api/control${path}`,
    {
      method,
      headers: { ...(cookie ? { cookie } : { "x-nouride-token": TOKEN }), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    { clientAddress: "203.0.113.10" },
  );
const packText = (id = "nix") => readFileSync(join(dir, "agents", id, "config.toml"), "utf8");
const loaded = (id = "nix") => registry.get(id)?.config.machineGroups ?? [];
const edits = () => audit.ofActions(["agent_file_edited"]).reverse().map((row) => row.details);
const add = (group: string, id = "nix", cookie?: string) => call("POST", `/agents/${id}/machine-groups`, { group }, cookie);
const remove = (group: string, id = "nix", cookie?: string) => call("DELETE", `/agents/${id}/machine-groups?group=${encodeURIComponent(group)}`, undefined, cookie);
const refusal = async (res: Response) => ({ status: res.status, error: ((await res.json()) as { error: string }).error });

describe("a machine's group given to an agent, from the CLI", () => {
  test("added: the helper asked first with the list as it will be, then the pack written, the agent reloaded, audited", async () => {
    const res = await add("docker");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, group: "docker", groups: ["docker"], said: "Nix is in this machine's docker group now. Its commands hold it from the next one." });
    expect(helper.asked).toEqual([["docker"]]);
    expect(packText()).toBe(`${PACK}machine_groups = ["docker"]\n`);
    expect(readFileSync(join(dir, "agents", "nix", "config.toml.bak.1"), "utf8")).toBe(PACK);
    expect(loaded()).toEqual(["docker"]);
    expect(edits()).toEqual([{ file: "config.toml", bytes: packText().length, via: "machine_groups", added: "docker" }]);
    expect(renewed).toEqual(["nix"]);
  });

  test("a second one joins the first; a pack with no [security] gets one; listed as the pack has them", async () => {
    await add("docker");
    expect((await add("video")).status).toBe(200);
    expect(helper.asked).toEqual([["docker"], ["docker", "video"]]);
    expect(packText()).toBe(`${PACK}machine_groups = ["docker", "video"]\n`);
    expect((await add("kvm", "nadine")).status).toBe(200);
    expect(packText("nadine")).toBe(`${BARE}\n[security]\nmachine_groups = ["kvm"]\n`);
    expect(await (await call("GET", "/agents/nix/machine-groups")).json()).toEqual({ groups: ["docker", "video"], given: true });
    expect(await (await call("GET", "/agents/nadine/machine-groups")).json()).toEqual({ groups: ["kvm"], given: true });
  });

  test("taken away: the helper asked for the list without it, the key gone with the last one, [security] with its last key", async () => {
    await add("docker");
    await add("video");
    expect(await (await remove("docker")).json()).toEqual({ ok: true, group: "docker", groups: ["video"], said: "Nix is out of this machine's docker group. Its commands are without it from the next one." });
    expect(helper.asked.at(-1)).toEqual(["video"]);
    expect(packText()).toBe(`${PACK}machine_groups = ["video"]\n`);
    await remove("video");
    expect(packText()).toBe(PACK);
    expect(loaded()).toEqual([]);
    expect(edits()).toContainEqual({ file: "config.toml", bytes: PACK.length, via: "machine_groups", removed: "video" });
    await add("kvm", "nadine");
    await remove("kvm", "nadine");
    expect(packText("nadine")).toBe(BARE);
  });

  test("its coding CLI stopped now, or at work and left to its next turn: said as it is", async () => {
    renewal = "now";
    expect(((await (await add("docker")).json()) as { said: string }).said).toBe(
      "Nix is in this machine's docker group now. Its coding CLI was stopped, and starts again at its next message: its commands hold it from then.",
    );
    renewal = "next-turn";
    expect(((await (await remove("docker")).json()) as { said: string }).said).toBe(
      "Nix is out of this machine's docker group. Its coding CLI is at work and starts again at its next turn: its own shell's commands are without it from then, and the ones run through Nouride's terminal (`exec`) already.",
    );
  });
});

describe("refused, the pack as it was and the helper not asked", () => {
  test("a group that administers the machine, one of Nouride's own, and no name at all", async () => {
    expect(await refusal(await add("sudo"))).toEqual({ status: 400, error: "Sudo is a group that administers this machine, and is never given to an agent." });
    expect(await refusal(await add("nr-creds"))).toEqual({ status: 400, error: "Nr-creds is one of Nouride's own groups, which it gives by its own rules and never by name." });
    expect((await add("no good")).status).toBe(400);
    expect((await call("POST", "/agents/nix/machine-groups", {})).status).toBe(400);
    expect((await call("DELETE", "/agents/nix/machine-groups")).status).toBe(400);
    expect(helper.asked).toEqual([]);
    expect(packText()).toBe(PACK);
  });

  test("a group the machine does not have, one given already, one Nouride did not give, and an agent that is not there", async () => {
    expect(await refusal(await add("lxd"))).toEqual({ status: 400, error: "This machine has no group named lxd." });
    await add("docker");
    expect(await refusal(await add("docker"))).toEqual({ status: 409, error: "nix is in this machine's docker group already." });
    expect(await refusal(await remove("video"))).toEqual({
      status: 404,
      error: "video is not a group Nouride gave nix. One given to its user by hand on the machine is not Nouride's to take away.",
    });
    expect(await refusal(await add("docker", "ghost"))).toEqual({ status: 404, error: 'No agent called "ghost".' });
    expect((await call("GET", "/agents/ghost/machine-groups")).status).toBe(404);
    expect(helper.asked).toEqual([["docker"]]);
  });

  test("the helper's own refusal is the answer, in its words; an earlier release's helper is said to be one", async () => {
    helper.answer = groupsOf({ exitCode: 125, stdout: "", stderr: "nouride-run: docker is the group the daemon runs as, and an agent in it reads Nouride's secrets and its database\n" });
    expect(await refusal(await add("docker"))).toEqual({ status: 400, error: "Docker is the group the daemon runs as, and an agent in it reads Nouride's secrets and its database." });
    helper.answer = groupsOf({ exitCode: 125, stdout: "", stderr: "nouride-run: docker is not a group this helper hands out\n" });
    expect(await refusal(await add("docker"))).toEqual({
      status: 409,
      error: "The part of Nouride that runs as root is from an earlier release and gives no group of the machine's. Run the installer once as root, then ask again.",
    });
    expect(packText()).toBe(PACK);
    expect(loaded()).toEqual([]);
    expect(renewed).toEqual([]);
  });

  test("where the agents share Nouride's own user there is no user to put in a group, and the list says none is given", async () => {
    await mount({ users: false });
    expect(await refusal(await add("docker"))).toEqual({
      status: 409,
      error: "On this install the agents run as Nouride's own user, so there is no user of the agent's to put in a group. Give the group to the account Nouride runs as, on the machine itself.",
    });
    expect(await (await call("GET", "/agents/nix/machine-groups")).json()).toEqual({ groups: [], given: false });
    expect(packText()).toBe(PACK);
  });

  test("a pack that cannot be written: the helper asked for the list as it was, so no group is held that the pack does not show", async () => {
    chmodSync(join(dir, "agents", "nix"), 0o555);
    try {
      const res = await add("docker");
      expect(res.status).toBe(400);
      expect(helper.asked).toEqual([["docker"], []]);
      expect(loaded()).toEqual([]);
      expect(renewed).toEqual([]);
    } finally {
      chmodSync(join(dir, "agents", "nix"), 0o755);
    }
  });

  test("a change is an admin's: an operator's account lists and is refused the rest", async () => {
    const login = await call("POST", "/auth/login", { username: "oli", password: "operator-password-1" });
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect((await call("GET", "/agents/nix/machine-groups", undefined, cookie)).status).toBe(200);
    expect((await add("docker", "nix", cookie)).status).toBe(403);
    expect((await remove("docker", "nix", cookie)).status).toBe(403);
    expect(helper.asked).toEqual([]);
  });
});

describe("whether the machine has a group, read from its own list", () => {
  test("named there or not; a file that cannot be read says nothing", () => {
    const file = join(dir, "group");
    writeFileSync(file, "root:x:0:\ndocker:x:998:gading\nvideo:x:44:\n");
    expect(machineHasGroup("docker", file)).toBe(true);
    expect(machineHasGroup("dock", file)).toBe(false);
    expect(machineHasGroup("gading", file)).toBe(false);
    expect(machineHasGroup("docker", join(dir, "absent"))).toBeNull();
  });
});
