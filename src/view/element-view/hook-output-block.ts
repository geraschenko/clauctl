/** A hook output's text and body block, shared by its own view and its
 *  tool's. */

import {
  allowFeedbackOf,
  hookContextDisplayText,
} from "../../core/protocol/index.ts";
import type { HookOutput } from "../../core/session/hook-output.ts";
import type { Style } from "../style/index.ts";
import type { ViewBlock } from "./view-rendering.ts";

/** The output carries the user's typed allow feedback (clauctl's own
 *  hook): user input, shown at least collapsed and never cut. */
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
  return text
    .split("\n")
    .map(
      (line, index) =>
        (index === 0 ? label : "") +
        (isStderr && line !== "" ? style.error(line) : line),
    );
}

/** The output's text, its label first, stderr lines (and a blocking
 *  error) each in `style.error`. */
export function hookOutputText(hookOutput: HookOutput, style: Style): string {
  return hookOutputParts(hookOutput)
    .flatMap((hookOutputPart) => partLines(hookOutputPart, style))
    .join("\n");
}

/** A hook output as a body block (hookOutputText); allow feedback is
 *  conversation, as the user typed it (never cut). */
export function hookOutputBlock(
  hookOutput: HookOutput,
  style: Style,
): ViewBlock {
  const text = hookOutputText(hookOutput, style);
  return isAllowFeedback(hookOutput)
    ? { text, kind: "hookOutput", isConversation: true }
    : { text, kind: "hookOutput" };
}
