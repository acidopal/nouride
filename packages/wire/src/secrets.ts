/**
 * The secret store (`routes/secrets.ts`): names, locks and what changed, and never a value. And the sites agents are
 * signed in to (`routes/sign-ins.ts`), never what a sign-in holds.
 */

/** One credential as the dashboard sees it: a name, where it comes from, and what needs it. */
export interface SecretEntry {
  name: string;
  /**
   * Where the value actually resolves from.
   *
   * `missing` is the one worth having: something in the configuration references this name and
   * nothing sets it. Without it a missing credential shows up as a gateway that will not connect,
   * which says nothing about which secret is absent.
   */
  origin: "env" | "store" | "missing";
  /** Where this name is referenced from — a provider, a gateway, sign-in. Empty for an orphan. */
  usedBy: string[];
  /**
   * Stored, and an environment variable of the same name wins anyway.
   *
   * Resolution reads the environment first, so the stored value does nothing. Saying so is the
   * difference between a puzzling no-op and a fact.
   */
  shadowed: boolean;
  /** What is said about it (0.8.19): free fields, a name and a text each. Never secret; the value is never sent. */
  fields?: Record<string, string>;
  /** The agents that cannot use it as they are set up, though it is saved for them: one on a coding CLI with Nouride's terminal off. */
  notHandedTo?: string[];
  /** The agents whose commands are handed it, and which commands: `*` for every one. */
  givenTo?: { agent: string; commands: string[] }[];
  addedBy?: string;
  addedAt?: string;
  changedAt?: string;
}

/** Whether the store is encrypted, and how far its key is from the data (0.8.19). Where the key is, never the key. */
export interface SecretLock {
  encrypted: boolean;
  key?: { where: string; level: "outside" | "install" | "data" };
}

/** A change to what is said about a secret: names to texts to set (an empty text removes), names to remove. */
export interface FieldChange {
  set?: Record<string, string>;
  remove?: string[];
}

/** One agent's sign-in to a site as one account, as the Sign-ins on Secrets list it. */
export interface AgentSignIn {
  agentId: string;
  /** The site's host name, and the account as a person knows it. */
  site: string;
  account: string;
  /** Where it is in the agent's private folder: what shares that place goes with it when it is removed. */
  place: string;
  /** When a person signed in to it; null while a copy the agent was allowed has not reached it. */
  signedInAt: number | null;
}
