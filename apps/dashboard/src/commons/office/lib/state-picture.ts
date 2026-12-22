/**
 * How the Office draws each of the pill's five states, as a small picture: the legend the Agents filter carries beside
 * each state's word. A row of pills under the office said the words a second time, and how the room draws each was
 * only on a pointer's rest.
 *
 * Each picture is the Office's own drawing: one cat in an office of its own, in that state, drawn still by the scene
 * and cut out around its place. Nothing is drawn again for the legend, so it cannot say what the room does not.
 */

import type { AgentSummary } from "@nouride/wire";
import type { Look } from "@/commons/cat/look";
import type { AgentState } from "@/commons/components/agents/agent-status-badge";
import { layoutOffice, type Status } from "./layout";
import type { Theme } from "./rooms";
import { OfficeScene } from "./scene";
import { cannotWork, statusOf } from "./status";

/** A cat's frame is 32 wide: the picture is that wide and as tall, at one pixel of the drawing to one of the page. */
export const PICTURE = 32;
/** From the top of the cat's frame, up: the room the bubble over it takes. What is left below shows what the cat is at. */
const RISE = 9;

/** The legend's cat: no agent's, in the hoodie's lavender. */
const LOOK: Look = { fur: "ginger", pattern: "plain", outfit: "hoodie", outfitColor: "lilac", hat: "none", accessory: "none", eyes: "round" };

type Doing = NonNullable<AgentSummary["activity"]>;
const doing = (activity: Doing["activity"], unavailable: string | null = null): Pick<AgentSummary, "state" | "activity"> => ({ state: "running", activity: { activity, working: [], jobs: 0, waiting: 0, unavailable } });

/** An agent in each state, as `/status` says it: what the pill and the room both read. */
export const AGENT_IN: Record<AgentState, Pick<AgentSummary, "state" | "activity">> = {
  working: doing("working"),
  waiting: doing("waiting"),
  idle: doing("idle"),
  asleep: doing("asleep"),
  unavailable: doing("idle", "cannot work"),
};

/** How the room draws each, in words: what a pointer's rest on its picture says. */
export const SHOWN_AS: Record<AgentState, string> = {
  working: "In the office: at its desk, with three dots over it",
  waiting: "In the office: a hand up, with a question mark over it",
  idle: "In the office: on the sofa",
  asleep: "In the office: in bed, with a z over it",
  unavailable: "In the office: in bed, with a red exclamation mark over it",
};

/** The cat the scene is given for a state: where its status puts it, and whether the alert is over it. */
export function pictured(state: AgentState): { status: Status; unavailable: boolean } {
  return { status: statusOf(AGENT_IN[state]), unavailable: cannotWork(AGENT_IN[state]) };
}

const cache = new Map<string, HTMLCanvasElement>();

/** For tests: the pictures made so far are another document's, drawn by its canvas. */
export function forgetStatePictures(): void {
  cache.clear();
}

/** The picture of a state in a theme, made once and kept: the part of a one-cat office around the cat. */
export function statePicture(state: AgentState, theme: Theme): HTMLCanvasElement {
  const key = `${state}:${theme}`;
  let picture = cache.get(key);
  if (picture) return picture;
  const cat = pictured(state);
  const layout = layoutOffice([{ id: "cat", status: cat.status }]);
  const room = document.createElement("canvas");
  const scene = new OfficeScene(room);
  scene.update(layout, [{ id: "cat", ...cat, look: LOOK }], 0, true);
  // Still, at noon: three dots over one at work, nothing bobbing, and no hour of the day in a legend.
  scene.draw(0, theme, false, 12, 0);
  const spot = layout.places.get("cat")!;
  picture = document.createElement("canvas");
  picture.width = PICTURE;
  picture.height = PICTURE;
  picture.getContext("2d")?.drawImage(room, spot.x, spot.y - RISE, PICTURE, PICTURE, 0, 0, PICTURE, PICTURE);
  cache.set(key, picture);
  return picture;
}
