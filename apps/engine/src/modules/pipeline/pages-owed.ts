/**
 * The pages a conversation's work made that no answer in the chat has carried a way to yet.
 *
 * "Open page" goes under an answer from the pages of the answering turn's own steps (`page-links.ts`). A page is not
 * always made by the turn that answers. A turn wrote the page and then failed on its provider, and the next one
 * ("continue") sent the picture. A command left in the background wrote it, and the turn its end woke sent the
 * picture. In a Telegram group and in a direct chat both left a diagram's picture with no way to its page.
 *
 * So a turn that ends with nothing said under which its pages could go leaves them owed to the conversation, the next
 * answer there carries them with its own, and a turn a background command's end woke is looked for the page that
 * command wrote. Kept for the process only: a way to a page under the next answer is a courtesy, not a record, and
 * the page is on the dashboard either way.
 */

import type { MessageEnvelope } from "@nouride/shared";
import type { JobRecord } from "@/modules/jobs/jobs.store.ts";

/** The most conversations remembered at once: past it the one owed longest is let go. */
const MOST_CONVERSATIONS = 500;
/** The most pages owed to one conversation, the newest kept: an answer carries a way to three (`page-links.ts`). */
const MOST_PAGES = 3;

const together = (before: readonly string[], after: readonly string[]): string[] => [...new Set([...before, ...after])];

export class PagesOwed {
  private readonly owed = new Map<string, string[]>();
  /** The pages each conversation's last answers carried a way to, the newest kept (`given`, `isGiven`). */
  private readonly lately = new Map<string, string[]>();
  /** Where each page was last given a way to, and when (`givenElsewhere`). */
  private readonly lastGiven = new Map<string, { conversation: string; at: number }>();

  /** A turn of the conversation ended with no answer its pages could go under: they wait for the next one. */
  keep(conversation: string, pages: readonly string[]): void {
    if (pages.length === 0) return;
    const all = together(this.owed.get(conversation) ?? [], pages).slice(-MOST_PAGES);
    this.owed.delete(conversation);
    this.owed.set(conversation, all);
    if (this.owed.size > MOST_CONVERSATIONS) this.owed.delete(this.owed.keys().next().value!);
  }

  /** A message went out with a way to these pages. */
  given(conversation: string, pages: readonly string[]): void {
    if (pages.length === 0) return;
    for (const page of pages) {
      this.lastGiven.delete(page);
      this.lastGiven.set(page, { conversation, at: Date.now() });
    }
    if (this.lastGiven.size > MOST_CONVERSATIONS * MOST_PAGES) this.lastGiven.delete(this.lastGiven.keys().next().value!);
    const all = together(this.lately.get(conversation) ?? [], pages).slice(-MOST_PAGES);
    this.lately.delete(conversation);
    this.lately.set(conversation, all);
    if (this.lately.size > MOST_CONVERSATIONS) this.lately.delete(this.lately.keys().next().value!);
  }

  /**
   * Whether the conversation was given a way to the page lately. A background command's page is looked for on disk
   * when its end wakes a turn: where the turn that started the command wrote the page itself and answered with its
   * link, the same page came a second time, alone under its name, a minute later.
   */
  isGiven(conversation: string, page: string): boolean {
    return this.lately.get(conversation)?.includes(page) === true;
  }

  /**
   * A step of the conversation's turn carried the page. An answer's link alone was not enough: none goes out on an
   * install with no public address, to a person with no account, or before the answer.
   */
  carried(conversation: string, page: string): void {
    this.lastGiven.delete(page);
    this.lastGiven.set(page, { conversation, at: Date.now() });
    if (this.lastGiven.size > MOST_CONVERSATIONS * MOST_PAGES) this.lastGiven.delete(this.lastGiven.keys().next().value!);
  }

  /** Whether another conversation's answer, or a step of its turn, carried the page at `since` or after: it is that one's. */
  givenElsewhere(page: string, conversation: string, since: number): boolean {
    const last = this.lastGiven.get(page);
    return last !== undefined && last.conversation !== conversation && last.at >= since;
  }

  /** What an answer in the conversation carries: the pages left owed, then the turn's own, each once. Owed no more. */
  take(conversation: string, pages: readonly string[]): string[] {
    const all = together(this.owed.get(conversation) ?? [], pages);
    this.owed.delete(conversation);
    return all;
  }
}

/**
 * The page a background command wrote, for the turn its end woke: the artifact changed since the command began,
 * looked for by `changedSince`. Only a command's end: a helper's and an asked agent's work is theirs, and their own
 * steps carry their pages.
 */
export function pageOfJobWake<J extends Pick<JobRecord, "kind" | "agentId">>(envelope: Pick<MessageEnvelope, "raw">, agentId: string, jobOf: (id: string) => J | null, madeBy: (job: J) => string | null): string | null {
  return jobWake(envelope, agentId, jobOf, madeBy)?.page ?? null;
}

/** The background command whose end woke this turn, and the page it wrote: `pageOfJobWake` with the command named. */
export function jobWake<J extends Pick<JobRecord, "kind" | "agentId">>(envelope: Pick<MessageEnvelope, "raw">, agentId: string, jobOf: (id: string) => J | null, madeBy: (job: J) => string | null): { id: string; job: J; page: string } | null {
  const raw = envelope.raw as { job?: unknown } | null | undefined;
  const id = typeof raw?.job === "string" ? raw.job : null;
  const job = id ? jobOf(id) : null;
  // The woken agent's own command alone: a wake that goes to the agent that asked searched its artifacts, and its turn
  // recorded the asked agent's command as its own step.
  const page = job && job.kind === "command" && job.agentId === agentId ? madeBy(job) : null;
  return id && job && page ? { id, job, page } : null;
}
