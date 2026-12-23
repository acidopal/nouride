/**
 * An answer asked for once and used for a while, by everyone who asks meanwhile. The License page asks the daemon every
 * second or two while something is under way, and Nouverse, which counts what it is asked, need not hear each of them.
 *
 * `keepMs` says how long, from the answer, or from null where none came: a failure is kept too, as with no way there
 * every ask would wait out its own time limit. `force` asks again, unless an answer is on its way already.
 */
export function keptAnswer<T>(ask: () => Promise<T>, keepMs: (answer: T | null) => number, now: () => number = Date.now): (force?: boolean) => Promise<T> {
  let last: { answer: Promise<T>; until: number | null } | null = null;
  return (force = false) => {
    if (last && (last.until === null || (!force && now() < last.until))) return last.answer;
    const mine: NonNullable<typeof last> = { answer: ask(), until: null };
    last = mine;
    const settle = (answer: T | null) => void (mine.until = now() + keepMs(answer));
    mine.answer.then(settle, () => settle(null));
    return mine.answer;
  };
}
