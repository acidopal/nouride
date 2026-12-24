/**
 * Background jobs — the list and one job for the Helpers page — and the job watchdog's wait: how long a
 * background job may be quiet before its agent says it is still running. Beside it, the quiet hours of what
 * automations say. Split out of `api.ts`, which may not grow, and spread into `api` like the budgets.
 */

import { control, post, request } from "./api.client";
import type { BackgroundJob, BackgroundJobDetail, DelegatePolicy, JobQuietPolicy, QuietHoursPolicy } from "@nouride/wire";

export const jobsApi = {
  /** The Helpers page: every job retention has left, or those one agent has a part in. */
  jobs: (agent?: string) =>
    request<{ jobs: BackgroundJob[] }>(`${control}/jobs?all=1${agent ? `&agent=${encodeURIComponent(agent)}` : ""}`),
  /** One job whole: what it was given, what came of it and the steps it took. */
  job: (id: string) => request<BackgroundJobDetail>(`${control}/jobs/${encodeURIComponent(id)}`),
  /** One job and the end of what it wrote: a command's output, a helper's steps. */
  jobLog: (id: string) => request<{ id: string; job: BackgroundJob; log: string }>(`${control}/jobs/${encodeURIComponent(id)}/log`),
  /** Where the whole of it is downloaded from: the answer above holds the end of a long one. */
  jobLogUrl: (id: string) => `${control}/jobs/${encodeURIComponent(id)}/log?download=1`,
  stopJob: (id: string) => post<{ ok: true; id: string }>(`${control}/jobs/${encodeURIComponent(id)}/kill`, {}),
  jobQuietPolicy: () => request<JobQuietPolicy>(`${control}/policy/job-quiet`),
  setJobQuietMinutes: (minutes: number) =>
    post<{ ok: true; minutes: number }>(`${control}/policy/job-quiet`, { minutes }),
  /** One agent's own wait. `null` means "follow the daemon". */
  setAgentJobQuietMinutes: (agent: string, minutes: number | null) =>
    post<{ ok: true }>(`${control}/agents/${agent}/job-quiet`, { minutes }),
  /** The hours in which what automations would say to a chat is kept for later. Anyone signed in reads them. */
  quietHoursPolicy: () => request<QuietHoursPolicy>(`${control}/policy/quiet-hours`),
  /** Two times of the day, or `null` for none: an admin's alone to set. Answered with what is in force from then. */
  setQuietHours: (hours: { from: string; to: string } | null) =>
    post<{ ok: true } & QuietHoursPolicy>(`${control}/policy/quiet-hours`, hours ?? { from: null, to: null }),
  delegatePolicy: () => request<DelegatePolicy>(`${control}/policy/delegate`),
  /** One agent's own limit. `null` means "follow the daemon". */
  setAgentMaxBackground: (agent: string, maxBackground: number | null) =>
    post<{ ok: true }>(`${control}/agents/${agent}/delegate`, { maxBackground }),
};
