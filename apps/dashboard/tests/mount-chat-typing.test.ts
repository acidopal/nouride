/**
 * Typing in the chat box must not re-render the conversation around it (`Conversation.tsx`).
 *
 * The text state used to live in `Conversation` itself (and as `useState` in `FloatingChat`),
 * so every keystroke re-ran `interleave`, `useMotionList`, `useStreamMarks` and re-rendered the
 * header, drawers and every message in the transcript. Moving input and completion-menu state
 * into a dedicated composer keeps keystrokes local to the box, and so does keeping what is typed
 * (`lib/chat-box.ts`), which is written at every one of them.
 */

import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ConversationProps } from "@/commons/components/chat/Conversation";
import { answer, dom, recordPosts, type, useMountHarness } from "./mount-harness.ts";
import { AT_REST } from "./floating-chat-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const agent = (id: string, displayName: string) => ({ id, displayName, headline: "", status: "online" as const });
const CHAT_AGENTS = {
  agents: [agent("nouva", "Nouva"), agent("nix", "Nix")],
  orchestrator: "nouva",
  looks: new Map(),
  nameOf: (id: string) => (id === "nouva" ? "Nouva" : id),
};
/** What the page knows of its agents before the daemon said: nobody. */
const NOBODY_YET = { ...CHAT_AGENTS, agents: [], orchestrator: null };

/** Who was here last, as the browser keeps it: a page is drawn with it before the daemon says who is signed in. */
const SIGNED_IN = JSON.stringify({ kind: "user", role: "admin", actor: "tester", user: null, setup: { complete: true } });
const kept = (chat: string) => JSON.parse(dom.localStorage.getItem(`nouride-chat-words:${chat}`) ?? "null") as string | null;

/** One conversation with no page around it, drawn with `props` and again with others as the test says. */
async function mounted(props: Partial<ConversationProps>, run: (at: { host: HTMLElement; box: () => HTMLTextAreaElement; headers: () => number; draw: (next: Partial<ConversationProps>) => void }) => Promise<void>): Promise<void> {
  const { createRoot } = await import("react-dom/client");
  const { flushSync } = await import("react-dom");
  const { ToastProvider } = await import("@/commons/components/ui/toast");
  const { Conversation } = await import("@/commons/components/chat/Conversation");
  dom.localStorage.setItem("nouride:last-session", SIGNED_IN);
  const host = dom.document.createElement("div") as unknown as HTMLElement;
  dom.document.body.appendChild(host as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let headers = 0;
  let shown = props;
  const header: ConversationProps["header"] = (now) => {
    headers += 1;
    return createElement("header", null, now.agentName);
  };
  const root = createRoot(host);
  const draw = (next: Partial<ConversationProps>) => {
    shown = { ...shown, ...next };
    const chat = createElement(Conversation, { agents: CHAT_AGENTS as never, onSession: () => {}, header, ...shown });
    flushSync(() => root.render(createElement(QueryClientProvider, { client }, createElement(ToastProvider, null, chat))));
  };
  const box = () => host.querySelector("textarea[data-composer]") as HTMLTextAreaElement;
  try {
    draw({});
    await eventually(() => box() !== null, 3_000, "the composer");
    await run({ host, box, headers: () => headers, draw });
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
}

describe("typing in the chat composer", () => {
  test("does not re-render the conversation or its header on keystrokes, and keeps each one", async () => {
    answer({ ...AT_REST, "/commands": { status: 200, body: { commands: [{ command: "/status", description: "Status" }] } } });
    const { posts, restore } = recordPosts();
    try {
      await mounted({ sessionId: "ses_1", agent: "nouva" }, async ({ host, box, headers }) => {
        await eventually(() => host.textContent?.includes("is the disk full?") === true, 3_000, "the transcript");
        const send = host.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
        const before = headers();

        for (const value of ["h", "he", "hel", "hell", "hello"]) {
          type(box(), value);
          await eventually(() => box().value === value && !send.disabled, 2_000, `typed ${value}`);
          expect(kept("tester:ses_1")).toBe(value);
        }

        expect(headers()).toBe(before);

        send.click();
        await eventually(() => posts.some((p) => p.path === "/chat/send" && (p.body as { text?: string }).text === "hello"), 3_000, "the sent message");
        await eventually(() => box().value === "" && kept("tester:ses_1") === null, 2_000, "cleared box");
      });
    } finally {
      restore();
    }
  });
});

describe("a new chat written in before the page knows which agent it starts with", () => {
  test("keeps what is typed once it does, after what already waited in that agent's box, and sends nothing before", async () => {
    dom.localStorage.setItem("nouride-chat-words:tester:new:nix", JSON.stringify("from yesterday"));
    answer(AT_REST);
    await mounted({ agent: "nix", agents: NOBODY_YET as never }, async ({ host, box, draw }) => {
      const send = () => host.querySelector('button[aria-label="Send message"]') as HTMLButtonElement;
      type(box(), "typed early");
      await eventually(() => box().value === "typed early", 2_000, "typed");
      // It went to the orchestrator, whichever agent the page was opened with.
      expect(send().disabled).toBe(true);
      draw({ agents: CHAT_AGENTS as never });
      await eventually(() => box().value === "from yesterday\ntyped early", 2_000, `both in the box, which holds "${box().value}"`);
      expect(send().disabled).toBe(false);
    });
    expect([kept("tester:new:nix"), kept("tester:new:")]).toEqual(["from yesterday\ntyped early", null]);
  });

  test("does not take what was typed into a conversation opened meanwhile, nor from one agent's box to another's", async () => {
    answer(AT_REST);
    await mounted({ agents: NOBODY_YET as never }, async ({ box, draw }) => {
      type(box(), "for the orchestrator");
      await eventually(() => box().value === "for the orchestrator", 2_000, "typed");
      draw({ sessionId: "ses_1", agents: CHAT_AGENTS as never });
      await eventually(() => box().value === "", 2_000, "the conversation's own box");
    });
    await mounted({ agent: "nix" }, async ({ box, draw }) => {
      type(box(), "for Nix");
      await eventually(() => box().value === "for Nix", 2_000, "typed");
      draw({ agent: "nouva" });
      await eventually(() => box().value === "", 2_000, "the other agent's own box");
    });
    expect([kept("tester:ses_1"), kept("tester:new:nix"), kept("tester:new:nouva")]).toEqual([null, "for Nix", null]);
  });

  test("a message written for the person waits for it, and takes the place of what waited there", async () => {
    dom.localStorage.setItem("nouride-chat-words:tester:new:nix", JSON.stringify("from yesterday"));
    answer(AT_REST);
    let taken = 0;
    await mounted({ agent: "nix", agents: NOBODY_YET as never, draft: { text: "Check the backup", onTaken: () => void (taken += 1) } }, async ({ box, draw }) => {
      expect([box().value, taken]).toEqual(["", 0]);
      draw({ agents: CHAT_AGENTS as never });
      await eventually(() => box().value === "Check the backup" && taken > 0, 2_000, "the message in the box");
    });
    expect([kept("tester:new:nix"), taken]).toEqual(["Check the backup", 1]);
  });
});
