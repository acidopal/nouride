/**
 * The box's one order of agents, as the dashboard reads it: the Agents page's two lists worked out from who is pinned,
 * a list that came from somewhere other than `/status` put in the daemon's order, and the lists a person picks an
 * agent from left in the order the daemon gave.
 */

import { describe, expect, test } from "bun:test";
import type { Room } from "@nouride/wire";
import { inBoxOrder, moved, pinSections } from "@/commons/lib/agent-order";
import { orchestratorFirst } from "@/commons/lib/agents";
import { matchMentions, orderMentions } from "@/commons/components/chat/MentionMenu";

const agent = (id: string, displayName = id[0]!.toUpperCase() + id.slice(1)) => ({ id, displayName });
/** As the daemon lists them on a box where Zed then Milo are pinned: the orchestrator, the pinned, the rest by name. */
const BOX = [agent("nouva"), agent("zed"), agent("milo"), agent("abe"), agent("b2", "Kuro"), agent("nix")];
const ids = (list: { id: string }[]) => list.map((one) => one.id);

describe("the Agents page's two lists", () => {
  test("the orchestrator, the pinned in the order they were pinned in, and the others A to Z by the name a person reads", () => {
    // Whatever order the agents come in: a pin just pressed is drawn before the daemon lists them again.
    const shuffled = [agent("nix"), agent("b2", "Kuro"), agent("milo"), agent("nouva"), agent("abe"), agent("zed")];
    const { lead, pinned, others } = pinSections(shuffled, "nouva", ["zed", "milo"]);
    expect(lead?.id).toBe("nouva");
    expect(ids(pinned)).toEqual(["zed", "milo"]);
    // Kuro by its name, not by its id, which would put it second.
    expect(ids(others)).toEqual(["abe", "b2", "nix"]);
  });

  test("a pin of an agent that is gone, or of the orchestrator, is nobody's row", () => {
    const { lead, pinned, others } = pinSections(BOX, "nouva", ["gone", "nouva", "milo"]);
    expect([lead?.id, ids(pinned), ids(others)]).toEqual(["nouva", ["milo"], ["abe", "b2", "nix", "zed"]]);
  });

  test("with no orchestrator, nobody leads and everyone is pinned or among the others", () => {
    const { lead, pinned, others } = pinSections(BOX, null, ["milo"]);
    expect([lead, ids(pinned), ids(others)]).toEqual([undefined, ["milo"], ["abe", "b2", "nix", "nouva", "zed"]]);
  });

  test("names that differ only by case sort together, and the same name by id", () => {
    const { others } = pinSections([agent("b", "nox"), agent("a", "Nox"), agent("c", "Abe")], null, []);
    expect(ids(others)).toEqual(["c", "a", "b"]);
  });

  test("a drag puts one where it was dropped and leaves the rest in their order", () => {
    expect(moved(["a", "b", "c", "d"], 3, 0)).toEqual(["d", "a", "b", "c"]);
    expect(moved(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moved(["a", "b"], 1, 1)).toEqual(["a", "b"]);
  });
});

describe("a list of agents from somewhere else", () => {
  test("is put in the box's order, and one the box does not list comes after, as it came", () => {
    const holders = [{ agent: "nix" }, { agent: "ghost" }, { agent: "abe" }, { agent: "zed" }, { agent: "other" }, { agent: "nouva" }];
    expect(inBoxOrder(holders, (one) => one.agent, ids(BOX)).map((one) => one.agent)).toEqual(["nouva", "zed", "abe", "nix", "ghost", "other"]);
  });

  test("before the box's order is read, it is left as it came", () => {
    expect(inBoxOrder(["nix", "abe"], (id) => id, [])).toEqual(["nix", "abe"]);
  });
});

describe("the lists a person picks an agent from", () => {
  test("keep the daemon's order: the orchestrator first is all that is asked of them", () => {
    expect(ids(orchestratorFirst(BOX, "nouva"))).toEqual(ids(BOX));
    // An older list with the orchestrator elsewhere: it leads, and the rest stay as they were.
    expect(ids(orchestratorFirst([...BOX.slice(1), BOX[0]!], "nouva"))).toEqual(ids(BOX));
  });

  test("the @ menu offers a room's agents in the box's order, narrowed by what is typed, and only moves the busy last", () => {
    const room = { members: [{ agentId: "nix" }, { agentId: "abe" }, { agentId: "zed" }, { agentId: "nouva" }] } as Room;
    const candidates = BOX.map((one) => ({ agentId: one.id, displayName: one.displayName }));
    // The room's members were added in another order: the menu follows the box's.
    expect(orderMentions(matchMentions(room, candidates, "")).map((one) => one.agentId)).toEqual(["nouva", "zed", "abe", "nix"]);
    expect(orderMentions(matchMentions(room, candidates, "n")).map((one) => one.agentId)).toEqual(["nouva", "nix"]);
    const busy = candidates.map((one) => ({ ...one, busy: one.agentId === "zed" }));
    expect(orderMentions(matchMentions(room, busy, "")).map((one) => one.agentId)).toEqual(["nouva", "abe", "nix", "zed"]);
  });
});
