/**
 * Plain-text rendering of individual SDK messages: the piece renderers
 * (assistant elements, tool results via tool-text.ts, run lines via
 * run-line.ts) shared by the messages
 * path (messages.ts) and the events path, plus `formatSdkMessage`, the
 * whole-message assembly `format events` uses. Conversions from SDK shapes
 * reuse src/view/element/sdk-render.ts (single source of truth with the TUI); this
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
import type { RenderAssistant, ToolResult } from "../view/element/index.ts";
import {
  renderAssistant,
  userTurnParts,
  toolResultsOfContent,
} from "../view/element/index.ts";
import { DEFAULT_FORMAT_WIDTH } from "../core/generated/constants.ts";
import { oneLine, truncateText } from "../core/generated/text.ts";
import type { ToolCall } from "../core/session/track-tool-calls.ts";
import {
  assistantRenderableElements,
  type CoalescedClause,
  isCoalescedRun,
  type ElementKind,
  type RenderableElement,
  renderingBody,
  renderingHeader,
  thinkingSummary,
  type TextRendering,
  type ToolRendering,
  type ViewRendering,
  UNKNOWN_TOOL_CALL,
  userTurnPartElementKind,
  userTurnPartView,
  renderingLines,
} from "../view/element-view/index.ts";
import { policyLevel } from "../view/presentation-policy/index.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";
import { runLine } from "./run-line.ts";
import { toolRenderingLines, toolTextLines } from "./tool-text.ts";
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

/** A result printed apart from its call: through its call's view at the
 *  call's policy level, a run of one at coalesced; undefined when its tool
 *  is hidden. */
export function toolResultText(
  result: ToolResult,
  formatState: FormatState,
  options: MessageFormatOptions,
): string | undefined {
  const call = formatState.toolCalls.get(result.toolUseId) ?? UNKNOWN_TOOL_CALL;
  const level = policyLevel(options.presentationPolicy, {
    kind: "tool",
    name: call.name,
  });
  return level === "hidden"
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
      const level = policyLevel(
        options.presentationPolicy,
        userTurnPartElementKind(part, textKind),
      );
      if (level === "hidden") {
        return [];
      }
      const rendering = userTurnPartView.render(part, level, {
        maxChars: DEFAULT_FORMAT_WIDTH,
      });
      return rendering.level === "coalesced"
        ? [runLine([rendering.coalescedClause])]
        : renderingLines(renderingHeader(rendering), renderingBody(rendering));
    })
    .join("\n");
}

/** An assistant element's rendering as `format` lines, a clause as a run
 *  of one; `kind` says which view rendered it (and so its header type). */
export function elementLines(
  kind: ElementKind,
  rendering: ViewRendering<unknown>,
  maxToolArgChars: number,
): string[] {
  if (rendering.level === "coalesced") {
    return [runLine([rendering.coalescedClause])];
  }
  switch (kind.kind) {
    case "tool":
      return toolRenderingLines(
        kind.name,
        rendering as ToolRendering,
        maxToolArgChars,
        false,
      );
    case "thinking": {
      const thinking = rendering as TextRendering;
      return [
        thinkingSummary(renderingHeader(thinking)),
        ...renderingLines(undefined, renderingBody(thinking)),
      ];
    }
    case "assistantText":
    case "prompt":
    case "command":
    case "injected":
    case "compactSummary":
    case "compactBoundary":
    case "interrupt":
    case "control":
    case "attachment":
    case "other": {
      const text = rendering as TextRendering;
      return renderingLines(renderingHeader(text), renderingBody(text));
    }
  }
}

/** The assistant elements of one message as `format` renders them: plain
 *  style, no cwd, the default width; a call renders with `resultOf`'s
 *  result (`assistantBody`, MessageFormatter). */
export function plainAssistantElements(
  rendered: RenderAssistant,
  thinkingSeconds: number | undefined,
  resultOf: (toolCallId: string) => ToolResult | undefined,
): RenderableElement[] {
  return assistantRenderableElements(rendered, {
    cwd: undefined,
    maxChars: DEFAULT_FORMAT_WIDTH,
    style: PLAIN_STYLE,
    ...(thinkingSeconds === undefined ? {} : { thinkingSeconds }),
    resultOf,
  });
}

/** The assistant lines without the speaker header, runs formed within the
 *  message only (`format events`). Registers tool calls in
 *  `formatState.toolCalls`. */
export function assistantBody(
  rendered: RenderAssistant,
  formatState: FormatState,
  options: MessageFormatOptions,
): string {
  registerToolCalls(rendered, formatState);
  const lines: string[] = [];
  let clauses: CoalescedClause[] = [];
  for (const element of plainAssistantElements(
    rendered,
    undefined,
    () => undefined,
  )) {
    const level = policyLevel(options.presentationPolicy, element.kind);
    if (level === "hidden") {
      continue;
    }
    const rendering = element.render(level);
    if (rendering.level === "coalesced") {
      clauses.push(rendering.coalescedClause);
      continue;
    }
    const shown = elementLines(
      element.kind,
      rendering,
      options.maxToolArgChars,
    );
    if (shown.length === 0) {
      continue;
    }
    if (isCoalescedRun(clauses)) {
      lines.push(runLine(clauses));
      clauses = [];
    }
    lines.push(...shown);
  }
  if (isCoalescedRun(clauses)) {
    lines.push(runLine(clauses));
  }
  if (rendered.errorMessage !== undefined) {
    lines.push(`[error: ${rendered.errorMessage}]`);
  }
  return lines.join("\n");
}

export function registerToolCalls(
  rendered: RenderAssistant,
  formatState: FormatState,
): void {
  for (const block of rendered.content) {
    if (block.type === "toolCall") {
      formatState.toolCalls.set(block.id, {
        name: block.name,
        input: block.arguments,
      });
    }
  }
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
    case "tool_progress":
    case "auth_status":
    case "tool_use_summary":
    case "prompt_suggestion":
    case "conversation_reset":
      return genericAnnotation(message);
  }
  // The CLI can send types beyond the SDK's declared union.
  return genericAnnotation(message);
}
