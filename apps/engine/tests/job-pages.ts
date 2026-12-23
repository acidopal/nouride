/**
 * The Helpers page's rows read off a test's pipeline, as an admin reads them: over the jobs and the turns it really wrote.
 */

import type { BackgroundJob, BackgroundJobDetail } from "@nouride/wire";
import type { JobStore } from "@/modules/jobs/jobs.store.ts";
import { BackgroundTurns } from "@/modules/turns/background-turns.store.ts";
import { jobWhole, listJobs } from "@/modules/web/control/job-rows.ts";
import type { Bench } from "./pipeline-bench.ts";

const ADMIN = { everyone: true, ids: [] };
const depsOf = (bench: Bench, jobs: JobStore) =>
  ({ jobs, backgroundTurns: new BackgroundTurns(bench.db), registry: bench.registry, pipeline: bench.pipeline, approvals: { pending: () => [] } }) as unknown as Parameters<typeof listJobs>[0];

/** A job's row in the list. */
export async function jobRowOf(bench: Bench, jobs: JobStore, id: string): Promise<BackgroundJob> {
  return (await listJobs(depsOf(bench, jobs), ADMIN, { all: true })).find((job) => job.id === id)!;
}

/** A job's page. */
export async function jobPageOf(bench: Bench, jobs: JobStore, id: string): Promise<BackgroundJobDetail> {
  return (await jobWhole(depsOf(bench, jobs), ADMIN, id))!;
}
