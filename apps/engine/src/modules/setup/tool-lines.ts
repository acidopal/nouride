/**
 * What the Tools tab says under each switch: what the tool does, in one line, and for the two whose switch ends more
 * than the tool, what that is.
 *
 * A line says what a tool does and never whether it is on: the switch says that. The lines that were here before read
 * as states ("Off, no mission can be started for this agent." under a ticked `mission`), so a person looking at an
 * agent with every tool on read that its missions were off. Which tool comes with which is not said here: that is a
 * fact of the toolset, and the tab reads it from the table the toolset is made by (`tools/comes-with.ts`).
 *
 * Pure.
 */

/** Every tool a list can name, to what it does. For a person choosing: everyday words, one short sentence. */
export const TOOL_LINES: Readonly<Record<string, string>> = {
  read: "Reads text files in its folders.",
  glob: "Finds files by their names.",
  grep: "Finds lines in files by what they say.",
  write: "Writes a whole file, a new one or one it has read.",
  edit: "Changes part of a file.",
  send: "Sends a file into its chat, or a message into another chat.",
  ask_choice: "Asks the person a question with answers to pick from.",
  attachment_read: "Opens a file sent earlier in the conversation.",
  exec: "Runs commands on this machine.",
  session: "Runs a program that asks something back, such as a password prompt.",
  secret_save: "Keeps a password or a key sent in chat, under a name, for its commands.",
  web_search: "Searches the web.",
  web_fetch: "Reads a web page.",
  memory: "Looks up past conversations and what is remembered.",
  memory_write: "Writes down what it should remember.",
  memory_analyze: "Counts over past conversations: what came up most, and when.",
  person: "Reads and keeps notes about the person it is talking to.",
  notes: "Keeps its work notes and its checklist for a conversation.",
  delegate: "Hands a piece of work to helpers of its own.",
  ask_agent: "Asks another agent to do something, and gets its answer.",
  agent_search: "Finds another agent by its name or what it is for.",
  agent_create: "Makes a new agent.",
  agent_configure: "Changes its own AI service, model and effort.",
  mission: "Drafts long work as a mission, and looks after its missions.",
  work: "Sees its own background jobs and approvals, and stops a job.",
  schedule: "Proposes an automation: work that runs later or again, once a person turns it on.",
  skill_write: "Writes a new skill, or a correction to one, as a draft.",
  skill_search: "Searches for a ready-made skill.",
  skill_install: "Fetches a skill it found, for a person to approve.",
  nouride: "Runs this daemon's own commands: agents, connections, people, settings and more.",
  persona: "Proposes a change to its own persona, for an admin to approve.",
  skill_root: "Asks for a project's skills to be its own, for an admin to approve.",
};

/**
 * What turning a tool off ends beside the tool itself, said as that. `ask_agent`: an agent without it hands nothing
 * over by a tag either (`tagsNobody`). `mission`: none can be started for an agent whose list leaves it out
 * (`missionOffFor`), and a mission already running keeps the tool for its own turns (`resolveToolset`).
 */
export const TOOL_ALSO_ENDS: Readonly<Record<string, string>> = {
  ask_agent: "Turning it off also stops this agent handing work to another agent by tagging it in a group.",
  mission: "Turning it off also means no mission can be started for this agent. A mission that is running keeps its own.",
};
