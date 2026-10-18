/**
 * Plain-text rendering of individual SDK messages: the piece renderers
 * (assistant bodies, tool results via tool-text.ts) shared by the messages
 * path (messages.ts) and the events path, plus `formatSdkMessage`, the
 * whole-message assembly `format events` uses. Conversions from SDK shapes
 * reuse src/view/sdk-render.ts (single source of truth with the TUI); this
 * file only decides what the text looks like. It generates no ANSI/color
 * (the output is consumed by LLMs); escapes inside tool output pass through.
 */

import type { UUID } from "node:crypto";
import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { CompactionMetadata } from "../core/session/file.ts";
import {
  frameTextKind,
  type UserTextKind,
} from "../core/session/entry-predicates.ts";
import type {
  RenderAssistant,
  RenderToolResult,
} from "../view/render-types.ts";
import {
  renderAssistant,
  toolResultsOfContent,
  userTurnParts,
} from "../view/sdk-render.ts";
import { DEFAULT_FORMAT_WIDTH } from "../core/generated/constants.ts";
import { oneLine, truncateText } from "../core/generated/text.ts";
import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  markdownTextView,
  thinkingView,
  thinkingSummary,
  UNKNOWN_TOOL_CALL,
  userTurnPartElementKind,
  userTurnPartView,
} from "../view/element-view/index.ts";
import { renderingLines } from "../view/view-block-lines.ts";
import { messageLevel } from "./message-level.ts";

import { toolTextLines } from "./tool-text.ts";
import type { MessageFormatOptions } from "./types.ts";

/**
 * Mutable rendering context threaded through a whole stream: tool_use id →
 * call (results render through their call's view).
 */
export interface FormatState {
  toolCalls: Map<string, ToolCall>;
  /** Full text of queued prompts, rendered at their dequeue (events mode);
   * seeded from a snapshot record's queued messages. */
  queuedMessages: Map<UUID, SDKUserMessage>;
  /** Each `compact_boundary` entry's metadata by boundary uuid, rendered
   *  at its `contextChanged` (events mode). */
  boundaryMetadata: Map<UUID, CompactionMetadata>;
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

/** A result rendered through its call's view; undefined when its tool is
 *  hidden. */
export function toolResultText(
  result: RenderToolResult,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  const call =
    formatState.toolCalls.get(result.toolCallId) ?? UNKNOWN_TOOL_CALL;
  const level = messageLevel(
    { kind: "tool", name: call.name },
    options.presentationPolicy,
  );
  return level === undefined
    ? undefined
    : toolTextLines(call, level, options.maxToolArgChars, result).join("\n");
}

function formatUser(
  message: SDKUserMessage,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  const results = toolResultsOfContent(
    message.message.content,
    message.tool_use_result,
  );
  // Mixed content (text alongside tool_result blocks) renders both; a
  // results-only or all-hidden message gets no user header.
  const text = userBody(
    message.message.content,
    frameTextKind(message),
    options,
  );
  const chunks = text === "" ? [] : [`== user ==\n${text}`];
  for (const result of results) {
    const resultText = toolResultText(result, formatState, options);
    if (resultText !== undefined) {
      chunks.push(resultText);
    }
  }
  return chunks.length === 0 ? undefined : chunks.join("\n\n");
}

/** The user's shown text without the speaker header, through its user-turn
 *  parts ("" for a tool-result carrier or when every part is hidden).
 *  `textKind`: who wrote its text. */
export function userBody(
  content: SDKUserMessage["message"]["content"],
  textKind: UserTextKind,
  options: MessageFormatOptions,
): string {
  return userTurnParts(content)
    .flatMap((part) => {
      const level = messageLevel(
        userTurnPartElementKind(part, textKind),
        options.presentationPolicy,
      );
      return level === undefined
        ? []
        : renderingLines(
            userTurnPartView.render(part, level, {
              maxChars: DEFAULT_FORMAT_WIDTH,
            }),
          );
    })
    .join("\n");
}

/** The assistant lines without the speaker header (the messages path decides
 *  headers itself). Registers tool calls in `formatState.toolCalls`. */
export function assistantBody(
  rendered: RenderAssistant,
  formatState: FormatState,
  options: MessageFormatOptions,
): string {
  const lines: string[] = [];
  const thinkingBlocks = rendered.content.flatMap((block) =>
    block.type === "thinking" ? [block.thinking] : [],
  );
  const thinkingLevel = messageLevel(
    { kind: "thinking" },
    options.presentationPolicy,
  );
  if (thinkingBlocks.length > 0 && thinkingLevel !== undefined) {
    const thinking = thinkingView.render(
      thinkingBlocks.join("\n\n"),
      thinkingLevel,
      { maxChars: DEFAULT_FORMAT_WIDTH },
    );
    lines.push(
      thinkingSummary(thinking.header),
      ...renderingLines({ ...thinking, header: undefined }),
    );
  }
  for (const block of rendered.content) {
    if (block.type === "toolCall") {
      const call: ToolCall = { name: block.name, input: block.arguments };
      formatState.toolCalls.set(block.id, call);
      const level = messageLevel(
        { kind: "tool", name: call.name },
        options.presentationPolicy,
      );
      if (level !== undefined) {
        lines.push(...toolTextLines(call, level, options.maxToolArgChars));
      }
    } else if (block.type === "text") {
      const level = messageLevel(
        { kind: "assistantText" },
        options.presentationPolicy,
      );
      if (level !== undefined) {
        lines.push(
          ...renderingLines(
            markdownTextView.render(block.text, level, {
              maxChars: DEFAULT_FORMAT_WIDTH,
            }),
          ),
        );
      }
    }
  }
  if (rendered.errorMessage !== undefined) {
    lines.push(`[error: ${rendered.errorMessage}]`);
  }
  return lines.join("\n");
}

function formatAssistant(
  message: SDKAssistantMessage,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  const body = assistantBody(
    renderAssistant(message.message.content, message.message.stop_reason),
    formatState,
    options,
  );
  return body === "" ? undefined : `== assistant ==\n${body}`;
}

export function formatResult(message: SDKMessage & { type: "result" }): string {
  const turns = `${message.num_turns} turn${message.num_turns === 1 ? "" : "s"}`;
  const duration = `${(message.duration_ms / 1000).toFixed(1)}s`;
  const cost = `$${message.total_cost_usd.toFixed(4)}`;
  return `[result: ${message.subtype}, ${turns}, ${duration}, ${cost}]`;
}

/** The no-per-variant-renderer fallback for the SDKMessage long tail. */
export function genericAnnotation(message: SDKMessage): string {
  const subtype = (message as { subtype?: unknown }).subtype;
  return typeof subtype === "string"
    ? `[${message.type}: ${subtype}]`
    : `[${message.type}]`;
}

/** Render one SDK message; undefined = dropped (noisy-and-worthless variants). */
export function formatSdkMessage(
  message: SDKMessage,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  switch (message.type) {
    case "user":
      if ("isReplay" in message && message.isReplay) {
        return undefined;
      }
      return formatUser(message, formatState, options);
    case "assistant":
      return formatAssistant(message, formatState, options);
    case "result":
      return formatResult(message);
    case "stream_event":
    case "rate_limit_event":
      return undefined;
    case "system":
      if (message.subtype === "init") {
        return undefined;
      }
      return genericAnnotation(message);
    default:
      return genericAnnotation(message);
  }
}
