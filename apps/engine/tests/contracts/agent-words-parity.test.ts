/**
 * An agent is found by the same words wherever it is looked for: by an agent with `agent_search`, and by a person on the
 * Agents page and in every list an agent is picked from. Each side has the rule in a file of its own, since the
 * dashboard shares no code with the daemon. Where they differ, a person who says "ask the finance one" sees it in the
 * list and the agent they said it to answers that there is none.
 *
 * So every word here, in every form, is looked for in every other by both.
 */

import { describe, expect, test } from "bun:test";
import { foundByWords as dashboards } from "../../../dashboard/src/commons/lib/agent-words.ts";
import { foundByWords as daemons } from "@/modules/tools/builtins/agent-words.ts";

const WORDS = (
  "finance finances financial strategy strategic strategist market markets marketing marketer analysis analyst analytics analyze " +
  "code codes coder coding write writes writer writing plan plans planned planner planning plane manage manager management secure security " +
  "infra infrastructure operate operator operations legal legacy contact contract general generate support suppose card care bug bugs app apps " +
  "note not test tests tester testing translate translation keuangan pemasaran agent-07 gpt-5 é"
).split(" ");
const LINES = ["Nash. Financial Strategist & Markets Analyst", "Kit. Writes code, and fixes what broke", "Otto. Infra: servers, DNS and deploys", "Ahli keuangan dan pajak", ""];
const QUERIES = ["", " , ", "finance coding", "writes documents", "keuangan pajak", "zzz", "FINANCE", "a", "dns & servers"];

describe("which agents a few words find, asked of the daemon's rule and of the dashboard's", () => {
  test("every word looked for in every other is found by both, or by neither", () => {
    const differ: string[] = [];
    let found = 0;
    for (const typed of WORDS) {
      const [one, other] = [dashboards(typed, WORDS, (word) => word), daemons(typed, WORDS, (word) => word)];
      if (one.join() !== other.join()) differ.push(`${typed}: the dashboard [${one.join(" ")}], the daemon [${other.join(" ")}]`);
      found += one.length;
    }
    expect(differ).toEqual([]);
    // More than each word finding itself, and far from every word finding every other: the rule was asked something.
    expect(found).toBeGreaterThan(WORDS.length * 1.5);
    expect(found).toBeLessThan(WORDS.length * 6);
  });

  test("and so is a query of several words, or of none, over agents' whole lines", () => {
    for (const query of [...QUERIES, ...WORDS]) expect([query, dashboards(query, LINES, (line) => line)]).toEqual([query, daemons(query, LINES, (line) => line)]);
    expect(daemons("finance", LINES, (line) => line)).toEqual([LINES[0]!]);
  });
});
