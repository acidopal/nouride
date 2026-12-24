/**
 * A row of `jobs` read into the job the daemon speaks of: its columns by name, and the two JSON ones by the row's kind.
 * Reading only; every write of the table is `jobs.store.ts`'s.
 */

import type { HelperBrief } from "@/modules/tools/builtins/delegate-brief.ts";
import type { SubAgentHandoff } from "@/modules/tools/handoff.ts";
import { againOf } from "./helper-jobs.ts";
import type { AskedWork, JobRecord, JobStatus } from "./jobs.store.ts";

/** One row of `jobs`, as SQLite hands it back. */
export interface JobRow {
  id: string;
  agent_id: string;
  gateway_id: string;
  chat_id: string;
  command: string;
  cwd: string;
  status: string;
  pid: number | null;
  exit_code: number | null;
  log_path: string;
  started_at: number;
  ended_at: number | null;
  on_complete: string | null;
  kind: string;
  brief: string | null;
  report: string | null;
  turn_id: string | null;
  sender_id: string | null;
  title: string | null;
  stopped_by: string | null;
  answered_at: number | null;
}

/** A row as the daemon speaks of a job. */
export function toRecord(row: JobRow): JobRecord {
  return {
    id: row.id,
    agentId: row.agent_id,
    gatewayId: row.gateway_id,
    chatId: row.chat_id,
    command: row.command,
    cwd: row.cwd,
    status: row.status as JobStatus,
    pid: row.pid,
    exitCode: row.exit_code,
    logPath: row.log_path,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    onComplete: row.on_complete,
    kind: row.kind === "helper" || row.kind === "ask" ? row.kind : "command",
    // One column, read by the row's kind: a helper's brief, or an ask's agent and task (`AskedWork`).
    brief: row.kind === "helper" ? parsed<HelperBrief>(row.brief) : null,
    ask: row.kind === "ask" ? parsed<AskedWork>(row.brief) : null,
    ...againOf(row.kind, row.brief),
    report: parsed<SubAgentHandoff>(row.report),
    turnId: row.turn_id,
    senderId: row.sender_id,
    ...(row.title ? { title: row.title } : {}),
    ...(row.stopped_by ? { stoppedBy: row.stopped_by } : {}),
    ...(row.answered_at ? { answeredAt: row.answered_at } : {}),
  };
}

/** A JSON column, or null when it is empty or unreadable — a row is still listed, without the part that would not parse. */
function parsed<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
