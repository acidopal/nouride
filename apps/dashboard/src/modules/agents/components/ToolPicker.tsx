/**
 * Every tool this daemon has, grouped, each one a switch — for a Custom agent on the New Agent form
 * and for an existing agent's tools on its Tools tab. One component, so choosing tools at creation and
 * changing them later look the same.
 *
 * Under each switch, what the tool does: never whether it is on, which the switch says. A tool the agent holds
 * whatever its own switch says is drawn as it is held, ticked and locked, with what holds it: the tool it comes with,
 * while that one is on, or the coding CLI that answers the agent. Its own switch again once that is gone.
 */

import { Lock } from "lucide-react";
import type { AgentPresets } from "@nouride/wire";
import { Tag } from "@/commons/components/ui/Tag";

/** Why a tool is held whatever its switch says, in the words under it; null where its own switch decides. */
function heldBy(tool: string, selected: ReadonlySet<string>, comesWith: AgentPresets["comesWith"], always: readonly string[]): string | null {
  if (always.includes(tool)) return "Always on for an agent on a coding CLI.";
  const by = comesWith[tool];
  return by !== undefined && selected.has(by) ? `Comes with ${by}: turn ${by} off to take it away.` : null;
}

const NOTE = "ml-6 text-xs leading-snug text-base-content/65 [overflow-wrap:anywhere]";

export function ToolPicker({
  groups,
  lines,
  comesWith,
  alsoEnds,
  always = [],
  fresh,
  selected,
  disabled,
  onChange,
}: {
  groups: AgentPresets["groups"];
  /** What each tool does, by tool: said under its switch. */
  lines: AgentPresets["lines"];
  /** A tool that comes with another, to that other: held, and locked on, while the other is on. */
  comesWith: AgentPresets["comesWith"];
  /** What turning a tool off also ends, by tool. */
  alsoEnds: AgentPresets["alsoEnds"];
  /** Tools this agent holds whatever is picked: those of an agent on a coding CLI. */
  always?: readonly string[];
  /** Tools an update added since this list was last saved: each marked, so a person sees what is there to turn on. */
  fresh?: readonly string[];
  selected: ReadonlySet<string>;
  disabled?: boolean;
  onChange: (next: Set<string>) => void;
}) {
  const toggle = (tool: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(tool);
    else next.delete(tool);
    onChange(next);
  };
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {groups.map((group) => (
        <fieldset key={group.label} className="space-y-1.5 max-sm:space-y-0">
          <legend className="text-base-content/65 mb-1.5 text-[11px] font-bold uppercase tracking-wider font-mono">{group.label}</legend>
          {group.tools.map((tool) => {
            const held = heldBy(tool, selected, comesWith, always);
            return (
              <div key={tool} data-tool={tool} className="pb-1" {...(held ? { "data-tool-held": "" } : {})}>
                <label className={`flex items-center gap-2 text-sm max-sm:min-h-8 ${held ? "" : "cursor-pointer"}`}>
                  <input
                    type="checkbox"
                    className="checkbox checkbox-primary checkbox-xs"
                    checked={held !== null || selected.has(tool)}
                    disabled={disabled || held !== null}
                    onChange={(event) => toggle(tool, event.target.checked)}
                  />
                  <span className="font-mono text-xs">{tool}</span>
                  {fresh?.includes(tool) ? (
                    <Tag tone="mine" title="Added by an update since this list was last saved. It is off until you turn it on.">
                      New
                    </Tag>
                  ) : null}
                </label>
                {lines[tool] ? (
                  <p data-tool-line={tool} className={NOTE}>
                    {lines[tool]}
                  </p>
                ) : null}
                {held ? (
                  <p data-tool-held-by={tool} className={`${NOTE} mt-0.5 flex items-start gap-1`}>
                    <Lock size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span>{held}</span>
                  </p>
                ) : alsoEnds[tool] ? (
                  <p data-tool-also-ends={tool} className={`${NOTE} mt-0.5`}>
                    {alsoEnds[tool]}
                  </p>
                ) : null}
              </div>
            );
          })}
        </fieldset>
      ))}
    </div>
  );
}
