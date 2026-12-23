/**
 * The public list of models, asked for when a model's own endpoint does not say how much it holds.
 *
 * A table in the code knows the models that were out when it was written, and a new one ran on a guess until the next
 * release. The list (models.dev) has a model the day it is out. It is fetched at most once a day, and only where an
 * endpoint left a model's window or its longest reply unsaid. The request is a plain GET of a public
 * file, and says nothing of the install or of the model.
 *
 * A turn never waits for it: it is answered from what was last read, kept across a restart, and a stale or missing
 * list is fetched in the background for the next turn.
 */

import { publicLimits, readPublicModels, type PublicModelList } from "@nouride/llm";
import { createLogger } from "@nouride/shared";

const log = createLogger("llm.public-models");

const LIST_URL = "https://models.dev/api.json";
const LIST_TTL_MS = 24 * 60 * 60 * 1000;
/** A machine with no way out asks this often, not once a turn. */
const FAILURE_TTL_MS = 60 * 60 * 1000;
const LIST_TIMEOUT_MS = 20_000;

export interface KeptPublicModels {
  /** When it was read. */
  at: number;
  models: PublicModelList;
}

export interface PublicModelsDeps {
  kept: { load(): KeptPublicModels | null; save(read: KeptPublicModels): void };
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class PublicModels {
  private read: KeptPublicModels | null;
  private failedAt = Number.NEGATIVE_INFINITY;
  private asking = false;

  constructor(private readonly deps: PublicModelsDeps) {
    this.read = deps.kept.load();
  }

  /** What the list last said of `model`; null when it has no such model, or nothing was read yet. */
  limitsOf(model: string): { window: number; output: number | null } | null {
    const now = this.now();
    if (!this.asking && now - (this.read?.at ?? Number.NEGATIVE_INFINITY) >= LIST_TTL_MS && now - this.failedAt >= FAILURE_TTL_MS) void this.ask();
    return this.read ? publicLimits(this.read.models, model) : null;
  }

  /** Never throws: a list that cannot be read leaves the last one standing. */
  private async ask(): Promise<void> {
    this.asking = true;
    try {
      const res = await (this.deps.fetchImpl ?? fetch)(LIST_URL, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) });
      const models = res.ok ? readPublicModels(await res.json()) : null;
      if (!models) throw new Error(res.ok ? "the list did not read as models" : `HTTP ${res.status}`);
      this.read = { at: this.now(), models };
      this.deps.kept.save(this.read);
    } catch (err) {
      this.failedAt = this.now();
      log.warn("the public model list could not be read", { url: LIST_URL, error: String(err) });
    } finally {
      this.asking = false;
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
}
