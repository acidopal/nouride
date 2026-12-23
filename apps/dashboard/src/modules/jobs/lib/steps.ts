/**
 * What a helper or an asked agent did, as a person would tell it: "Read 6 files", "Searched the web", "Ran a command",
 * with the lines its log holds under each for whoever wants them. Calls of one kind that follow each other and went
 * well are one step: an agent reads twenty files on its way to an answer, and twenty rows of file names say less than
 * one. Its thoughts, and the daemon's remarks on a call, are the log's alone.
 *
 * Each coding app names its tools its own way ("Read", "read_file", "exec_command"), and Nouride's own through it
 * another ("nouride: ask_agent"): the names here are what those apps' real runs were recorded with.
 */

import type { JobStep } from "@nouride/wire";
import { sentence } from "./job";

export interface SaidStep {
  key: number;
  words: string;
  /** `now`: at it still, or waiting for a person's yes. */
  state: "ok" | "bad" | "now";
  /** From its first call to the end of its last; null while it is at it. */
  ms: number | null;
  /** Its lines in the log, a call each. */
  lines: string[];
  /** The dashboard's page of what it made or changed. */
  pages: string[];
}

interface Kind {
  /** The tools it is, by every name an app gives one. */
  names: string;
  /** How it is said while it is at it, done, and tried where it did not go; then what of, `n` of them. */
  doing: string;
  done: string;
  to: string;
  of: string | ((n: number, what: string) => string);
}

/** A file by its name, and several by how many. */
const files = (n: number, what: string) => (n > 1 ? `${n} files` : what || "a file");
const times = (one: string) => (n: number) => (n > 1 ? `${one} ${n} times` : one);
const some = (one: string, many: string) => (n: number) => (n > 1 ? `${n} ${many}` : one);

const KINDS = {
  read: { names: "read,read_file,read_many_files,view,view_file,view_image,open_file,attachment_read,notebookread", doing: "Reading", done: "Read", to: "read", of: files },
  look: { names: "grep,glob,ls,list_dir,list_directory,find,find_path,codebase_search,file_search,grep_search,search_files,search", doing: "Looking through", done: "Looked through", to: "look through", of: "the files" },
  search: { names: "web_search,websearch,search_web,google_web_search", doing: "Searching", done: "Searched", to: "search", of: times("the web") },
  page: { names: "web_fetch,webfetch,fetch,read_url_content", doing: "Reading", done: "Read", to: "read", of: (n: number, what: string) => (n > 1 ? `${n} web pages` : what ? `a page on ${what}` : "a web page") },
  run: { names: "exec,bash,exec_command,execute,run_command,run_terminal_command,run_shell_command,shell,terminal,session,nouride,bashoutput,write_stdin,get_command_or_subagent_output", doing: "Running", done: "Ran", to: "run", of: some("a command", "commands") },
  write: { names: "write,write_file,create_file,write_to_file", doing: "Writing", done: "Wrote", to: "write", of: files },
  change: { names: "edit,multi_edit,multiedit,edit_file,search_replace,replace,replace_file_content,apply_patch,notebookedit", doing: "Changing", done: "Changed", to: "change", of: files },
  recall: { names: "memory,memory_search,memory_read,memory_analyze", doing: "Looking in", done: "Looked in", to: "look in", of: "its memory" },
  remember: { names: "memory_write,person", doing: "Writing in", done: "Wrote in", to: "write in", of: "its memory" },
  ask: { names: "ask_agent", doing: "Asking", done: "Asked", to: "ask", of: (n: number, what: string) => (n > 1 ? `other agents ${n} times` : what || "another agent") },
  hand: { names: "delegate,task,agent,spawn_agent", doing: "Handing a part to", done: "Handed a part to", to: "hand a part to", of: some("a helper", "helpers") },
  skill: { names: "skill,load_skill,activate_skill", doing: "Reading", done: "Read", to: "read", of: some("a skill", "skills") },
  skills: { names: "skill_search", doing: "Looking for", done: "Looked for", to: "look for", of: "a skill" },
  taught: { names: "skill_install,skill_write,skill_root", doing: "Adding", done: "Added", to: "add", of: some("a skill", "skills") },
  send: { names: "send,send_message,send_file", doing: "Sending", done: "Sent", to: "send", of: some("a message", "messages") },
  plan: { names: "notes,plan,todowrite,todo_write,update_plan", doing: "Writing", done: "Wrote", to: "write", of: "its plan" },
  tools: { names: "toolsearch,tool_search,search_tool", doing: "Looking for", done: "Looked for", to: "look for", of: "a tool" },
  picture: { names: "image_gen,image_generation", doing: "Making", done: "Made", to: "make", of: some("a picture", "pictures") },
  question: { names: "ask_choice,askuserquestion", doing: "Asking", done: "Asked", to: "ask", of: some("a question", "questions") },
  mission: { names: "mission", doing: "Working on", done: "Worked on", to: "work on", of: "a mission" },
  automation: { names: "schedule", doing: "Working on", done: "Worked on", to: "work on", of: "an automation" },
  running: { names: "work", doing: "Looking at", done: "Looked at", to: "look at", of: "what is running" },
  agents: { names: "agent_search", doing: "Looking for", done: "Looked for", to: "look for", of: "an agent" },
  agent: { names: "agent_create", doing: "Making", done: "Made", to: "make", of: some("a new agent", "new agents") },
  setup: { names: "agent_configure,persona", doing: "Changing", done: "Changed", to: "change", of: "how an agent works" },
  folder: { names: "folder", doing: "Asking for", done: "Asked for", to: "ask for", of: some("a folder", "folders") },
  secret: { names: "secret_save", doing: "Keeping", done: "Kept", to: "keep", of: some("a credential", "credentials") },
  signin: { names: "agent_copy", doing: "Working on", done: "Worked on", to: "work on", of: some("a sign-in", "sign-ins") },
  other: { names: "", doing: "Using", done: "Used", to: "use", of: (n: number, what: string) => times(what || "a tool")(n) },
} satisfies Record<string, Kind>;
type KindName = keyof typeof KINDS;
const KIND_OF = new Map(Object.entries(KINDS).flatMap(([kind, { names }]) => names.split(",").map((name) => [name, kind as KindName] as const)));

/** What one app calls thinking a call over: its thoughts are the log's alone. */
const THOUGHTS = new Set(["think"]);
/** An app that says every tool of another's by one name of its own, which says nothing of what it did. */
const NAMELESS = new Set(["use_tool", "tool", "mcp_tool"]);

interface Call {
  seq: number;
  kind: KindName;
  /** The file, the site, the agent or the tool it is of, where its line says one. */
  what: string;
  /** How many files or pages one call is of: a read of four at once counts four. */
  count: number;
  /** Its caller's own words for it, which are the step's. */
  about?: string;
  lines: string[];
  pages: string[];
  from: number;
  to: number | null;
  state: SaidStep["state"];
  /** It waited on a person's yes, and has not gone on. */
  asked: boolean;
}

/** The tool a call is of: Nouride's own under each app's way of naming it, else the name the app gave. */
function toolOf(step: JobStep): string {
  const lent = /^(?:mcp__nouride__|mcp_nouride_[0-9a-f]+_|nouride__)(\w+)$/.exec(step.name ?? "")?.[1] ?? /^nouride(?:: |__)(\w+)/.exec(step.text)?.[1];
  return (lent ?? step.name ?? step.text.split(" ")[0] ?? "").toLowerCase();
}

function kindOfCall(tool: string, text: string): KindName {
  // One app says a search of the web and one of its files by the same name.
  if (tool === "search" && /^(web|x) search/i.test(text)) return "search";
  return KIND_OF.get(tool) ?? "other";
}

/** A tool with no words of its own here, as its maker named it: "github: create issue". */
function toolWords(tool: string): string {
  if (NAMELESS.has(tool)) return "";
  const [, server, name] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? [];
  return (server && name ? `${server}: ${name}` : tool).replace(/[_-]+/g, " ").trim();
}

/** A file's own name, at most this long: a row has room for a name, and the line under it has the path. */
const NAME_MAX = 48;

/** What a call is of, from its line past the tool's name: the file by its name, the site by its host, how many of them. */
function objectOf(kind: KindName, tool: string, text: string): { what: string; count: number } {
  if (kind === "other") return { what: toolWords(tool), count: 1 };
  if (kind === "ask") return { what: /"agent":\s*"([^"]+)"/.exec(text)?.[1] ?? "", count: 1 };
  if (kind === "page") {
    const many = Number(/ (\d+) pages:/.exec(text)?.[1] ?? 1);
    return { what: /https?:\/\/(?:www\.)?([^/\s"?#]+)/.exec(text)?.[1] ?? "", count: many };
  }
  if (kind !== "read" && kind !== "write" && kind !== "change") return { what: "", count: 1 };
  // "Read notes.md (1 - 40)", "File notes.md", "read a.ts, b.ts +2 more", and an app that says the tool's name alone.
  const rest = text.split(" ").slice(1).join(" ").replace(/\s*\([^)]*\)$/, "").trim();
  if (!rest || rest.startsWith("{")) return { what: "", count: 1 };
  const more = Number(/ \+(\d+) more$/.exec(rest)?.[1] ?? 0);
  const names = rest.replace(/ \+\d+ more$/, "").split(", ");
  const name = names[0]!.split("/").filter(Boolean).pop() ?? "";
  return { what: name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1)}…` : name, count: names.length + more };
}

const FAULTS = new Set(["failed", "timed_out", "killed"]);

/** What came of a call that did not simply go well, without the tool's name its own line begins with. */
function resultLine(step: JobStep): string {
  const name = step.name ?? "";
  return `→ ${name && step.text.startsWith(`${name} `) ? step.text.slice(name.length + 1) : step.text}`;
}

/** Each call with its result, in the order they began. `running`: a call with no result yet is at work, and else was cut off. */
function callsOf(steps: readonly JobStep[], running: boolean): Call[] {
  const calls: Call[] = [];
  const open: { id: string | undefined; call: Call }[] = [];
  for (const step of steps) {
    if (step.kind === "tool") {
      const tool = toolOf(step);
      const kind = kindOfCall(tool, step.text);
      const call: Call = { seq: step.seq, kind, ...objectOf(kind, tool, step.text), ...(step.about ? { about: step.about } : {}), lines: [step.text], pages: [], from: step.at, to: null, state: running ? "now" : "bad", asked: false };
      if (!THOUGHTS.has(tool)) calls.push(call);
      open.push({ id: step.callId, call });
    } else if (step.kind === "waiting" || step.kind === "tool_done") {
      const at = step.callId ? open.findIndex((one) => one.id === step.callId) : 0;
      const call = open[at]?.call;
      if (!call) continue;
      call.asked = step.kind === "waiting";
      if (step.kind === "waiting") continue;
      open.splice(at, 1);
      call.to = step.at;
      call.state = step.outcome && FAULTS.has(step.outcome) ? "bad" : "ok";
      if (step.outcome && step.outcome !== "ok") call.lines.push(resultLine(step));
      if (step.page) call.pages.push(step.page);
    }
  }
  return calls;
}

/** Two calls that read as one step: the same thing done, both gone well, neither with words of its own. */
const together = (one: Call, next: Call): boolean => one.state === "ok" && next.state === "ok" && one.kind === next.kind && !one.about && !next.about && (one.kind !== "other" || one.what === next.what);

function wordsOf(call: Call): string {
  const { doing, done, to, of } = KINDS[call.kind];
  const object = typeof of === "string" ? of : of(call.count, call.what);
  if (call.state === "now" && call.asked) return `Waiting for a yes to ${to} ${object}`;
  if (call.about) return sentence(call.about).replace(/\.$/, "");
  if (call.state === "now") return `${doing} ${object}`;
  return call.state === "bad" ? `Tried to ${to} ${object}` : `${done} ${object}`;
}

export function saidSteps(steps: readonly JobStep[], running: boolean): SaidStep[] {
  const grouped: Call[] = [];
  for (const call of callsOf(steps, running)) {
    const last = grouped.at(-1);
    if (last && together(last, call)) {
      last.count += call.count;
      last.lines.push(...call.lines);
      last.pages.push(...call.pages);
      // Calls made at once end in any order.
      last.to = Math.max(last.to ?? 0, call.to ?? 0);
    } else grouped.push({ ...call });
  }
  return grouped.map((call) => ({ key: call.seq, words: wordsOf(call), state: call.state, ms: call.to === null ? null : Math.max(0, call.to - call.from), lines: call.lines, pages: call.pages }));
}
