/**
 * Whether a group's agent is told when a person joins or leaves it: one line in the group's conversation, which starts
 * a turn, so the agent can welcome somebody. Drawn only where the group's platform says who comes and goes, which is a
 * WhatsApp group (`GroupRecord.tellsPeople`); anywhere else there is nothing to switch.
 *
 * Off until an admin turns it on, a group at a time: every such line is a turn, and a turn costs. To anyone else it is
 * said in words, and only where it is on.
 */

import { useMutation } from "@tanstack/react-query";
import type { GroupRecord } from "@nouride/wire";
import { ToggleRow } from "@/commons/components/ui/ToggleRow";
import { ErrorNote } from "@/commons/components/ui/ui";
import { useSaved } from "@/commons/hooks/use-saved";
import { api } from "@/commons/lib/api";

export function TellsPeople({ group, editable, onChanged }: { group: GroupRecord; editable: boolean; onChanged: () => void }) {
  const saved = useSaved();
  const where = group.name ?? "this group";
  const set = useMutation({
    mutationFn: (on: boolean) => api.setGroupPeople({ gatewayId: group.gatewayId, chatId: group.chatId, on }),
    onSuccess: (answer, on) => {
      saved(answer, on ? `The agent is told who joins or leaves ${where}` : `The agent is no longer told who joins or leaves ${where}`);
      onChanged();
    },
  });

  if (group.tellsPeople === undefined) return null;
  if (!editable) return group.tellsPeople ? <p className="mt-1 text-[11px] text-base-content/65">The agent is told when someone joins or leaves.</p> : null;

  return (
    <div className="mt-2 space-y-1" data-tells-people={group.tellsPeople ? "on" : "off"}>
      <ToggleRow
        label="Tell the agent when someone joins or leaves"
        hint="Each time starts a turn, so the agent can welcome them."
        checked={group.tellsPeople}
        disabled={set.isPending}
        onChange={(on) => set.mutate(on)}
      />
      <ErrorNote error={set.error} />
    </div>
  );
}
