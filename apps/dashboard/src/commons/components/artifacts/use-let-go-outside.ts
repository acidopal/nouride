/**
 * The dashboard's words to an artifact's frame in Edit about the pointer outside it (`ArtifactView`). A press anywhere
 * on the dashboard lets go of the element held on the page (`let-go`): the person went to the chat or the bar, and the
 * outline and its bar stayed over the page until its close button was found. The pointer come over the dashboard takes
 * the outline that only followed it (`leave`): the frame's own document is not told reliably that the pointer left it
 * (Chromium says nothing). A press or a pointer inside the frame is the frame's own and never reaches this window.
 */

import { useEffect, type RefObject } from "react";

export function useLetGoOutside(frame: RefObject<HTMLIFrameElement | null>, channel: string | null): void {
  useEffect(() => {
    if (!channel) return;
    const say = (kind: "let-go" | "leave") => () => frame.current?.contentWindow?.postMessage({ nrArtifact: channel, kind }, "*");
    const pressed = say("let-go");
    const over = say("leave");
    window.addEventListener("pointerdown", pressed, true);
    window.addEventListener("pointerover", over, true);
    return () => {
      window.removeEventListener("pointerdown", pressed, true);
      window.removeEventListener("pointerover", over, true);
    };
  }, [frame, channel]);
}
