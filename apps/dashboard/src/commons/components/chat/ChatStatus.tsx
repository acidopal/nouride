/**
 * What the agent of a conversation is doing, in the bar over it: the one pill every place draws an agent's state
 * with, and beside it the words that say more where there is room. An agent that was deleted is in no state: its bar
 * says so in words alone.
 */

import { StatusPill } from "@/commons/components/agents/agent-status-badge";
import { cn } from "@/commons/lib/utils";
import type { ConversationNow } from "./Conversation";

export function ChatStatus({ status, compact, className }: { status: ConversationNow["status"]; compact?: boolean | undefined; className?: string | undefined }) {
  if (!status.state && !status.words) return null;
  const words = `${status.words ?? ""}${status.more ?? ""}`;
  return (
    <span className={cn("flex min-w-0 items-center gap-2 text-xs font-semibold text-base-content/65", className)} data-chat-status="">
      {status.state ? <StatusPill state={status.state} title={status.title ?? (words || undefined)} compact={compact} /> : null}
      {status.words ? (
        <span className="min-w-0 truncate" title={words}>
          {status.words}
          {status.more ? <span className="max-sm:hidden">{status.more}</span> : null}
        </span>
      ) : null}
    </span>
  );
}
