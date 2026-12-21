/**
 * The groups a number is in (`groups.ts`): what the daemon routes a group's message by when it holds two numbers.
 * Fetched whole once linked, kept by the joins and leaves WhatsApp reports, and unknown until fetched.
 */

import { describe, expect, test } from "bun:test";
import { aboutSelf, Membership, takePeopleChange, type PeopleChange } from "../src/groups.ts";

const SELF = ["628111000111@s.whatsapp.net", "99887766@lid"];

describe("a change to a group's people is about this number", () => {
  test("by its phone address or its hidden one, with or without a device, as a contact or a bare address", () => {
    expect(aboutSelf(["628111000111:12@s.whatsapp.net"], SELF)).toBe(true);
    expect(aboutSelf([{ id: "99887766@lid" }], SELF)).toBe(true);
    expect(aboutSelf([{ id: "55555@lid", phoneNumber: "628111000111@s.whatsapp.net" }], SELF)).toBe(true);
    expect(aboutSelf([{ id: "55555@lid", lid: "99887766:3@lid" }], SELF)).toBe(true);
  });

  test("and not when only others are named, nor when the number's own address is not known", () => {
    expect(aboutSelf(["628222000222@s.whatsapp.net", { id: "12345@lid" }], SELF)).toBe(false);
    expect(aboutSelf(["628111000111@s.whatsapp.net"], [])).toBe(false);
    // The same digits on the other kind of address are another account.
    expect(aboutSelf(["99887766@s.whatsapp.net"], SELF)).toBe(false);
  });
});

describe("the groups, as the daemon is told them", () => {
  test("nothing is said before they are fetched, and a join before then adds to nothing", () => {
    const told: string[][] = [];
    const groups = new Membership((ids) => told.push(ids));
    groups.joined(["g9@g.us"]);
    groups.left("g9@g.us");
    expect(told).toEqual([]);
  });

  test("fetched, then each join and leave says the whole set, in order; a change that changes nothing says nothing", () => {
    const told: string[][] = [];
    const groups = new Membership((ids) => told.push(ids));
    groups.fetched(["g2@g.us", "g1@g.us"]);
    groups.joined(["g3@g.us"]);
    groups.joined(["g3@g.us"]);
    groups.left("g1@g.us");
    groups.left("g1@g.us");
    expect(told).toEqual([["g1@g.us", "g2@g.us"], ["g1@g.us", "g2@g.us", "g3@g.us"], ["g2@g.us", "g3@g.us"]]);
  });
});

describe("a change to a group's people, taken in", () => {
  /** What one change did: what the daemon was told of other people, and what its own place in groups became. */
  function taken(update: Parameters<typeof takePeopleChange>[0]): { said: PeopleChange[]; groups: string[][] } {
    const said: PeopleChange[] = [];
    const groups: string[][] = [];
    const membership = new Membership((ids) => groups.push(ids));
    membership.fetched(["g1@g.us"]);
    groups.length = 0;
    takePeopleChange(update, SELF, membership, (change) => said.push(change));
    return { said, groups };
  }

  test("another person added or gone is said to the daemon, by the address a tag takes and the name WhatsApp gave", () => {
    const added = taken({ id: "g1@g.us", action: "add", participants: [{ id: "4455@lid", phoneNumber: "628222000222:7@s.whatsapp.net", notify: " Dhani " }, "628333000333@s.whatsapp.net"] });
    expect(added.said).toEqual([
      { type: "participants", chatId: "g1@g.us", action: "add", people: [{ id: "628222000222@s.whatsapp.net", name: "Dhani" }, { id: "628333000333@s.whatsapp.net" }] },
    ]);
    // Somebody else's coming is not this number's: the groups it is in are as they were.
    expect(added.groups).toEqual([]);
    const gone = taken({ id: "g1@g.us", action: "remove", participants: [{ id: "4455@lid" }] });
    expect(gone.said).toEqual([{ type: "participants", chatId: "g1@g.us", action: "remove", people: [{ id: "4455@lid" }] }]);
  });

  test("its own place in a group still goes to the groups it is in, and is not said as a person's", () => {
    const joined = taken({ id: "g7@g.us", action: "add", participants: ["628111000111:3@s.whatsapp.net"] });
    expect(joined).toEqual({ said: [], groups: [["g1@g.us", "g7@g.us"]] });
    const left = taken({ id: "g1@g.us", action: "remove", participants: [{ id: "99887766@lid" }] });
    expect(left).toEqual({ said: [], groups: [[]] });
  });

  test("a promotion or a demotion is neither", () => {
    for (const action of ["promote", "demote", "modify"]) {
      expect(taken({ id: "g1@g.us", action, participants: ["628222000222@s.whatsapp.net"] })).toEqual({ said: [], groups: [] });
      expect(taken({ id: "g1@g.us", action, participants: ["628111000111@s.whatsapp.net"] })).toEqual({ said: [], groups: [] });
    }
  });
});
