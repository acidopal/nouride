/**
 * The daemon's own log lines below an error are not written to the output while a test runs. A run of the suite wrote
 * about 60,000 of them, and the few lines that say which test failed were among them. Only what reaches `console.log`
 * is dropped: the logger still hands every line to its sinks, and a test that spies on `console.log` replaces this and
 * sees every line.
 */

const LOG_LINE = /^\{"timestamp":"[^"]*","level":"(debug|info|warn)"/;
const write = console.log;

console.log = (...args: unknown[]) => {
  if (typeof args[0] === "string" && LOG_LINE.test(args[0])) return;
  write.apply(console, args);
};
