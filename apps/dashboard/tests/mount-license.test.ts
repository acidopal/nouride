/**
 * The License page, drawn against the daemon's answers: what a person finds in each state a Nouride can be in, and what
 * each press does. Community is offered Pro and the two ways to put a license to use; a Pro that has none is offered
 * one; whoever is licensed is told whose it is and where it moves; and no way to buy is drawn where Pro could not run.
 * And the ways to it from the pages that stop at what a license brings.
 *
 * The sentences are `license-words.test.ts`'s. What the daemon answers is `license-states.ts`, and that its real route
 * answers so is the engine's (`tests/web/license-routes.test.ts`, `tests/license/`).
 */

import { describe, expect, test } from "bun:test";
import type { LicenseStatus } from "@nouride/wire";
import { answer, enabled, press, recordPosts, renderPage, RESPONSES, type, useMountHarness, WIRE } from "./mount-harness.ts";
import { STATES, type StateName } from "./license-states.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const text = (host: HTMLElement) => (host.querySelector("main")?.textContent ?? "").replace(/\s+/g, " ");
const drawn = (host: HTMLElement, words: string) => eventually(() => text(host).includes(words), 3_000, words);
const cards = (host: HTMLElement) => [...host.querySelectorAll("main section h2")].map((title) => title.textContent?.trim() ?? "");
const mains = (host: HTMLElement) => [...host.querySelectorAll("main .btn-primary")].map((one) => one.textContent?.trim() ?? "");
const link = (host: HTMLElement, words: string) => [...host.querySelectorAll<HTMLAnchorElement>("main a")].find((one) => one.textContent?.trim() === words);
const button = (host: HTMLElement, words: string) => [...host.querySelectorAll<HTMLButtonElement>("main button")].find((one) => one.textContent?.trim() === words);
const VAULT = STATES.community.product!.url;

/** The page in `state`, once its cards are there. */
async function page(state: StateName, look: (host: HTMLElement, app: Parameters<NonNullable<Parameters<typeof renderPage>[1]>>[1]) => Promise<void> | void): Promise<void> {
  answer({ "/license": ok(STATES[state]) });
  await renderPage("/license", async (host, app) => {
    await eventually(() => cards(host).length > 0, 3_000, "the page's cards");
    await look(host, app);
  });
}

/** What a person finds: the cards by their titles, the one thing to do first if there is one, and whether the page can be told to ask again. */
const FOUND: Record<StateName, { cards: string[]; main: string | null; again: boolean }> = {
  community: { cards: ["Nouride Pro", "Already have a license?"], main: "Get Pro", again: true },
  notOnSale: { cards: ["Nouride Pro", "Already have a license?"], main: "Connect Nouverse account", again: true },
  noBuild: { cards: ["Nouride Pro"], main: null, again: true },
  olderPro: { cards: ["Nouride Pro"], main: null, again: true },
  updateFirst: { cards: ["Nouride Pro"], main: "Open Update", again: true },
  container: { cards: ["Nouride Pro"], main: "Get Pro", again: true },
  homeApp: { cards: ["Nouride Pro"], main: null, again: true },
  byHand: { cards: ["Nouride Pro"], main: "Get Pro", again: true },
  unreachable: { cards: ["Nouverse could not be reached"], main: "Try again", again: false },
  connecting: { cards: ["Connect your Nouverse account"], main: "Open Nouverse", again: false },
  turnedDown: { cards: ["Nouride Pro", "Already have a license?"], main: "Get Pro", again: true },
  ranOut: { cards: ["Nouride Pro", "Already have a license?"], main: "Get Pro", again: true },
  downloading: { cards: ["Changing to Pro"], main: null, again: false },
  installing: { cards: ["Changing to Pro"], main: null, again: false },
  restarting: { cards: ["Changing to Pro"], main: null, again: false },
  didNotStart: { cards: ["Nouride did not change to Pro", "Your license"], main: "Try again", again: true },
  heldOnCommunity: { cards: ["Your license"], main: "Change to Pro", again: true },
  heldAndOlder: { cards: ["Your license"], main: null, again: true },
  heldAndUnreachable: { cards: ["Nouverse could not be reached", "Your license"], main: "Try again", again: false },
  didNotStartAndUnreachable: { cards: ["Nouride did not change to Pro", "Nouverse could not be reached", "Your license"], main: "Try again", again: false },
  refundedOnCommunity: { cards: ["Your license", "Nouride Pro", "Have another license?"], main: "Get Pro", again: true },
  movedOnCommunity: { cards: ["Your license", "Bring it back, or use another license"], main: "Connect Nouverse account", again: true },
  movedAndOlder: { cards: ["Your license", "Nouride Pro"], main: null, again: true },
  movedAndContainer: { cards: ["Your license", "Nouride Pro"], main: null, again: true },
  unlicensedPro: { cards: ["This Nouride has no license", "Already have a license?"], main: "Get a license", again: true },
  unlicensedAndNotOnSale: { cards: ["This Nouride has no license", "Already have a license?"], main: "Connect Nouverse account", again: true },
  unlicensedAndUnreachable: { cards: ["Nouverse could not be reached", "This Nouride has no license"], main: "Try again", again: false },
  licensed: { cards: ["Your license"], main: null, again: true },
  pending: { cards: ["Your license"], main: null, again: true },
  suspended: { cards: ["Your license"], main: null, again: true },
  otherHardware: { cards: ["Your license", "Use it here, or use another license"], main: "Connect Nouverse account", again: true },
  moved: { cards: ["Your license", "Bring it back, or use another license"], main: "Connect Nouverse account", again: true },
  refunded: { cards: ["Your license", "Have another license?"], main: "Get a license", again: true },
  revoked: { cards: ["Your license", "Have another license?"], main: "Get a license", again: true },
  refundedAndUnreachable: { cards: ["Nouverse could not be reached", "Your license"], main: "Try again", again: false },
  licensedAndUnreachable: { cards: ["Nouverse could not be reached", "Your license"], main: "Try again", again: false },
  box: { cards: ["Your license"], main: null, again: true },
  hosted: { cards: ["Your license"], main: null, again: true },
};

describe("what a person finds", () => {
  for (const [state, found] of Object.entries(FOUND) as [StateName, (typeof FOUND)[StateName]][]) {
    test(state, () =>
      page(state, (host) => {
        expect({ cards: cards(host), mains: mains(host), again: button(host, "Check again") !== undefined }).toEqual({ cards: found.cards, mains: found.main ? [found.main] : [], again: found.again });
        // The way to the Vault is one of those main actions or is not there: never a second, quieter one.
        const buys = [...host.querySelectorAll<HTMLAnchorElement>("main a")].filter((one) => one.href.startsWith(VAULT));
        expect(buys.map((one) => one.textContent?.trim())).toEqual(found.main?.startsWith("Get ") ? [found.main] : []);
      }));
  }
});

describe("Pro, on a machine that can have it", () => {
  test("what it adds is what the two builds differ in, and it is had in the Vault, in a tab of its own", () =>
    page("community", (host) => {
      expect([...host.querySelectorAll("main section li p.font-semibold")].map((title) => title.textContent)).toEqual(["An account for each person", "Everyone's own chats", "A role for each"]);
      // Both builds have these, and updates are nothing to sell one with.
      const adds = host.querySelector("main section ul")!.textContent ?? "";
      expect(adds).not.toMatch(/WhatsApp|models|update/i);
      const buy = link(host, "Get Pro")!;
      expect([buy.getAttribute("href"), buy.target, buy.rel]).toEqual([VAULT, "_blank", "noreferrer"]);
      expect(text(host)).toContain("Come back to this page once you have it.");
      expect(text(host)).toContain("This Nouride then changes to Pro by itself. Your agents, chats, files and settings stay as they are, and it restarts once, when nothing is running.");
    }));

  test("not on sale is said where the button was, and a license someone has already is taken all the same", () =>
    page("notOnSale", (host) => {
      expect(text(host)).toContain("Pro is not on sale just now.");
      expect(link(host, "Get Pro")).toBeUndefined();
    }));
});

describe("Pro, where it cannot be had from here", () => {
  test("no Pro is made for this machine: which there are, and nothing to buy", () =>
    page("noBuild", (host) => {
      expect(text(host)).toContain("There is no Pro for this kind of machine yet. It is made for Linux (x64 and ARM64) and Macs with Apple silicon.");
      expect(text(host)).not.toContain("on sale");
    }));

  test("an older Pro than this, and one that needs an update first, each say what to wait for or do", async () => {
    await page("olderPro", (host) => expect(text(host)).toContain("You can change to Pro here once a newer one is out."));
    await page("updateFirst", (host) => {
      expect(text(host)).toContain("This Nouride has to be updated before it can change to Pro.");
      expect(link(host, "Open Update")!.getAttribute("href")).toBe("/dashboard/update");
    });
  });

  test("in a container it is moved to the machine once, by whoever runs it: the way is in the docs, and never another image", () =>
    page("container", (host) => {
      expect(text(host)).toContain("This Nouride runs in a container, and Pro does not");
      expect(link(host, "How it is moved")!.href).toBe("https://nouride.com/docs/deployment/docker/#moving-to-pro");
      expect(text(host)).not.toMatch(/image|pull|compose/i);
      // Nothing is entered here, so nobody is sent back to do it.
      expect(text(host)).toContain("The license is then in your Nouverse Library.");
      expect(text(host)).not.toContain("Come back to this page");
    }));

  test("where Nouride cannot put it in place itself, the Library's command does, and the Library is a press away", () =>
    page("byHand", (host) => {
      expect(text(host)).toContain("with the command your Nouverse Library shows beside the license's code");
      expect(link(host, "Open your Library")!.href).toBe(STATES.byHand.libraryUrl);
      expect(text(host)).not.toContain("Come back to this page");
    }));

  test("inside Nouride Home Pro is not to be had yet, and is not sold as if it were", () =>
    page("homeApp", (host) => {
      expect(text(host)).toContain("Pro is not part of Nouride Home yet.");
      expect(text(host)).not.toContain("on sale");
    }));
});

describe("taking one with a code", () => {
  const code = (host: HTMLElement) => host.querySelector<HTMLInputElement>("main form input")!;

  test("what was typed is sent without the blanks around it, and the page is then what the daemon answered", async () => {
    const { posts, restore } = recordPosts({ "/license/code": ok(STATES.downloading) });
    try {
      await page("community", async (host) => {
        expect(button(host, "Enter license code")!.disabled).toBe(true);
        type(code(host), "  abcd-1234  ");
        await enabled(host, "Enter license code");
        press(host, "Enter license code");
        await drawn(host, "Changing to Pro");
        expect(host.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("42");
      });
    } finally {
      restore();
    }
    expect(posts.filter(({ path }) => path.startsWith("/license"))).toEqual([{ path: "/license/code", body: { code: "abcd-1234" } }]);
  });

  test("a refusal is said in words beside it, and what was typed stays to be put right", async () => {
    const { restore } = recordPosts({ "/license/code": { status: 409, body: { error: "ON_MACHINE", plain: "This license is on another machine. Move it in your Nouverse Library first." } } });
    try {
      await page("community", async (host) => {
        type(code(host), "abcd-1234");
        await enabled(host, "Enter license code");
        press(host, "Enter license code");
        await drawn(host, "This license is on another machine. Move it in your Nouverse Library first.");
        expect(host.querySelector('main [role="alert"]')).not.toBeNull();
        expect(code(host).value).toBe("abcd-1234");
        expect(cards(host)).toEqual(FOUND.community.cards);
      });
    } finally {
      restore();
    }
  });
});

describe("taking one through a Nouverse account", () => {
  test("the page shows where to go and the code to enter there, which the address does not carry", async () => {
    const { posts, restore } = recordPosts({ "/license/connect": ok(STATES.connecting) });
    try {
      await page("community", async (host) => {
        press(host, "Connect Nouverse account");
        await drawn(host, "Connect your Nouverse account");
        const { userCode, url, expiresAt } = STATES.connecting.connect!;
        expect(text(host)).toContain(userCode);
        const open = link(host, "Open Nouverse")!;
        expect([open.href, open.target]).toEqual([url, "_blank"]);
        expect(open.href).not.toContain(userCode);
        expect(text(host)).toContain("Choose the license for this machine, attic");
        expect(text(host)).toContain(`The code works until ${new Date(expiresAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}.`);
        // Nothing to buy or to type while this is waited for.
        expect(link(host, "Get Pro")).toBeUndefined();
        expect(host.querySelector("main form")).toBeNull();
      });
    } finally {
      restore();
    }
    expect(posts.filter(({ path }) => path.startsWith("/license")).map(({ path }) => path)).toEqual(["/license/connect"]);
  });

  test("Stop takes it back, and the page is as it was before", async () => {
    const asked: string[] = [];
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        asked.push(new URL(String(input), "http://localhost").pathname);
        return Promise.resolve(new Response(JSON.stringify(STATES.community), { status: 200, headers: { "content-type": "application/json" } }));
      }
      return (stub as typeof fetch)(input as RequestInfo, init);
    }) as typeof fetch;
    try {
      await page("connecting", async (host) => {
        press(host, "Stop");
        await drawn(host, "Already have a license?");
      });
    } finally {
      globalThis.fetch = stub;
    }
    expect(asked).toEqual(["/api/control/license/connect"]);
  });

  test("turned down, or not made in time, is said over the two ways", async () => {
    await page("turnedDown", (host) => expect(text(host)).toContain("The connection was turned down at Nouverse. Nothing changed here."));
    await page("ranOut", (host) => expect(text(host)).toContain("The connection was not made in time. Nothing changed here, and you can start again."));
  });
});

describe("Community becoming Pro", () => {
  test("the page follows it by itself, a step at a time, and then its restart is every page's", () =>
    page("downloading", async (host) => {
      const now = () => host.querySelector('main li[aria-current="step"]')?.textContent?.trim();
      expect(now()).toBe("Downloading Pro42%");
      answer({ "/license": ok(STATES.installing) });
      await eventually(() => now() === "Checking it, and putting it in place", 3_000, "the second step");
      answer({ "/license": ok(STATES.restarting) });
      await eventually(() => now() === "Restarting, once nothing is running", 3_000, "the third step");
      const strip = () => [...host.querySelectorAll('[role="status"]')].find((one) => one.textContent?.includes("Restart asked. Nouride finishes what is running first."));
      await eventually(() => strip() !== undefined, 3_000, "the strip over every page");
      expect(strip()!.querySelector("[title]")!.getAttribute("title")).toBe("Nouride changes to Pro with this restart.");
    }), 15_000);

  test("a Pro that did not start: what happened, the build's own words under Details, and one more try", async () => {
    const { posts, restore } = recordPosts({ "/license/upgrade": ok(STATES.downloading) });
    try {
      await page("didNotStart", async (host) => {
        expect(text(host)).toContain("Pro was put in place and did not start, so Nouride went back to Community by itself. Everything on it is as it was.");
        expect(host.querySelector("main details")!.textContent).toContain("the Pro build did not come up on this machine");
        expect(host.querySelector<HTMLDetailsElement>("main details")!.open).toBe(false);
        press(host, "Try again");
        await drawn(host, "Changing to Pro");
      });
    } finally {
      restore();
    }
    expect(posts.filter(({ path }) => path.startsWith("/license")).map(({ path }) => path)).toEqual(["/license/upgrade"]);
  });

  test("a license on Community and nothing under way: Change to Pro goes on, and a refusal is said under it", async () => {
    const { restore } = recordPosts({ "/license/upgrade": { status: 409, body: { error: "busy", plain: "Something else is being installed just now." } } });
    try {
      await page("heldOnCommunity", async (host) => {
        press(host, "Change to Pro");
        await drawn(host, "Something else is being installed just now.");
      });
    } finally {
      restore();
    }
  });
});

describe("the license there is", () => {
  const rows = (host: HTMLElement) => Object.fromEntries([...host.querySelectorAll("main dl > div")].map((row) => [row.querySelector("dt")!.textContent, row.querySelector("dd")!.textContent?.trim()]));

  test("a server's: whose it is, this machine, and where it is moved, with its updates to switch on or off", async () => {
    const { posts, restore } = recordPosts({ "/appliance/updates": ok({}) });
    try {
      await page("licensed", async (host) => {
        expect(rows(host)).toMatchObject({ "Licensed to": "Ana Wijaya · ana@example.com", "This machine": "attic", License: "NRD-SERV-TEST-0002" });
        const move = link(host, "Move to another machine")!;
        expect([move.href, move.target]).toEqual([STATES.licensed.license!.libraryUrl, "_blank"]);
        const updates = host.querySelector<HTMLInputElement>('main input[type="checkbox"]')!;
        expect(updates.checked).toBe(true);
        answer({ "/license": ok({ ...STATES.licensed, license: { ...STATES.licensed.license!, automaticUpdates: false } } satisfies LicenseStatus) });
        updates.click();
        await eventually(() => host.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.checked === false && !host.querySelector<HTMLInputElement>('main input[type="checkbox"]')!.disabled, 3_000, "the switch, off");
      });
    } finally {
      restore();
    }
    expect(posts.filter(({ path }) => path === "/appliance/updates")).toEqual([{ path: "/appliance/updates", body: { automatic: false } }]);
  });

  test("a Box's came with it, and a Nouride that Nouverse runs has none of its own: whose each is, and nothing to buy, take or move", async () => {
    await page("box", (host) => {
      expect(rows(host)).toMatchObject({ "Licensed to": "Ana Wijaya · ana@example.com", License: "NRD-BOX-TEST-0001" });
      expect(link(host, "Open My Box")!.getAttribute("href")).toBe("/dashboard/box");
      expect(link(host, "Move to another machine")).toBeUndefined();
      expect(host.querySelector('main input[type="checkbox"]')).toBeNull();
    });
    await page("hosted", (host) => {
      expect(rows(host)).toEqual({ "Licensed to": "ana@example.com" });
      expect(text(host)).toContain("Nouverse runs this Nouride for you and keeps it up to date.");
      expect(host.querySelectorAll("main section a, main section button, main section input")).toHaveLength(0);
    });
  });

  test("one that is over, or held back, says why and where to write; it is not moved, and its updates have no switch", async () => {
    await page("revoked", (host) => {
      expect(text(host)).toContain("Nouverse ended this license on");
      expect(link(host, "contact@nouverse.tech")!.getAttribute("href")).toBe("mailto:contact@nouverse.tech");
    });
    for (const state of ["revoked", "refunded", "suspended", "moved"] as const) {
      await page(state, (host) => {
        expect({ state, moves: link(host, "Move to another machine") !== undefined, updates: host.querySelector('main input[type="checkbox"]') !== null }).toEqual({ state, moves: false, updates: false });
      });
    }
  });

  test("a Pro with none has everything it does and is told what one brings; with none on sale, that", async () => {
    await page("unlicensedPro", (host) => {
      expect(text(host)).toContain("It runs Pro, and everything on it works. A license is what brings it Pro updates.");
      expect(text(host)).toContain("Nothing on this Nouride changes, and nothing restarts.");
      // The pitch is for who does not have it.
      expect(text(host)).not.toContain("An account for each person");
    });
    await page("unlicensedAndNotOnSale", (host) => expect(text(host)).toContain("Licenses are not on sale just now."));
    // While Nouverse is away nobody can say whether they are.
    for (const state of ["unlicensedAndUnreachable", "refundedAndUnreachable", "unreachable"] as const) await page(state, (host) => expect(text(host)).not.toContain("on sale"));
  });
});

describe("the ways to it", () => {
  const UPDATE = RESPONSES["/update"] as { check: Record<string, unknown> } & Record<string, unknown>;
  const update = (check: Record<string, unknown>) => answer({ "/update": ok({ ...UPDATE, install: { ...(UPDATE.install as object), edition: "pro" }, check: { ...UPDATE.check, ...check } }) });

  test("from Update, where a license that is over or held back is why none comes: said, with no word of being up to date", async () => {
    update({ latest: "0.7.9", newer: false, plan: undefined, refused: "its license was refunded" });
    await renderPage("/update", async (host) => {
      await drawn(host, "No updates come to this Nouride: its license was refunded. Everything on it goes on as it is.");
      expect([...host.querySelectorAll("main .badge")].map((badge) => badge.textContent?.trim())).toContain("No updates");
      expect(text(host)).not.toContain("Up to date");
      expect(link(host, "Open License")!.getAttribute("href")).toBe("/dashboard/license");
    });
  });

  test("from Update, where a Pro has none: the new version is said to come with one, not to be put in by hand", async () => {
    update({ plan: { can: false, from: "0.7.9", to: "v0.7.10", reason: "it has no license, and pro builds go only to an install that has one", instead: ["or by hand:", "sh install.sh"], waitsFor: "license" } });
    await renderPage("/update", async (host) => {
      await drawn(host, "v0.7.10 comes with a license");
      expect(mains(host)).toEqual(["Open License"]);
      expect(link(host, "Open License")!.getAttribute("href")).toBe("/dashboard/license");
      expect(text(host)).not.toContain("install.sh");
    });
  });

  test("and none where Nouverse runs it: the new version is Nouverse's to put on it", async () => {
    update({ plan: { can: false, from: "0.7.9", to: "v0.7.10", reason: "Nouverse runs this Nouride, and updates it", instead: ["nothing here: the new version comes by itself"], waitsFor: "nouverse" } });
    await renderPage("/update", async (host) => {
      await drawn(host, "v0.7.10 comes from Nouverse");
      expect(text(host)).toContain("There is nothing to do here.");
      expect(link(host, "Open License")).toBeUndefined();
      expect(text(host)).not.toContain("Whoever runs this server");
    });
  });

  test("from Users, on Community, where more than one account is what Pro adds; on Pro nothing is offered", async () => {
    const users = [{ id: "u1", username: "tester", role: "admin", createdAt: 0, mustChangePassword: false }];
    answer({ "/users": ok({ multiUser: false, users }) });
    await renderPage("/users", async (host) => {
      await drawn(host, "More than one account, each with a role of its own, comes with Pro.");
      expect(link(host, "See what Pro adds")!.getAttribute("href")).toBe("/dashboard/license");
    });
    answer({ "/users": ok({ multiUser: true, users }) });
    await renderPage("/users", async (host) => {
      await drawn(host, "tester");
      expect(link(host, "See what Pro adds")).toBeUndefined();
    });
  });
});

describe("asking Nouverse", () => {
  /** How often the page asked for the license and for the updates. */
  function counted() {
    const asked = { "/api/control/license": 0, "/api/control/update": 0 };
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      const path = new URL(String(input), "http://localhost").pathname;
      if (path in asked) asked[path as keyof typeof asked] += 1;
      return (stub as typeof fetch)(input as RequestInfo, init);
    }) as typeof fetch;
    return { asked, uncounted: () => void (globalThis.fetch = stub) };
  }

  /** What the page asked of `/license`, and with what. */
  async function asked(state: StateName, words: string): Promise<string[]> {
    const urls: string[] = [];
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/control/license") urls.push(url.search);
      return (stub as typeof fetch)(input as RequestInfo, init);
    }) as typeof fetch;
    try {
      await page(state, async (host) => {
        answer({ "/license": ok(STATES.licensed) });
        press(host, words);
        await drawn(host, "This Nouride runs Pro with this license.");
      });
    } finally {
      globalThis.fetch = stub;
    }
    return urls;
  }

  test("opening the page asks for what is known, and a press asks Nouverse again", async () => {
    expect(await asked("community", "Check again")).toEqual(["", "?force=1"]);
    expect(await asked("unreachable", "Try again")).toEqual(["", "?force=1"]);
  });

  test("which updates come is asked again once the license changed, and not at every look", async () => {
    const { asked, uncounted } = counted();
    const { restore } = recordPosts({ "/license/code": ok(STATES.pending) });
    const checks = () => asked["/api/control/update"];
    /** A press that asks Nouverse again, and the page as it is after the answer. */
    const again = async (host: HTMLElement, state: StateName, words: string) => {
      const before = asked["/api/control/license"];
      answer({ "/license": ok(STATES[state]) });
      press(host, "Check again");
      await eventually(() => asked["/api/control/license"] > before, 3_000, "the license to be asked about");
      await drawn(host, words);
      await enabled(host, "Check again");
    };
    try {
      await page("unlicensedPro", async (host) => {
        await eventually(() => checks() === 1, 3_000, "the check of a page load");
        await again(host, "unlicensedPro", "This Nouride has no license");
        expect(checks()).toBe(1);
        type(host.querySelector<HTMLInputElement>("main form input")!, "abcd-1234");
        await enabled(host, "Enter license code");
        press(host, "Enter license code");
        await eventually(() => checks() === 2, 3_000, "a check for the license that was taken");
        await again(host, "licensed", "This Nouride runs Pro with this license.");
        await eventually(() => checks() === 3, 3_000, "a check once Nouverse has confirmed it");
        await again(host, "licensed", "This Nouride runs Pro with this license.");
        expect(checks()).toBe(3);
        await again(host, "refunded", "refunded");
        await eventually(() => checks() === 4, 3_000, "a check once it was refunded");
      });
    } finally {
      restore();
      uncounted();
    }
  });

  test("and at the first look where they are not what this license brings: it changed with no page open on it", async () => {
    const UPDATE = RESPONSES["/update"] as { check: Record<string, unknown> } & Record<string, unknown>;
    const NONE = { newer: false, plan: undefined };
    const answered = { offered: {}, refused: { ...NONE, refused: "its license is suspended" }, unlicensed: { plan: { can: false, from: "0.7.9", to: "v0.7.10", reason: "it has no license", instead: [], waitsFor: "license" } } };
    const first: [StateName, keyof typeof answered, number][] = [
      ["suspended", "offered", 2],
      ["refunded", "offered", 2],
      ["licensed", "refused", 2],
      ["licensed", "unlicensed", 2],
      // They go together, or have nothing to do with each other: the one check of a page load stands.
      ["suspended", "refused", 1],
      ["licensed", "offered", 1],
      ["unlicensedPro", "unlicensed", 1],
      ["community", "offered", 1],
    ];
    for (const [state, updates, checks] of first) {
      answer({ "/update": ok({ ...UPDATE, check: { ...UPDATE.check, ...answered[updates] } }) });
      const { asked, uncounted } = counted();
      try {
        // Update first, as the tab has it from its load; then License, by its tab.
        await renderPage("/update", async (host) => {
          await eventually(() => asked["/api/control/update"] === 1, 3_000, "the check of a page load");
          answer({ "/license": ok(STATES[state]) });
          link(host, "License")!.click();
          await eventually(() => asked["/api/control/license"] === 1, 3_000, "the license to be asked about");
          await enabled(host, "Check again");
          await eventually(() => asked["/api/control/update"] >= checks, 3_000, `${state}, with updates ${updates}: ${checks} checks`);
          expect({ state, updates, checks: asked["/api/control/update"] }).toEqual({ state, updates, checks });
        });
      } finally {
        uncounted();
      }
    }
  });

  test("the daemon's refusal is said, with nothing drawn that it did not answer", async () => {
    answer({ "/license": { status: 501, body: { error: "no license service", plain: "This Nouride cannot take a license from here." } } });
    await renderPage("/license", async (host) => {
      await drawn(host, "This Nouride cannot take a license from here.");
      expect(cards(host)).toEqual([]);
      expect(button(host, "Check again")).toBeUndefined();
    });
  });

  test("someone who is not an admin is told it is an admin's, and nothing is asked", async () => {
    const me = WIRE["/auth/me"] as { user: Record<string, unknown> } & Record<string, unknown>;
    answer({ "/auth/me": ok({ ...me, role: "operator", user: { ...me.user, role: "operator" } }), "/license": ok(STATES.licensed) });
    const urls: string[] = [];
    const stub = globalThis.fetch;
    globalThis.fetch = ((input: unknown, init?: RequestInit) => {
      urls.push(String(input));
      return (stub as typeof fetch)(input as RequestInfo, init);
    }) as typeof fetch;
    try {
      await renderPage("/license", async (host) => {
        await drawn(host, "For an admin");
        expect(text(host)).not.toContain("Ana Wijaya");
      });
    } finally {
      globalThis.fetch = stub;
    }
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((url) => url.includes("/license"))).toEqual([]);
  });
});
