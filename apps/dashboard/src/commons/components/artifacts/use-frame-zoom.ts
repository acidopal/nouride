/**
 * How large an artifact's HTML page is drawn in its frame (`ArtifactHtml`), set by the bar's zoom control: out, the
 * level, in, and a press on the level for 100% again. The dashboard cannot reach into the page, a frame of no origin,
 * so it scales the frame itself (`frameZoomStyle`): the frame is laid out at its room divided by the level and drawn
 * at the level, from its top left corner, so it fills its room at every level. Under 100% the page has a wider window
 * than its room and is drawn smaller: a deck or a mockup of a fixed width is seen whole in a panel beside a chat. Over
 * 100% it has a narrower window drawn larger, and scrolls as a page in a small window does. At Phone's width it is the
 * phone that is drawn smaller or larger, never wider than its room: its window stays a phone's (`zoomBoxStyle`).
 *
 * The level is kept by this browser for each page, like the chat's width beside one, and read again when the page is
 * opened. Only a level other than 100% is kept, for the pages it was last set on (`KEPT_PAGES` of them): a browser's
 * storage is not a list of every page ever looked at.
 */

import type { CSSProperties } from "react";
import { useKept } from "@/commons/hooks/use-kept";
import type { BarActions } from "./ArtifactBar";
import { artifactId, type ArtifactAt } from "./beside";

/** The levels, in percent: a browser's own steps between a quarter and twice the size. */
const LEVELS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
/** Where this browser keeps the levels: by page, the one set last at the end. */
const ZOOM_KEY = "nouride-artifact-zoom";
const KEPT_PAGES = 100;
/** A phone's width, as Phone lays a page out. */
const PHONE_PX = 390;

type Kept = Record<string, number>;

const isKept = (value: unknown): value is Kept => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((level) => typeof level === "number");

/** The frame at a level: laid out at its box divided by the level, drawn at the level from its top left corner. */
export function frameZoomStyle(level: number): CSSProperties {
  if (level === 100) return { width: "100%", height: "100%" };
  const laid = `${Number((10_000 / level).toFixed(4))}%`;
  return { width: laid, height: laid, transform: `scale(${level / 100})`, transformOrigin: "0 0" };
}

/** The box the frame is drawn in: its whole room, or at Phone's width a phone drawn at the level. */
export function zoomBoxStyle(level: number, phone: boolean): CSSProperties {
  return phone ? { width: `${Math.round((PHONE_PX * level) / 100)}px` } : {};
}

/** A page's level with `next` in its place, the page moved to the end; 100% is not kept. */
function keptWith(kept: Kept, page: string, next: number): Kept {
  const { [page]: _was, ...rest } = kept;
  const pages = Object.entries(next === 100 ? rest : { ...rest, [page]: next });
  return Object.fromEntries(pages.slice(Math.max(0, pages.length - KEPT_PAGES)));
}

export function useFrameZoom(at: ArtifactAt): NonNullable<BarActions["zoom"]> {
  const [kept, keep] = useKept<Kept>(ZOOM_KEY, {}, isKept);
  const page = artifactId(at);
  const found = LEVELS.indexOf(kept[page] ?? 100);
  // A level this build has no step for (kept by another, or written by hand) is 100%.
  const step = found < 0 ? LEVELS.indexOf(100) : found;
  const set = (next: number) => keep((was) => keptWith(was, page, next));
  const smaller = LEVELS[step - 1];
  const larger = LEVELS[step + 1];
  return {
    level: LEVELS[step]!,
    ...(smaller === undefined ? {} : { onOut: () => set(smaller) }),
    ...(larger === undefined ? {} : { onIn: () => set(larger) }),
    onReset: () => set(100),
  };
}
