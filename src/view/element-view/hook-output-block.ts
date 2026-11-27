/** A hook output's text and lines, shared by its own view and its
 *  tool's. */

import {
  allowFeedbackOf,
  hookContextDisplayText,
} from "../../core/protocol/index.ts";
import type { HookOutput } from "../../core/session/hook-output.ts";
import { blockTextLines, type Style } from "../style/index.ts";

/** The output carries the user's typed allow feedback (clauctl's own
 *  hook): user input, shown at least collapsed and never cut.
 *  Deliberate divergence: native claude shows the feedback as a `❯` prompt
 *  after the tool result, because it sends the text as a block of the
 *  tool_result's user message. The SDK can't add that block, so the
 *  feedback reaches the model as PostToolUse hook context instead
 *  (docs/specs/permission-amend-allow.md), and it renders under its tool,
 *  where the model receives it. */
export function isAllowFeedback(hookOutput: HookOutput): boolean {
  return (
    hookOutput.detail.kind === "context" &&
    allowFeedbackOf(hookOutput.detail.content.join("\n")) !== undefined
  );
}

/** One run of an output's text: `label` before its first line (without
 *  its trailing space when the text is empty). */
interface HookOutputPart {
  readonly label: string;
  readonly text: string;
  readonly isStderr: boolean;
}

function outputPart(
  label: string,
  text: string,
  isStderr: boolean,
): HookOutputPart {
  const trimmedText = text.trimEnd();
  return {
    label: trimmedText === "" ? label.trimEnd() : label,
    text: trimmedText,
    isStderr,
  };
}

function part(label: string, text: string): HookOutputPart {
  return outputPart(label, text, false);
}

function stderrPart(label: string, text: string): HookOutputPart {
  return outputPart(label, text, true);
}

/** The output's text in display order, its label first. */
function hookOutputParts(hookOutput: HookOutput): readonly HookOutputPart[] {
  const { hookName, detail } = hookOutput;
  switch (detail.kind) {
    case "context":
      return [
        part("", hookContextDisplayText(hookName, detail.content.join("\n"))),
      ];
    case "stdout":
      return [
        part(
          `${hookName}: `,
          detail.content === "" ? detail.stdout : detail.content,
        ),
        ...(detail.stderr.trim() === "" ? [] : [stderrPart("", detail.stderr)]),
      ];
    case "message":
      return [part(`${hookName}: `, detail.content)];
    case "error":
      return [
        stderrPart(
          `${hookName} error (exit ${detail.exitCode}): `,
          detail.stderr,
        ),
        ...(detail.stdout.trim() === "" ? [] : [part("", detail.stdout)]),
      ];
    case "blocked":
      return [stderrPart(`${hookName} blocked: `, detail.blockingError)];
    case "stopped":
      return [part(`${hookName} stopped: `, detail.message)];
  }
}

function partLines(
  { label, text, isStderr }: HookOutputPart,
  style: Style,
): string[] {
  return style
    .preStyled(text)
    .split("\n")
    .map(
      (line, index) =>
        (index === 0 ? label : "") +
        (isStderr && line !== "" ? style.error(line) : line),
    );
}

/** The output's text, its label first, its own SGR codes through
 *  `style.preStyled` (a hook's command can color its output), stderr
 *  lines (and a blocking error) each in `style.error`. */
export function hookOutputText(hookOutput: HookOutput, style: Style): string {
  return hookOutputParts(hookOutput)
    .flatMap((hookOutputPart) => partLines(hookOutputPart, style))
    .join("\n");
}

/** A hook output's lines in `width` columns (hookOutputText), wrapped:
 *  allow feedback is the user's words, never cut. */
export function hookOutputLines(
  hookOutput: HookOutput,
  style: Style,
  width: number,
): readonly string[] {
  const { lines } = blockTextLines(
    hookOutputText(hookOutput, style),
    Math.max(1, width),
    "wrap",
  );
  return lines.length === 0 ? [""] : lines;
}
