/**
 * An agent's row on the Agents page, opened: the number of its background jobs leads to them. A chat and a mission in
 * the same list could be pressed and the number could not, so what it counted was looked for by hand. Pressed, Helpers
 * opens on that agent's running work, a row for each it counted: one Nouride started, one asked of it by another
 * agent, and one its coding app left running by itself.
 */

import { expect, test } from "bun:test";
import type { BackgroundJob } from "@nouride/wire";
import { ok, TWO_AGENTS } from "./automation-fixtures.ts";
import { answer, dom, renderPage, useMountHarness } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const running = (over: Partial<BackgroundJob> & { id: string }): BackgroundJob => ({
  agentId: "nix", gatewayId: "telegram:nix", chatId: "555", command: "bun test", kind: "command", cwd: "/srv/work", status: "running", pid: 1, exitCode: null,
  startedAt: Date.now() - 60_000, endedAt: null, logBytes: 0, logUpdatedAt: null, processAlive: true, ...over,
});
const COUNTED = [
  running({ id: "job_build" }),
  running({ id: "job_review", agentId: "nouva", kind: "ask", ask: { agent: "nix", task: "Read the change." } }),
  running({ id: "cli:nix:4242", command: "bun run dev", cli: "Claude Code", cwd: "", pid: null }),
];
const box = TWO_AGENTS["/status"].body as { agents: ({ id: string; activity?: object } & Record<string, unknown>)[] };
/** The two agents, Nix with this many jobs at work. */
const withJobs = (jobs: number) =>
  ok({ ...box, agents: box.agents.map((agent) => (agent.id === "nix" ? { ...agent, activity: { ...agent.activity, activity: jobs > 0 ? "working" : "idle", jobs } } : agent)) });

const opened = async (host: HTMLElement) => {
  const line = () => host.querySelector<HTMLElement>('[data-agent-row="nix"] [data-agent-line]');
  await eventually(() => line() !== null, 3_000, "the agent's row");
  line()!.click();
  await eventually(() => host.querySelector('[data-agent-row="nix"] [data-agent-actions]') !== null, 2_000, "it opened");
  return host.querySelector<HTMLElement>('[data-agent-row="nix"] [data-agent-actions]')!;
};

test("pressed, it opens Helpers on that agent's running work, with a row for every one it counted", async () => {
  dom.happyDOM.setViewport({ width: 1440, height: 900 });
  // What the daemon lists for this agent holds what has ended too: the page opens on what runs.
  const ended = running({ id: "job_old", status: "succeeded", endedAt: Date.now() - 30_000, processAlive: null });
  answer({
    ...TWO_AGENTS,
    "/status": withJobs(3),
    "/jobs?agent=nix": ok({ jobs: [...COUNTED, ended] }),
    ...Object.fromEntries(COUNTED.map((one) => [`/jobs/${encodeURIComponent(one.id)}`, ok({ job: one, steps: [] })])),
    "/retention": ok({ windows: { log: 3, audit: 30, cronRuns: 30, jobLogs: 14, sessions: 30 } }),
  });
  try {
    await renderPage("/agents", async (host, app) => {
      const link = (await opened(host)).querySelector<HTMLAnchorElement>('a[href*="/jobs"]')!;
      expect(link.textContent?.trim()).toBe("3 background jobs");
      link.click();
      await eventually(() => host.querySelectorAll("a[data-job]").length === 3, 3_000, "a row for each");
      expect([app.location(), app.search()]).toEqual(["/jobs", { tab: "running", agent: "nix" }]);
      expect([...host.querySelectorAll<HTMLElement>("a[data-job]")].map((row) => row.dataset.job).sort()).toEqual(COUNTED.map((one) => one.id).sort());
      expect(host.querySelector('main [role="tab"][aria-selected="true"]')?.textContent).toBe("Running3");
      expect(host.querySelector('main button[aria-label^="Agent"], main [aria-haspopup="listbox"]')?.textContent).toContain("Nix");
    });
  } finally {
    dom.happyDOM.setViewport({ width: 1024, height: 768 });
  }
});

test("one is said as one, and none is not said at all", async () => {
  const seen: (string | undefined)[] = [];
  for (const jobs of [1, 0]) {
    answer({ ...TWO_AGENTS, "/status": withJobs(jobs) });
    await renderPage("/agents", async (host) => {
      seen.push((await opened(host)).querySelector('a[href*="/jobs"]')?.textContent?.trim());
    });
  }
  expect(seen).toEqual(["1 background job", undefined]);
});
