/**
 * The picture of one state as the Office draws it (`state-picture.ts`), at one pixel of the drawing to one of the
 * page so every pixel is a square, in the page's theme. Drawing for a reader's eye: the word beside it says the state.
 */

import { useLayoutEffect, useRef } from "react";
import type { AgentState } from "@/commons/components/agents/agent-status-badge";
import { useOfficeTheme } from "@/commons/office/lib/hooks";
import { PICTURE, statePicture } from "@/commons/office/lib/state-picture";
import { cn } from "@/commons/lib/utils";

export function StatePicture({ state, className }: { state: AgentState; className?: string }) {
  const theme = useOfficeTheme();
  const canvas = useRef<HTMLCanvasElement>(null);
  // Before the page is painted, so a tab never shows an empty square first.
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    context.clearRect(0, 0, PICTURE, PICTURE);
    context.drawImage(statePicture(state, theme), 0, 0);
  }, [state, theme]);
  return (
    <canvas
      ref={canvas}
      width={PICTURE}
      height={PICTURE}
      aria-hidden="true"
      data-state-picture={state}
      className={cn("shrink-0 rounded-md ring-1 ring-base-content/10", className)}
      style={{ width: PICTURE, height: PICTURE, imageRendering: "pixelated" }}
    />
  );
}
