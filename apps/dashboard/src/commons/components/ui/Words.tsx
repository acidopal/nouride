/**
 * A line the daemon wrote with `code` between backticks (a file's name in what an agent asks to do, an address in a
 * provider's sign-in steps), drawn with that code as code. As plain text the backticks stand in the sentence: an agent
 * asking to send a file read "it sends a message with `laporan.pdf` to the group", marks and all.
 *
 * A backtick with no partner is a backtick: only a closed pair is code.
 */
export function Words({ text }: { text: string }) {
  return (
    <>
      {text.split(/`([^`]+)`/).map((part, at) =>
        at % 2 === 1 ? <code key={at} className="font-mono text-base-content/70">{part}</code> : <span key={at}>{part}</span>,
      )}
    </>
  );
}
