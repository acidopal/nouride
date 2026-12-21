/**
 * Whether a group's agent is told when a person joins or leaves it, switched on the Groups page
 * (`groups/components/TellsPeople.tsx`). Through the whole app.
 *
 * Each such line starts a turn, so the switch is off until an admin turns it on, and it is drawn only for a room whose
 * platform says who comes and goes. Each case is a way the page would do something else: a switch where there is
 * nothing to switch, a change sent as another or for another room, a change not shown once made, a refusal swallowed.
 */

import { describe, expect, test } from "bun:test";
import { answer, recordPosts, renderPage, useMountHarness, WIRE } from "./mount-harness.ts";
import { eventually } from "./wait.ts";

useMountHarness();

const ok = (body: unknown) => ({ status: 200, body });
const kept = (WIRE["/groups"] as { groups: Record<string, unknown>[] }).groups[0]!;
/** A WhatsApp group beside the Telegram one the box already has. */
const KOMPLEKS = { ...kept, gatewayId: "whatsapp:nouva", platform: "whatsapp", chatId: "120363000000000001@g.us", name: "Kompleks", platformTitle: "Kompleks" };
const box = (tellsPeople: boolean | undefined) => ({ "/groups": ok({ groups: [kept, tellsPeople === undefined ? KOMPLEKS : { ...KOMPLEKS, tellsPeople }] }) });
const row = (host: HTMLElement, name: string) => [...host.querySelectorAll("tbody tr")].find((one) => one.textContent?.includes(name)) as HTMLElement | undefined;
const toggle = (host: HTMLElement, name: string) => row(host, name)?.querySelector<HTMLInputElement>("[data-tells-people] input[type=checkbox]") ?? null;
const LABEL = "Tell the agent when someone joins or leaves";

describe("the Groups page, a group's people told to its agent", () => {
  test("a WhatsApp group has the switch, off as every group starts; a room whose platform does not say who comes has none", async () => {
    answer(box(false));
    await renderPage("/groups", async (host) => {
      await eventually(() => row(host, "Kompleks") !== undefined, 4_000, "the group's row");
      expect(row(host, "Kompleks")!.textContent).toContain(LABEL);
      expect(toggle(host, "Kompleks")?.checked).toBe(false);
      expect(row(host, "Rumah")!.textContent).not.toContain(LABEL);
      expect(toggle(host, "Rumah")).toBeNull();
    });
  });

  test("turned on, it is sent for that group, and the group is read again and shows it", async () => {
    answer(box(false));
    const posted = recordPosts({ "/groups/people": ok({ ok: true, tellsPeople: true }) });
    try {
      await renderPage("/groups", async (host) => {
        await eventually(() => toggle(host, "Kompleks") !== null, 4_000, "the group's switch");
        // What the daemon says of the group once the change is made.
        answer(box(true));
        toggle(host, "Kompleks")!.click();
        await eventually(() => toggle(host, "Kompleks")?.checked === true, 4_000, "the switch on");
      });
      expect(posted.posts).toEqual([{ path: "/groups/people", body: { gatewayId: "whatsapp:nouva", chatId: "120363000000000001@g.us", on: true } }]);
    } finally {
      posted.restore();
    }
  });

  test("a change the daemon refuses is said in its words, and the switch stays as it was", async () => {
    answer(box(true));
    const posted = recordPosts({ "/groups/people": { status: 400, body: { error: "no", plain: "This can be switched on for a WhatsApp group only." } } });
    try {
      await renderPage("/groups", async (host) => {
        await eventually(() => toggle(host, "Kompleks") !== null, 4_000, "the group's switch");
        toggle(host, "Kompleks")!.click();
        await eventually(() => row(host, "Kompleks")!.textContent?.includes("This can be switched on for a WhatsApp group only.") === true, 4_000, "the refusal");
        expect(toggle(host, "Kompleks")?.checked).toBe(true);
      });
      expect(posted.posts).toEqual([{ path: "/groups/people", body: { gatewayId: "whatsapp:nouva", chatId: "120363000000000001@g.us", on: false } }]);
    } finally {
      posted.restore();
    }
  });

  test("to who is not an admin it is words, and only where it is on", async () => {
    const me = WIRE["/auth/me"] as { user: Record<string, unknown> } & Record<string, unknown>;
    const operator = { "/auth/me": ok({ ...me, role: "operator", user: { ...me.user, role: "operator" } }) };
    answer({ ...box(true), ...operator });
    await renderPage("/groups", async (host) => {
      await eventually(() => row(host, "Kompleks") !== undefined, 4_000, "the group's row");
      expect(toggle(host, "Kompleks")).toBeNull();
      expect(row(host, "Kompleks")!.textContent).toContain("The agent is told when someone joins or leaves.");
    });
    answer({ ...box(false), ...operator });
    await renderPage("/groups", async (host) => {
      await eventually(() => row(host, "Kompleks") !== undefined, 4_000, "the group's row");
      expect(row(host, "Kompleks")!.textContent).not.toContain("joins or leaves");
    });
  });
});
