/**
 * What clauctl does when the reader of its stdout goes away
 * (`clauctl tail | head -1`, `clauctl list | grep -q …`).
 */

/**
 * Ends the process quietly, with success, at the first write to a stdout
 * whose reader has closed it. Node ignores SIGPIPE and reports the write
 * as an `EPIPE` error event, which unhandled is a crash with a stack
 * trace; a pipeline expects what SIGPIPE gives other tools, a writer that
 * just stops.
 */
export function exitOnClosedStdout(process: NodeJS.Process): void {
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") process.exit(0);
    throw error;
  });
}
