/**
 * ALL claude-specificity of the TUI: pure conversions from SDK messages and
 * raw API stream events to the pi-ai-shaped render model (render-types.ts).
 * Also the conversion layer for `clauctl format` (src/format/) — format and
 * the TUI present differently, but both read SDK payloads through exactly
 * these conversions.
 *
 * pi's renderers receive a fully-reconstructed partial AssistantMessage on
 * every delta; our stream carries raw API deltas (`stream_event`,
 * includePartialMessages is an invariant). The fold below reconstructs the
 * same "full partial" shape so the ported components see what they expect.
 * The streaming unit is one assistant API message (a turn contains several);
 * a StreamingMessage is created at each `message_start`.
 */

import type {
  BetaContentBlock,
  BetaMessage,
  BetaRawMessageStreamEvent,
  BetaStopReason,
} from "@anthropic-ai/sdk/resources/beta/messages/messages.mjs";
import type { MessageParam } from "@anthropic-ai/sdk/resources";
import type {
  RenderAssistant,
  RenderBlock,
  StopReason,
} from "./render-types.ts";

export interface StreamingMessage {
  partial: RenderAssistant;
  /**
   * Accumulation state, indexed by the API's content-block index. Slots stay
   * undefined for block types the render model drops (redacted thinking,
   * server tool use, …); `partial.content` is this array with the holes
   * filtered out.
   */
  blocks: (RenderBlock | undefined)[];
}

export function beginMessage(): StreamingMessage {
  return { partial: { content: [] }, blocks: [] };
}

function withBlock(
  streaming: StreamingMessage,
  index: number,
  block: RenderBlock,
): StreamingMessage {
  const blocks = [...streaming.blocks];
  blocks[index] = block;
  return {
    blocks,
    partial: { content: blocks.filter((b) => b !== undefined) },
  };
}

/** The partial without block `index`, once an `assistant` frame carries
 *  that block finalized (transcript.ts); a slot the render model never
 *  filled is already empty. */
export function withoutBlock(
  streaming: StreamingMessage,
  index: number,
): StreamingMessage {
  const blocks = [...streaming.blocks];
  blocks[index] = undefined;
  return {
    blocks,
    partial: { content: blocks.filter((b) => b !== undefined) },
  };
}

/**
 * Fold one raw stream event into the partial message. Tool-input JSON deltas
 * are deliberately not accumulated: arguments render from the authoritative
 * `assistant` message that finalizes the streaming component.
 */
export function foldStreamEvent(
  streaming: StreamingMessage,
  event: BetaRawMessageStreamEvent,
): StreamingMessage {
  switch (event.type) {
    case "content_block_start": {
      const block = renderBlockOf(event.content_block);
      return block === undefined
        ? streaming
        : withBlock(streaming, event.index, block);
    }
    case "content_block_delta": {
      const existing = streaming.blocks[event.index];
      if (existing === undefined) {
        return streaming;
      }
      const delta = event.delta;
      if (delta.type === "text_delta" && existing.type === "text") {
        return withBlock(streaming, event.index, {
          type: "text",
          text: existing.text + delta.text,
        });
      }
      if (delta.type === "thinking_delta" && existing.type === "thinking") {
        return withBlock(streaming, event.index, {
          type: "thinking",
          thinking: existing.thinking + delta.thinking,
        });
      }
      return streaming;
    }
    case "message_start":
    case "message_delta":
    case "message_stop":
    case "content_block_stop":
      return streaming;
  }
  // The runtime API can emit event types absent from the SDK's declared
  // union; they carry no renderable content, so ignore them like the known
  // non-content events above.
  return streaming;
}

/**
 * Map the API stop reason onto pi-ai's StopReason so the ported components'
 * stopReason handling applies unchanged. `refusal` is the only value that maps
 * to a rendered variant ("error"); the API never reports aborted/errored turns
 * per-message (those arrive as `result` / `interruptSent` events).
 */
function toStopReason(
  stopReason: BetaStopReason | null,
): { stopReason: StopReason; errorMessage?: string } | undefined {
  switch (stopReason) {
    case null:
      return undefined;
    case "end_turn":
    case "stop_sequence":
    case "pause_turn":
    case "compaction":
      return { stopReason: "stop" };
    case "max_tokens":
    case "model_context_window_exceeded":
      return { stopReason: "length" };
    case "tool_use":
      return { stopReason: "toolUse" };
    case "refusal":
      return {
        stopReason: "error",
        errorMessage: "the model refused to continue (stop_reason: refusal)",
      };
  }
}

/** The render of a content block; undefined for block types that carry
 *  nothing to render here, and for types the runtime API sends beyond the
 *  SDK's declared union. */
function renderBlockOf(block: BetaContentBlock): RenderBlock | undefined {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "thinking":
      return { type: "thinking", thinking: block.thinking };
    case "tool_use":
      return {
        type: "toolCall",
        id: block.id,
        name: block.name,
        arguments: block.input,
      };
    case "redacted_thinking":
    case "server_tool_use":
    case "web_search_tool_result":
    case "web_fetch_tool_result":
    case "advisor_tool_result":
    case "code_execution_tool_result":
    case "bash_code_execution_tool_result":
    case "text_editor_code_execution_tool_result":
    case "tool_search_tool_result":
    case "mcp_tool_use":
    case "mcp_tool_result":
    case "container_upload":
    case "compaction":
    case "fallback":
    case "mcp_tool_listing":
      return undefined;
  }
  return undefined;
}

/** The authoritative render of a complete assistant API message's content
 *  (`SDKAssistantMessage.message`). */
export function renderAssistant(
  content: BetaMessage["content"],
  stopReason: BetaMessage["stop_reason"],
): RenderAssistant {
  const blocks: RenderBlock[] = [];
  for (const block of content) {
    const rendered = renderBlockOf(block);
    if (rendered !== undefined) {
      blocks.push(rendered);
    }
  }
  return { content: blocks, ...toStopReason(stopReason) };
}

/** The displayable text of a user turn (image/document blocks are dropped). */
export function userText(content: MessageParam["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/**
 * The visible pieces of a user turn, claude-style: plain prompts, the CLI's
 * local-command tags (`<command-name>`, `<local-command-stdout>`,
 * `<bash-input>`/`<bash-stdout>`/`<bash-stderr>`), and context tags like
 * `<ide_selection>`. Tag shapes are empirical, from captured 2.1.211
 * sessions (docs/specs/tui-rendering-parity.md, WORK LOG 2026-07-18
 * critique round).
 */
export type UserTurnPart =
  | { readonly kind: "prompt"; readonly text: string }
  | {
      readonly kind: "slashCommand";
      readonly command: string;
      readonly args: string;
    }
  | { readonly kind: "slashCommandOutput"; readonly text: string }
  | { readonly kind: "bashInput"; readonly command: string }
  | {
      readonly kind: "bashOutput";
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly kind: "contextTag";
      readonly tag: string;
      readonly text: string;
    };

/** The CLI escapes exactly `<` and `>` inside its local-command tags
 *  (empirical: raw `&` appears unescaped in captured sessions), so one
 *  unescaping pass over extracted tag contents restores the text. */
function unescapeTagContent(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">");
}

const CONTEXT_TAGS = ["ide_selection"];

/** `<tag>inner</tag>` at the start of `source` (undefined when the opening
 *  tag is absent or unclosed — the caller treats that as malformed). */
function extractTag(
  source: string,
  tag: string,
): { inner: string; rest: string } | undefined {
  const open = `<${tag}>`;
  if (!source.startsWith(open)) {
    return undefined;
  }
  const close = `</${tag}>`;
  const end = source.indexOf(close, open.length);
  if (end === -1) {
    return undefined;
  }
  return {
    inner: source.slice(open.length, end),
    rest: source.slice(end + close.length),
  };
}

const COMMAND_TAGS = ["command-name", "command-message", "command-args"];

/**
 * Parse one user turn's text into parts. Command tags appear in any order
 * (both name-first and message-first occur in real sessions), whitespace-
 * separated; `<local-command-caveat>` renders nothing (its entries are
 * normally isMeta-filtered anyway); text outside known tags is a prompt.
 * A malformed known tag (unclosed) falls back to one verbatim prompt part.
 */
export function userTurnPartsFromText(text: string): UserTurnPart[] {
  const parts: UserTurnPart[] = [];
  let rest = text;
  let plain = "";
  const flushPlain = (): void => {
    if (plain.trim() !== "") {
      parts.push({ kind: "prompt", text: plain.trim() });
    }
    plain = "";
  };
  while (rest !== "") {
    if (COMMAND_TAGS.some((tag) => rest.startsWith(`<${tag}>`))) {
      let command: string | undefined;
      let args = "";
      let matched = extractCommandTag(rest);
      while (matched !== undefined) {
        if (matched.tag === "command-name") {
          command = unescapeTagContent(matched.inner);
        } else if (matched.tag === "command-args") {
          args = unescapeTagContent(matched.inner);
        }
        rest = matched.rest.replace(/^\s+/, "");
        matched = extractCommandTag(rest);
      }
      if (command === undefined) {
        return [{ kind: "prompt", text }];
      }
      flushPlain();
      parts.push({ kind: "slashCommand", command, args });
      continue;
    }
    const stdout = extractTag(rest, "local-command-stdout");
    if (stdout !== undefined) {
      flushPlain();
      parts.push({
        kind: "slashCommandOutput",
        text: unescapeTagContent(stdout.inner),
      });
      rest = stdout.rest.replace(/^\s+/, "");
      continue;
    }
    const caveat = extractTag(rest, "local-command-caveat");
    if (caveat !== undefined) {
      rest = caveat.rest.replace(/^\s+/, "");
      continue;
    }
    const bashInput = extractTag(rest, "bash-input");
    if (bashInput !== undefined) {
      flushPlain();
      parts.push({
        kind: "bashInput",
        command: unescapeTagContent(bashInput.inner),
      });
      rest = bashInput.rest.replace(/^\s+/, "");
      continue;
    }
    if (rest.startsWith("<bash-stdout>") || rest.startsWith("<bash-stderr>")) {
      const bashStdout = extractTag(rest, "bash-stdout");
      const afterStdout = bashStdout?.rest.replace(/^\s+/, "") ?? rest;
      const bashStderr = extractTag(afterStdout, "bash-stderr");
      if (bashStdout === undefined && bashStderr === undefined) {
        return [{ kind: "prompt", text }];
      }
      flushPlain();
      parts.push({
        kind: "bashOutput",
        stdout: unescapeTagContent(bashStdout?.inner ?? ""),
        stderr: unescapeTagContent(bashStderr?.inner ?? ""),
      });
      rest = (bashStderr?.rest ?? afterStdout).replace(/^\s+/, "");
      continue;
    }
    const contextTag = CONTEXT_TAGS.find((tag) => rest.startsWith(`<${tag}>`));
    if (contextTag !== undefined) {
      const extracted = extractTag(rest, contextTag);
      if (extracted === undefined) {
        return [{ kind: "prompt", text }];
      }
      flushPlain();
      parts.push({
        kind: "contextTag",
        tag: contextTag,
        text: extracted.inner,
      });
      rest = extracted.rest.replace(/^\s+/, "");
      continue;
    }
    // An unclosed known tag start would loop forever; any known opener
    // reaching here is malformed → verbatim fallback.
    if (knownTagAt(rest)) {
      return [{ kind: "prompt", text }];
    }
    const next = nextKnownTagIndex(rest);
    plain += rest.slice(0, next);
    rest = rest.slice(next);
  }
  flushPlain();
  return parts;
}

function extractCommandTag(
  source: string,
): { tag: string; inner: string; rest: string } | undefined {
  for (const tag of COMMAND_TAGS) {
    const extracted = extractTag(source, tag);
    if (extracted !== undefined) {
      return { tag, ...extracted };
    }
  }
  return undefined;
}

const KNOWN_TAGS = [
  ...COMMAND_TAGS,
  "local-command-stdout",
  "local-command-caveat",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
  ...CONTEXT_TAGS,
];

function knownTagAt(source: string): boolean {
  return KNOWN_TAGS.some((tag) => source.startsWith(`<${tag}>`));
}

/** Offset of the next known tag opener (source length when none). */
function nextKnownTagIndex(source: string): number {
  let index = source.indexOf("<", 1);
  while (index !== -1) {
    if (knownTagAt(source.slice(index))) {
      return index;
    }
    index = source.indexOf("<", index + 1);
  }
  return source.length;
}

/** The claude-style parts of a user turn (empty for tool-result carriers). */
export function userTurnParts(
  content: MessageParam["content"],
): UserTurnPart[] {
  const text = userText(content);
  return text === "" ? [] : userTurnPartsFromText(text);
}
