/**
 * The turn an agent is woken for where a person signed in again on a window it had opened, and it wrote that down
 * nowhere (`setup/sign-in-windows.ts`): in the chat it was closed in, after the turn that left it so. The daemon's own
 * message, and nothing its commands print: words that ask something of an agent in what a page or a program said are
 * rightly not taken for anybody's.
 */

import { newId, type ChatType, type GatewayName, type MessageEnvelope } from "@nouride/shared";
import { SYSTEM_SENDER } from "./deps.ts";

/** Its cause's `via`, and what the transcript's heading is chosen by (`turn-display.ts` in the dashboard). */
const WINDOW_CLOSED = "sign-in window closed";

export function signInEnvelope(chat: { agentId: string; gatewayId: string; chatId: string }, gateway: GatewayName, chatType: ChatType, text: string): MessageEnvelope {
  return {
    id: newId("msg"),
    timestamp: Date.now(),
    gateway,
    gatewayId: chat.gatewayId,
    chatId: chat.chatId,
    chatType,
    senderId: SYSTEM_SENDER,
    senderName: "Nouride",
    mentions: [chat.agentId],
    text,
    raw: { via: WINDOW_CLOSED },
  };
}
