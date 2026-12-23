/**
 * What a new agent starts as, and an existing one's tools and default (`routes/agent-tools.ts`).
 */

export type PresetId = "nourider" | "researcher" | "assistant" | "developer" | "custom";

export interface AgentPresetView {
  id: PresetId;
  label: string;
  summary: string;
  /** The headline an agent made from it starts with, when none is written. Absent from a daemon before 0.7.18. */
  headline?: string;
  /** The SOUL.md an agent made from it starts with — filled into the form, editable. Absent from a daemon before 0.8.1. */
  soul?: string;
  /** What it would give on this daemon. For `custom`, what its switches start ticked with: what every agent held before each was a switch. */
  tools: string[];
}

export interface AgentPresets {
  presets: AgentPresetView[];
  /** Every tool this daemon has, grouped for the switches. */
  groups: { label: string; tools: string[] }[];
  /** What each tool does, by tool, in one line: said under its switch. Never whether it is on. */
  lines: Record<string, string>;
  /** A tool that comes with another, to that other: while the other is on, the agent holds this one whatever its own switch says. */
  comesWith: Record<string, string>;
  /** What turning a tool off ends beside the tool itself, by tool: a sentence said under its switch. */
  alsoEnds: Record<string, string>;
  /** The tools an agent on a coding CLI holds whatever its list names. */
  cliHolds: string[];
}
