/**
 * Every tool's result masked against the credentials its agent's commands were given, and those sent in its
 * conversation — the masker itself is `@nouride/secrets`' (`mask.ts`), which says why exact values and not shapes.
 *
 * And against every credential the daemon holds itself (0.7.17): the store's values, and what the control token and the
 * files in the credentials directory hold. Whole, and only those worth masking in a conversation, as what leaves the
 * daemon is masked of them (`commons/egress.ts`) — a tool's result is stored as it comes back, so this is where a value
 * printed by a path no guard foresaw stops short of the session's history.
 */

import { maskSecrets, SecretMasker } from "@nouride/secrets";
import { valuesByLine } from "@/commons/output-line.ts";
import type { Tool, ToolContext } from "@nouride/shared";
import { egressValues } from "@/commons/egress.ts";

/** The same tool, with its result masked against the credentials this call could know of before anything sees it. */
export function withSecretMask(tool: Tool, known: (ctx: ToolContext) => Record<string, string>, own?: () => Record<string, string>): Tool {
  return {
    ...tool,
    async execute(args, ctx) {
      const mask = (text: string) => {
        const mine = maskSecrets(text, known(ctx));
        return own ? maskSecrets(mine, egressValues(own()), { whole: true }) : mine;
      };
      // What a running call prints goes to whoever watches the turn: masked against the same values as its result, as a
      // stream, so a value split between two pieces is never half shown.
      const printed = ctx.outputPiece ? streamed(ctx.outputPiece, known(ctx), own ? egressValues(own()) : {}) : null;
      const result = await tool.execute(args, printed ? { ...ctx, outputPiece: printed.piece } : ctx);
      printed?.end();
      const masked = mask(result.content);
      return masked === result.content ? result : { ...result, content: masked };
    },
  };
}

/** `said`, handed each piece once masked as a stream against `known` (as a result is) and `own` (whole). */
function streamed(said: (piece: string) => void, known: Record<string, string>, own: Record<string, string>): { piece: (piece: string) => void; end: () => void } {
  const first = new SecretMasker(valuesByLine(known));
  const then = new SecretMasker(valuesByLine(own), { whole: true });
  const out = (text: string) => void (text && said(text));
  return {
    piece: (piece) => out(then.push(first.push(piece))),
    end: () => out(then.push(first.end()) + then.end()),
  };
}
