/**
 * Which agents a few words find, on the Agents page and in every list an agent is picked from: each word as it was typed
 * or in another form of it, so "finance" finds the agent whose headline says "Financial Strategist". The pickers read
 * the name and the id alone, and an agent known by its work was not in them.
 *
 * Loose on purpose. The list is a household's agents, so one too many is read past in a glance, and one left out is an
 * agent nobody finds. What it knows is how English words end; a word of another language is found as it is written.
 *
 * The daemon's rule, by which `agent_search` answers an agent (`tools/builtins/agent-words.ts`), kept here as a copy: the
 * dashboard shares no code with the daemon. `agent-words-parity.test.ts` holds the two to one answer.
 */

const wordsOf = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter(Boolean);

/** What English puts after a word's root: finance and financial; writes, writer and writing; strategy and strategist. */
const ENDING = /^(?:e|e?s|ed|ers?|ors?|ings?|(?:a?t)?ions?|e?ments?|i?al(?:ly)?|ists?|ity|ive|y|ies|an(?:ce|ts?)|t?ics?|sis|st)?$/;

/** The fewest letters two words share at their start to be forms of one: the "cod" of code and coding. */
const ROOT = 3;

/** Whether two words are forms of one: they begin alike, and what follows in each is an ending. */
function sameWord(typed: string, word: string): boolean {
  let alike = 0;
  while (alike < word.length && typed[alike] === word[alike]) alike += 1;
  // The agent's word is how the typed one begins: "infrastructure" finds "Infra and deploys".
  if (alike === word.length && alike > ROOT) return true;
  // What follows the first `at` letters, a letter doubled before the ending read once: planning, plans.
  const after = (whole: string, at: number) => whole.slice(whole[at] === whole[at - 1] ? at + 1 : at);
  const formsAt = (at: number) => ENDING.test(after(typed, at)) && ENDING.test(after(word, at));
  // Or one letter sooner, for an "e" that both words keep: manager, management.
  return (alike >= ROOT && formsAt(alike)) || (alike > ROOT + 1 && formsAt(alike - 1));
}

/**
 * The items a query finds, in the order given: those that hold every word of it, as typed or in another form; where
 * none holds them all, those that hold any. Every item for a query with no word in it.
 */
export function foundByWords<T>(query: string, items: readonly T[], textOf: (item: T) => string): T[] {
  const words = [...new Set(wordsOf(query))];
  if (words.length === 0) return [...items];
  const held = items.map((item) => {
    const text = textOf(item).toLowerCase();
    const own = wordsOf(text);
    return words.filter((word) => text.includes(word) || own.some((one) => sameWord(word, one))).length;
  });
  const all = items.filter((_, at) => held[at] === words.length);
  return all.length > 0 ? all : items.filter((_, at) => held[at] !== 0);
}
