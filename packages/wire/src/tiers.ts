/**
 * The model tiers (`routes/tiers.ts`): the install's small and high models, the tier or model each helper key names, and
 * one agent's own pair.
 */

import type { ModelTier } from "@nouride/shared";

export type { ModelTier };

/** Each helper key a tier may be named in, as the daemon's view names it. */
export type TierHelper = "summaryModel" | "passModel" | "steerReplyModel" | "imageModel" | "learningModel";

export interface ModelTiersView {
  /**
   * `[llm.defaults]`: the provider the install's tiers are on, its three models, and the effort each works at for an
   * agent that names none of its own. Empty is unset: a model is `model`, `effort` the provider's own, and a tier's
   * effort the agent's own effort.
   */
  defaults: { provider: string; model: string; smallModel: string; highModel: string; effort: string; smallEffort: string; highEffort: string };
  /** Each helper key as written: a model id, a tier's name, or empty for each agent's own model. */
  helpers: Record<TierHelper, string>;
  /** `[memory] pass_provider`, beside a `pass_model` that names a model. */
  passProvider: string;
  editable: boolean;
}

export type ModelTiersPatch = Partial<{ model: string; smallModel: string; highModel: string; effort: string; smallEffort: string; highEffort: string } & Record<TierHelper, string>>;
