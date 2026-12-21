/**
 * Lines that were on every request of every agent, said where they are read when needed.
 *
 * Each belongs to one kind of work, to one question or to a tool: a page for a person (the `artifacts` skill), a visual
 * bug read from a screenshot (the `mockup-design` and `browser-automation` skills), a scraper's page and a search
 * engine that is not scraped (`web_fetch`'s description and the `research` skill), setting the daemon up the first
 * time (the `nouride` skill), writing a skill (`skill_write`) and a mission asked for (`schedule`). What the harness
 * keeps of them, and the install steps and the `nouride` tool's rules, are asserted in the tests of those places; this
 * file holds the words where they went, each one the mistake it was written after.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createScheduleTool } from "@/modules/tools/builtins/schedule.ts";
import { createSkillWriteTool } from "@/modules/tools/builtins/skill-write.ts";
import { createWebFetchTool } from "@/modules/tools/builtins/web/fetch.ts";

const SKILLS = join(import.meta.dir, "../../../../content/skills");
/** A skill as one line: where Markdown wraps a sentence is not part of what it says. */
const skill = (name: string) => readFileSync(join(SKILLS, name, "SKILL.md"), "utf8").replace(/\s+/g, " ");

describe("a page for a person: the harness names its folder, and the `artifacts` skill carries the rest", () => {
  const artifacts = skill("artifacts");

  test("no question about how to deliver it: an agent asked, wrote it elsewhere and sent pictures", () => {
    expect(artifacts).toContain("**Ask nothing about how to deliver it**: an agent once asked, wrote the page in a folder of its own and sent pictures");
  });

  test("the answer says what it shows, never how it was made or that it was checked", () => {
    expect(artifacts).toContain("**In your answer say what it shows, never how you made it or that you checked it**");
    expect(artifacts).toContain("I checked the page at a desktop's and a phone's width, and it is tidy at both");
  });

  test("a file sent on the dashboard opens beside the chat: the file is sent, never its content or its path", () => {
    expect(artifacts).toContain("**A file you send on the dashboard** (any other than the artifact's own page) opens beside the chat, drawn as what it is: send the file, never paste its content or its path.");
  });

  test("a chat app has no card, and without the `nouride` tool the page's link is the daemon's", () => {
    expect(artifacts).toContain("Without the `nouride` tool the link is not yours to make: the daemon adds it under your reply, a button or a line, where it can, so never say you cannot link the page.");
    expect(artifacts).toContain("Only the dashboard draws a card: the platform is named in your context (`Platform:`) or in your message's header, and never say a card is under your answer in Telegram, WhatsApp or Discord.");
  });
});

describe("a visual bug read from a screenshot is the visual skills' rule", () => {
  const rule = "a layout bug is caused by code";

  test("`mockup-design`: read the picture, then the source; no script to crop, OCR or measure pixels", () => {
    const text = skill("mockup-design");
    expect(text).toContain("**A visual bug somebody shows you** (a screenshot of an overlap, a wrong colour, a broken layout) is read from the picture, and then the fix is looked for in the source: the template, the stylesheet, the component.");
    expect(text).toContain("Never write or run a script to crop, OCR or measure pixels");
    expect(text).toContain(rule);
  });

  test("`browser-automation`: the same, for a screenshot of a page it drove", () => {
    const text = skill("browser-automation");
    expect(text).toContain("**A visual bug in a screenshot (an overlap, a wrong colour, a broken layout) is read from the picture, then fixed at the source:** the template, the stylesheet, the component.");
    expect(text).toContain("Never write or run a script to crop, OCR or measure pixels");
    expect(text).toContain(rule);
  });
});

describe("a page fetched as HTML before a scraper, and no scraping of a search engine", () => {
  test("`web_fetch`'s description names the task that needs `html`, and why: the Markdown reads like the complete page", () => {
    const description = createWebFetchTool({ urlPolicy: { allowPrivate: false } }).definition.description;
    expect(description).toContain('`format: "html"` before you write a scraper or a parser for a page');
    expect(description).toContain("the Markdown has dropped the class and id attributes a selector needs and still reads like the complete page");
    expect(description).toContain("or `ld+json` the frontmatter does not carry");
  });

  test("the `research` skill says not to scrape a search engine: the two tools already do it", () => {
    const text = skill("research");
    expect(text).toContain("Never write a script that scrapes a search engine: `web_search` and `web_fetch` already do it, without an approval and without a parser you have to maintain.");
  });
});

describe("setting the daemon up the first time is the `nouride` skill's", () => {
  test("the dashboard, `doctor` for what is still wrong, and where the questions are answered", () => {
    const text = skill("nouride");
    expect(text).toContain("## Setting the daemon up for the first time");
    expect(text).toContain("The dashboard walks through providers, agents and gateways, and `doctor` (through the `nouride` tool) reports what is still wrong");
    expect(text).toContain("The person can run `nouride doctor` on the host themselves.");
  });
});

describe("what a skill is for, and what a mission is", () => {
  test("`skill_write`'s description: never one task and never where a task stands", () => {
    const tool = createSkillWriteTool({ registry: { reloadAll: async () => {} } as never, agentsDir: "/nowhere" });
    expect(tool.definition.description).toContain("the procedure for a kind of task, for the next time work like this comes up, never one task and never where a task stands.");
  });

  test('`schedule`\'s description says a mission asked for, however small, is `mission`: a coding CLI\'s block no longer says "misi"', () => {
    const tool = createScheduleTool({ chats: () => ({ chats: [], othersGateways: [] }), store: {} as never, timezone: () => "UTC", agentExists: () => true, post: async () => true });
    expect(tool.definition.description).toContain("Propose an automation, never a mission");
    expect(tool.definition.description).toContain("a mission asked for, however small, is `mission`");
  });
});
