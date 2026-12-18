import { createFileRoute } from "@tanstack/react-router";
import ChatPage from "@/modules/chat/index.page";

/**
 * A conversation, by its id, and `?pane=` what is open in the pane beside it (`<kind>:<id>`), so leaving a page's full
 * screen comes back to it as it was.
 *
 * Never a message: `?initialMessage=…` was one, and it was the auto-send-on-refresh bug: the message was in the URL, so
 * every reload sent it again. The message lives in the daemon from the moment it is accepted.
 */
export const Route = createFileRoute("/chat/$sessionId")({
  validateSearch: (search: Record<string, unknown>): { pane?: string } => (typeof search.pane === "string" && search.pane ? { pane: search.pane } : {}),
  component: ChatSessionRoute,
});

function ChatSessionRoute() {
  const { sessionId } = Route.useParams();
  const { pane } = Route.useSearch();
  return <ChatPage sessionId={sessionId} {...(pane ? { pane } : {})} />;
}
