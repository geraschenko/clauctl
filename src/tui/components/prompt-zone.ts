// OSC 133 semantic prompt marks: terminals that support them (e.g. for
// jump-to-prompt) treat the marked lines as one prompt-and-output zone.

export const OSC133_PROMPT_START = "\x1b]133;A\x07";
export const OSC133_PROMPT_END = "\x1b]133;B\x07";
export const OSC133_OUTPUT_START = "\x1b]133;C\x07";

/** `lines` marked as one zone; no lines stay no lines. */
export function withPromptZone(lines: readonly string[]): string[] {
  if (lines.length === 0) {
    return [];
  }
  // The end marks go on first, so a one-line zone still opens with the
  // start mark.
  const marked = [...lines];
  marked[marked.length - 1] =
    OSC133_PROMPT_END + OSC133_OUTPUT_START + marked[marked.length - 1];
  marked[0] = OSC133_PROMPT_START + marked[0];
  return marked;
}
