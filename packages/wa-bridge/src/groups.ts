/**
 * The groups this number is in, as WhatsApp says.
 *
 * With two numbers in one daemon, a group's message reached on one of them was routed as though every number were in
 * the group: the other's agent was counted as one that could answer, the front desk answered, and its answer went out
 * through its own number, which was not in the group, and was lost. What tells them apart is this: fetched whole once
 * the number is linked, then kept by the joins and leaves WhatsApp reports of it. Unknown until the fetch answers, and
 * said so by saying nothing: the daemon then counts the number as it always did.
 */

/** An address as one account: without its device, so `628…:12@s.whatsapp.net` is `628…@s.whatsapp.net`. */
const bare = (jid: string | undefined): string => (jid ?? "").replace(/:\d+(?=@)/, "");

/** A participant as WhatsApp hands one: an address, or a contact with its phone, its hidden id and the names it has. */
type Participant = string | { id?: string; lid?: string; phoneNumber?: string; name?: string; notify?: string; verifiedName?: string };

/** Whether a change to a group's people is about this number: its own address among them, by phone or hidden id. */
export function aboutSelf(participants: readonly Participant[], self: readonly string[]): boolean {
  const mine = new Set(self.map(bare).filter(Boolean));
  return participants.some((one) => (typeof one === "string" ? [one] : [one.id, one.lid, one.phoneNumber]).some((id) => mine.has(bare(id))));
}

/** Other people's coming to a group or going from it, as the daemon is told it (`BridgeEvent`, `participants`). */
export interface PeopleChange {
  type: "participants";
  chatId: string;
  action: "add" | "remove";
  people: { id: string; name?: string }[];
}

/**
 * One of them as the daemon is told: the address a tag takes, the phone's where WhatsApp gave it and the hidden id
 * otherwise, and the name the person set or this number saved them under. WhatsApp names few of the people it adds.
 */
function person(one: Participant): { id: string; name?: string } | null {
  const contact = typeof one === "string" ? { id: one } : one;
  const id = bare(contact.phoneNumber) || bare(contact.id) || bare(contact.lid);
  if (!id) return null;
  const name = (contact.notify ?? contact.name ?? contact.verifiedName ?? "").trim();
  return { id, ...(name ? { name } : {}) };
}

/**
 * A change to a group's people, taken in: this number's own place in the group goes to `membership`, as it did, and
 * other people's coming and going is said to the daemon. A promotion or a demotion is neither.
 */
export function takePeopleChange(
  update: { id: string; action: string; participants: readonly Participant[] },
  self: readonly string[],
  membership: Pick<Membership, "joined" | "left">,
  say: (change: PeopleChange) => void,
): void {
  if (update.action !== "add" && update.action !== "remove") return;
  if (aboutSelf(update.participants, self)) {
    if (update.action === "add") membership.joined([update.id]);
    else membership.left(update.id);
    return;
  }
  const people = update.participants.map(person).filter((one) => one !== null);
  if (people.length > 0) say({ type: "participants", chatId: update.id, action: update.action, people });
}

export class Membership {
  private ids: Set<string> | null = null;

  /** `told` hears the whole set after each change, the way the daemon keeps it. */
  constructor(private readonly told: (ids: string[]) => void) {}

  /** Every group the number is in, as fetched. */
  fetched(ids: Iterable<string>): void {
    this.ids = new Set(ids);
    this.tell();
  }

  /** Added to groups, or made one. Before the fetch there is nothing to add to: the fetch says it all. */
  joined(ids: Iterable<string>): void {
    if (!this.ids) return;
    const before = this.ids.size;
    for (const id of ids) this.ids.add(id);
    if (this.ids.size !== before) this.tell();
  }

  /** Removed from a group, or left it. */
  left(id: string): void {
    if (this.ids?.delete(id)) this.tell();
  }

  private tell(): void {
    this.told([...(this.ids ?? [])].sort());
  }
}
