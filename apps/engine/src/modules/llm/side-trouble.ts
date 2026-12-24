/**
 * A side call that cannot be answered, said where a person looks: the agent's own page, and `nouride doctor`.
 *
 * The calls Nouride makes around an agent's turns (the quick reply to a message sent while it works, an image read, a
 * skill learned, a side question, a conversation's name) each failed with one `warn` in the journal and nothing else.
 * Live: a model its gateway had stopped serving failed every steering reply of an agent for a day with a 401; the
 * person read the fixed "Got it" and never learned why no line in the agent's words followed.
 *
 * Only a failure that will not pass by itself is kept (`helperUnavailable`: a credential refused, a model not served,
 * credit gone): a timeout or a busy provider is over by the next call. Each is one line in the stored log, read back
 * for the last day as `helper-trouble.ts` reads compaction's and the memory pass's, so a restart keeps what the day
 * did. However many messages met it, it is one entry for its agent and its job, with a count.
 */

import { clip, createLogger, type LLMProvider, type LoadedAgent, oneLine } from "@nouride/shared";
import type { SideJob } from "@nouride/wire";
import type { LogsPort, StoredLog } from "@/commons/logs.store.ts";
import { helperUnavailable } from "./helper-model.ts";

const COMPONENT = "llm.side-call";
const log = createLogger(COMPONENT);

/** What is said when a side call met a failure that will not pass by itself. */
export const SIDE_CALL_FAILED = "a side call cannot be answered";
/** What is said when one is answered: once after a failure, and once after a start, never per call. */
const SIDE_CALL_ANSWERED = "a side call is answered";

const DAY_MS = 24 * 60 * 60_000;
/** Lines read back: a day of one agent's failing replies is far below it, and a list on a page needs no more. */
const READ = 1_000;

/** The agent and job pairs whose answer has been said since they last failed, or since this process started. */
const answered = new Set<string>();

/**
 * A provider as one side job of one agent asks it: what it answers is the provider's own, and a call that fails for a
 * reason that will not pass is written down for the agent's page, with the model it was asked of. The failure itself
 * goes on to the caller as it came.
 */
export function watched(provider: LLMProvider, job: SideJob, agent: Pick<LoadedAgent, "config">): LLMProvider {
  const key = `${agent.config.id}\n${job}`;
  const at = { agent_id: agent.config.id, job };
  const failed = (model: string, err: unknown): void => {
    const why = helperUnavailable(err);
    if (!why) return;
    answered.delete(key);
    log.warn(SIDE_CALL_FAILED, { ...at, provider: agent.config.llm.provider, model, error: why });
  };
  const worked = (): void => {
    if (answered.has(key)) return;
    answered.add(key);
    log.info(SIDE_CALL_ANSWERED, at);
  };
  const embed = provider.embed?.bind(provider);
  return {
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    ...(embed ? { embed } : {}),
    async chat(params) {
      try {
        const response = await provider.chat(params);
        worked();
        return response;
      } catch (err) {
        failed(params.model, err);
        throw err;
      }
    },
    async *stream(params) {
      try {
        yield* provider.stream(params);
      } catch (err) {
        failed(params.model, err);
        throw err;
      }
      worked();
    },
  };
}

export interface SideCallTrouble {
  job: SideJob;
  agentId: string;
  /** Calls that met it in the last 24 h. */
  count: number;
  /** The model the last one was asked of, with its provider profile. */
  model: string;
  /** The last one's error, shortened: the provider's own words. For an operator (`/status`, doctor). */
  last: string;
  at: number;
  /** What to change. */
  fix: string;
  /** The same trouble without its count, as the install's own three have one for `/health`. This one is not said there. */
  issue: string;
  /** The line doctor says, with the count. */
  summary: string;
}

/** What each job is to the person it fails for. The dashboard says the same of each (`SideCallTrouble.tsx`). */
const WORDS: Record<SideJob, string> = {
  "steering reply": "its quick reply to a message sent while it works",
  image: "reading an image",
  learning: "learning a skill",
  "side question": "a side question (/btw)",
  name: "naming a conversation or a background job",
};

const text = (line: StoredLog, key: string): string => (typeof line.data?.[key] === "string" ? (line.data[key] as string) : "");
/** The agent a line is about: a line's `agent_id` is kept as a column of its own, not in its data. */
const agentOf = (line: StoredLog): string => line.agentId ?? "";

/**
 * Each agent's side jobs that could not be answered in the 24 h before `now` and have not been since: the newest
 * failure of each, and how many there were. Nothing once the job is answered again.
 */
export function sideCallTrouble(logs: Pick<LogsPort, "query">, now: number): SideCallTrouble[] {
  const lines = logs.query({ component: COMPONENT, since: now - DAY_MS, limit: READ });
  const found = new Map<string, { last: StoredLog; count: number }>();
  const over = new Set<string>();
  // Newest first: an answer ends its pair's reading. Met before any failure, the trouble is over; met after some,
  // what failed before it was an earlier trouble's, and is not counted with this one.
  for (const line of lines) {
    const key = `${agentOf(line)}\n${text(line, "job")}`;
    if (over.has(key)) continue;
    if (line.message === SIDE_CALL_ANSWERED) {
      over.add(key);
      continue;
    }
    if (line.message !== SIDE_CALL_FAILED || !(text(line, "job") in WORDS)) continue;
    const kept = found.get(key);
    if (kept) kept.count += 1;
    else found.set(key, { last: line, count: 1 });
  }
  return [...found.values()].map(({ last, count }) => {
    const job = text(last, "job") as SideJob;
    const agentId = agentOf(last);
    const model = [text(last, "provider"), text(last, "model")].filter(Boolean).join("/") || "its model";
    return {
      job,
      agentId,
      count,
      model,
      last: clip(oneLine(text(last, "error")), 240),
      at: last.ts,
      fix: "check that model on the Models page, or the setting that names it for this job; this clears when the job is next answered, at the latest 24 h after its last failure",
      issue: `${agentId}: ${WORDS[job]} could not be answered in the last 24 h on ${model}`,
      summary: `${agentId}: ${WORDS[job]} could not be answered ${count} time(s) in the last 24 h, the last on ${model}`,
    };
  });
}
