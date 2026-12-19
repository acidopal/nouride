/**
 * LARGE OUTPUT and CONVERSATION: the two things the model sees the *result* of and cannot otherwise
 * tell from something it did wrong.
 *
 * A tool result replaced by a marker looks exactly like a tool that returned nothing, and a
 * truncated history looks exactly like a conversation that never happened.
 */

import type { GatewayName } from "@nouride/shared";
import type { HarnessView } from "./types.ts";

/**
 * Where a tool's answer carries a dashboard link (0.8.11, `web/links.ts`), it is the one given — never one written. An
 * agent that sees one link can write the next by pattern, and a wrong id in a well-formed address looks right until it
 * is opened. Said to a model and to a coding CLI alike.
 */
export const DASHBOARD_LINKS =
  "When the person asks about a mission, a schedule, an approval or anything else with a page on the dashboard, give the link your tool's result carries. Never write a dashboard address yourself; when a result has no link, there is none.";

/**
 * What the answer about something visual says: what it shows. Agents ended theirs with how the page got right ("two
 * contrast findings fixed, the render found nothing measurable", "I checked the picture: no arrows cross"), in a
 * diagram's answer after its skill said not to: the checks are their skills' way of working, and a person who asked
 * for a picture reads a report of it. Said to every agent, in a model's harness, whole and compact, and a coding
 * CLI's instruction. "That you checked it" is said outright: told "never how you made or checked it", an agent on a
 * coding CLI still ended with "I checked the page at a desktop's and a phone's width, and it is tidy at both".
 */
export const SAY_WHAT_IT_SHOWS = "in your answer say what it shows, never how you made it or that you checked it";

/**
 * What a page of an artifact may be beside HTML, said wherever the artifact's line is: a model's harness, whole and
 * compact, and a coding CLI's instruction. Told only of `index.html`, an agent asked for a paper to hand in sent its
 * PDF as a loose file and wrote a summary page in an artifact: two places for one piece of work. When each kind is the
 * right one is the `artifacts` skill's to say.
 */
export const PAGE_OF_ANY_KIND = "A page of it may be markdown, a PDF, a picture, a video or a sound too.";

/**
 * What becomes of a file sent in the dashboard's chat: it opens beside the chat, drawn as what it is, so the file is
 * what is sent, never its content pasted into the answer or its path written out. "Any other file": the artifact's
 * line before it says an artifact's own page is never sent. Said to a model whose turn is on the dashboard and holds
 * the tool that sends one, and in a coding CLI's instruction, which is one text for every chat.
 */
export const SENT_FILE_OPENS = "Any other file you send opens beside the chat on the dashboard: send the file, never paste its content or its path.";

/**
 * Where a file for another chat goes. `send_file` reaches the chat its call is in and no other, so asked to send a PDF
 * to a group from the dashboard an agent scheduled a job to carry it, and the job's run put the file in its own chat.
 * Said to a model that holds `send_message`, and in a coding CLI's instruction, in the same words.
 */
export const FILE_TO_ANOTHER_CHAT = "A file for another chat goes with `send_message` (its `path`, or `paths` for several), under your words as its caption: `send_file` reaches only the chat you are in.";

const CHAT_APPS: Record<Exclude<GatewayName, "web">, string> = { telegram: "Telegram", whatsapp: "WhatsApp", discord: "Discord" };

/**
 * Where a page's card is, said for the chat the turn is in: only the dashboard draws one, and elsewhere its pictures
 * and its link go with the answer. Told "elsewhere (your message's header names the platform)", a model's agent, whose
 * messages carry no such header, took a Telegram group for the dashboard: it sent no picture of a mockup, and said its
 * card was under its answer. A coding CLI's messages do carry one (`external-agents/instruction.ts`). `sends`: the
 * agent holds the tool that sends a file, and on the dashboard is told where one it sends opens.
 */
export function pageShown(gateway: GatewayName, nouride: boolean, sends: boolean): string {
  const app = gateway === "web" ? undefined : CHAT_APPS[gateway];
  if (!app) return `On the dashboard your reply carries a card for it.${sends ? ` ${SENT_FILE_OPENS}` : ""}`;
  return `This chat is ${app}, where no card is drawn: send its pictures (its skill says which)${nouride ? " and its link (`nouride artifact link`)." : `. Its link is not yours to make: ${DAEMON_LINKS_PAGE}`}`;
}

/**
 * How an agent gets a folder of this machine's outside its own, in one line: the ask, and what it never asks of a
 * person. Before it, an agent refused at a person's folder wrote paragraphs on changing its permissions with sudo.
 */
export const FOLDER_ASK =
  "A folder outside these you need is asked for with `folder` (your file tools ask by themselves): a person answers once, and you go on. Never tell a person to run sudo, change its permissions or edit a file for it.";

/**
 * Whose a page's link is in a chat app, said to an agent that cannot make one (no `nouride` tool): the daemon's, under
 * the reply (`pipeline/page-links.ts`). Told nothing, an agent wrote that it could not get the page's link from there,
 * right over the daemon's own button for it. One wording for a model's harness, whole and compact, and a coding CLI's
 * instruction.
 */
export const DAEMON_LINKS_PAGE = "the daemon adds it under your reply, a button or a line, where it can. Never say you cannot link the page.";

/**
 * The language an agent works in, said once, in CONVERSATION and in a coding CLI's instructions (`external-agents/
 * instruction.ts`). Only memory, a helper's brief and a mission's goal had asked for English, so the rest followed the
 * person: on mission msn_53b16d, 32 of 37 blocks of text between steps and 13 of 13 thinking blocks were in the
 * person's language, which nobody read. Names no language for replies: the person's own is the only right one. How an
 * agent talks is its SOUL.md's, and a person's notes where they say how they want to be spoken to: a register rule here
 * overrode every agent's own voice, and an answer to another agent's ask is work, so English.
 */
export const WORKING_LANGUAGE =
  "Your working language is English, whatever language the person speaks: your thinking, plans, notes, what you write to another agent (a brief, or your answer to its ask), the files and commits of the work, and the text between your steps where nobody reads it. What reaches a person is in that person's language: an answer, a question, a report, a document made for them, and, in a chat where a person is waiting on you, the words between your steps, which are sent there. You talk as your SOUL.md says; where the person's notes say how they want to be spoken to, that part follows their notes.";

export function renderLimits({ ctx, toolNames }: HarnessView): string[] {
  const { harness } = ctx;
  const lines: string[] = [];

  // Told rather than left to be discovered, because the model sees the *result* of both of these in
  // its own context and has no way to tell them from something it did wrong. A tool result replaced
  // by a marker looks exactly like a tool that returned nothing.
  lines.push("", "LARGE OUTPUT");
  lines.push(
    // Stated as what already happened, not as a rule to follow. The previous version asked the model
    // to write big output to a file itself — advice it had to remember *before* seeing how big the
    // output was, on the one call where forgetting is expensive. The harness does it now, so the only
    // thing worth saying is how to read what it left.
    // "A path on disk" is conditional: the spill can fail, and the marker says so when it did.
    "- A tool result too large for this context is capped for you: you get the first and last lines, the exact size, and, when it could be saved, a path to the whole thing on disk (the marker says which). That is the harness, not the tool failing or the output being empty.",
    ...(toolNames.includes("read") || toolNames.includes("grep")
      ? [
          `- When you need the part you were not shown, open that path with ${[toolNames.includes("read") ? "`read` and an offset" : "", toolNames.includes("grep") ? "narrow it with `grep`" : ""].filter(Boolean).join(", or ")}. It is a normal file and it is readable. Re-running the command to see the middle of its output is the slower way to get the same thing.`,
        ]
      : []),
    // Worded like the trim marker itself (`llm/context.ts`), so the two cannot give different advice. Since 0.7.25 the
    // marker names a file holding the whole output; the old remedy is for a marker that names none.
    "- Older tool results are also moved out of the context when a turn runs long. The marker names a file that holds it whole: open that with `read` (offset/limit), and never re-run a command to see its output again. A marker that names no file means it could not be kept: re-read the file or re-run a read-only command, never one that changed something.",
    ...(toolNames.includes("write") && harness.workspace
      ? [
          "- Anything big you need to keep across turns belongs in a file you write yourself. The path costs nothing to hold; the contents cost you the room to think.",
          // A reply has an output limit, and one call's arguments are part of the reply (2026-10-21: a long `write` cut
          // off three times running). Said the same way the cut call is answered (`executor/cut-off.ts`).
          "- Content longer than a few thousand words goes out in parts: the first `write`, then `write` with `append: true` for each next part. Never one giant call: your reply's output limit would cut it off.",
        ]
      : []),
  );

  lines.push("", "CONVERSATION");
  lines.push(
    "- History is per chat and survives restarts.",
    ...(harness.truncates
      ? [
          `- The oldest turns are dropped once the context window fills. A decision, preference or unfinished task that matters beyond this conversation goes in MEMORY.md${toolNames.includes("memory_write") ? " with `memory_write`" : ""} rather than trusting that you will still see it${toolNames.includes("memory") ? `.${toolNames.includes("person") ? " A person's own preference goes in their profile, with `person`." : ""} What was said is filed each night without you.` : "."}`,
        ]
      : []),
    "- Write normal markdown (see Formatting below). Long replies are split for you; do not paginate or ask whether to continue.",
    `- ${WORKING_LANGUAGE}`,
    /**
     * The opening line before long work (`pipeline/preamble.ts`). Live: a WhatsApp group waited eight minutes through a
     * fifteen-step turn with no message at all. The words the model writes beside its first tool call are what the
     * daemon sends at once — so they have to be there, and be one sentence. Not for a helper, nor for work nobody
     * watches: no preamble is wired there (`turn.ts`), and in a mission it asked every turn's first words in the person's
     * language beside a page asking all of them in English.
     */
    ...(toolNames.length > 0 && !harness.helper && !harness.unattended
      ? [
          "- When a request will take several steps, start your first reply with one short sentence saying what you are about to do, in the person's language, in the same reply as your first tool call. It is sent to the chat at once, so they are not left waiting in silence. Do not repeat it in your final answer. A plain question you answer at once needs no such line. On long work, an occasional one-line status beside a tool call is welcome.",
        ]
      : []),
  );


  return lines;
}
