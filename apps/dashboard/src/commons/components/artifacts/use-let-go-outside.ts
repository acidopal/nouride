/**
 * A press anywhere on the dashboard, outside an artifact's frame in Edit, lets go of the element held on the page
 * (`ArtifactView`): the person went to the chat or the bar, and the outline and its bar stayed over the page until
 * its close button was found. A press inside the frame is the frame's own and never reaches this window.
 */

import { useEffect, type RefObject } from "react";

export function useLetGoOutside(frame: RefObject<HTMLIFrameElement | null>, channel: string | null): void {
  useEffect(() => {
    if (!channel) return;
    const pressed = () => frame.current?.contentWindow?.postMessage({ nrArtifact: channel, kind: "let-go" }, "*");
    window.addEventListener("pointerdown", pressed, true);
    return () => window.removeEventListener("pointerdown", pressed, true);
  }, [frame, channel]);
}
