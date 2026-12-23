/**
 * What came of it, before anything else about it: the words of whoever did the work, or why there are none, in the
 * colour of how it stands. What a person can do about it is here too: answer, open the chat it reports to, stop it.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MessageSquare, Square } from "lucide-react";
import type { BackgroundJob, BackgroundJobDetail } from "@nouride/wire";
import { ApprovalCard } from "@/commons/components/approvals/ApprovalCard";
import { Expandable } from "@/commons/components/ui/ListCard";
import { Markdown } from "@/commons/components/ui/Markdown";
import { useToast } from "@/commons/components/ui/toast";
import { useAnswerApproval } from "@/commons/hooks/use-answer-approval";
import { useKnownChats } from "@/commons/hooks/use-known-chats";
import { api } from "@/commons/lib/api";
import { openFloatingChat } from "@/commons/lib/floating-chat";
import { canWrite, useMe } from "@/commons/lib/session";
import { cn } from "@/commons/lib/utils";
import type { OpenJob } from "../hooks/use-open-job";
import { answerDraft, answerHeading, answerOf, reportsTo, stateOf, type JobState } from "../lib/job";
import type { FaceOf } from "./JobParts";

const TONES: Partial<Record<JobState, string>> = { running: "text-secondary", needs: "text-accent", failed: "text-error", unfinished: "text-warning" };

const BUTTON = "inline-flex min-h-11 items-center gap-2 rounded-full px-[1.125rem] text-[15px] font-bold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-secondary/60 disabled:opacity-50";
const QUIET = `${BUTTON} bg-base-content/[0.07] hover:bg-base-content/[0.12]`;

/** What a command printed, or ran: as typed, whole lines kept. */
export const PRINTED = "rounded-xl bg-base-300/70 px-3.5 py-3 font-mono text-[13px] leading-[1.55] whitespace-pre-wrap text-base-content/85 [overflow-wrap:anywhere]";

/** An answer runs to pages: this much of it, about sixteen lines, and a way to the rest. */
const ANSWER_SHOWN = "max-h-[24rem]";

/** The questions it waits on, answered here as in its chat. */
function Questions({ job }: { job: BackgroundJob }) {
  const open = useQuery({ queryKey: ["approvals"], queryFn: api.approvals, refetchInterval: 5_000 });
  const answer = useAnswerApproval();
  // A question asked for work in the background says which it is of.
  const asked = (open.data?.pending ?? []).filter((request) => request.chatId === job.chatId && request.reason?.includes(job.id));
  return asked.map((request) => <ApprovalCard key={request.id} request={request} pending={answer.isPending} onAnswer={(about, decision) => answer.mutate({ request: about, decision })} />);
}

function StopIt({ job }: { job: BackgroundJob }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const stop = useMutation({
    mutationFn: (id: string) => api.stopJob(id),
    onSuccess: () => toast.success("Stopped"),
    onError: (error) => toast.error("Could not stop it", error),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["jobs"] }),
  });
  return (
    <button type="button" className={`${BUTTON} border border-error/35 text-error hover:bg-error/10`} disabled={stop.isPending} onClick={() => stop.mutate(job.id)}>
      <Square size={16} aria-hidden="true" /> Stop it
    </button>
  );
}

export function JobAnswer({ job, whole, faceOf, open }: { job: BackgroundJob; whole: BackgroundJobDetail | undefined; faceOf: FaceOf; open: OpenJob }) {
  const me = useMe();
  const { labelOf } = useKnownChats();
  const nameOf = (id: string) => faceOf(id).name;
  const state = stateOf(job);
  const running = job.status === "running";
  const { says, wrote, printed } = answerOf(job, whole);
  const writes = canWrite(me.data ?? null);
  // Whom to answer: the agent whose chat it reports to, while there is one.
  const answers = state === "needs" && !running && writes && faceOf(job.agentId).look !== undefined;
  const reports = answers ? null : reportsTo(job, nameOf, labelOf(job.gatewayId, job.chatId));
  return (
    <section className="mt-5 rounded-[18px] border border-base-content/[0.08] bg-base-100 px-5 py-[1.125rem] beside:border-transparent beside:bg-base-200/75" data-answer={state}>
      <h3 className={cn("mb-2 text-[17px] leading-normal", TONES[state])}>{answerHeading(job)}</h3>
      <div className="space-y-2 text-[15px] leading-normal">
        {says ? <p>{says}</p> : null}
        {wrote ? (
          <Expandable maxHeight={ANSWER_SHOWN} className={cn("[&_[data-words]>div]:text-[15px]", says ? "text-base-content/65" : "[&_[data-words]>div>*:not(:first-child)]:text-base-content/65")}>
            <div data-words>
              <Markdown source={wrote} />
            </div>
          </Expandable>
        ) : null}
        {printed ? <pre className={PRINTED}>{printed}</pre> : null}
        {state === "needs" && running && writes ? <Questions job={job} /> : null}
      </div>
      <div className="mt-4 flex flex-wrap gap-2.5 empty:hidden">
        {answers ? (
          <button
            type="button"
            className={`${BUTTON} bg-[var(--fill-primary)] text-[var(--fill-ink)] hover:brightness-105`}
            onClick={() => {
              // The agent is told which page the person writes from: this one's own address says which work it is about.
              open.settle();
              openFloatingChat({ agent: job.agentId, draft: answerDraft(job) });
            }}
          >
            <MessageSquare size={18} aria-hidden="true" /> Answer {nameOf(job.agentId)}
          </button>
        ) : null}
        {reports ? (
          <Link {...reports.link} className={QUIET}>
            <MessageSquare size={18} aria-hidden="true" /> {reports.open}
          </Link>
        ) : null}
        {job.startedAgain ? (
          <Link {...open.linkTo(job.startedAgain)} className={QUIET}>
            Open the new one
          </Link>
        ) : null}
        {/* What a coding app started by itself is that app's to stop. */}
        {running && !job.cli && writes ? <StopIt job={job} /> : null}
      </div>
    </section>
  );
}
