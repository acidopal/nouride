/**
 * How this agent installs a program that is not there, for `exec` to say when one is not found (`ToolContext.installSteps`).
 *
 * The same facts the harness is built from (`prepare.ts`): where the agent's programs go, whether it is its own user, who
 * changes what every agent runs, and its approval level, so what it is told and what happens cannot disagree.
 */

import { agentCommandsHaveOwnUsers } from "@nouride/runtime";
import { installLadder } from "@/modules/llm/prompt/harness-skills.ts";
import { agentBins } from "@/modules/toolchain/env.ts";
import type { ExecutorDeps } from "./types.ts";

export function installStepsFor(deps: Pick<ExecutorDeps, "binDir" | "approvalLevel" | "sharedTools">, agentId: string, privateDir: string | undefined): () => string {
  return () => {
    const { binDir, ownHome, sharedBinDir } = agentBins(deps.binDir, privateDir, agentCommandsHaveOwnUsers());
    const keeper = agentCommandsHaveOwnUsers() && deps.sharedTools ? deps.sharedTools(agentId) : undefined;
    return installLadder(binDir, { approvals: deps.approvalLevel?.(), ownHome, sharedBin: sharedBinDir, ...(keeper !== undefined ? { sharedTools: keeper } : {}) });
  };
}
