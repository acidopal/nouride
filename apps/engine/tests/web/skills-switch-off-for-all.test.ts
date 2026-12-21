/**
 * One agent's switch for a skill that is off for every agent. Saved, it promised a prompt the skill never reached: the
 * page keeps that switch closed, and an agent that switches its own skills with `nouride skills on` reaches the same
 * route, so the route says no too.
 */

import { afterAll, expect, test } from "bun:test";
import { Hono } from "hono";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { registerSkillRoutes } from "@/modules/web/control/routes/skills.ts";

const root = mkdtempSync(join(tmpdir(), "nouride-skills-switch-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("switching on a skill that is off for every agent is refused and nothing is saved; switching another on is saved", async () => {
  const agentsDir = join(root, "agents");
  for (const name of ["github", "slides"]) {
    mkdirSync(join(agentsDir, "skills", name), { recursive: true });
    writeFileSync(join(agentsDir, "skills", name, "SKILL.md"), `---\nname: ${name}\ndescription: ${name}.\n---\nDo it.\n`);
  }
  const saved: Record<string, boolean>[] = [];
  const app = new Hono<{ Variables: { principal: unknown } }>();
  app.use("*", async (c, next) => {
    c.set("principal", { kind: "user", actor: "gading", role: "operator" });
    await next();
  });
  registerSkillRoutes(app as never, {
    ctx: { config: { daemon: { agentsDir }, skills: { off: ["github"] } } },
    registry: { get: (id: string) => (id === "nouva" ? { dir: join(agentsDir, "nouva"), config: { id, skills: {} } } : undefined), all: () => [], reload: async () => {} },
    settings: { saveAgentSkills: async (input: { changes: Record<string, boolean> }) => (saved.push(input.changes), { ok: true }) },
  } as never);
  const switched = (name: string, enabled: boolean) => app.request(`/skills/${name}/agents/nouva`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled }) });

  const refused = await switched("github", true);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: expect.stringContaining('"github" is off for every agent ([skills] off in config.toml)'), plain: "github is off for every agent. Turn it back on in the Skills Workshop first." });
  expect(saved).toEqual([]);
  // Off is still its to say, and any other skill either way.
  expect((await switched("github", false)).status).toBe(200);
  expect((await switched("slides", true)).status).toBe(200);
  expect(saved).toEqual([{ github: false }, { slides: true }]);
});
