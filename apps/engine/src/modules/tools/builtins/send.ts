/**
 * `send` — a file into the chat the agent is in, or a message into another.
 *
 * Two tools before, told apart by a line of the harness: one put a file in the chat its call came from, the other a
 * message, with files, in another chat. A model asked to send a PDF to a group chose between them, and the one that
 * asks nobody could not reach the group. One tool now, and `to` is the difference:
 *
 * - **No `to`: a file, here** (`attach.ts`). It discloses nothing `read` does not, so it asks nobody unless the
 *   agent's own `approval_required` names `send`.
 * - **`to`: a message, there** (`send-message.ts`), its files as attachments. It speaks to people outside this
 *   conversation, so a person is asked, every time, at the agent's approval level.
 * - **Nothing: the chats it can reach.** Nothing is sent and nobody is asked.
 *
 * Words alone with no `to` are not a send: they are the agent's reply, and the answer says so with the list.
 */

import type { Tool, ToolContext, ToolResult } from "@nouride/shared";
import { given } from "@/modules/tools/arguments.ts";
import { auditableArgs } from "@/modules/tools/audited.ts";
import { fileParameters, sendHere, type SendFileOptions } from "@/modules/tools/builtins/attach.ts";
import { sendElsewhere, type SendMessageOptions } from "@/modules/tools/builtins/send-message.ts";

/** The ways a call names a file. With none of them and no `to`, nothing is sent. */
const FILE_KEYS = ["path", "paths", "url", "document"] as const;

const NO_OTHER_CHAT = "Nothing was sent: you reach no other chat from here, and words for this chat are your reply. A file goes into this chat by its `path`, `paths` or `url`, with no `to`.";

export function createSendTool(file: SendFileOptions, message?: SendMessageOptions): Tool {
  const elsewhere = message ? sendElsewhere(message) : null;
  const toAnother = (args: Record<string, unknown>) => elsewhere !== null && typeof args.to === "string" && args.to.trim() !== "";
  const namesFile = (args: Record<string, unknown>) => FILE_KEYS.some((key) => given(args[key]));

  return {
    requiresApproval: false,
    definition: {
      name: "send",
      description:
        "Send a file into this chat" +
        (elsewhere ? ", or a message into another. With no `to`, a file" : ". The file") +
        " reaches the person here as a real attachment, not pasted text: `path`, `paths` for several that belong together (the slides of a carousel, the pages of a scan) in ONE call, " +
        (file.documentFile ? "`document` for a file kept in the knowledge base, " : "") +
        'or `url` for one from the web (the `image:` URL of an image search goes straight in). ' +
        "**Never download it with `curl` or `wget` first**: a shell download of a picture succeeds on a Cloudflare check or a login wall, and you hold an HTML page named `.jpg`; `url` fetches it under the size cap and refuses a page that is not the file. " +
        "**Never invent a URL from memory**: use one a search returned or the person gave you, and say so when you have none." +
        (elsewhere
          ? " With `to`, `text` goes into another chat you know (a person's one-to-one chat or a group), `path` or `paths` as its files, and becomes part of that chat's conversation. Words for this chat are your reply, never this tool. With no arguments it lists the chats you can reach."
          : ""),
      parameters: {
        type: "object",
        properties: {
          ...(elsewhere
            ? { to: { type: "string", description: 'Another chat: a person\'s key or name ("mira"), a group\'s name, or a chat address `gateway:chat` from the list. Left out: this chat.' } }
            : {}),
          text: {
            type: "string",
            description: elsewhere
              ? "With `to`, the message, exactly as it should arrive. With a file, its caption: a short line saying what it is, not its contents."
              : "The file's caption: a short line saying what it is, not its contents.",
          },
          ...fileParameters(file),
        },
        // Nothing is required: the call for the list has no argument, and a `text` it had to carry would be made up.
        required: [],
      },
    },

    auditArgs: (args, ctx) => (elsewhere && toAnother(args) ? elsewhere.auditArgs(args, ctx) : auditableArgs(args)),

    async beforeGate(args, ctx) {
      if (elsewhere && toAnother(args)) await elsewhere.beforeGate(args, ctx);
    },

    // A file into this chat is the agent's own list's to decide, as for a tool with no gate of its own.
    gateApplies: (args) => toAnother(args) || !namesFile(args),

    gate(args, ctx) {
      if (elsewhere && toAnother(args)) return elsewhere.gate(args, ctx);
      // The list, and words with nowhere to go: nothing leaves, so nobody is asked.
      return { action: "run", via: "ceiling" };
    },

    sendsOut: (args, ctx) => (elsewhere && toAnother(args) ? elsewhere.sendsOut(args, ctx) : null),

    async execute(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
      if (elsewhere && toAnother(args)) return await elsewhere.execute(args, ctx);
      // A `to` where no other chat is reached: its file is not put in this chat for the one it named.
      if (!elsewhere && given(args.to)) return { content: NO_OTHER_CHAT, isError: true };
      if (namesFile(args)) return await sendHere(args, ctx, file);
      // No file and no `to`: the chats there are, where there are any to send into.
      return elsewhere ? await elsewhere.execute(args, ctx) : { content: NO_OTHER_CHAT, isError: true };
    },
  };
}
