/**
 * Four agents and their sign-ins, over the real store, a migrated database and real files (`setup/agent-copies.ts`):
 * only the browsers open on the machine are stood in for. What an agent asks in a chat, and a person's answer, are
 * `tools/agent-copy.test.ts`'s own.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AgentRegistry } from "@nouride/persona";
import { openDatabase } from "@nouride/runtime";
import type { GlobalConfig } from "@nouride/shared";
import { firstCopiesState } from "@/commons/daemon-state.ts";
import { DaemonStateStore } from "@/commons/daemon-state.store.ts";
import { migrate } from "@/db/index.ts";
import { AgentCopies, type Brought } from "@/modules/setup/agent-copies.ts";
import { SignInStore } from "@/modules/setup/sign-ins.store.ts";
import { fakeAgent, tempDir } from "./helpers.ts";

const NAMES: Record<string, string> = { nouva: "Nouva", nestor: "Nestor", nexa: "Nexa", nash: "Nash" };
export const X = { site: "x.com", account: "@nouride_ai" };
export const PROFILE = "browser/profiles/x-nouride";
const COOKIES = "Default/Network/Cookies";

export function signInBench() {
  const root = tempDir("sign-ins");
  const db = openDatabase(join(root, "nouride.db"));
  migrate(db);
  const store = new SignInStore(db);
  const agents = Object.entries(NAMES).map(([id, displayName]) => ({ ...fakeAgent(), config: { ...fakeAgent().config, id, displayName } }));
  const registry = { get: (id: string) => agents.find((one) => one.config.id === id), enabled: () => agents };
  /** The profiles somebody has a browser open on, by agent and place. */
  const open = new Set<string>();
  let clock = Date.UTC(2026, 11, 23);
  const at = (agent: string, path: string) => join(root, "workspace", "private", agent, path);
  const put = (agent: string, path: string, words = "") => {
    mkdirSync(dirname(at(agent, path)), { recursive: true });
    writeFileSync(at(agent, path), words);
  };
  /** The daemon as it starts, over the same install: what it does not keep there, the next one does not know. */
  const start = () =>
    new AgentCopies({
      registry,
      signIns: store,
      workspaceDir: join(root, "workspace"),
      audit: { record: () => {} },
      browsers: () => [...open].map((value, index) => ({ pid: 4242 + index, value })),
      now: () => (clock += 1_000),
      closesWithinMs: 0,
      firstCopies: firstCopiesState(new DaemonStateStore(db)),
    });
  return {
    /** What the daemon's own wiring is given of it (`boot/agent-copies.ts`): the browsers are then this machine's. */
    built: () => ({ registry: registry as unknown as AgentRegistry, stores: { signIns: store, audit: { record: () => {} }, state: new DaemonStateStore(db) }, config: { daemon: { workspaceDir: join(root, "workspace") } } as unknown as GlobalConfig }),
    store,
    at,
    put,
    start,
    signedIn: (agent: string, words: string, profile = PROFILE) => put(agent, `${profile}/${COOKIES}`, words),
    /** What of a browser there is at an agent, or null. */
    has: (agent: string, profile = PROFILE) => (existsSync(at(agent, `${profile}/${COOKIES}`)) ? readFileSync(at(agent, `${profile}/${COOKIES}`), "utf8") : null),
    opens: (agent: string, profile = PROFILE) => void open.add(at(agent, profile)),
    closes: () => open.clear(),
    /** The sign-ins written down for an agent: the site, its place, and whether its copy still waits. */
    listed: (agent: string) =>
      store
        .all()
        .filter((row) => row.agentId === agent)
        .map((row) => `${row.site} ${row.place}${row.signedInAt === 0 ? " (waits)" : ""}`)
        .sort(),
    /** A copy asked for by the agent that gets it, and allowed: its question, and what came of it. */
    copied: async (copies: AgentCopies, by: string, thing: { site: string; account: string }, from?: string): Promise<{ question: string | null; came: Brought[] }> => {
      const plan = await copies.plan({ by, thing, to: [], ...(from ? { from } : {}) });
      if ("refused" in plan) throw new Error(plan.refused);
      return { question: plan.question, came: await copies.give(plan, by) };
    },
    dispose: () => {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
