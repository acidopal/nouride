/**
 * People coming to a group and going from it, told to the group's agent: one line in the group's conversation, which
 * starts a turn of the agent that answers there, so a welcome can be written. WhatsApp says who (`group_people`, from
 * its bridge); no other platform's adapter does.
 *
 * Told only where the group asked for it, on the Groups page, and no group does until then: every line is a turn, and
 * a turn costs. The line is the daemon's, so an agent with nothing to say to it ends its turn with no words and the
 * group reads nothing.
 */

import { newId, type GatewayEvent, type GatewayName, type MessageEnvelope, type Port } from "@nouride/shared";
import { SYSTEM_SENDER } from "./deps.ts";

/** Its cause's `via`, and what the transcript's heading is chosen by (`turn-display.ts` in the dashboard). */
const GROUP_PEOPLE = "group people";

export type GroupPeopleChange = Extract<GatewayEvent, { type: "group_people" }>;

/** The most people one line names; a larger change counts the rest. */
const NAMED = 10;

/** One of them as the line names them: the name their platform gave, and the tag a message there addresses them by. */
function named(person: GroupPeopleChange["people"][number]): string {
  if (person.name && person.tag) return `${person.name} (${person.tag})`;
  return person.name ?? person.tag ?? "Someone";
}

/** "[Dhani joined the group]", "[Dhani and Rina left the group]", and past `NAMED` people the rest as a count. */
export function groupPeopleLine(change: Pick<GroupPeopleChange, "action" | "people">): string {
  const names = change.people.slice(0, NAMED).map(named);
  const more = change.people.length - names.length;
  const listed = more > 0 ? [...names, `${more} more`] : names;
  const who = listed.length > 1 ? `${listed.slice(0, -1).join(", ")} and ${listed.at(-1)}` : (listed[0] ?? "Someone");
  return `[${who} ${change.action} the group]`;
}

/**
 * What the line asks of the agent. The bare line was taken as news to report: a model answered a join with "a new
 * member joined, there is nothing for me to do" and a leave with the same, in the group, where a welcome was wanted
 * and a leave wants nothing. A reply of only "." sends nothing (`wake-ups.ts`).
 */
function groupPeopleAsk(action: GroupPeopleChange["action"]): string {
  return action === "joined"
    ? "Welcome them here in one short message, in the language this group speaks, addressing each by their tag. Do not report that they joined or say there is nothing to do."
    : 'Nothing needs saying: answer with only ".", which sends nothing, unless this group asked you for a goodbye.';
}

/** The line as the daemon's own message in that group, for the agent that answers there. */
export function groupPeopleEnvelope(change: GroupPeopleChange, agentId: string, gateway: GatewayName): MessageEnvelope {
  return {
    id: newId("msg"),
    timestamp: Date.now(),
    gateway,
    gatewayId: change.gatewayId,
    chatId: change.chatId,
    chatType: "group",
    senderId: SYSTEM_SENDER,
    senderName: "Nouride",
    mentions: [agentId],
    text: `${groupPeopleLine(change)}\n${groupPeopleAsk(change.action)}`,
    raw: { via: GROUP_PEOPLE },
  };
}

/**
 * The groups that asked to be told, by the room as its platform sees it (`room-mention.store.ts` says why not by our
 * connection). Kept whole in one of the daemon's own state rows: a few groups, changed by hand, read on every change
 * to a group's people.
 */
export class RoomPeople {
  private readonly told: Set<string>;

  constructor(private readonly state: { load(): string[]; save(rooms: readonly string[]): void }) {
    this.told = new Set(state.load());
  }

  /** Whether this group's agent is told who comes and goes. */
  tells(platform: string, chatId: string): boolean {
    return this.told.has(`${platform}:${chatId}`);
  }

  set(platform: string, chatId: string, on: boolean): void {
    const room = `${platform}:${chatId}`;
    if (on === this.told.has(room)) return;
    if (on) this.told.add(room);
    else this.told.delete(room);
    this.state.save([...this.told].sort());
  }
}

/** The groups' switch, as the daemon depends on it: see `Port` in `@nouride/shared`. */
export type RoomPeoplePort = Port<RoomPeople>;
