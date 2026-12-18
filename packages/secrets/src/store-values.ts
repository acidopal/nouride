/**
 * The values a secret store comes to hold, told to whoever listens: a secret stored or replaced, and one another
 * process stored, when it is read again. What was shown somewhere while a value was no secret yet is looked for then
 * (a guest link's copy of a page).
 */

import { createLogger } from "@nouride/shared";

const log = createLogger("secrets");

export type ValuesListener = (values: Record<string, string>) => Promise<void> | void;

export class NewValues {
  /** The values held at the last look. */
  private held: Set<string>;
  private readonly listeners: ValuesListener[] = [];

  constructor(stored: Record<string, { value: string }>) {
    this.held = new Set(Object.values(stored).map((entry) => entry.value));
  }

  listen(listener: ValuesListener): void {
    this.listeners.push(listener);
  }

  /**
   * The values `stored` holds that were not held at the last look, by name, told to each listener in turn and waited
   * for. A value deleted is new when it is stored again. A listener that fails is said, and fails nothing.
   */
  async tell(stored: Record<string, { value: string }>): Promise<void> {
    const fresh = Object.fromEntries(Object.entries(stored).flatMap(([name, entry]) => (this.held.has(entry.value) ? [] : [[name, entry.value]])));
    this.held = new Set(Object.values(stored).map((entry) => entry.value));
    if (Object.keys(fresh).length === 0) return;
    for (const listener of this.listeners) {
      try {
        await listener(fresh);
      } catch (err) {
        log.warn("after a value was stored, a listener failed", { error: String(err) });
      }
    }
  }
}
