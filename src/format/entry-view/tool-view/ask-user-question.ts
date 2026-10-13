// AskUserQuestion rendering, after claude's (docs/specs/ask-user-question.md,
// Behaviour 8) but closer to a conversational turn
// (docs/specs/presentation-policy/stage-1-views.md, "AskUserQuestion"):
// hidden in the TUI while pending (the dialog presents the call); the
// questions as the header arg and the answers as its outcome; one `· `
// block per question with its option labels (collapsed) or its options'
// descriptions and previews (expanded), followed once answered by the
// answer and the user's notes in full (claude omits the notes).

import type { AskUserQuestionOutput } from "@anthropic-ai/claude-agent-sdk/sdk-tools.js";
import { isRecord } from "../../../core/generated/util.ts";
import type { RenderToolResult } from "../../render-types.ts";
import { defaultToolView } from "./default-tool-view.ts";
import type { AskUserQuestionInput } from "./generated.ts";
import type { BodyLevel, ToolHeader, ToolView } from "./tool-view.ts";

/** The CLI's answer to input that fails the tool's schema; the rejected
 *  call stays in the transcript (pinned by
 *  tests/sdk/ask-user-question-shim.test.ts). */
const INPUT_VALIDATION_ERROR_PREFIX = "<tool_use_error>InputValidationError";

/** Shown in place of the outcome for a call the CLI rejected or whose args
 *  this view cannot read, so a malformed call stands out. */
const INVALID_INPUT_HEADER: ToolHeader = {
  name: "AskUserQuestion (invalid input)",
};

function isRejectedInput(result: RenderToolResult): boolean {
  return (
    result.isError && result.content.startsWith(INPUT_VALIDATION_ERROR_PREFIX)
  );
}

/** Whether the fields this view reads have their schema types. */
function isWellFormed(args: unknown): args is AskUserQuestionInput {
  return (
    isRecord(args) &&
    Array.isArray(args.questions) &&
    args.questions.every(
      (question: unknown) =>
        isRecord(question) &&
        typeof question.question === "string" &&
        Array.isArray(question.options) &&
        question.options.every(
          (option: unknown) =>
            isRecord(option) && typeof option.label === "string",
        ),
    )
  );
}

/** A question's answer and the user's notes on it. */
interface Answer {
  readonly text: string;
  readonly notes: string | undefined;
}

/** The answers by question from a successful result's structured output;
 *  undefined when unreadable. The cast is Partial and the fields read are
 *  runtime-checked — the wire payload is untrusted. */
function answersOf(
  toolUseResult: unknown,
): ((question: string) => Answer | undefined) | undefined {
  const output = toolUseResult as
    Partial<AskUserQuestionOutput> | null | undefined;
  const answers: unknown = output?.answers;
  if (!isRecord(answers)) {
    return undefined;
  }
  return (question) => {
    const text = answers[question];
    if (typeof text !== "string") {
      return undefined;
    }
    const notes: unknown = output?.annotations?.[question]?.notes;
    return {
      text,
      notes: typeof notes === "string" && notes !== "" ? notes : undefined,
    };
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function questionLines(
  { question, options }: AskUserQuestionInput["questions"][number],
  level: BodyLevel,
  answer: Answer | undefined,
): string[] {
  const lines =
    level === "collapsed"
      ? [`· ${question} (${options.map(({ label }) => label).join(" / ")})`]
      : [
          `· ${question}`,
          ...options.flatMap((option) => {
            const description = optionalString(option.description);
            const preview = optionalString(option.preview);
            return [
              description === undefined
                ? `   - ${option.label}`
                : `   - ${option.label}: ${description}`,
              ...(preview === undefined
                ? []
                : preview.split("\n").map((line) => `       ${line}`)),
            ];
          }),
        ];
  if (answer !== undefined) {
    lines.push(` → ${answer.text}`);
    if (answer.notes !== undefined) {
      lines.push(...answer.notes.split("\n").map((line) => `   ${line}`));
    }
  }
  return lines;
}

export const askUserQuestionView: ToolView<AskUserQuestionInput> = {
  hiddenWhilePending: true,
  header(args, _context, result) {
    if (
      !isWellFormed(args) ||
      (result !== undefined && isRejectedInput(result))
    ) {
      return INVALID_INPUT_HEADER;
    }
    const arg = args.questions.map(({ question }) => `· ${question}`).join(" ");
    if (result === undefined) {
      return { arg };
    }
    const answerOf = result.isError
      ? undefined
      : answersOf(result.toolUseResult);
    const answers = args.questions.flatMap(
      ({ question }) => answerOf?.(question)?.text ?? [],
    );
    return {
      name: result.isError
        ? "AskUserQuestion, user declined"
        : "AskUserQuestion, user answered",
      arg,
      ...(answers.length === 0 ? {} : { outcome: answers.join(" · ") }),
    };
  },
  body(args, level, context, result) {
    if (
      !isWellFormed(args) ||
      (result !== undefined && isRejectedInput(result))
    ) {
      return defaultToolView.body(args, level, context, result);
    }
    const answerOf =
      result === undefined || result.isError
        ? () => undefined
        : answersOf(result.toolUseResult);
    if (answerOf === undefined) {
      return defaultToolView.body(args, level, context, result);
    }
    const text = args.questions
      .flatMap((question) =>
        questionLines(question, level, answerOf(question.question)),
      )
      .join("\n");
    return [{ text, kind: "result" }];
  },
};
