/**
 * The approvals only an admin answers, and what each changes, said to someone who may not: a change to an agent's own
 * persona or its skill roots, a folder or a group of this machine's given to an agent, a sign-in or a file of one agent's
 * copied to another, who People says a person is, a program installed for every agent, this machine's packages, and what
 * the orchestrator's coding CLI asks to do. Who may answer the rest from a chat is the daemon's rule
 * (`tools/approval-answerers.ts`).
 */

import type { ApprovalRequest, HardlineClass } from "./types/tool.ts";

/** The classes whose approval only an admin answers, and what each changes — said to someone who may not answer it. */
const ADMIN_ANSWERS: ReadonlyMap<HardlineClass, string> = new Map<HardlineClass, string>([
  ["persona", "an agent's persona"],
  ["folder", "which of this machine's folders an agent reads or writes"],
  ["machine-group", "which of this machine's groups an agent's user is in"],
  ["agent-copy", "what one agent holds of another's: its sign-in at a site, or a file of its private folder"],
  ["people", "who People says a person is, and an admin is one"],
  ["shared-tools", "a program every agent runs, installed as the daemon's user"],
  ["system-packages", "this machine's system packages, as root"],
  ["orchestrator-cli", "this server, by a command of the orchestrator's coding CLI"],
]);

/** Whether only an admin answers this request — never an agent, whatever it may reach (`cli/commands/approvals.ts`). */
export function adminOnly(request: Pick<ApprovalRequest, "hardlineClass">): boolean {
  return request.hardlineClass !== undefined && ADMIN_ANSWERS.has(request.hardlineClass);
}

/** What it changes, where only an admin answers it — "an agent's persona" — or null for any other request. */
export function adminOnlyChanges(request: Pick<ApprovalRequest, "hardlineClass">): string | null {
  return request.hardlineClass === undefined ? null : (ADMIN_ANSWERS.get(request.hardlineClass) ?? null);
}

/** What someone who may not answer it is told, where only an admin may; null for any other request. */
export function adminOnlyNotice(request: Pick<ApprovalRequest, "hardlineClass">): string | null {
  const changes = adminOnlyChanges(request);
  return changes ? `Only an admin can answer this one: it changes ${changes}.` : null;
}
