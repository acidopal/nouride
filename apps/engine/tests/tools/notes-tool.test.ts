/**
 * `notes`, the tool (0.7.26): a section per task through three actions, refusals said as the model can act on them, and
 * a helper or a peer turned away — the conversation's own agent is the one writer.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { removePath } from "@nouride/runtime";
import { childSessionId, sessionIdFor, type ToolContext } from "@nouride/shared";
import { NotesStore } from "@/modules/notes/store.ts";
import { workNotesCopy } from "@/modules/notes/tail.ts";
import { createNotesTool, planOnly } from "@/modules/tools/builtins/notes.ts";
import { tempDir } from "../helpers.ts";

const WHO = { agentId: "nouva", gatewayId: "whatsapp:nouva", chatId: "group-1" };
const ctx = (sessionId = sessionIdFor(WHO)) => ({ ...WHO, sessionId, gateway: "whatsapp", senderId: "u" }) as ToolContext;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removePath(dir);
});

function made() {
  const dir = tempDir("notes-tool");
  dirs.push(dir);
  const notes = new NotesStore(join(dir, "notes"));
  return { notes, tool: createNotesTool(notes) };
}

describe("notes", () => {
  test("write, view, remove — and what is not there is named", async () => {
    const { tool } = made();
    expect((await tool.execute({ action: "view" }, ctx())).content).toBe("No work notes in this conversation yet.");
    expect((await tool.execute({ action: "write", title: "Audit", body: "- Next: 31" }, ctx())).content).toBe('Noted "Audit".');
    expect((await tool.execute({ action: "write", title: "Audit", body: "- Next: 32" }, ctx())).content).toBe('Updated "Audit".');
    expect((await tool.execute({ action: "view" }, ctx())).content).toContain("## Audit\n- Next: 32");
    const missing = await tool.execute({ action: "remove", title: "Payments" }, ctx());
    expect(missing).toMatchObject({ isError: true, content: 'No task "Payments" in the notes. There is "Audit".' });
    expect((await tool.execute({ action: "remove", title: "audit" }, ctx())).content).toBe('Removed "Audit".');
  });

  test("a refusal from the store is the model's to act on, not a crash", async () => {
    const { tool } = made();
    const result = await tool.execute({ action: "write", title: "Deploy", body: "AKIAIOSFODNN7EXAMPLE wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" }, ctx());
    expect(result.isError).toBe(true);
    expect(result.content).toContain("never its value");
  });

  test("one piece of work is one task: said once a third is written, not when one is updated", async () => {
    const { tool } = made();
    expect(tool.definition.description).toContain("never in a new task per status, step or hour");
    const write = async (title: string) => (await tool.execute({ action: "write", title, body: "- Next: x" }, ctx())).content;
    expect(await write("Audit KK 1.1a")).toBe('Noted "Audit KK 1.1a".');
    expect(await write("OCR 52 PDF")).toBe('Noted "OCR 52 PDF".');
    const third = await write("STATUS 23:15 (latest)");
    expect(third).toContain('3 tasks in the notes now: "Audit KK 1.1a", "OCR 52 PDF", "STATUS 23:15 (latest)"');
    expect(third).toContain("its progress goes in its own section, under the same title");
    expect(await write("OCR 52 PDF")).toBe('Updated "OCR 52 PDF".');
  });

  test("past the size, each task's share is said with what to do", async () => {
    const { tool } = made();
    for (const title of ["Plan", "STATUS 23:15", "STATUS 00:30"]) {
      await tool.execute({ action: "write", title, body: `- Done: ${"page ".repeat(500)}` }, ctx());
    }
    const refused = await tool.execute({ action: "write", title: "STATUS 00:55", body: `- Done: ${"page ".repeat(500)}` }, ctx());
    expect(refused.isError).toBe(true);
    expect(refused.content).toMatch(/they hold 8192 \("Plan" 2KB, "STATUS 23:15" 2KB, "STATUS 00:30" 2KB, "STATUS 00:55" 2KB\)\./);
    expect(refused.content).toContain("merge the sections that are one");
  });

  test("a helper's turn is turned away — it says what to keep in its answer", async () => {
    const { tool, notes } = made();
    const result = await tool.execute({ action: "write", title: "Audit", body: "x" }, ctx(childSessionId(sessionIdFor(WHO), "sub")));
    expect(result).toMatchObject({ isError: true });
    expect(notes.tasks(WHO)).toEqual([]);
  });
});

/**
 * A plan was a tool of its own beside `notes`, whose words said the plan is kept with a task in these notes: two
 * schemas on every request for one place. It is `write` with `steps` now.
 */
describe("a task's plan, written with its notes", () => {
  const STEPS = [{ text: "check 1 to 30", state: "done" }, { text: "check 31 to 52", state: "active" }];

  test("a section and its plan in one call: both kept, the plan with that task, and both said", async () => {
    const { tool, notes } = made();
    await notes.write(WHO, "Payments", "- Next: the March file");
    const result = await tool.execute({ action: "write", title: "Audit", body: "- Next: 31", steps: STEPS }, ctx());
    expect(result.isError).toBe(false);
    expect(result.content).toStartWith('Noted "Audit".\n');
    expect(result.content).toContain('Kept with "Audit"');
    expect(result.content).toContain("2. [~] check 31 to 52");
    expect(notes.tasks(WHO).find((task) => task.title === "Audit")?.body).toBe("- Next: 31");
    expect(notes.plan(WHO)).toMatchObject({ task: "Audit", steps: STEPS });
    expect(result.metadata).toMatchObject({ task: "Audit", count: 2, done: 1 });
  });

  test("steps that cannot be kept leave the section as it was too", async () => {
    const { tool, notes } = made();
    await tool.execute({ action: "write", title: "Audit", body: "- Next: 31" }, ctx());
    const two = [{ text: "a", state: "active" }, { text: "b", state: "active" }];
    const refused = await tool.execute({ action: "write", title: "Audit", body: "- Next: 32", steps: two }, ctx());
    expect(refused).toMatchObject({ isError: true, content: "Only one step may be active at a time." });
    expect(notes.tasks(WHO)[0]?.body).toBe("- Next: 31");
    expect(notes.plan(WHO)).toBeUndefined();
  });

  test("steps alone go with the task they name; unnamed, they stay with the task they have, else the one written last", async () => {
    const { tool, notes } = made();
    await tool.execute({ action: "write", title: "Audit", body: "- Next: 31" }, ctx());
    await tool.execute({ action: "write", title: "Payments", body: "- Next: March" }, ctx());
    await tool.execute({ action: "write", steps: STEPS }, ctx());
    expect(notes.plan(WHO)?.task).toBe("Payments");
    await tool.execute({ action: "write", title: "Audit", steps: STEPS }, ctx());
    expect(notes.plan(WHO)?.task).toBe("Audit");
    // Written again with no title, after another task was written: it is still the audit's plan.
    await tool.execute({ action: "write", title: "Payments", body: "- Next: April" }, ctx());
    await tool.execute({ action: "write", steps: STEPS }, ctx());
    expect(notes.plan(WHO)?.task).toBe("Audit");
    // And nothing of either section was touched by a plan written alone.
    expect(notes.tasks(WHO).map((task) => task.body).sort()).toEqual(["- Next: 31", "- Next: April"]);
  });

  test("`steps` with no `action` is a plan written, and a `write` of nothing is refused by name", async () => {
    const { tool, notes } = made();
    expect((await tool.execute({ steps: STEPS }, ctx())).isError).toBe(false);
    expect(notes.plan(WHO)?.steps).toHaveLength(2);
    expect(await tool.execute({ action: "write", title: "Audit" }, ctx())).toMatchObject({ isError: true, content: "`write` needs a `body` (the task's whole section) or `steps` (its plan)." });
    // `steps` beside another action is not a plan to keep: the action is what was asked.
    expect((await tool.execute({ action: "view", steps: [{ text: "x", state: "active" }, { text: "y", state: "active" }] }, ctx())).isError).toBe(false);
    expect(notes.plan(WHO)?.steps).toHaveLength(2);
  });

  test("a helper holds it for the plan of its job: kept for its own session, shown back, and no section is written", async () => {
    const { tool, notes } = made();
    await tool.execute({ action: "write", title: "Audit", body: "- Next: 31", steps: [{ text: "the parent's step", state: "active" }] }, ctx());
    const helper = ctx(childSessionId(sessionIdFor(WHO), "sub"));
    expect((await tool.execute({ action: "view" }, helper)).content).toBe("No plan yet.");
    const written = await tool.execute({ steps: ["read the file", "count the rows", "say the count"] }, helper);
    expect(written).toMatchObject({ isError: false });
    expect(written.content).toContain("1. [ ] read the file");
    expect((await tool.execute({ action: "view" }, helper)).content).toContain("3. [ ] say the count");
    // A section with its plan is refused whole: its plan is not kept either.
    const both = await tool.execute({ action: "write", title: "Mine", body: "x", steps: ["only this"] }, helper);
    expect(both).toMatchObject({ isError: true, content: "Work notes are kept by the conversation's own agent. Say in your answer what is worth noting, and it keeps it." });
    expect((await tool.execute({ action: "view" }, helper)).content).toContain("3. [ ] say the count");
    expect((await tool.execute({ action: "remove", title: "Audit" }, helper)).isError).toBe(true);
    // The conversation's own are as they were.
    expect(notes.tasks(WHO).map((task) => task.title)).toEqual(["Audit"]);
    expect(notes.plan(WHO)?.steps).toEqual([{ text: "the parent's step", state: "active" }]);
  });

  test("as a helper and another agent's ask are told of it: the steps, and no word of notes they do not write", () => {
    const whole = createNotesTool().definition;
    const shown = planOnly(whole);
    expect(shown.name).toBe("notes");
    expect(Object.keys((shown.parameters as { properties: object }).properties)).toEqual(["steps"]);
    expect((shown.parameters as { required: string[] }).required).toEqual(["steps"]);
    expect(shown.description).toStartWith("The plan of this job, for work of three or more steps: the whole list each time");
    expect(shown.description).not.toContain("work notes");
    expect(shown.description).not.toContain("`write`");
    expect(JSON.stringify(shown.parameters)).not.toContain("`write`");
    // The whole tool says how a plan is written in the same words, once.
    expect(whole.description).toContain("A plan, for work of three or more steps, is `write` with `steps`, kept with its task (`title`; default the one written last): the whole list each time");
  });
});

describe("what a helper or a peer is handed", () => {
  test("the task the plan is kept with — not the group's other tasks", async () => {
    const { notes } = made();
    await notes.write(WHO, "Audit", "- Next: 31");
    await notes.write(WHO, "Mira's private errand", "- not for a helper");
    await notes.keepPlan(WHO, "Audit", [{ text: "check 31–52", state: "active" }]);
    const copy = workNotesCopy(notes, WHO)!;
    expect(copy).toContain("## Audit\n- Next: 31\nPlan (0/1 done):");
    expect(copy).not.toContain("private errand");
  });

  test("with no plan, the task written last; with no notes, nothing", async () => {
    const { notes } = made();
    expect(workNotesCopy(notes, WHO)).toBeUndefined();
    await notes.write(WHO, "First", "a");
    await notes.write(WHO, "Second", "b");
    expect(workNotesCopy(notes, WHO)).toContain("## Second");
  });
});
