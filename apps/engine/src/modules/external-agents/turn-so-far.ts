/**
 * What a coding CLI's turn has said and done so far: over each of its prompts, and on whichever of its agent's accounts
 * it went on (`account-moves.ts`). A message refused for a limit goes to the next account, and only that message: what
 * was answered before it, the steps that ran and what the person wrote meanwhile stay the turn's. Kept by each attempt
 * for itself, an answer already given was gone from the chat's page, a page read on the first account was one the turn
 * had not read (`ToolStep.outside`, what marks a mission), and a mission's limit counted its tokens from none again.
 */

import type { ChatMessage } from "@nouride/shared";
import type { ToolStep, TurnResult } from "@/modules/llm/executor/types.ts";
import type { UpdateReader } from "./updates.ts";

/** `own`: the agent's words, all of them. `told`: all its chat was told, in order, what was said of its account with it. */
interface Words {
  own: string;
  told: string;
  /** What of `told` its chat is yet to be given: the answer. */
  answer: string;
  /** The last message of the agent's: the answer where all of it went out already, so that the chat is not told it twice. */
  last: string;
  /** Whether any of `told` went out before the answer: the record then keeps the whole of it (`TurnResult.told`). */
  spoke: boolean;
}

const joined = (...parts: string[]): string => parts.filter(Boolean).join("\n\n");

export class TurnSoFar {
  /** The turn's messages as its conversation keeps them, with those that came while it worked. */
  readonly messages: ChatMessage[];
  readonly steps: ToolStep[] = [];
  calls = 0;
  /** What a person refused of what it asked for. */
  refused = 0;
  /** Its prompts that were answered. */
  prompts = 0;
  /** The tokens its CLI reported for them; null while it has reported none. */
  tokens: number | null = null;
  /** What its ended prompts spent, for the estimate while it runs: as reported, else as it was estimated then. */
  spent = 0;
  private words: Words = { own: "", told: "", answer: "", last: "", spoke: false };
  /** The last prompt that ended, and what was said before it: the end of its words may yet be taken back (`unsay`). */
  private heard: { read: UpdateReader; mask: (words: string) => string; before: Words } | undefined;

  constructor(message: ChatMessage) {
    this.messages = [message];
  }

  /** A prompt that has ended: its words, by `mask` as the conversation keeps them, and its steps. */
  reads(read: UpdateReader, mask: (words: string) => string): void {
    this.calls += read.toolCalls;
    this.steps.push(...read.steps);
    this.heard = { read, mask, before: this.words };
    this.hear();
  }

  /** A prompt that was refused, with `refusal`: the same, once each line of it on its way to the chat is there, but for the end of its words (`unsay`); and what it spent. */
  async failed(read: UpdateReader, mask: (words: string) => string, whole: boolean, refusal: string): Promise<void> {
    read.end();
    await read.settled();
    this.reads(read, mask);
    this.unsay(whole, refusal);
    this.spends(undefined, read.spent);
  }

  private hear(): void {
    if (!this.heard) return;
    const { read, mask, before } = this.heard;
    const said = mask(read.text);
    this.words = {
      own: joined(before.own, said),
      told: joined(before.told, said),
      answer: joined(before.answer, mask(read.unsaid)),
      last: mask(read.last) || before.last,
      spoke: before.spoke || read.spoke,
    };
  }

  /** What a prompt spent: as its CLI reported it, or, where it reported none, `estimated`. */
  spends(reported: number | undefined, estimated: number): void {
    if (reported !== undefined) this.tokens = (this.tokens ?? 0) + reported;
    this.spent += reported ?? estimated;
  }

  /** The last prompt was refused, or its answer was its maker's: the limit's own sentence is taken back (`UpdateReader.takeBack`). */
  unsay(whole: boolean, refusal?: string): void {
    this.heard?.read.takeBack(whole, refusal);
    this.hear();
  }

  /** Something said of its account; `out`: to its chat already, and not again with the answer. */
  says(words: string, out = false): void {
    const { told, answer, spoke } = this.words;
    this.words = { ...this.words, told: joined(told, words), answer: out ? answer : joined(answer, words), spoke: spoke || out };
  }

  /** The agent's words, for its conversation. */
  get own(): string {
    return this.words.own;
  }

  /**
   * Its reply as the chat is given it, and all it was told where some went out before. A turn in which the agent said
   * nothing has none, whatever was said of its account: one stopped by its clock as it waited is told as that.
   */
  get reply(): Pick<TurnResult, "text" | "told" | "conclusion"> {
    const { own, told, answer, last, spoke } = this.words;
    const text = own ? answer || last : "";
    return { text, ...(own && spoke ? { told } : {}), ...(last && last !== text ? { conclusion: last } : {}) };
  }
}
