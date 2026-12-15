/**
 * What a person writes reads as an agent's answer does: a list is a list, code is code, a line break stays one, and a
 * tag is still a tag. A long paste goes as a `.txt` file instead of filling the composer and the bubble.
 */

import { describe, expect, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { UserBubble } from "@/commons/components/chat/Turn";
import { PersonMessage } from "@/commons/components/chat/PersonMessage";
import { pastedAsFile } from "@/commons/lib/pasted-text";

const drawn = (element: ReactElement) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, element));

const WRITTEN = "Cek ini:\n- **satu**\n- dua\n\n`bun test`\nbaris baru";

describe("a person's message", () => {
  test("in their own bubble is Markdown: bold, a list, code, and a line break kept", () => {
    const html = drawn(createElement(UserBubble, { text: WRITTEN }));
    expect(html).toMatch(/<strong[^>]*>satu<\/strong>/);
    expect(html).toMatch(/<li[^>]*>.*dua.*<\/li>/s);
    expect(html).toContain(">bun test</code>");
    expect(html).toContain("<br");
    expect(html).not.toContain("**satu**");
  });

  test("from someone else in a group is Markdown too", () => {
    const html = drawn(createElement(PersonMessage, { name: "Rina", text: WRITTEN }));
    expect(html).toMatch(/<strong[^>]*>satu<\/strong>/);
    expect(html).not.toContain("**satu**");
  });
});

describe("a paste into the composer", () => {
  test("a short one stays text", () => {
    expect(pastedAsFile("halo", 1)).toBeNull();
    expect(pastedAsFile("x".repeat(2_000), 1)).toBeNull();
    expect(pastedAsFile(Array.from({ length: 40 }, () => "a").join("\n"), 1)).toBeNull();
  });

  test("a long one, by characters or by lines, is a .txt file holding exactly what was pasted", async () => {
    const long = "y".repeat(2_001);
    const file = pastedAsFile(long, 2)!;
    expect(file.name).toBe("pasted-2.txt");
    expect(file.type).toStartWith("text/plain");
    expect(await file.text()).toBe(long);
    expect(pastedAsFile(Array.from({ length: 41 }, () => "a").join("\n"), 1)?.name).toBe("pasted-1.txt");
  });
});
