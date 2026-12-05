/**
 * Plain-text rendering of individual frames: `formatSdkFrame`, the
 * whole-message assembly `format events` uses (each element at
 * `eventsLevel`, no runs), and the pieces messages.ts shares (the tool-call
 * registry, result and annotation lines). It generates no ANSI/color (the
 * output is consumed by LLMs); escapes inside tool output pass through.
 */

import type { EntryId } from "../core/ids.ts";
import type { BetaMessage } from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type {
  SDKAssistantMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { CompactionMetadata } from "../core/session/file.ts";
import {
  frameTextKind,
  interruptMarkerText,
} from "../core/session/entry-predicates.ts";
import { oneLine, truncateText } from "../core/generated/text.ts";
import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  assistantElements,
  type Element,
  toolResultsOfContent,
  userContent,
  UNKNOWN_TOOL_CALL,
  userMessageElements,
  withoutBlankText,
  userTurnParts,
} from "../view/element/index.ts";
import {
  type ElementKind,
  type LinesLevel,
  shownElement,
} from "../view/element-view/index.ts";
import {
  type PresentationPolicy,
  policyLevel,
} from "../view/presentation-policy/index.ts";
import { formatLines } from "./format-lines.ts";
import type { MessageFormatOptions } from "./types.ts";
import type { SdkFrame } from "../core/protocol/index.ts";

/**
 * Mutable rendering context threaded through a whole stream: tool_use id →
 * call (results render through their call's view).
 */
export interface FormatState {
  toolCalls: Map<string, ToolCall>;
  /** Full text of queued prompts, rendered at their dequeue (events mode);
   * seeded from a snapshot record's queued messages. */
  queuedMessages: Map<EntryId, SDKUserMessage>;
  /** Each `compact_boundary` entry's metadata by boundary uuid, rendered
   *  at its `contextChanged` (events mode). */
  boundaryMetadata: Map<EntryId, CompactionMetadata>;
}

export function newFormatState(): FormatState {
  return {
    toolCalls: new Map(),
    queuedMessages: new Map(),
    boundaryMetadata: new Map(),
  };
}

const ANNOTATION_CHARS = 80;

/** `[content]`, one-lined and truncated as a whole so every annotation line
 * caps at the same width regardless of its prefix. */
export function annotation(content: string): string {
  return `[${truncateText(oneLine(content), ANNOTATION_CHARS)}]`;
}

/** The level an element prints at in `format events`: its policy level,
 *  at least one-line, so every element shows on its own. */
function eventsLevel(
  policy: PresentationPolicy,
  elementKind: ElementKind,
): LinesLevel {
  const level = policyLevel(policy, elementKind);
  switch (level) {
    case "hidden":
    case "coalesced":
      return "one-line";
    case "one-line":
    case "collapsed":
    case "expanded":
      return level;
  }
}

/** The element's lines in `format events`, at `eventsLevel` as the
 *  element raises it (`elementLevel`). */
function eventsLines(
  element: Element,
  options: MessageFormatOptions,
): string[] {
  const levelOf = (kind: ElementKind): LinesLevel =>
    eventsLevel(options.presentationPolicy, kind);
  return [...formatLines(shownElement(element, levelOf), options.width)];
}

/** `== user ==` over the user's text, then each result apart from its
 *  call; undefined when the message prints nothing. */
function formatUser(
  message: SDKUserMessage,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  const content = userContent(message);
  const textLines = withoutBlankText(
    userMessageElements(
      content === undefined ? [] : userTurnParts(content),
      interruptMarkerText(message),
      frameTextKind(message),
    ),
  ).flatMap((element) => eventsLines(element, options));
  const resultChunks = toolResultsOfContent(
    message.message.content,
    message.tool_use_result,
  ).map((result) =>
    eventsLines(
      {
        kind: "toolResult",
        call: formatState.toolCalls.get(result.toolUseId) ?? UNKNOWN_TOOL_CALL,
        cwd: undefined,
        result,
      },
      options,
    ).join("\n"),
  );
  const chunks = [
    ...(textLines.length === 0 ? [] : [`== user ==\n${textLines.join("\n")}`]),
    ...resultChunks,
  ];
  return chunks.length === 0 ? undefined : chunks.join("\n\n");
}

export function registerToolCalls(
  message: BetaMessage,
  formatState: FormatState,
): void {
  for (const block of message.content) {
    if (block.type === "tool_use") {
      formatState.toolCalls.set(block.id, {
        name: block.name,
        input: block.input,
      });
    }
  }
}

/** `== assistant ==` over each element's lines; registers the message's
 *  calls in `formatState.toolCalls`. */
function formatAssistant(
  message: SDKAssistantMessage,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  registerToolCalls(message.message, formatState);
  const lines = withoutBlankText(
    assistantElements(message.message, {
      cwd: undefined,
      thinkingTime: { kind: "thought", seconds: undefined },
    }),
  ).flatMap((element) => eventsLines(element, options));
  return lines.length === 0
    ? undefined
    : `== assistant ==\n${lines.join("\n")}`;
}

export function formatResult(frame: SdkFrame & { type: "result" }): string {
  const turns = `${frame.num_turns} turn${frame.num_turns === 1 ? "" : "s"}`;
  const duration = `${(frame.duration_ms / 1000).toFixed(1)}s`;
  const cost = `$${frame.total_cost_usd.toFixed(4)}`;
  return `[result: ${frame.subtype}, ${turns}, ${duration}, ${cost}]`;
}

/** The no-per-variant-renderer fallback for the long tail of frame types. */
export function genericAnnotation(frame: SdkFrame): string {
  const subtype = (frame as { subtype?: unknown }).subtype;
  return typeof subtype === "string"
    ? `[${frame.type}: ${subtype}]`
    : `[${frame.type}]`;
}

/** Render one frame; undefined = dropped (noisy-and-worthless variants). */
export function formatSdkFrame(
  frame: SdkFrame,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  switch (frame.type) {
    case "user":
      if ("isReplay" in frame && frame.isReplay) {
        return undefined;
      }
      return formatUser(frame, formatState, options);
    case "assistant":
      return formatAssistant(frame, formatState, options);
    case "result":
      return formatResult(frame);
    case "stream_event":
    case "rate_limit_event":
      return undefined;
    case "system":
      if (frame.subtype === "init") {
        return undefined;
      }
      return genericAnnotation(frame);
    case "tool_progress":
    case "auth_status":
    case "tool_use_summary":
    case "prompt_suggestion":
    case "conversation_reset":
    case "command_lifecycle":
      return genericAnnotation(frame);
  }
}
