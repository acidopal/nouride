/**
 * Background jobs — what is running, what came of what ended, what it printed, and how to stop it. A job is its chat's:
 * read and stopped by whoever may open that conversation (`job-rows.ts`).
 */

import { statFile } from "@nouride/runtime";
import type { BackgroundJob, BackgroundJobDetail } from "@nouride/wire";
import { fileResponse } from "../file-response.ts";
import { jobRow, jobWhole, listJobs, readsJob } from "../job-rows.ts";
import type { ControlApp, ControlDeps } from "../types.ts";
import { readerOf } from "../whose.ts";

/** How the id of what a coding CLI left running begins (`cliLeftId`): no job of the store's. */
const CLI_ROW = "cli:";

/** The most of a log an answer carries: a build's is megabytes, and this is JSON. The rest is downloaded. */
const LOG_SHOWN = 20_000;

export function registerJobRoutes(control: ControlApp, deps: ControlDeps): void {
  const readerIn = (principal: Parameters<typeof readerOf>[0]) => readerOf(principal, deps.ctx.config.people);

  control.get("/jobs", async (c) => {
    if (!deps.jobs) return c.json({ error: "background jobs are not enabled" }, 501);
    // `limit` past the default 20, up to the store's cap; `all=1` every row retention has left — `nouride jobs --all` and
    // Helpers (0.8.12). `agent`: those it started and those it was asked.
    const limit = Number(c.req.query("limit"));
    const agentId = c.req.query("agent");
    return c.json({
      jobs: await listJobs(deps, readerIn(c.get("principal")), {
        ...(agentId ? { agentId } : {}),
        ...(c.req.query("all") === "1" ? { all: true } : Number.isInteger(limit) && limit > 0 ? { limit } : {}),
      }),
    } satisfies { jobs: BackgroundJob[] });
  });

  control.get("/jobs/:id", async (c) => {
    if (!deps.jobs) return c.json({ error: "background jobs are not enabled" }, 501);
    const id = c.req.param("id");
    const found = await jobWhole(deps, readerIn(c.get("principal")), id);
    return found ? c.json(found satisfies BackgroundJobDetail) : c.json({ error: "no such job", id }, 404);
  });

  control.get("/jobs/:id/log", async (c) => {
    if (!deps.jobs) return c.json({ error: "background jobs are not enabled" }, 501);
    const id = c.req.param("id");
    const reader = readerIn(c.get("principal"));
    const job = deps.jobs.getSnapshot(id);
    if (!job || !readsJob(deps, reader, job)) return c.json({ error: id.startsWith(CLI_ROW) ? "a coding CLI's own work: Nouride keeps no log of it" : "no such job", id }, 404);
    // Whole, as a file to keep: every character of a long build's, which the answer below cuts.
    if (c.req.query("download") === "1") {
      const file = statFile(job.logPath);
      if (!file) return c.json({ error: "this job printed nothing", id }, 404);
      return fileResponse(job.logPath, file.size, c.req.header("range"), { "content-type": "text/plain; charset=utf-8", "content-disposition": `attachment; filename="${id}.log"`, "cache-control": "no-store", "x-content-type-options": "nosniff" });
    }
    return c.json({ id, job: (await jobRow(deps, reader, id))!, log: await deps.jobs.tail(id, LOG_SHOWN) } satisfies { id: string; job: BackgroundJob; log: string });
  });

  control.post("/jobs/:id/kill", (c) => {
    if (!deps.jobs) return c.json({ error: "background jobs are not enabled" }, 501);
    const id = c.req.param("id");
    const principal = c.get("principal");
    if (id.startsWith(CLI_ROW)) return c.json({ error: "a coding CLI's own work, which Nouride did not start: it ends by itself, or with its CLI", plain: "Its agent's coding app started this itself, so it ends there. Ask the agent to stop it.", id }, 409);
    const job = deps.jobs.getSnapshot(id);
    // Answered as a job that is not running, as one that is not there is.
    if (job && !readsJob(deps, readerIn(principal), job)) return c.json({ error: "not running", id }, 409);
    return deps.jobs.kill(id, principal.actor)
      ? c.json({ ok: true, id } satisfies { ok: true; id: string })
      : c.json({ error: "not running", id }, 409);
  });
}
