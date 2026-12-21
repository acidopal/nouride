/**
 * The learning pass for an agent a coding CLI answers on an install with no model provider (a subscription and no API
 * key): the person picked that CLI's model for everything the agent does, so the pass asks the CLI, in words. It asked
 * a provider that was not there, warned of it at every turn that might have taught the agent something, and learned
 * nothing.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { addLogSink, LLMError } from "@nouride/shared";
import { SIDE_CALL_FAILED } from "@/modules/llm/side-trouble.ts";
import { learning, recovered, removeTempDirs } from "./harness.ts";

afterEach(removeTempDirs);

const ON_CLI = (h: ReturnType<typeof learning>) => Object.assign(h.agent.config, { external: { cli: "claude-code" }, llm: { ...h.agent.config.llm, provider: "" } });

describe("the learning pass, for an agent on a coding CLI with no model of Nouride's", () => {
  test("asks its coding CLI, every call of it, and warns of nothing", async () => {
    const h = learning({ throughCli: true });
    ON_CLI(h);
    const warned: string[] = [];
    addLogSink((entry) => void (entry.level === "warn" && entry.component.startsWith("reflection") && warned.push(entry.message)));
    await h.engine.observe(recovered("s1"));
    await h.engine.observe(recovered("s2"));
    expect(h.asked.length).toBeGreaterThan(0);
    expect(h.throughCli.calls).toBe(h.asked.length);
    expect(warned).toEqual([]);
  });

  test("an agent a model answers is asked of that model: never a CLI", async () => {
    const h = learning({ throughCli: true });
    await h.engine.observe(recovered("s1"));
    await h.engine.observe(recovered("s2"));
    expect(h.asked.length).toBeGreaterThan(0);
    expect(h.throughCli.calls).toBe(0);
  });

  test("one on a coding CLI whose pack still names a model is asked of the install's model, on the install's provider: never the one its pack kept", async () => {
    const h = learning({ throughCli: true, install: { provider: "main", model: "m-default" } });
    Object.assign(h.agent.config, { external: { cli: "claude-code" }, llm: { ...h.agent.config.llm, provider: "old", model: "left-over", smallModel: "left-small" } });
    await h.engine.observe(recovered("s1"));
    await h.engine.observe(recovered("s2"));
    expect(h.asked.length).toBeGreaterThan(0);
    expect(h.throughCli.calls).toBe(0);
    expect([...new Set(h.profiles)]).toEqual(["main"]);
    expect([...new Set(h.asked.map((one) => one.model))]).toEqual(["m-default"]);
  });

  test("and on an install that names no model, of its CLI: its pack's `[llm]` is not a model of these calls", async () => {
    const h = learning({ throughCli: true });
    Object.assign(h.agent.config, { external: { cli: "claude-code" }, llm: { ...h.agent.config.llm, provider: "old", model: "left-over" } });
    await h.engine.observe(recovered("s1"));
    await h.engine.observe(recovered("s2"));
    expect(h.asked.length).toBeGreaterThan(0);
    expect(h.throughCli.calls).toBe(h.asked.length);
  });

  test("an agent on a model that names no profile is a mistake, as before: nothing is asked of anything", async () => {
    const h = learning({ throughCli: true });
    Object.assign(h.agent.config, { llm: { ...h.agent.config.llm, provider: "" } });
    await h.engine.observe(recovered("s1"));
    await h.engine.observe(recovered("s2"));
    expect([h.asked.length, h.throughCli.calls]).toEqual([0, 0]);
  });
});

describe("a learning pass whose model cannot answer", () => {
  test("for a reason that will not pass, it is written down for the agent's page; for one that may, it is not", async () => {
    const noted: unknown[] = [];
    addLogSink((entry) => void (entry.component === "llm.side-call" && entry.level === "warn" && noted.push([entry.message, entry.agent_id, entry.data?.job])));
    const refused = new LLMError("401 Unauthorized: invalid api key", 401, { failure: { class: "auth", action: "stop", alertOperator: true, operatorHint: "" } });
    const pass = async (fails: Error) => {
      const h = learning({ fails });
      await h.engine.observe(recovered("s1"));
      await h.engine.observe(recovered("s2"));
      expect(h.asked.length).toBeGreaterThan(0);
      return h.asked.length;
    };
    const calls = await pass(refused);
    expect(noted).toEqual(Array.from({ length: calls }, () => [SIDE_CALL_FAILED, "nouva", "learning"]));
    await pass(new LLMError("503 overloaded", 503));
    expect(noted).toHaveLength(calls);
  });
});
