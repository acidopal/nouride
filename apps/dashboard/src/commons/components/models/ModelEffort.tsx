/**
 * A model and the effort it thinks at, picked together: the one control for it, wherever the two are set. An agent's
 * Brain (its model, its lighter and its stronger one), the Models page's tiers, a mission and a chat each drew their
 * own: chips here, a dropdown there, and no effort at all in two of them, so a person who had learned one place had to
 * learn the next.
 *
 * The model is a field that suggests and takes any name typed (`Combobox`). The effort is a row of chips under it,
 * never a dropdown: the levels are few and a person compares them by seeing them. The first chip is always the way
 * back to what holds when nothing is picked here, in the words of the place it is in ("Default (high)", "Same as
 * Effort").
 */

import { useId, type ReactNode } from "react";
import { Combobox } from "@/commons/components/ui/Combobox";
import { Field } from "@/commons/components/ui/ui";
import { useWide } from "@/commons/hooks/use-wide";
import { cn } from "@/commons/lib/utils";

/** What is said of one level: why it is dimmed, and that it is the one in force now. */
export interface LevelNote {
  title?: string;
  dim?: boolean;
  now?: boolean;
}

export interface EffortPick {
  /** The level picked, or "" for the first chip: nothing of its own. */
  value: string;
  onChange: (next: string) => void;
  /** The levels after the first chip, in order. One picked that is not among them is still shown, as picked. */
  levels: readonly string[];
  /** The first chip's words: what holds when no level is picked here. */
  follow: string;
  /** A line under the chips. */
  hint?: string;
  note?: (level: string) => LevelNote | undefined;
}

/** The chips under a model's field: the way back first, then each level. */
function EffortChips({ pick, label, disabled = false }: { pick: EffortPick; /** What the chips set, read to a screen reader: "Effort", "Lighter model's effort". */ label: string; disabled?: boolean }) {
  const name = useId();
  const levels = pick.value && !pick.levels.includes(pick.value) ? [...pick.levels, pick.value] : pick.levels;
  return (
    // Not a `Field`: that is a label, and a press on a label's words presses its first control, which here is a pick.
    <div className="space-y-1.5" data-effort-chips={label}>
      <span id={name} className="block font-mono text-xs font-semibold uppercase tracking-wider text-base-content/85">
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby={name}>
        {["", ...levels].map((level) => {
          const checked = pick.value === level;
          const said = level ? pick.note?.(level) : undefined;
          return (
            <button
              key={level || "follow"}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={disabled}
              title={said?.title}
              onClick={() => pick.onChange(level)}
              className={cn("btn btn-xs min-h-8 rounded-lg", level ? "font-mono" : "", checked ? "btn-primary" : "btn-ghost border border-base-content/10", said?.dim && "opacity-60")}
            >
              {level || pick.follow}
              {said?.now ? " ·" : ""}
            </button>
          );
        })}
      </div>
      {pick.hint ? <span className="block text-xs leading-normal text-base-content/65">{pick.hint}</span> : null}
    </div>
  );
}

/**
 * For a `ModelEffort` that stands beside others in a grid's row (an agent's three models): its field and its chips
 * take the row's two lines, so the chips of all three start at one height however long each hint under a field is.
 * Side by side from a laptop's width; under that they are stacked, and each is its own block.
 */
export const BESIDE_OTHERS = "lg:row-span-2 lg:grid lg:grid-rows-subgrid lg:gap-y-3 lg:space-y-0";

export interface ModelPick {
  value: string;
  /** Every keystroke: the field is the answer. */
  onChange: (next: string) => void;
  /** A row picked, for a place that acts on a pick at once. */
  onPick?: (next: string) => void;
  options: string[];
  /** A model's own name where its list gives one beside the value it is picked by. */
  describe?: (option: string) => string | undefined;
  loading?: boolean;
  /** What the empty field says: what runs when no model is named here. */
  placeholder?: string;
}

export function ModelEffort({
  label,
  hint,
  model,
  effort,
  effortLabel,
  under,
  disabled = false,
  className,
}: {
  /** What the model is, over its field: "Model", "Lighter model, for small jobs". */
  label: string;
  hint?: string;
  model: ModelPick;
  /** Left out where the place has no effort to set for this model. */
  effort?: EffortPick | undefined;
  /** The chips' own name where "Effort" alone would be one of several on the page. */
  effortLabel?: string;
  /** Drawn under the model's field and over its effort: what belongs to the model alone, as its way back. */
  under?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  // The whole list on a press, in a wide window: a person who has not picked one knows no name to type. On a phone the
  // list waits for typing or the field's arrow, since one opened on a press moves under the keyboard.
  const wide = useWide();
  return (
    <div className={cn("space-y-3", className)} data-model-effort={label}>
      <Field label={label} {...(hint ? { hint } : {})}>
        <Combobox
          options={model.options}
          value={model.value}
          onChange={model.onChange}
          disabled={disabled}
          listOnPress={wide}
          {...(model.describe ? { describe: model.describe } : {})}
          {...(model.onPick ? { onPick: model.onPick } : {})}
          {...(model.loading !== undefined ? { loading: model.loading } : {})}
          {...(model.placeholder !== undefined ? { placeholder: model.placeholder } : {})}
        />
      </Field>
      {under}
      {effort ? <EffortChips pick={effort} label={effortLabel ?? "Effort"} disabled={disabled} /> : null}
    </div>
  );
}
