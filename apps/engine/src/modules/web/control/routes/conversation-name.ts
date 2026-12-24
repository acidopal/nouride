/**
 * A conversation's name, given by a person from its row in History or its own menu:
 *
 *   PUT /sessions/:id/title  { title: string | null }     null, or nothing but spaces, gives the automatic one back
 *
 * For whoever may delete the conversation (`conversationToChange`), a private chat on a chat app too: what it is called
 * here is nothing the person on the app sees. The audit says who named which one and not the name, which is as private
 * as the conversation it is taken from.
 */

import { sessionIdFor } from "@nouride/shared";
import type { ControlApp, ControlDeps } from "../types.ts";
import { conversationToChange, isNamed, shownName } from "../conversation.ts";
import { jsonBody } from "../payloads.ts";
import { readerOf } from "../whose.ts";

/** As long as a room's, whose field is the same one. */
const NAME_MAX = 100;

/** One line, whatever was pasted: a line break in a name is a space in every list. */
const asLine = (text: string) => text.replace(/[\p{Cc}\s]+/gu, " ").trim();

export function registerConversationNameRoutes(control: ControlApp, deps: ControlDeps): void {
  control.put("/sessions/:id/title", async (c) => {
    const { sessions } = deps;
    if (!sessions) return c.json({ error: "not available" }, 501);
    const conversation = conversationToChange({ ...deps, sessions }, readerOf(c.get("principal"), deps.ctx.config.people), c.req.param("id"));
    if (!conversation) return c.json({ error: "no such conversation", plain: "That conversation is not there any more. Reload the page." }, 404);
    if (!isNamed(deps, conversation)) {
      return c.json({ error: "a room, a group and a mission have a name of their own", plain: "This one has a name of its own: a room's is changed in its menu, a group's on the Groups page." }, 400);
    }
    const body = ((await jsonBody(c)) ?? {}) as Record<string, unknown>;
    if (body.title !== null && typeof body.title !== "string") return c.json({ error: "title: its name, or null for the automatic one", plain: "Type a name, or leave it empty for the automatic one." }, 400);
    const title = asLine(body.title ?? "") || null;
    if (title && title.length > NAME_MAX) return c.json({ error: `a name is ${NAME_MAX} characters at most`, plain: `That name is too long: ${NAME_MAX} characters at most.` }, 400);

    sessions.rename(conversation, title);
    const id = sessionIdFor(conversation);
    deps.audit.record({
      action: "session_renamed",
      actor: c.get("principal").actor,
      agentId: conversation.agentId,
      chatId: conversation.chatId,
      details: { session: id, name: title ? "given" : "taken away" },
    });
    return c.json({ title: shownName(deps, sessions.find(id) ?? { id }) } satisfies { title: string });
  });
}
