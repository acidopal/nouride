/**
 * The ring in a coding-CLI agent's chat header (`LimitRing`): the limit of the account it answers with now, and,
 * pressed, that account's windows and the accounts it goes on with. Asked for after a turn refused at a limit was the
 * first a person heard of one.
 *
 * Each case is a way it would mislead: a share or a colour that is not the account's, a full account shown as ready,
 * the accounts out of their order, a ring on an agent on a model, a request made for an agent that has none.
 */

import { describe, expect, test } from "bun:test";
import type { AgentCliLimits } from "@nouride/wire";
import { answer, dom, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const NOW = Date.now();
const HOUR = 60 * 60_000;
const ok = (body: unknown) => ({ status: 200, body });
const STATUS = WIRE["/status"] as { agents: Record<string, unknown>[] } & Record<string, unknown>;
/** An agent's row as the daemon writes it for one a coding CLI answers (`AgentExternal`): only such an agent is asked for. */
const onCli = (agent: Record<string, unknown>) => ({ ...agent, external: { cli: "claude-code", profile: "default", name: "Claude Code" } });
/** The agents, the fixture's one on a coding CLI. */
const CLI_STATUS = ok({ ...STATUS, agents: STATUS.agents.map(onCli) });
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const windowOf = (id: string, label: string, used: number, resetsAt: number) => ({ id, label, windows: [{ usedPercent: used, minutes: 300, resetsAt }] });

function limits(used: number, more: Partial<AgentCliLimits> = {}): AgentCliLimits {
  const team = { limits: [windowOf("five_hour", "5-hour", used, NOW + 2 * HOUR), windowOf("seven_day", "Weekly", 31, NOW + 72 * HOUR)] };
  return {
    cli: "claude-code",
    cliName: "Claude Code",
    account: "team",
    shown: { usedPercent: used, resetsAt: NOW + 2 * HOUR },
    accounts: [
      { name: "team", use: team, at: NOW - 60_000, share: used, freeAt: null },
      { name: "gading", use: { limits: [windowOf("five_hour", "5-hour", 12, NOW + HOUR)] }, at: NOW - 60_000, share: 12, freeAt: null },
      { name: "rina", use: null, at: null, share: 0, freeAt: NOW + 3 * HOUR },
    ],
    ...more,
  };
}

/** The share written inside the header's ring. */
const inside = (button: Element) => button.querySelector("[data-ring-share]")?.textContent?.trim();
const ring = (host: HTMLElement) => host.querySelector<HTMLButtonElement>("header button[data-limit-ring]");
const details = () => dom.document.querySelector('[role="dialog"][aria-label="Claude Code use"]') as unknown as HTMLElement | null;

describe("the limit ring in a coding-CLI agent's chat header", () => {
  test("the share of the account it answers with now; pressed, its windows and the accounts it goes on with, in order", async () => {
    answer({ "/status": CLI_STATUS, "/agents/nouva/cli-limits": ok(limits(62)) });
    const seen: Record<string, unknown> = {};
    await renderPage("/chat?agent=nouva", async (host) => {
      await eventually(() => ring(host) !== null, 3_000, "the ring");
      const button = ring(host)!;
      seen.ring = [button.dataset.limitRing, inside(button), button.textContent?.trim(), button.getAttribute("aria-label"), button.querySelector("[data-ring]")?.getAttribute("class")?.includes("text-secondary")];
      button.click();
      await eventually(() => details() !== null, 2_000, "the details");
      const panel = details()!;
      seen.account = panel.textContent?.includes("team");
      seen.windows = [...panel.querySelectorAll("[data-account-use] li")].map((row) => row.textContent?.trim()).slice(0, 2).map((line) => line?.split(",")[0]);
      seen.next = [...panel.querySelectorAll("[data-limit-next] li")].map((row) => row.textContent?.replace(/\s+/g, " ").trim());
      seen.brain = panel.querySelector('a[href$="/agents/nouva/brain"]')?.textContent?.trim();
    });
    // The share inside the ring, nothing beside it.
    expect(seen.ring).toEqual(["62", "62", "62", "Claude Code use: 62%, on the account team", true]);
    expect(seen.account).toBe(true);
    expect(seen.windows).toEqual(["5-hour62% used", "Weekly31% used"]);
    expect(seen.next).toEqual(["1gading12%, ready", `2rinafull, free at ${clock(NOW + 3 * HOUR)}`]);
    expect(seen.brain).toBe("Change its accounts on the Brain tab");
  });

  const tone = async (used: number) => {
    answer({ "/status": CLI_STATUS, "/agents/nouva/cli-limits": ok(limits(used)) });
    let seen: unknown = "unread";
    await renderPage("/chat?agent=nouva", async (host) => {
      await eventually(() => ring(host) !== null, 3_000, "the ring");
      const button = ring(host)!;
      const want = used >= 100 ? "text-error" : "text-warning";
      seen = [inside(button), button.querySelector("[data-ring-until]")?.textContent?.trim() ?? null, button.className.includes(want), button.querySelector("[data-ring]")?.getAttribute("class")?.includes(want)];
    });
    return seen;
  };

  test("amber from 80%", async () => {
    expect(await tone(85)).toEqual(["85", null, true, true]);
  });

  test("red when full, with when it starts again", async () => {
    expect(await tone(100)).toEqual(["100", `until ${clock(NOW + 2 * HOUR)}`, true, true]);
  });

  test("five hours past the time they started again: the ring is those five hours, empty, and its details say so", async () => {
    const begun = limits(0, { shown: { usedPercent: 0, resetsAt: null } });
    begun.accounts[0]!.use = { limits: [windowOf("five_hour", "5-hour", 51, NOW - 60_000), windowOf("seven_day", "Weekly", 16, NOW + 72 * HOUR)] };
    answer({ "/status": CLI_STATUS, "/agents/nouva/cli-limits": ok(begun) });
    const seen: unknown[] = [];
    await renderPage("/chat?agent=nouva", async (host) => {
      await eventually(() => ring(host) !== null, 3_000, "the ring");
      seen.push(inside(ring(host)!));
      ring(host)!.click();
      await eventually(() => details() !== null, 2_000, "the details");
      const rows = [...details()!.querySelectorAll("[data-account-use] li")].map((row) => row.textContent?.replace(/\s+/g, " ").trim());
      seen.push(rows[0], rows[1]);
    });
    expect(seen).toEqual(["0", "5-hourstarted again, not read since", "Weekly16% used, starts again in 3 days"]);
  });

  test("no ring while nothing of the account's use is known: no \"not known\" in the header", async () => {
    answer({ "/status": CLI_STATUS, "/agents/nouva/cli-limits": ok(limits(0, { shown: null })) });
    let shown: unknown = "unread";
    await renderPage("/chat?agent=nouva", async (host) => {
      await eventually(() => host.querySelector('header button[aria-label^="Model and effort"]') !== null, 3_000, "the header");
      shown = ring(host);
    });
    expect(shown).toBeNull();
  });

  /** `run` with every request for an agent's limits written down, by its address from `/agents/`. */
  const asking = async (run: (asked: string[]) => Promise<void>): Promise<string[]> => {
    const asked: string[] = [];
    const spy = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      const url = String(typeof input === "string" ? input : (input as Request).url);
      if (url.includes("/cli-limits")) asked.push(url.slice(url.indexOf("/agents/")));
      return (spy as typeof fetch)(input as RequestInfo, init);
    }) as typeof fetch;
    try {
      await run(asked);
    } finally {
      globalThis.fetch = spy;
    }
    return asked;
  };

  test("an agent on a model has no ring and is not asked for one: no 404 in the console of its chat", async () => {
    // The route answers 404 for an agent no coding CLI answers. Asked once per chat, that was an error line in the
    // browser's console on every conversation with such an agent.
    answer({ "/agents/nouva/cli-limits": { status: 404, body: { error: 'no agent "nouva" on a coding CLI here' } } });
    const seen = { ring: "unread" as unknown, request: "unread" };
    const asked = await asking(async () => {
      await renderPage("/chat?agent=nouva", async (host, app) => {
        await eventually(() => host.querySelector('header button[aria-label^="Model and effort"]') !== null, 3_000, "the header");
        // The agents are read and its name drawn from them: its row has said that no coding CLI answers it.
        await eventually(() => host.querySelector("header h2")?.textContent === "Nouva", 3_000, "the agent's name");
        seen.ring = ring(host);
        seen.request = app.queryClient.getQueryState(["cli-limits", "nouva"])?.fetchStatus ?? "none";
      });
    });
    // Never sent: by the page's own record of the request, and on the wire.
    expect(seen).toEqual({ ring: null, request: "idle" });
    expect(asked).toEqual([]);
  });

  test("a conversation opened by its address asks nothing until the agents say its agent is on a coding CLI, then that agent's", async () => {
    // The list of agents still on its way: the conversation has loaded and names its agent, and nothing says yet
    // whether a coding CLI answers it.
    answer({ "/agents/nouva/cli-limits": ok(limits(62)), "/status": { status: 200, body: null, hold: true } });
    let before: unknown[] = ["unread"];
    const asked = await asking(async (so) => {
      await renderPage("/chat/ses_1", async (host, app) => {
        // The conversation is read and its request for the limits made ready for its agent, not sent.
        await eventually(() => app.queryClient.getQueryState(["cli-limits", "nouva"]) !== undefined, 3_000, "the conversation's agent");
        before = [...so, app.queryClient.getQueryState(["cli-limits", "nouva"])?.fetchStatus];
        answer({ "/agents/nouva/cli-limits": ok(limits(62)), "/status": CLI_STATUS });
        // The request held above is let go of, and asked again: this time it is answered.
        await app.queryClient.cancelQueries({ queryKey: ["status"] });
        void app.queryClient.refetchQueries({ queryKey: ["status"] });
        await eventually(() => ring(host) !== null, 3_000, "the ring");
      });
    });
    expect(before).toEqual(["idle"]);
    expect(asked).toEqual(["/agents/nouva/cli-limits"]);
  });

  test("another agent's conversation, still on its way, is not headed by the first agent and asks nothing of it", async () => {
    const status = WIRE["/status"] as { agents: Record<string, unknown>[] } & Record<string, unknown>;
    const transcript = WIRE["/sessions/ses_1/turns"] as { session: Record<string, unknown> } & Record<string, unknown>;
    const two = { ...status, orchestrator: "nouva", agents: [onCli(status.agents[0]!), onCli({ ...status.agents[0]!, id: "rina", displayName: "Rina" })] };
    const theirs = { ...transcript, session: { ...transcript.session, agentId: "rina" } };
    // Nothing running in it: a turn at work would name its agent before the conversation has loaded.
    const rest = { "/status": ok(two), "/sessions/ses_1/live": ok({ turn: null, jobs: [] }), "/agents/rina/cli-limits": ok(limits(40)), "/agents/nouva/cli-limits": ok(limits(62)) };
    answer({ ...rest, "/sessions/ses_1/turns": { status: 200, body: null, hold: true } });
    const asked: string[] = [];
    const spy = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      const url = String(typeof input === "string" ? input : (input as Request).url);
      if (url.includes("/cli-limits")) asked.push(url.slice(url.indexOf("/agents/")));
      return (spy as typeof fetch)(input as RequestInfo, init);
    }) as typeof fetch;
    const seen = { waiting: "unread", ring: true, box: "unread", loaded: "" };
    try {
      await renderPage("/chat/ses_1", async (host, app) => {
        // The list of agents is there, the conversation is not: nobody's name, nobody's ring.
        await eventually(() => host.querySelector('header button[aria-label$="conversations"]') !== null, 3_000, "the header while it loads");
        await eventually(() => app.queryClient.getQueryData(["status"]) !== undefined, 3_000, "the agents");
        seen.waiting = host.querySelector("header h2")?.textContent ?? "";
        seen.ring = ring(host) !== null;
        seen.box = host.querySelector("textarea")?.getAttribute("placeholder") ?? "";
        answer({ ...rest, "/sessions/ses_1/turns": ok(theirs) });
        // The request held above is let go of, and asked again: this time it is answered.
        await app.queryClient.cancelQueries({ queryKey: ["transcript", "ses_1"] });
        void app.queryClient.refetchQueries({ queryKey: ["transcript", "ses_1"] });
        await eventually(() => ring(host) !== null, 3_000, "its own agent's ring");
        seen.loaded = host.querySelector("header h2")?.textContent ?? "";
      });
    } finally {
      globalThis.fetch = spy;
    }
    expect(seen).toEqual({ waiting: "", ring: false, box: "Message agent…", loaded: "Rina" });
    expect(asked).toEqual(["/agents/rina/cli-limits"]);
  });
});
