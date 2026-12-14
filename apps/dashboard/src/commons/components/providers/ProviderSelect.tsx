/**
 * Picking a model provider: the dashboard's own dropdown, with a field to type a provider's name into. Each place a
 * provider is picked had the browser's own list, which on an install with a dozen providers is read line by line and
 * looks like no other control on the page.
 *
 * The answer is always a provider of the list (`SearchSelect`). One the agent is on that is no longer offered is still
 * shown as what is picked, by its name: the list never claims a choice it does not have.
 */

import { SearchSelect } from "@/commons/components/ui/SearchSelect";

export interface ProviderPick {
  name: string;
  /** False: it has no key yet, and is said so on its row. Absent where the place lists only providers that can answer. */
  hasCredential?: boolean;
  /** Its row's words where they say more than its name: "Each agent's own". */
  words?: string;
}

export function ProviderSelect({
  profiles,
  value,
  onChange,
  label = "Provider",
  disabled = false,
  small = false,
  className,
}: {
  profiles: readonly ProviderPick[];
  value: string;
  onChange: (next: string) => void;
  /** What is being picked, as the button and the list are named: "Provider", "Fallback 2 provider". */
  label?: string;
  disabled?: boolean;
  small?: boolean;
  className?: string;
}) {
  return (
    <SearchSelect
      label={label}
      searchLabel="Find a provider"
      noMatch={(typed) => `No provider called “${typed}”`}
      align="start"
      small={small}
      className={className ?? "w-full"}
      disabled={disabled}
      options={profiles.map((one) => ({ value: one.name, label: one.words ?? one.name, ...(one.hasCredential === false ? { detail: "No API key" } : {}) }))}
      value={value}
      placeholder={value || "Choose a provider"}
      onChange={onChange}
    />
  );
}
