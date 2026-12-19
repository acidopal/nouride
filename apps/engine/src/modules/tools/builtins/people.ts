/**
 * `person` — the person you are talking to: who they are (`name`), what does not change about them (`note`, a line
 * of their notes) and what does (`fact`, their memory profile). One tool, since a model told one thing about a person
 * chose among three; what is kept says where it goes.
 *
 * ## Why this exists as a tool and not as advice
 *
 * It was advice. The identity section of the prompt has told agents for a while to run
 * `nouride people set <id> --name <name>`, and it says plainly that memory is not a substitute. On
 * 2026-09-02 somebody introduced themselves to `ren` on Telegram and the audit log shows exactly one
 * call: `memory_write` with `## User\n\n- **Name:** Sam`. The agent had the `nouride` tool. It
 * had read the sentence. It reached for the typed tool sitting in its list instead.
 *
 * That is not the model being careless, it is the shape of the choice. `memory_write` is one
 * argument away and the memory section of the harness says "write a fact about the person"; the
 * alternative was a clause in a paragraph asking it to compose a shell invocation through a generic
 * CLI tool. A typed tool beats prose about a command every time, so the fix is to make the right
 * thing a typed tool rather than to write a firmer sentence.
 *
 * ## Why it is not memory
 *
 * `[[people]]` is what the *harness* reads to open a turn with "You are talking to Sam". Memory is
 * never consulted for that, so a name written there leaves the next conversation still saying "I do
 * not know who you are" — which is what was actually observed. And `MEMORY.md` lives in a persona
 * pack that is usually a git repository: a household's platform ids do not belong in one.
 *
 * ## Not approval-gated
 *
 * It writes a name and a note into the daemon's own config, granting nobody anything — `[[people]]`
 * is identity, never permission, and the approval gate is still what decides what anyone may do.
 * Stopping a turn to ask before writing down a name somebody just volunteered would make the agent
 * hesitate to do the one thing this exists to make automatic.
 *
 * Except after outside content: the name and the note open every later turn with that person,
 * so in a turn that read a page, a forwarded message or a webhook's payload first, a person says yes
 * before they are written (`Tool.keepsInPrompt`) — unless the approval level is `trusted`.
 */

import { given } from "@/modules/tools/arguments.ts";
import { createLogger, type Person, type Tool, type ToolContext, type ToolResult } from "@nouride/shared";
import { savePerson, updatePersonNotes, type PeopleWriteDeps } from "@/modules/config/settings/people.ts";
import { canonicalPersonId, idFormsFor, idsOf } from "@/modules/people/match.ts";
import { editNotes, type NotesChange, type NotesEdit } from "@/modules/people/notes.ts";
import { pagePath } from "@/modules/web/links.ts";
import { changeFact, type FactAsked, type FactDeps } from "@/modules/tools/builtins/person-fact.ts";

const log = createLogger("tools.people");

export interface PersonToolOptions {
  /**
   * Everything needed to write one person, and nothing else.
   *
   * The same three fields `SettingsService` uses for this, so the dashboard's writes and the agent's
   * land in the same file and the same in-memory copy — a second writer that disagreed with the first
   * about either would leave the running daemon and `config.toml` describing different households.
   */
  deps: PeopleWriteDeps;
  /** Where a `fact` is kept. Absent where no memory is kept: `fact` is then not offered. */
  facts?: FactDeps;
}

/**
 * The id to record against, when the model does not name one.
 *
 * Derived here rather than passed in as an argument, from the same `idFormsFor` the prompt's identity
 * line and the `[[people]]` matcher both use — so the id this writes is by construction the id the
 * matcher will look for. A model asked to reconstruct `telegram:5550001111` from context will
 * eventually reconstruct it wrong, and a wrong id writes a name onto nobody, silently.
 *
 * The platform-qualified form (`telegram:…`) over the gateway-qualified one (`telegram:ren:…`),
 * matching `personRefPlatform`: recognised whichever of this install's bots the person talks to next.
 */
function senderId(ctx: { gatewayId: string; senderId: string }): string {
  return idFormsFor(ctx).at(-1) ?? "";
}

const CHANGES = ["add", "update", "remove"] as const;

/** Whether a call writes: a name, a line, or a change asked of one. With none of them it reads their notes. */
const writes = (args: Record<string, unknown>) => ["name", "note", "fact", "change", "current"].some((key) => given(args[key]));

/**
 * ## Only theirs
 *
 * Nobody's name, notes or facts change at another person's word — the operator's included, through an agent. Notes
 * are read on every turn with that person, so a line somebody else put there would be said about them in every
 * conversation they have, and all a chat proves is which account a message came from. So no argument says whose these
 * are: they are the speaker's, found from the context, and an argument naming anybody else is refused out loud rather
 * than ignored. An admin changes anyone's on the People page, signed in.
 *
 * ## A line at a time
 *
 * An agent never sends the page of notes — see `modules/people/notes.ts` — so it cannot reword what the operator
 * wrote while rewriting the page around the line it meant. And the read, the change and the write are
 * one turn of `[[people]]` writes (`updatePersonNotes`), so a dashboard save is never lost under it.
 *
 * ## Not approval-gated
 *
 * What somebody says about themselves, written into their own entry. It grants nothing — `[[people]]` is identity,
 * never permission — and the audit row says who asked, through which agent, and what the line read before. Stopping a
 * turn to ask before writing down a name somebody just volunteered would make the agent hesitate to do the one thing
 * this exists to make automatic.
 *
 * Except after outside content: a name, a note and a fact open later turns with that person, so in a turn that read a
 * page, a forwarded message or a webhook's payload first, a person says yes before one is written
 * (`Tool.keepsInPrompt`) — unless the approval level is `trusted`. Reading their notes asks nothing.
 */
export function createPersonTool(options: PersonToolOptions): Tool {
  const facts = options.facts;
  return {
    requiresApproval: false,
    keepsInPrompt: writes,
    definition: {
      name: "person",
      description:
        "The person you are talking to, and only them: nobody's record changes at somebody else's word, the operator's included (an admin edits those on the People page). No arguments returns their notes. `name` records who they are the moment they say it (never ask for a name): identity is read from this record, never from memory. `note` keeps one line of what does not change about them (full name, what to call them, family, birthday, where they live, allergies)." +
        (facts ? " `fact` keeps one thing that changes over time (work, plans, tastes, what they ask you to do for them each time) in their profile, right away; the rest is filed for you each night." : ""),
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "What to call them, as they gave it." },
          note: { type: "string", description: "One line of their notes as it should read, one fact, in the language their notes are in." },
          ...(facts
            ? {
                fact: {
                  type: "string",
                  description: "One sentence in English whatever language you are speaking, ending with (on YYYY-MM-DD) for a dated event, (on --MM-DD) for a yearly one, or (until YYYY-MM-DD) for what is true only until then.",
                },
              }
            : {}),
          change: {
            type: "string",
            enum: [...CHANGES],
            description: `For a note${facts ? " or a fact" : ""}: add it (the default), update the line named by \`current\`, or remove the line given.`,
          },
          current: { type: "string", description: "For update: the line as it reads now, word for word." },
          section: {
            type: "string",
            description: `For add: the heading it goes under. A note's (Family, Health…), or left out for the top${facts ? "; a fact's (Work, Family, Preferences, Health, Plans…, or Follow-ups for what they asked to be reminded of or you promised to do later)" : ""}.`,
          },
          ...(facts
            ? {
                only_direct: {
                  type: "boolean",
                  description: "For a fact, in a direct chat: true keeps it to their direct chats, never read in a group; set it when they ask. With update and the fact's own words as `fact` it changes only this; false lifts it.",
                },
              }
            : {}),
        },
      },
    },

    async execute(args, ctx) {
      const forms = ctx.senderId ? idFormsFor({ gatewayId: ctx.gatewayId, senderId: ctx.senderId }) : [];
      const speaker = () => options.deps.config.people.find((candidate) => idsOf(candidate).some((id) => forms.includes(id)));
      const asked = readCall(args, speaker(), forms, Boolean(facts));
      if (typeof asked === "string") return fail(asked);

      const said: ToolResult[] = [];
      if (asked.name) said.push(await recordName(options.deps, asked.name, ctx));
      if (said.some((result) => result.isError)) return said[0]!;
      if (asked.note) said.push(await changeNotes(options.deps, speaker(), asked.note, forms, ctx));
      else if (asked.fact && facts) said.push(await changeFact(facts, asked.fact, ctx));
      else if (!asked.name) said.push(readNotes(speaker(), ctx));
      return together(said);
    },
  };
}

/** What one call asks: a name to record, and one change to their notes or to their profile. Neither reads their notes. */
interface PersonAsked {
  name?: string;
  note?: NotesChange;
  fact?: FactAsked;
}

/**
 * The arguments as what they ask, or why the call is refused before anything is written.
 *
 * Refused whole: a call that named a line and a name is not half done, with the name written and the line turned away.
 */
function readCall(args: Record<string, unknown>, speaker: Person | undefined, forms: readonly string[], keepsFacts: boolean): PersonAsked | string {
  const text = (key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
  const other = somebodyElse(args, speaker, forms);
  if (other) return other;
  if (!writes(args)) return {};

  const [name, note, fact, current] = [text("name"), text("note"), text("fact"), text("current")];
  if (given(args.name) && !name) return "`name` must be what to call them.";
  if (fact && !keepsFacts) return "`fact` is not kept here: this Nouride keeps no memory of people. What does not change about them is a `note`.";
  if (note && fact) return "`note` and `fact` are two calls: a note is what does not change about them, a fact what does. Nothing was kept.";
  const change = given(args.change) ? args.change : "add";
  if (!CHANGES.includes(change as (typeof CHANGES)[number])) return '`change` is "add", "update" or "remove".';
  if (!note && !fact) {
    if (name && change === "add" && !current) return { name };
    return change === "remove" && current
      ? `Nothing was removed: say which it is. The line to remove goes in \`note\` (their notes)${keepsFacts ? " or in `fact` (their profile)" : ""}.`
      : `Nothing was changed: the line goes in \`note\`${keepsFacts ? " (what does not change about them) or in `fact` (what does)" : ""}.`;
  }
  // `name` is what they are called, never whose line this is: sent beside a line for somebody already known by another
  // name, it is somebody else's name, and writing it would rename the speaker and keep the line as theirs.
  if (name && speaker && name.toLowerCase() !== speaker.name.trim().toLowerCase()) {
    return `Nothing was kept. \`name\` is what the person you are talking to is called, and they are ${speaker.name}: it does not choose whose line this is. If they asked to be called ${name}, send \`name\` alone. A line about somebody else is not kept here: nobody's record changes at another person's word, and an admin changes anyone's on the People page.`;
  }
  if (args.only_direct !== undefined && typeof args.only_direct !== "boolean") return "`only_direct` must be true or false.";
  if (note) {
    if (args.only_direct === true) return `Nothing was kept: \`only_direct\` keeps a fact to their direct chats, and their notes are read wherever they speak.${keepsFacts ? " Keep it as a `fact` with `only_direct`." : ""}`;
    const section = text("section");
    const line = typeof args.note === "string" ? args.note : "";
    const asked: NotesChange = change === "add" ? { change: "add", content: line, ...(section ? { section } : {}) } : change === "update" ? { change: "update", current: text("current"), content: line } : { change: "remove", current: current || line };
    return { ...(name ? { name } : {}), note: asked };
  }
  return {
    ...(name ? { name } : {}),
    fact: { change: change as FactAsked["change"], text: change === "remove" ? current || fact : fact, current, section: text("section"), ...(typeof args.only_direct === "boolean" ? { direct: args.only_direct } : {}) },
  };
}

/**
 * Whose record, in an argument the schema does not have: the speaker's is harmless, anybody else's is the request this
 * tool exists to refuse.
 *
 * There used to be an `id` argument for recording somebody — "only with an id you were actually given",
 * which is prose, and prose lost. Observed live: a person tagged an agent in a channel, the
 * message text therefore contained that agent's own mention token, and a second agent called
 * this tool with that token as the id and the *person's* name. The result was one of this
 * daemon's own bots sitting in `[[people]]` as a human, and it took the operator two
 * conversations to work out what the extra entry even was. Every id a model types is
 * reconstructed from what it happens to be reading, and what it is reading is full of ids
 * belonging to somebody else.
 *
 * A stray value is still refused rather than ignored, because a model that sent one meant
 * something by it and deserves to be told where that belongs.
 */
function somebodyElse(args: Record<string, unknown>, speaker: Person | undefined, forms: readonly string[]): string | null {
  const supplied = typeof args.id === "string" ? args.id.trim() : "";
  if (supplied && !forms.includes(supplied) && !(speaker && isSpeaker(speaker, supplied))) {
    return (
      `This records whoever is speaking to you, and ${supplied} is not them${forms.at(-1) ? `: it writes ${forms.at(-1)}` : ""}. ` +
      "An id read out of a conversation is a guess, and the ids in a conversation " +
      "usually belong to somebody else: a mention token names the agent being tagged, not " +
      "the person tagging it. To record somebody who is not here, use `people set <id> " +
      "--name <name>` through the `nouride` tool, where the id you chose is visible in the " +
      "command rather than hidden behind a name."
    );
  }
  const named = ["person", "who", "key", "target"].map((key) => args[key]).find((value) => typeof value === "string" && value.trim());
  if (typeof named === "string" && !(speaker && isSpeaker(speaker, named))) {
    return (
      `This is only ever the person you are talking to, changed at their word: nobody else's, ` +
      `whoever asks, the operator included. Somebody changes their own by asking an agent themselves; an ` +
      `admin changes anyone's on the People page.`
    );
  }
  return null;
}

/**
 * Who they are, written where the harness reads it to open a turn with them.
 *
 * Found by the account the message came from: whoever holds it is renamed, keeping every other
 * account they have; nobody, and a new person holds it, under a key made from their name that
 * nobody else holds.
 */
async function recordName(deps: PeopleWriteDeps, name: string, ctx: ToolContext): Promise<ToolResult> {
  const id = senderId({ gatewayId: ctx.gatewayId, senderId: ctx.senderId });
  if (!id) return fail("There is no id to record this against on this connection.");
  const result = await savePerson(deps, {
    person: { name },
    account: id,
    // The agent, not the person: the audit row answers "who caused this", and a name arriving
    // through a model is a different provenance from one the operator typed into the dashboard.
    actor: ctx.agentId,
  });
  if (!result.ok) return fail(`Could not record them: ${result.error}`);
  log.info("person recorded by an agent", { agent_id: ctx.agentId, person: id, name });
  return {
    content: `Recorded ${name} as ${id}. Every agent here will know them from the next message, so you do not need to write this to memory as well.`,
    isError: false,
    metadata: { person: id, name },
    page: pagePath({ kind: "people" }),
  };
}

/** Why there are no notes to read or change: the speaker is nobody in People. */
function notInPeople(ctx: ToolContext): ToolResult {
  return fail(
    ctx.gateway === "web"
      ? "The account you are talking to is not linked to anybody in People, so there are no notes of theirs here. An admin links it on the People page."
      : "The person you are talking to is not in People, so there are no notes of theirs to keep. If they have told you who they are, send their `name` with it.",
  );
}

function readNotes(speaker: Person | undefined, ctx: ToolContext): ToolResult {
  if (!speaker) return notInPeople(ctx);
  const notes = speaker.notes?.trim() ?? "";
  return { content: notes ? `${speaker.name}'s notes:\n\n${notes}` : `${speaker.name} has no notes yet.`, isError: false };
}

async function changeNotes(deps: PeopleWriteDeps, speaker: Person | undefined, change: NotesChange, forms: readonly string[], ctx: ToolContext): Promise<ToolResult> {
  if (!speaker) return notInPeople(ctx);
  const notes = speaker.notes?.trim() ?? "";
  let edit: NotesEdit | undefined;
  const result = await updatePersonNotes(deps, {
    key: speaker.key,
    edit: (current) => {
      edit = editNotes(current, change);
      return edit.ok ? { ok: true, notes: edit.notes } : { ok: false, error: edit.error };
    },
    // Who caused it is the person who asked — the agent is the channel, and is named beside it.
    ...(forms.at(-1) ? { actor: forms.at(-1) } : {}),
    audit: () => ({
      action: "person_notes_changed",
      ...(forms.at(-1) ? { actor: forms.at(-1) } : {}),
      agentId: ctx.agentId,
      gatewayId: ctx.gatewayId,
      chatId: ctx.chatId,
      details: {
        key: speaker.key,
        name: speaker.name,
        change: change.change,
        ...(edit?.ok ? { line: edit.line, ...(edit.was ? { was: edit.was } : {}) } : {}),
      },
    }),
  });

  if (!result.ok) {
    const shown = edit && !edit.ok && (edit.reason === "not_found" || edit.reason === "ambiguous");
    return fail(`${result.error}${shown ? `\n\nTheir notes as they are now:\n\n${notes || "(none)"}` : ""}`);
  }
  const done = edit as Extract<NotesEdit, { ok: true }>;
  log.info("notes changed by an agent", { agent_id: ctx.agentId, person: speaker.key, change: change.change, ...(done.unchanged ? { unchanged: true } : {}) });
  const name = result.person.name;
  const content = done.unchanged
    ? change.change === "add"
      ? `Already in ${name}'s notes: ${done.line}`
      : `${name}'s notes already read that way: ${done.line}`
    : change.change === "add"
      ? `Added to ${name}'s notes: ${done.line}`
      : change.change === "update"
        ? `Changed in ${name}'s notes: "${done.was}" now reads "${done.line}".`
        : `Removed from ${name}'s notes: ${done.line}`;
  return { content, isError: false, metadata: { person: speaker.key, change: change.change, ...(done.unchanged ? { unchanged: true } : {}) } };
}

/** A name recorded and a line kept in one call, answered as one: an error in the second is the call's. */
function together(said: ToolResult[]): ToolResult {
  if (said.length === 1) return said[0]!;
  const [first, second] = said as [ToolResult, ToolResult];
  return {
    content: `${first.content}\n\n${second.content}`,
    isError: second.isError,
    metadata: { ...first.metadata, ...second.metadata },
    ...(first.page ? { page: first.page } : {}),
  };
}

/** Whether a name the model sent is the speaker's own — their name, key or an id they hold. */
function isSpeaker(person: Person, named: string): boolean {
  const value = named.trim().toLowerCase();
  if (["me", "myself", "self", "speaker", "user", "them"].includes(value)) return true;
  if (value === person.name.trim().toLowerCase() || value === person.key?.toLowerCase()) return true;
  return idsOf(person).includes(canonicalPersonId(named));
}

function fail(content: string): ToolResult {
  return { content, isError: true };
}
