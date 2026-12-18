/**
 * How something is opened in the pane: the Chats page gives a way to (`OpenPaneContext`), and a card or a file's row
 * anywhere under it asks for a kind and an id. Where no page gives one (the floating chat, a room), there is no pane,
 * and what would have opened there opens full screen instead.
 */

import { createContext } from "react";
import type { PaneOpen } from "./address";

/** Opens something in the pane beside the conversation; null where no pane is. */
export const OpenPaneContext = createContext<((open: PaneOpen) => void) | null>(null);
