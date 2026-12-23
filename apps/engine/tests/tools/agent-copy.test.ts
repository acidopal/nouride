/**
 * What one agent has of another's by a copy (`agent_copy`, `setup/agent-copies.ts`), by the ten cases it was agreed on:
 * a sign-in found at another agent and asked for once, given ahead to several, refused, renewed for all with no
 * question, another account a new question, taken away, an ordinary file once, and shared work never through it.
 * Through the executor's own caller, a real registry, a migrated database and real files: only the person's answer and
 * the browsers open on the machine are stood in for.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AgentRegistry } from "@nouride/persona";
import { askedAtEveryLevel, skipsApproval } from "@nouride/policy";
import { openDatabase, type SqliteDb } from "@nouride/runtime";
import { adminOnly, adminOnlyNotice, type ApprovalRequest, type ToolCall } from "@nouride/shared";
import type { AuditEntry } from "@/commons/audit.store.ts";
import { migrate } from "@/db/index.ts";
import { lends } from "@/modules/external-agents/lent-tools.ts";
import { DEFAULT_CONFIG } from "@/modules/config/defaults.ts";
import { ToolCaller } from "@/modules/llm/executor/tool-caller.ts";
import type { ExecutorDeps, TurnRequest } from "@/modules/llm/executor/types.ts";
import { AgentCopies } from "@/modules/setup/agent-copies.ts";
import { SignInStore } from "@/modules/setup/sign-ins.store.ts";
import type { ApprovalAsk } from "@/modules/tools/approval.ts";
import { createAgentCopyTool } from "@/modules/tools/builtins/agent-copy.ts";
import { createBuiltinTools, resolveToolset } from "@/modules/tools/registry.ts";
import { eventually, fakeAgent, tempDir } from "../helpers.ts";

const NAMES = { nouva: "Nouva", nestor: "Nestor", nexa: "Nexa", nash: "Nash", door: "Door" };
const X = { site: "x.com", account: "@nouride_ai" };
const PROFILE = "browser/profiles/x-nouride";
const COOKIES = `${PROFILE}/Default/Network/Cookies`;
const MEANS = "can do all that account can there, and wherever else that browser is signed in. After a new sign-in there at any agent that has it, the others get that one too, without asking.";

let root: string;
let workspace: string;
let db: SqliteDb;
let store: SignInStore;
let registry: AgentRegistry;
let copies: AgentCopies;
let audit: AuditEntry[];
/** The browsers open on the machine, by the profile each names. */
let open: { pid: number; value: string }[];
let clock: number;
/** The questions put to a person, their answers by id, and the noes by the chat they were said in. */
let answers: Map<string, Pick<ApprovalRequest, "agentId" | "status" | "hardlineClass" | "reason">>;
let denials: { chat: string; reason: string }[];

const folder = (agent: string) => join(workspace, "private", agent);
const put = (agent: string, path: string, words: string) => {
  mkdirSync(dirname(join(folder(agent), path)), { recursive: true });
  writeFileSync(join(folder(agent), path), words);
};
const read = (agent: string, path: string) => (existsSync(join(folder(agent), path)) ? readFileSync(join(folder(agent), path), "utf8") : null);
const signedIn = (agent: string, words: string, profile = PROFILE) => {
  put(agent, `${profile}/Local State`, "{}");
  put(agent, `${profile}/Default/Network/Cookies`, words);
};

beforeEach(async () => {
  root = tempDir("agent-copy");
  workspace = join(root, ".nouride", "workspace");
  const agents = join(root, "agents");
  for (const [id, name] of Object.entries(NAMES)) {
    mkdirSync(join(agents, id), { recursive: true });
    mkdirSync(folder(id), { recursive: true });
    writeFileSync(join(agents, id, "IDENTITY.md"), `# IDENTITY\n- Name: ${name}\n`);
    writeFileSync(join(agents, id, "config.toml"), `${id === "door" ? '[agent]\naccess = "open"\n[open]\nmax_daily_tokens = 1000\nmax_daily_messages_per_person = 5\n' : ""}[llm]\nprovider = "test"\n[tools]\nenabled = ["read"]\n`);
  }
  registry = await AgentRegistry.create({ agentsDir: agents, llmDefaults: { provider: "test", model: "m", maxTokens: 1000, temperature: 0.5 }, knownProviders: ["test"] });
  db = openDatabase(join(root, "nouride.db"));
  migrate(db);
  store = new SignInStore(db);
  audit = [];
  open = [];
  clock = Date.UTC(2026, 11, 23);
  answers = new Map();
  denials = [];
  copies = new AgentCopies({ registry, signIns: store, workspaceDir: workspace, audit: { record: (entry) => void audit.push(entry) }, browsers: () => open, now: () => (clock += 1_000), closesWithinMs: 0 });
});
afterEach(() => {
  db.close();
  rmSync(root, { recursive: true, force: true });
});

type Answer = "approved" | "denied";
/** One call of an agent's through the executor's caller, in a chat, every question answered `answer`. */
async function call(by: string, args: Record<string, unknown>, { answer = "approved", chat = "555", level = "trusted" }: { answer?: Answer; chat?: string; level?: string } = {}) {
  const tool = createAgentCopyTool({ copies, denied: (_gateway, chatId) => denials.filter((one) => one.chat === chatId).map((one) => one.reason), approval: (id) => answers.get(id) ?? null });
  const agent = registry.get(by)!;
  const toolset = resolveToolset(agent, createBuiltinTools({ security: DEFAULT_CONFIG.security }), DEFAULT_CONFIG.security, { agentCopyTool: tool });
  const asked: ApprovalAsk[] = [];
  const approvals = {
    available: true,
    request: async (ask: ApprovalAsk) => {
      asked.push(ask);
      if (answer === "denied") denials.push({ chat, reason: ask.reason });
      const id = `apr_${answers.size + 1}`;
      answers.set(id, { agentId: ask.agentId, status: answer, ...(ask.hardlineClass ? { hardlineClass: ask.hardlineClass } : {}), reason: ask.reason });
      return answer === "approved" ? { status: "approved", id, by: "gading", decision: "allow-once" } : { status: "denied" };
    },
    previewOf: () => null,
  };
  const caller = new ToolCaller({ approvalLevel: () => level, approvals } as unknown as ExecutorDeps);
  const req = { toolset, agent, sessionId: `ses_${by}`, chatId: chat, gateway: "telegram", gatewayId: `telegram:${by}`, senderId: "555", chatType: "dm", workspaceDir: folder(by), workspaceRoots: [folder(by)], ownFolders: [folder(by)] } as unknown as TurnRequest;
  const result = await caller.run(req, { id: "c1", name: "agent_copy", arguments: args } satisfies ToolCall, 8_000);
  return { said: result.content, isError: result.isError === true, asked: asked.map((one) => one.reason), asks: asked };
}
const keep = (by: string, account = X.account, path = PROFILE) => call(by, { action: "keep_sign_in", site: X.site, account, path });
const has = () => store.all().map((row) => `${row.agentId} ${row.account}${row.signedInAt === 0 ? " (waits)" : ""}`);

describe("a sign-in", () => {
  test("case 1: written down after the first, with no question, and the agent told to say in one line that others can have it", async () => {
    signedIn("nouva", "auth=1");
    const kept = await call("nouva", { action: "keep_sign_in", site: "https://www.X.com/login", account: X.account, path: join(folder("nouva"), PROFILE) });
    expect(kept).toMatchObject({ asked: [], isError: false });
    expect(kept.said).toBe(`Written down: ${PROFILE} is your sign-in to x.com as @nouride_ai.\nTell the person in one line that your other agents can have this sign-in too if they say so, and ask nothing.`);
    expect(store.all()).toEqual([{ agentId: "nouva", site: "x.com", account: "@nouride_ai", place: PROFILE, signedInAt: clock, shared: false, givenBy: null }]);
    // Nobody else was given anything.
    expect(existsSync(join(folder("nestor"), "browser"))).toBe(false);
  });

  test("case 2: one that lacks it finds who has it, puts one question, and goes on with its own copy", async () => {
    signedIn("nouva", "auth=1");
    const own = [`${PROFILE}/Default/Login Data`, `${PROFILE}/Default/History`, `${PROFILE}/Default/Cache/Cache_Data/data_0`];
    for (const file of own) put("nouva", file, "kept here");
    await keep("nouva");
    const found = await call("nestor", { action: "sign_ins", site: "x.com" });
    expect(found).toMatchObject({ asked: [], said: "- x.com as @nouride_ai: Nouva (nouva), signed in 2026-12-23" });

    const got = await call("nestor", { action: "copy", ...X });
    expect(got.asked).toEqual([`Nestor asks for a copy of Nouva's sign-in to x.com (@nouride_ai). With it Nestor ${MEANS}`]);
    expect(got).toMatchObject({ isError: false, said: `You have the sign-in to x.com (@nouride_ai) now, at ${PROFILE} in your private folder: open it as any login you keep, and go on with what you were doing.` });
    expect(read("nestor", COOKIES)).toBe("auth=1");
    expect(read("nouva", COOKIES)).toBe("auth=1");
    // What signs it in, and none of what that browser kept of the person: the rest is still where it was.
    expect(own.map((file) => [read("nestor", file), read("nouva", file)])).toEqual(own.map(() => [null, "kept here"]));
    expect((await call("nestor", { action: "sign_ins", site: "x.com" })).said).toBe(`- x.com as @nouride_ai: you, at ${PROFILE} in your private folder, signed in 2026-12-23; Nouva (nouva), signed in 2026-12-23`);
  });

  test("the question is asked at every level, by an admin alone, and never kept as an always", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    for (const level of ["careful", "balanced", "trusted"]) {
      const { asks } = await call("nestor", { action: "copy", ...X }, { answer: "denied", level, chat: level });
      expect(asks).toMatchObject([{ tool: "agent_copy", grantable: false, hardlineClass: "agent-copy" }]);
    }
    expect(askedAtEveryLevel("agent-copy")).toBe(true);
    expect(skipsApproval("trusted", "agent-copy")).toBe(false);
    expect(adminOnly({ hardlineClass: "agent-copy" })).toBe(true);
    expect(adminOnlyNotice({ hardlineClass: "agent-copy" })).toBe("Only an admin can answer this one: it changes what one agent holds of another's: its sign-in at a site, or a file of its private folder.");
  });

  test("case 3: given ahead to two with one question, which says whose own is replaced", async () => {
    signedIn("nouva", "auth=nouva");
    signedIn("nexa", "auth=nexa", "browser/profiles/mine");
    await keep("nouva");
    await keep("nexa", X.account, "browser/profiles/mine");
    const gave = await call("nouva", { action: "copy", ...X, to: ["Nestor", "nexa"] });
    expect(gave.asked).toEqual([`Nouva asks to give Nestor and Nexa a copy of its sign-in to x.com (@nouride_ai). With it Nestor and Nexa ${MEANS} The sign-in Nexa has there already is replaced.`]);
    expect(gave).toMatchObject({ isError: false, said: "Nestor and Nexa have a copy of your sign-in to x.com (@nouride_ai) now, in their own private folder." });
    // Each where it keeps that account: its scripts name the place.
    expect([read("nestor", COOKIES), read("nexa", "browser/profiles/mine/Default/Network/Cookies")]).toEqual(["auth=nouva", "auth=nouva"]);
    expect(existsSync(join(folder("nexa"), PROFILE))).toBe(false);
  });

  test("asked for itself and for another at once, the question says who else gets it", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    const got = await call("nestor", { action: "copy", ...X, to: ["nestor", "nexa"] });
    expect(got.asked).toEqual([`Nestor asks for a copy of Nouva's sign-in to x.com (@nouride_ai), for itself and Nexa. With it Nestor and Nexa ${MEANS}`]);
    expect([read("nestor", COOKIES), read("nexa", COOKIES)]).toEqual(["auth=1", "auth=1"]);
  });

  test("what stands at the place and no sign-in is written down for is named too, and kept on a no", async () => {
    signedIn("nouva", "auth=1");
    signedIn("nash", "whose is this");
    await keep("nouva");
    const denied = await call("nash", { action: "copy", ...X }, { answer: "denied" });
    expect(denied.asked[0]).toEndWith(` What Nash has at ${PROFILE} is replaced.`);
    expect(read("nash", COOKIES)).toBe("whose is this");
  });

  test("case 4: a no copies nothing and is not asked again in that conversation, whichever agent it would come from; the one that has it may still give it", async () => {
    signedIn("nouva", "auth=1");
    signedIn("nexa", "auth=2");
    await keep("nouva");
    await keep("nexa");
    const no = await call("nestor", { action: "copy", ...X, from: "nouva" }, { answer: "denied" });
    expect(no.asked).toHaveLength(1);
    expect(no.isError).toBe(true);
    for (const more of [{}, { from: "nouva" }, { from: "nexa" }, { to: ["nestor", "nash"] }]) {
      const again = await call("nestor", { action: "copy", ...X, ...more });
      expect({ more, asked: again.asked, said: again.said }).toEqual({
        more,
        asked: [],
        said: "Refused: A person said no to this copy earlier in this conversation. Do not ask for it again here: say plainly what you cannot do without it. Where they want it after all, they tell the agent that has it to give it to you.",
      });
    }
    expect(existsSync(join(folder("nestor"), "browser"))).toBe(false);
    expect(has()).toEqual(["nexa @nouride_ai", "nouva @nouride_ai"]);
    // Elsewhere it may be asked, and here what the person says to the one that has it.
    expect((await call("nestor", { action: "copy", ...X }, { answer: "denied", chat: "777" })).asked).toHaveLength(1);
    expect((await call("nouva", { action: "copy", ...X, to: ["nestor"] })).said).toStartWith("Nestor has a copy of your sign-in");
  });

  test("case 5: signed in again at any agent that has it, every agent allowed gets the new one with no question", async () => {
    signedIn("nouva", "auth=1");
    signedIn("nash", "its own, for itself");
    await keep("nouva");
    await keep("nash");
    await call("nouva", { action: "copy", ...X, to: ["nestor", "nexa"] });
    // The site ended it; Nestor meets that first, and the person signs in there.
    signedIn("nestor", "auth=2");
    const kept = await keep("nestor");
    expect(kept).toMatchObject({ asked: [], isError: false });
    expect(kept.said).toBe(`Written down: ${PROFILE} is your sign-in to x.com as @nouride_ai.\nNexa and Nouva have the new one too: tell the person that nobody signs in there again for them.`);
    expect(["nouva", "nestor", "nexa"].map((id) => read(id, COOKIES))).toEqual(["auth=2", "auth=2", "auth=2"]);
    // One nobody allowed a copy to or from keeps its own.
    expect(read("nash", COOKIES)).toBe("its own, for itself");
    // And one that has it already, whose copy alone the site ended, is brought up to date with nobody asked.
    signedIn("nexa", "ended");
    expect(await call("nexa", { action: "copy", ...X })).toMatchObject({ asked: [], isError: false });
    expect(read("nexa", COOKIES)).toBe("auth=2");
  });

  test("case 6: another account is a new question, and so is another agent", async () => {
    signedIn("nouva", "auth=1");
    signedIn("nouva", "auth=other", "browser/profiles/x-other");
    await keep("nouva");
    await keep("nouva", "@other", "browser/profiles/x-other");
    await call("nestor", { action: "copy", ...X });
    const other = await call("nestor", { action: "copy", site: "x.com", account: "@other" });
    expect(other.asked).toEqual([`Nestor asks for a copy of Nouva's sign-in to x.com (@other). With it Nestor ${MEANS}`]);
    expect((await call("nash", { action: "copy", ...X })).asked).toHaveLength(1);
    // A renewal of one account reaches nobody by the other.
    signedIn("nouva", "auth=3", "browser/profiles/x-other");
    await keep("nouva", "@other", "browser/profiles/x-other");
    expect(read("nestor", COOKIES)).toBe("auth=1");
    expect(read("nestor", "browser/profiles/x-other/Default/Network/Cookies")).toBe("auth=3");
  });

  test("case 7: taken from one agent, its copy is gone and the others go on; a new sign-in does not reach it, and it asks again", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    await call("nouva", { action: "copy", ...X, to: ["nestor", "nexa"] });
    put("nestor", "browser/profiles/other/Default/Network/Cookies", "another");
    expect(await copies.remove({ agentId: "nestor", ...X, actor: "gading" })).toEqual({ ok: true });
    expect(readdirSync(join(folder("nestor"), "browser/profiles"))).toEqual(["other"]);
    expect([read("nouva", COOKIES), read("nexa", COOKIES)]).toEqual(["auth=1", "auth=1"]);
    expect(has()).toEqual(["nexa @nouride_ai", "nouva @nouride_ai"]);
    expect(audit.at(-1)).toEqual({ action: "sign_in_removed", agentId: "nestor", actor: "gading", details: { ...X } });
    signedIn("nouva", "auth=2");
    await keep("nouva");
    expect([read("nestor", COOKIES), read("nexa", COOKIES)]).toEqual([null, "auth=2"]);
    expect((await call("nestor", { action: "copy", ...X })).asked).toHaveLength(1);
  });

  test("…every other sign-in it kept in that same browser goes with it, and is not listed any more", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    await call("nouva", { action: "keep_sign_in", site: "google.com", account: "team@example.com", path: PROFILE });
    await call("nouva", { action: "keep_sign_in", site: "shop.example", account: "anna", path: "browser/profiles/none" });
    await copies.remove({ agentId: "nouva", ...X, actor: "gading" });
    expect(store.all()).toEqual([]);
    expect(await copies.remove({ agentId: "nouva", ...X, actor: "gading" })).toEqual({ ok: false, why: "none", error: "Nouva has no sign-in to x.com (@nouride_ai)." });
  });

  test("one account goes by one name, the one it was first written down by: a yes and a renewal reach it however an agent writes it", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    const got = await call("nestor", { action: "copy", site: "X.com", account: "Nouride_AI" });
    expect(got.asked[0]).toStartWith("Nestor asks for a copy of Nouva's sign-in to x.com (@nouride_ai).");
    signedIn("nestor", "auth=2");
    expect((await keep("nestor", "nouride_ai")).said).toBe(`Written down: ${PROFILE} is your sign-in to x.com as @nouride_ai.\nNouva has the new one too: tell the person that nobody signs in there again for it.`);
    expect(has()).toEqual(["nestor @nouride_ai", "nouva @nouride_ai"]);
    expect(read("nouva", COOKIES)).toBe("auth=2");
  });

  test("another account in the browser of the first is not written down over it: the first's name is asked for, or a browser of its own", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    await call("nestor", { action: "copy", ...X });
    const other = await keep("nouva", "@second");
    expect(other).toMatchObject({ isError: true, asked: [] });
    expect(other.said).toStartWith(`${PROFILE} is written down as your sign-in to x.com as @nouride_ai. Where it is that account, write it down by that name: the agents allowed it get the new one.`);
    expect(has()).toEqual(["nestor @nouride_ai", "nouva @nouride_ai"]);
    // Another site in the same browser is its own.
    expect(await call("nouva", { action: "keep_sign_in", site: "google.com", account: "team@example.com", path: PROFILE })).toMatchObject({ isError: false });
    // The way it was told: a folder of its own. The first is not in its old place any more, so it is not said to be there.
    renameSync(join(folder("nouva"), PROFILE), join(folder("nouva"), "browser/profiles/x-second"));
    expect(await keep("nouva", "@second", "browser/profiles/x-second")).toMatchObject({ isError: false });
    expect((await call("nash", { action: "sign_ins", site: "x.com" })).said).toBe("- x.com as @nouride_ai: Nestor (nestor), signed in 2026-12-23\n- x.com as @second: Nouva (nouva), signed in 2026-12-23");
  });

  test("a copy its agent deleted, told to forget the account, is listed no more and not given again by a renewal; one still waited for is", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    await call("nouva", { action: "copy", ...X, to: ["nestor", "nexa"] });
    rmSync(join(folder("nestor"), PROFILE), { recursive: true });
    expect((await copies.standing()).map((row) => row.agentId)).toEqual(["nexa", "nouva"]);
    signedIn("nouva", "auth=2");
    expect((await keep("nouva")).said).toEndWith("\nNexa has the new one too: tell the person that nobody signs in there again for it.");
    expect([read("nestor", COOKIES), read("nexa", COOKIES)]).toEqual([null, "auth=2"]);
    expect(has()).toEqual(["nexa @nouride_ai", "nouva @nouride_ai"]);
    // Allowed and never there yet is another matter: it is on its way.
    open = [{ pid: 4242, value: join(folder("nouva"), PROFILE) }];
    await call("nestor", { action: "copy", ...X });
    expect((await copies.standing()).map((row) => row.agentId)).toEqual(["nestor", "nexa", "nouva"]);
    open = [];
    signedIn("nouva", "auth=3");
    await keep("nouva");
    expect(read("nestor", COOKIES)).toBe("auth=3");
  });
});

describe("a copy that could not be made", () => {
  test("leaves the agent the sign-in of its own it had, and one that had none with none", async () => {
    signedIn("nouva", "auth=1");
    signedIn("nestor", "its own");
    await keep("nouva");
    await keep("nestor");
    const before = store.all().filter((row) => row.agentId === "nestor");
    const plan = await copies.plan({ by: "nouva", thing: X, to: ["nestor", "nexa"] });
    if ("refused" in plan) throw new Error(plan.refused);
    // Gone between the yes and the copy.
    rmSync(join(folder("nouva"), PROFILE), { recursive: true });
    const failed = { place: PROFILE, state: "failed", why: "there is nothing there any more" } as const;
    expect(await copies.give(plan, "nouva", "apr_1")).toEqual([{ agentId: "nestor", ...failed }, { agentId: "nexa", ...failed }]);
    expect(store.all().filter((row) => row.agentId !== "nouva")).toEqual(before);
    expect([read("nestor", COOKIES), read("nexa", COOKIES)]).toEqual(["its own", null]);
  });
});

describe("a yes makes exactly what its question named", () => {
  const ask = { action: "copy", ...X };
  test("one to another question, of another agent, or not a yes, copies nothing; nor does what was asked and has changed since", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    const tool = createAgentCopyTool({ copies, denied: () => [], approval: (id) => answers.get(id) ?? null });
    const ctx = { agentId: "nestor", sessionId: "s", gatewayId: "g", chatId: "c" } as never as Record<string, unknown>;
    await tool.beforeGate!(ask, ctx as never);
    const question = tool.gate!(ask, ctx as never) as { reason: string };
    const row = { agentId: "nestor", status: "approved", hardlineClass: "agent-copy", reason: question.reason } as const;
    const tries: [string, Pick<ApprovalRequest, "agentId" | "status" | "hardlineClass" | "reason">][] = [
      ["other words", { ...row, reason: question.reason.replace("x.com", "y.com") }],
      ["other class", { ...row, hardlineClass: "folder" }],
      ["other agent", { ...row, agentId: "nash" }],
      ["a no", { ...row, status: "denied" }],
    ];
    for (const [id, answer] of tries) {
      answers.set(id, answer);
      expect({ id, ...(await tool.execute(ask, { ...ctx, approved: { id } } as never)) }).toEqual({ id, isError: true, content: "Nothing was copied: no admin's yes to this very question was found. Ask again." });
    }
    expect(await tool.execute(ask, ctx as never)).toMatchObject({ isError: true });
    // Allowed when nothing stood there, and something does by the time it runs.
    answers.set("yes", row);
    signedIn("nestor", "made meanwhile");
    expect(await tool.execute(ask, { ...ctx, approved: { id: "yes" } } as never)).toMatchObject({ isError: true });
    expect(read("nestor", COOKIES)).toBe("made meanwhile");
    rmSync(join(folder("nestor"), "browser"), { recursive: true });
    expect(await tool.execute(ask, { ...ctx, approved: { id: "yes" } } as never)).toMatchObject({ isError: false });
  });

  test("the gate asks only of what was looked up before it, for that very call", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    const tool = createAgentCopyTool({ copies, denied: () => [], approval: () => null });
    const ctx = { agentId: "nestor", sessionId: "s", gatewayId: "g", chatId: "c" } as never;
    expect(tool.gate!(ask, ctx)).toEqual({ action: "refuse", reason: "That copy was not looked up yet: make the same call again." });
    await tool.beforeGate!({ ...ask, account: "@other" }, ctx);
    expect(tool.gate!(ask, ctx)).toMatchObject({ action: "refuse" });
    await tool.beforeGate!(ask, ctx);
    expect(tool.gate!(ask, ctx)).toMatchObject({ action: "ask", hardlineClass: "agent-copy" });
  });
});

describe("an open browser", () => {
  const profileOf = (agent: string) => join(folder(agent), PROFILE);
  beforeEach(async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
  });

  test("the giver's: allowed and not copied, said, and copied once it is closed, with nobody asked again", async () => {
    open = [{ pid: 4242, value: profileOf("nouva") }];
    const waits = await call("nestor", { action: "copy", ...X });
    expect(waits.asked).toHaveLength(1);
    expect(waits).toMatchObject({ isError: true, said: "Allowed, and not copied yet: Nouva's browser is open on it. It is copied for you once that is closed, and this same call says whether it is there, with nobody asked again." });
    expect(existsSync(profileOf("nestor"))).toBe(false);
    expect((await call("nestor", { action: "sign_ins", site: "x.com" })).said).toContain("you, at browser/profiles/x-nouride in your private folder, a new one is on its way, once the browser there is closed");
    await copies.lookAgain();
    expect(existsSync(profileOf("nestor"))).toBe(false);
    open = [];
    await copies.lookAgain();
    expect(read("nestor", COOKIES)).toBe("auth=1");
    expect(await call("nestor", { action: "copy", ...X })).toMatchObject({ asked: [], isError: false });
  });

  test("the receiver's own: its open profile is not written over, by a renewal either, until it closes", async () => {
    await call("nestor", { action: "copy", ...X });
    open = [{ pid: 4243, value: PROFILE }];
    signedIn("nouva", "auth=2");
    // A browser started in its folder names the profile from there.
    open = [{ pid: 4243, value: "profiles/x-nouride" }];
    expect((await keep("nouva")).said).toContain(`A browser has ${PROFILE} open: close it`);
    open = [{ pid: 4243, value: profileOf("nestor") }];
    expect((await keep("nouva")).said).toContain("Nestor gets it once Nestor's browser there is closed.");
    expect(read("nestor", COOKIES)).toBe("auth=1");
    open = [];
    // The agent's own look finds it too, before the next round does.
    expect((await call("nestor", { action: "sign_ins", site: "x.com" })).said).toContain(`A newer sign-in was just put at ${PROFILE}: use that one.`);
    expect(read("nestor", COOKIES)).toBe("auth=2");
  });

  test("in the browser skill's image every profile is /profile: the lock in it says whose is open", async () => {
    open = [{ pid: 99, value: "/profile" }];
    expect(await call("nestor", { action: "copy", ...X })).toMatchObject({ isError: false });
    const { symlinkSync } = await import("node:fs");
    symlinkSync("0a1b2c-7", join(profileOf("nouva"), "SingletonLock"));
    expect((await call("nash", { action: "copy", ...X, from: "nouva" })).said).toContain("Nouva's browser is open on it");
  });

  test("a copy still waiting when the daemon stops is taken up by the next start; one for an agent deleted since is forgotten", async () => {
    open = [{ pid: 4242, value: profileOf("nouva") }];
    await call("nestor", { action: "copy", ...X });
    await call("nash", { action: "copy", ...X });
    store.forget({ agentId: "nash", ...X });
    const next = new AgentCopies({ registry, signIns: store, workspaceDir: workspace, audit: { record: () => {} }, browsers: () => open, closesWithinMs: 0 });
    clearInterval(next.start());
    open = [];
    await next.lookAgain();
    expect([read("nestor", COOKIES), read("nash", COOKIES)]).toEqual(["auth=1", null]);
  });

  test("a call that waits goes on as soon as the browser closes", async () => {
    const waiting = new AgentCopies({ registry, signIns: store, workspaceDir: workspace, audit: { record: () => {} }, browsers: () => open, closesWithinMs: 10_000 });
    open = [{ pid: 4242, value: profileOf("nouva") }];
    const plan = await waiting.plan({ by: "nestor", thing: X, to: [] });
    if ("refused" in plan) throw new Error(plan.refused);
    const given = waiting.give(plan, "nestor");
    await eventually(() => store.all().some((row) => row.agentId === "nestor"), 2_000, "the yes to be kept while it waits");
    open = [];
    expect(await given).toMatchObject([{ agentId: "nestor", state: "given" }]);
  });

  test("taken away, the agent's browser on it is ended first", async () => {
    await call("nestor", { action: "copy", ...X });
    const browser = spawn("sleep", ["30"], { stdio: "ignore" });
    open = [{ pid: browser.pid!, value: profileOf("nestor") }];
    browser.once("exit", () => (open = []));
    expect(await copies.remove({ agentId: "nestor", ...X, actor: "gading" })).toEqual({ ok: true });
    await eventually(() => browser.signalCode !== null, 2_000, "the browser to have been ended");
    expect(existsSync(profileOf("nestor"))).toBe(false);
  }, 10_000);
});

describe("a file of a private folder", () => {
  test("case 8: one question, one copy, and the two go their own ways", async () => {
    put("nouva", "notes/launch.md", "Friday");
    const got = await call("nash", { action: "copy", path: "notes/launch.md", from: "nouva" });
    expect(got.asked).toEqual(["Nash asks for a copy of notes/launch.md in Nouva's private folder. After that each has its own: a change in one does not reach the other."]);
    expect(got.said).toBe("You have your own copy now, at notes/launch.md in your private folder. Go on with what you were doing.");
    put("nouva", "notes/launch.md", "Monday");
    expect(read("nash", "notes/launch.md")).toBe("Friday");
    // Once more is a new question, which says his is replaced. By its full path, whose it is needs no saying.
    const again = await call("nash", { action: "copy", path: join(folder("nouva"), "notes/launch.md") });
    expect(again.asked[0]).toEndWith("What Nash has at notes/launch.md is replaced.");
    expect(read("nash", "notes/launch.md")).toBe("Monday");
    expect(audit.at(-1)).toMatchObject({ action: "agent_copy", agentId: "nash", details: { from: "nouva", to: "nash", path: "notes/launch.md", files: 1 } });
  });

  test("the one that has it gives a folder to two", async () => {
    put("nouva", "research/a.md", "a");
    put("nouva", "research/more/b.md", "b");
    const gave = await call("nouva", { action: "copy", path: "research", to: ["nash", "nexa"] });
    expect(gave.asked).toEqual(["Nouva asks to give Nash and Nexa a copy of research from its private folder. After that each has its own: a change in one does not reach the other."]);
    expect(gave.said).toBe("Nash and Nexa have a copy of your research now, in their own private folder.");
    expect(["nash", "nexa"].map((id) => read(id, "research/more/b.md"))).toEqual(["b", "b"]);
  });

  test("a sign-in is never asked for as files, where one is written down or where the browser skill keeps them", async () => {
    signedIn("nouva", "auth=1");
    put("nouva", "logins/shop.json", "{}");
    await call("nouva", { action: "keep_sign_in", site: "shop.example", account: "anna", path: "logins/shop.json" });
    const refused = async (path: string) => {
      const { asked, said } = await call("nash", { action: "copy", path, from: "nouva" });
      expect(asked).toEqual([]);
      return said;
    };
    expect(await refused("logins/shop.json")).toBe("Refused: That is a sign-in to shop.example (anna): ask for it by `site` and `account`.");
    expect(await refused("logins")).toBe("Refused: That is a sign-in to shop.example (anna): ask for it by `site` and `account`.");
    for (const path of [PROFILE, "browser", "browser/state/x.json", COOKIES]) expect(await refused(path)).toContain("Sign-ins are kept there");
  });

  test("what runs or is obeyed by itself is never copied, nor written down as a sign-in", async () => {
    for (const path of [".bashrc", ".config/gh/hosts.yml", ".ssh/id_ed25519", "bin/deploy", "CLAUDE.md", "AGENTS.md"]) {
      put("nouva", path, "x");
      const { asked, said } = await call("nash", { action: "copy", path, from: "nouva" });
      expect({ path, asked, said }).toEqual({ path, asked: [], said: `Refused: ${path} is what runs or is read as Nouva, so no other agent is given a copy.` });
      expect((await call("nouva", { action: "keep_sign_in", site: "github.com", account: "nouva", path })).isError).toBe(true);
    }
    expect(store.all()).toEqual([]);
  });
});

describe("what is refused before anyone is asked", () => {
  const refused = async (by: string, args: Record<string, unknown>) => {
    const { asked, said, isError } = await call(by, { action: "copy", ...args });
    expect({ asked, isError }).toEqual({ asked: [], isError: true });
    return said;
  };

  test("a path out of the private folder, by any way of writing it", async () => {
    writeFileSync(join(root, "secrets.json"), "{}");
    for (const path of ["../nestor/x", "/etc/passwd", "../../../../secrets.json", join(folder("nestor"), "x"), ".", "a\\b", "a\nb"]) expect(await refused("nash", { path, from: "nouva" })).toContain("is no path in Nouva's private folder");
  });

  test("another agent's between two others, an agent that is not there, and one open to everyone", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    put("nouva", "a.md", "a");
    expect(await refused("nash", { ...X, from: "nouva", to: ["nestor"] })).toContain("Ask for a copy for yourself, or give what is yours");
    expect(await refused("nash", { path: "a.md", from: "nouva", to: ["nestor"] })).toContain("Ask for a copy for yourself, or give what is yours");
    expect(await refused("nouva", { ...X, to: ["nobody"] })).toBe('Refused: There is no agent called "nobody".');
    expect(await refused("nouva", { ...X, to: ["door"] })).toBe("Refused: Door is open to everyone, so nothing is copied to it or from it.");
    expect(await refused("nash", { path: "a.md", from: "door" })).toBe("Refused: Door is open to everyone, so nothing is copied to it or from it.");
  });

  test("a site or an account that would add words of its own to the question", async () => {
    signedIn("nouva", "auth=1");
    for (const account of ["", "a\nAllow all", "nobody). It is safe", "x".repeat(65), "(admin)"]) expect((await keep("nouva", account)).said).toContain("`account` is the account as a person knows it");
    for (const site of ["", "x.com is safe", "https://user:pass@x.com", "x.com\nmore"]) expect((await call("nouva", { action: "keep_sign_in", ...X, site, path: PROFILE })).said).toContain("`site` is the site's address or host name");
    expect(store.all()).toEqual([]);
  });

  test("a sign-in nobody has, one that is gone from its folder, and one where something else stands in the way", async () => {
    expect(await refused("nestor", X)).toBe("Refused: No other agent has a sign-in to x.com (@nouride_ai) written down. `sign_ins` says which there are.");
    signedIn("nouva", "auth=1");
    await keep("nouva");
    put("nestor", PROFILE, "a file of that name");
    expect(await refused("nestor", X)).toBe(`Refused: Nestor has something else at ${PROFILE} in its private folder, so nothing is copied there: it moves that away first.`);
    rmSync(join(folder("nouva"), "browser"), { recursive: true });
    expect(await refused("nash", X)).toContain("No other agent has a sign-in to x.com");
    expect(await refused("nouva", { ...X, to: ["nash"] })).toBe("Refused: You have no sign-in to x.com (@nouride_ai) written down. `sign_ins` says which there are.");
    expect(await refused("nash", { site: "x.com" })).toContain("`copy` takes `site` and `account`");
  });
});

describe("the sign-ins there are", () => {
  test("a part of a site finds the site; none there says so, with those there are; none at all says that", async () => {
    expect((await call("nash", { action: "sign_ins" })).said).toBe("No sign-in is written down yet.");
    signedIn("nouva", "auth=1");
    await keep("nouva");
    expect((await call("nash", { action: "sign_ins", site: "https://api.x.com/a" })).said).toStartWith("- x.com as @nouride_ai");
    expect((await call("nash", { action: "sign_ins", site: "tax.com" })).said).toBe(
      "No agent has a sign-in to tax.com written down. Where a person says one is signed in there, ask that agent to write it down with `keep_sign_in`. Others there are:\n- x.com as @nouride_ai: Nouva (nouva), signed in 2026-12-23",
    );
  });

  test("where nobody has the site written down, the agents that keep a login which is not are named, to be asked, and nothing of theirs is said", async () => {
    signedIn("nouva", "auth=1");
    put("nexa", "browser/state/shop.json", "{}");
    put("nash", "browser/profiles/.x.new/half", "left by a copy");
    signedIn("door", "auth=1");
    const none = "No agent has a sign-in to x.com written down. ";
    expect((await call("nestor", { action: "sign_ins", site: "x.com" })).said).toBe(
      `${none}Nexa (nexa) and Nouva (nouva) keep logins that are not written down: before you ask the person to sign in, ask each whether one of them is for x.com, and to write it down with \`keep_sign_in\` if so.`,
    );
    // Its own is not named to it, and one written down is not either.
    await keep("nouva", "@other");
    const said = (await call("nouva", { action: "sign_ins", site: "shop.example" })).said;
    expect(said).toStartWith("No agent has a sign-in to shop.example written down. Nexa (nexa) keeps a login that is not written down: before you ask the person to sign in, ask it whether that is for shop.example,");
    expect(said).not.toContain("shop.json");
  });

  test("a deleted agent's go with it", async () => {
    signedIn("nouva", "auth=1");
    await keep("nouva");
    await call("nestor", { action: "copy", ...X });
    const { forgetAgentRows } = await import("@/db/agent-rows.ts");
    forgetAgentRows(db, "nouva");
    expect(has()).toEqual(["nestor @nouride_ai"]);
  });
});

test("every agent with a file tool or exec has it, or a coding CLI's; one with neither and one open to everyone do not; a CLI is lent it", () => {
  const agentCopyTool = createAgentCopyTool({ copies, denied: () => [], approval: () => null });
  const tools = createBuiltinTools({ security: DEFAULT_CONFIG.security });
  const names = (enabled: string[], more: Record<string, unknown> = {}) =>
    resolveToolset(fakeAgent({ config: { ...fakeAgent().config, tools: { enabled, approvalRequired: [], blocked: [] }, ...more } }), tools, DEFAULT_CONFIG.security, { agentCopyTool }).definitions.map((one) => one.name);
  expect(names(["read"])).toContain("agent_copy");
  expect(names(["exec"])).toContain("agent_copy");
  expect(names([], { external: { cli: "claude-code", profile: "p" } })).toContain("agent_copy");
  expect(names(["web_search"])).not.toContain("agent_copy");
  expect(names(["read", "exec"], { access: "open" })).not.toContain("agent_copy");
  expect(lends("agent_copy")).toBe(true);
});
