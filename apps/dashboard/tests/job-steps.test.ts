/**
 * What a helper did, in a person's words (`modules/jobs/lib/steps.ts`), from lines as each coding app and Nouride's own
 * tools really write them.
 */

import { describe, expect, test } from "bun:test";
import type { JobStep } from "@nouride/wire";
import { saidSteps } from "@/modules/jobs/lib/steps";

type Call = { name?: string; text: string; outcome?: JobStep["outcome"]; result?: string; took?: number; about?: string; page?: string };

/** Calls one after another as the log holds them: each begun as the one before it ended, its result a step of its own. */
function log(...calls: Call[]): JobStep[] {
  let at = 1_000;
  let seq = 0;
  return calls.flatMap(({ name, text, outcome, result = "ok", took = 100, about, page }, n) => {
    const call: JobStep = { seq: (seq += 1), at, kind: "tool", text, callId: `c${n}`, ...(name ? { name } : {}), ...(about ? { about } : {}) };
    if (outcome === undefined) return [call];
    at += took;
    return [call, { seq: (seq += 1), at, kind: "tool_done", text: result, callId: `c${n}`, outcome, ...(name ? { name } : {}), ...(page ? { page } : {}) }];
  });
}
const ok = (text: string, name = text.split(" ")[0]!, more: Partial<Call> = {}): Call => ({ name, text, outcome: "ok", ...more });
const words = (steps: JobStep[], running = false) => saidSteps(steps, running).map((step) => step.words);

describe("a call in a person's words", () => {
  test.each<[string, string, string]>([
    // Nouride's own.
    ["read", "read /srv/skills/research/SKILL.md", "Read SKILL.md"],
    ["read", "read a.ts, b.ts +2 more", "Read 4 files"],
    ["exec", "exec sleep 90", "Ran a command"],
    ["ask_agent", 'ask_agent {"agent":"codex","task":"Say hi"}', "Asked codex"],
    ["web_search", "web_search bun release notes", "Searched the web"],
    ["web_fetch", "web_fetch 2 pages: a.example, b.example", "Read 2 web pages"],
    ["web_fetch", "web_fetch https://www.example.com/a/b?c=1", "Read a page on example.com"],
    ["notes", "plan step 3 of 8: the tests", "Wrote its plan"],
    ["memory", "memory last week's trip", "Looked in its memory"],
    ["mission", "mission", "Worked on a mission"],
    ["secret_save", "secret_save GITHUB_TOKEN", "Kept a credential"],
    // Claude Code.
    ["Bash", "git status --short", "Ran a command"],
    ["Read", "Read a.pdf (1 - 40)", "Read a.pdf"],
    ["Write", "Write first.txt", "Wrote first.txt"],
    ["Edit", "Edit src/x.html", "Changed x.html"],
    ["WebFetch", "Fetch https://nouride.com/docs", "Read a page on nouride.com"],
    ["Skill", "Load skill: research", "Read a skill"],
    ["ToolSearch", "ToolSearch", "Looked for a tool"],
    ["mcp__nouride__mission", "nouride: mission", "Worked on a mission"],
    ["mcp__nouride__ask_agent", 'nouride: ask_agent {"agent":"nouva"}', "Asked nouva"],
    ["mcp__github__create_issue", "github: create_issue", "Used github: create issue"],
    // Codex, which names the program that made the call and says the tool in its line.
    ["exec_command", "rg -n helpers docs", "Ran a command"],
    ["execute", "nouride: ask_agent", "Asked another agent"],
    ["search", "Web search", "Searched the web"],
    // Gemini.
    ["read_file", "File a.pdf", "Read a.pdf"],
    ["run_command", "ls -la", "Ran a command"],
    ["mcp_nouride_2441f750_ask_agent", "Run mcp_nouride_2441f750_ask_agent", "Asked another agent"],
    // Grok, which says a call by its tool's name alone, and another program's under one name for all.
    ["read_file", "read_file", "Read a file"],
    ["search_replace", "search_replace", "Changed a file"],
    ["grep", "grep", "Looked through the files"],
    ["search", "X search: nouride", "Searched the web"],
    ["use_tool", "use_tool", "Used a tool"],
  ])("%s, as %s", (name, text, said) => {
    expect(words(log(ok(text, name)))).toEqual([said]);
  });

  test("a file's name too long for a row is cut; the line under it has the path", () => {
    const path = `/srv/work/${"a-very-long-name-".repeat(5)}.md`;
    const [step] = saidSteps(log(ok(`read ${path}`)), false);
    expect(step!.words).toEndWith("…");
    expect(step!.words.length).toBeLessThanOrEqual("Read ".length + 48);
    expect(step!.lines).toEqual([`read ${path}`]);
  });
});

describe("what came of a call", () => {
  test("is in its words, its mark and its time: done, tried, at work, waiting for a yes, cut off", () => {
    const steps = [...log(ok("exec bun test", "exec", { took: 4_000 }), { name: "exec", text: "exec bun lint", outcome: "timed_out", result: "exec timed out · 30011ms (auto)", took: 30_000 }), { seq: 9, at: 40_000, kind: "tool", text: "exec git push", callId: "last", name: "exec" } satisfies JobStep];
    const seen = (running: boolean, more: JobStep[] = []) => saidSteps([...steps, ...more], running).map(({ words: said, state, ms }) => [said, state, ms]);
    const before = [["Ran a command", "ok", 4_000], ["Tried to run a command", "bad", 30_000]];
    expect(seen(true)).toEqual([...before, ["Running a command", "now", null]]);
    // One it had begun when it was cut off never came to its end.
    expect(seen(false)).toEqual([...before, ["Tried to run a command", "bad", null]]);
    const asks: JobStep = { seq: 10, at: 41_000, kind: "waiting", text: "waiting for approval", callId: "last" };
    expect(seen(true, [asks])).toEqual([...before, ["Waiting for a yes to run a command", "now", null]]);
    const done: JobStep = { seq: 11, at: 45_000, kind: "tool_done", text: "exec ok", callId: "last", name: "exec", outcome: "ok" };
    expect(seen(true, [asks, done])).toEqual([...before, ["Ran a command", "ok", 5_000]]);
  });

  test("a command that answered no is a step that went: its result is in the lines under it, without the tool's name again", () => {
    const [step] = saidSteps(log({ name: "exec", text: "exec grep -r helper docs", outcome: "exit", result: "exec exit 1 · 571ms (auto)" }), false);
    expect(step).toMatchObject({ words: "Ran a command", state: "ok", lines: ["exec grep -r helper docs", "→ exit 1 · 571ms (auto)"] });
  });

  test("the page a call made is with its step", () => {
    const page = "/artifacts/nix/report/index.html";
    expect(saidSteps(log(ok("write report/index.html", "write", { page })), false)[0]!.pages).toEqual([page]);
  });
});

describe("calls of one kind that follow each other", () => {
  test("are one step while they go well, with how many, all their lines and the time from the first to the last", () => {
    const steps = saidSteps(log(ok("read a.ts"), ok("read b.ts, c.ts"), ok("read d.ts", "read", { took: 700 }), ok("web_search one"), ok("web_search two"), ok("exec one"), ok("exec two")), false);
    expect(steps.map((step) => step.words)).toEqual(["Read 4 files", "Searched the web 2 times", "Ran 2 commands"]);
    expect(steps[0]).toMatchObject({ lines: ["read a.ts", "read b.ts, c.ts", "read d.ts"], ms: 900 });
    expect(new Set(steps.map((step) => step.key)).size).toBe(3);
  });

  test("a call that failed, and one with words of its own, stand by themselves", () => {
    const failed: Call = { name: "read", text: "read gone.ts", outcome: "failed", result: "read failed · 1ms" };
    expect(words(log(ok("read a.ts"), failed, ok("read b.ts"), ok("read c.ts")))).toEqual(["Read a.ts", "Tried to read gone.ts", "Read 2 files"]);
    const commands = log(ok("bun test", "Bash", { about: "run the tests" }), ok("ls", "Bash"), ok("ls -l", "Bash"));
    expect(words(commands)).toEqual(["Run the tests", "Ran 2 commands"]);
  });

  test("another program's tools are one step only where they are the same tool", () => {
    const issue = ok("github: create_issue", "mcp__github__create_issue");
    expect(words(log(issue, issue, ok("github: list_issues", "mcp__github__list_issues"), ok("use_tool"), ok("use_tool")))).toEqual(["Used github: create issue 2 times", "Used github: list issues", "Used a tool 2 times"]);
  });

  test("made at once, they end in any order: each result goes with its own call", () => {
    const call = (seq: number, callId: string, text: string): JobStep => ({ seq, at: seq * 1_000, kind: "tool", text, callId, name: "read" });
    const done = (seq: number, callId: string, outcome: JobStep["outcome"]): JobStep => ({ seq, at: seq * 1_000, kind: "tool_done", text: `read ${outcome}`, callId, name: "read", outcome });
    const steps = saidSteps([call(1, "a", "read a.ts"), call(2, "b", "read b.ts"), done(3, "b", "failed"), done(5, "a", "ok")], false);
    expect(steps.map(({ words: said, state, ms }) => [said, state, ms])).toEqual([["Read a.ts", "ok", 4_000], ["Tried to read b.ts", "bad", 1_000]]);
  });

  test("what an app calls thinking a call over is in the log alone, and takes no other call's result", () => {
    const steps = log(ok("Guardian Review", "think"), ok("rg -n helpers docs", "exec_command", { took: 300 }));
    expect(saidSteps(steps, false).map(({ words: said, ms }) => [said, ms])).toEqual([["Ran a command", 300]]);
    // A record from before calls had ids pairs them in the order they came.
    expect(words(steps.map(({ callId: _, ...step }) => step))).toEqual(["Ran a command"]);
  });
});
