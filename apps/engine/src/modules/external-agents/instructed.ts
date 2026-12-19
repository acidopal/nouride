/**
 * What each conversation's CLI session opened on (0.8.8): the fingerprint of its instructions (`writeInstruction`), by
 * the key its session is kept by. Kept in the database beside the sessions, so what changed while the daemon was down
 * is seen at the conversation's next turn too.
 *
 * The fingerprint has two parts, and which one changed decides what the session's next turn does (`runner.ts`). Who
 * the agent is, changed by a person: the session is let go, and the turn opens one that reads the new files. Nouride's
 * own lines around them, changed by an update: the session is kept, and its next prompt says the lines changed and
 * where they are. Let go for those too, an update ended every conversation's session on every coding CLI at once: an
 * agent in the middle of a task was left with the chat's last turns and none of the commands it had run, and did its
 * finished steps again.
 */

/** A fingerprint of two parts: who the agent is, and Nouride's own lines. Neither part holds the mark between them. */
export function fingerprintOf(own: string, lines: string): string {
  return `${own}:${lines}`;
}

/**
 * A kept session's instructions beside this turn's: the `same`; Nouride's own `lines` alone; or the agent's `own`
 * files, which is also the answer where what the session opened on is not known (`Instructed.forget`).
 *
 * A fingerprint of one part was kept by a build that made no difference between the two. It cannot say which part
 * changed since, and it is read as the lines: the build that reads it is itself the update that changed them, and the
 * session is told to read its instructions again either way.
 */
export function instructionsSince(opened: string | undefined, now: string): "same" | "lines" | "own" {
  if (opened === undefined) return "own";
  if (opened === now) return "same";
  const [own, lines] = opened.split(":");
  return lines === undefined || own === now.split(":")[0] ? "lines" : "own";
}

/**
 * What a kept session's next prompt opens with, where Nouride's own lines changed under it. A CLI reads its
 * instruction file as a session opens, and a session reopened after a restart may be answered as it was.
 */
export function linesChangedNote(file: string): string {
  return (
    `[Nouride: its own instructions to you changed since this session opened (Nouride was updated). They are in ${file}, between the lines that start ` +
    "`<!-- nouride:begin` and `<!-- nouride:end`: read that part again before you go on, and go by it from here. " +
    "Who you are did not change, and this conversation and your work in it are as you left them.]\n\n"
  );
}

export interface InstructedFile {
  load(): Record<string, string>;
  save(instructed: Record<string, string>): void;
}

export class Instructed {
  private by: Record<string, string>;

  /** Without a file, held for the process alone — a test's service. */
  constructor(private readonly file?: InstructedFile) {
    this.by = file?.load() ?? {};
  }

  of(at: string): string | undefined {
    return this.by[at];
  }

  /** What a session opened on; null where its instructions could not be written, which is none known. */
  keep(at: string, fingerprint: string | null): void {
    if (fingerprint === null) return this.forget((key) => key === at);
    this.by = { ...this.by, [at]: fingerprint };
    this.file?.save(this.by);
  }

  /** What the sessions `gone` names opened on, forgotten: each is let go at its next turn. */
  forget(gone: (at: string) => boolean): void {
    const left = Object.fromEntries(Object.entries(this.by).filter(([at]) => !gone(at)));
    if (Object.keys(left).length === Object.keys(this.by).length) return;
    this.by = left;
    this.file?.save(left);
  }
}
