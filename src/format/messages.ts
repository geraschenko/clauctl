/**
 * Incremental renderer for canonical message records (`format messages` and
 * the default tail/prompt streams). Elements print through elementOutput
 * and the open run through message-run.ts; this file owns the stream
 * driver: which elements each record gives, speaker headers, blank-line
 * separation, joining results to pending calls, and the trailing cursor
 * line. Lenient — unknown message types degrade to the
 * generic annotation rather than being rejected. The events path
 * (`format events`, `--type events`) deliberately does not share this
 * driver; it renders event-per-record through EventFormatter.
 */

import type {
  SDKAssistantMessage,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type {
  MessageControl,
  MessageRecord,
} from "../core/session/messages.ts";
import { DEFAULT_FORMAT_WIDTH } from "../core/generated/constants.ts";
import { userTextKind } from "../core/session/entry-predicates.ts";
import { elementOutput } from "./element-output.ts";
import {
  ASSISTANT_HEADER,
  assistantSlots,
  type FormatBlock,
  type HeldLinesSlot,
  holdsPendingCall,
  messagesLevel,
  releaseSlots,
  type RunSlot,
  slotBlocks,
} from "./message-run.ts";
import { DEFAULT_POLICY } from "../view/presentation-policy/index.ts";
import { UNKNOWN_TOOL_CALL } from "../view/element-view/index.ts";
import { runLine } from "./run-line.ts";
import {
  registerToolCalls,
  formatResult,
  genericAnnotation,
  newFormatState,
  type FormatState,
} from "./sdk-message.ts";
import type { MessageFormatOptions } from "./types.ts";
import {
  assistantElements,
  type CompactBoundaryElement,
  type ControlElement,
  type Element,
  type ToolResult,
  toolResultsOfContent,
  userMessageElements,
} from "../view/element/index.ts";

/** The defaults `format messages`/`format events` apply for omitted flags,
 *  and what tail renders with apart from its `--show` policy — shared so
 *  tail's formatted output is byte-equal to its `--json` output piped
 *  through `format` with the same `--show`. */
export const DEFAULT_MESSAGE_FORMAT_OPTIONS: MessageFormatOptions = {
  presentationPolicy: DEFAULT_POLICY,
  maxToolArgChars: DEFAULT_FORMAT_WIDTH,
};

/** The element's lines at its `format messages` level, a clause as a run
 *  of one; none when hidden. */
function shownLines(element: Element, options: MessageFormatOptions): string[] {
  const level = messagesLevel(element, options);
  if (level === "hidden") {
    return [];
  }
  const output = elementOutput(element, level, options.maxToolArgChars);
  switch (output.kind) {
    case "clause":
      return [runLine([output.clause])];
    case "lines":
      return output.lines;
  }
}

function controlElement(
  control: MessageControl,
): CompactBoundaryElement | ControlElement {
  switch (control.kind) {
    case "compaction":
      return {
        kind: "compactBoundary",
        trigger: control.trigger,
        preTokens: control.preTokens,
        postTokens: undefined,
      };
    case "model_changed":
    case "permission_mode_changed":
    case "queued_input":
      return { kind: "control", control };
  }
}

/** A control's role-neutral block; none when hidden. */
function controlBlocks(
  control: MessageControl,
  options: MessageFormatOptions,
): FormatBlock[] {
  const lines = shownLines(controlElement(control), options);
  return lines.length === 0
    ? []
    : [{ header: undefined, body: lines.join("\n") }];
}

/** The user's shown text as one `== user ==` block; none for a
 *  tool-result carrier or when every part is hidden. */
function userTextBlocks(
  message: SDKUserMessage,
  options: MessageFormatOptions,
): FormatBlock[] {
  // Message records are stored entries (entryToSessionMessage).
  const lines = userMessageElements(message, userTextKind(message)).flatMap(
    (element) => shownLines(element, options),
  );
  return lines.length === 0
    ? []
    : [{ header: "== user ==", body: lines.join("\n") }];
}

/** A result printed apart from its call: the call's `tool` element with
 *  the result, at its level. */
function unjoinedResultLines(
  result: ToolResult,
  formatState: FormatState,
  options: MessageFormatOptions,
): string[] {
  return shownLines(
    {
      kind: "tool",
      toolCallId: result.toolUseId,
      apiMessageFacts: undefined,
      call: formatState.toolCalls.get(result.toolUseId) ?? UNKNOWN_TOOL_CALL,
      cwd: undefined,
      result,
      hookContexts: [],
    },
    options,
  );
}

/** The messages-path blocks of one non-assistant SDK message. Tool results
 *  are user-role in the protocol but assistant-side activity
 *  conceptually: they count as `== assistant ==`, so a result directly
 *  after a real user message reasserts the assistant header. */
function renderMessageBlocks(
  message: Exclude<SDKMessage, SDKAssistantMessage>,
  formatState: FormatState,
  options: MessageFormatOptions,
): FormatBlock[] {
  switch (message.type) {
    case "user": {
      if ("isReplay" in message && message.isReplay) {
        return [];
      }
      const resultBlocks = toolResultsOfContent(
        message.message.content,
        message.tool_use_result,
      ).flatMap((result): FormatBlock[] => {
        const lines = unjoinedResultLines(result, formatState, options);
        return lines.length === 0
          ? []
          : [{ header: ASSISTANT_HEADER, body: lines.join("\n") }];
      });
      return [...userTextBlocks(message, options), ...resultBlocks];
    }
    case "result":
      return [{ header: undefined, body: formatResult(message) }];
    case "stream_event":
    case "rate_limit_event":
      return [];
    case "system":
      if (message.subtype === "init") {
        return [];
      }
      return [{ header: undefined, body: genericAnnotation(message) }];
    case "tool_progress":
    case "auth_status":
    case "tool_use_summary":
    case "prompt_suggestion":
    case "conversation_reset":
      return [{ header: undefined, body: genericAnnotation(message) }];
  }
  // The CLI can send types beyond the SDK's declared union.
  return [{ header: undefined, body: genericAnnotation(message) }];
}

/** Bracketed lines (`[...]`) are self-delimiting; any other non-blank line
 *  is raw text whose boundary with a following same-speaker block would be
 *  ambiguous without a header. */
function hasRawTextLine(body: string): boolean {
  return body
    .split("\n")
    .some(
      (line) =>
        line.trim() !== "" && !(line.startsWith("[") && line.endsWith("]")),
    );
}

/**
 * Incremental renderer for canonical message records. The concatenation of
 * every push() and the final end() return value is the stream's formatted
 * output: chunks separated by blank lines, exactly one trailing newline,
 * cursor line last — byte-equal to formatting the same finite record
 * sequence whole.
 *
 * Consecutive coalesced elements whose views give clauses print one run
 * line. A coalesced call awaiting its result holds back the lines after
 * it in its message, and later controls, so that its result decides
 * whether it joins the run settled or splits the run with an error. Any
 * other record that prints flushes the run, which prints the call's
 * pending clause. `push()` returns "" while everything it rendered is
 * held.
 *
 * Speaker headers (`== user ==`, `== assistant ==`) are emitted only when
 * the speaker changes; tool results and coalesced runs count as assistant
 * output. A block containing raw (unbracketed) text forces the next headered
 * block to re-emit its header so the raw text's end stays unambiguous.
 */
export class MessageFormatter {
  private readonly options: MessageFormatOptions;
  private readonly formatState = newFormatState();
  private emitted = false;
  private lastUuid: string | undefined;
  /** The open run in print order: its clauses, its coalesced calls
   *  awaiting results, and the lines held behind them. */
  private openSlots: RunSlot[] = [];
  /** The id of the next `HeldLinesSlot` block. */
  private nextBlockId = 0;
  /** Header of the last speaker-attributed block; a matching next block
   *  omits its header unless raw text forced re-emission. */
  private lastHeader: string | undefined;
  /** Set when a block rendered raw (unbracketed) text; see class docs. */
  private forceNextHeader = false;
  /** Epoch ms of the last timestamped record; a thinking message's duration
   *  is its timestamp minus this (the session-file delta rule). */
  private previousTimestampMs: number | undefined;

  constructor(options: MessageFormatOptions) {
    this.options = options;
  }

  /** The text this record appends to the output, separator included;
   *  empty while nothing is due (the record renders nothing, or its output
   *  is held in the open run). Tracks the last uuid consumed regardless of
   *  rendering. */
  push(record: MessageRecord): string {
    if (typeof record.uuid === "string") {
      this.lastUuid = record.uuid;
    }
    if (record.type === "assistant") {
      return this.pushAssistant(record as SDKAssistantMessage & MessageRecord);
    }
    const absorbed =
      record.type === "user" ? this.absorbResults(record) : undefined;
    if (absorbed !== undefined) {
      return absorbed;
    }
    this.trackTimestamp(record);
    const blocks: FormatBlock[] =
      record.type === "control"
        ? controlBlocks(record.control, this.options)
        : renderMessageBlocks(
            record as Exclude<SDKMessage, SDKAssistantMessage>,
            this.formatState,
            this.options,
          );
    // Controls and records that print nothing wait behind a pending call;
    // any other record flushes it.
    if (
      (record.type === "control" || blocks.length === 0) &&
      holdsPendingCall(this.openSlots)
    ) {
      for (const block of blocks) {
        this.openSlots.push({
          kind: "lines",
          header: undefined,
          body: block.body,
          blockId: this.nextBlockId++,
          awaitedResultCallId: undefined,
        });
      }
      return this.release();
    }
    let output = this.flushRun();
    for (const block of blocks) {
      output += this.block(block.header, block.body);
    }
    return output;
  }

  /** Flush: any open coalesced run, the cursor line when any uuid-bearing
   *  record was consumed, and final-newline bookkeeping; "" for a stream
   *  that rendered nothing and carried no uuids. */
  end(): string {
    let output = this.flushRun();
    if (this.lastUuid !== undefined) {
      // The cursor keeps the full uuid (unlike displayUuid sites): it exists
      // for lossless copy-paste, and the full value is the fallback when a
      // truncated prefix collides.
      output += this.block(undefined, `[cursor: ${this.lastUuid}]`);
    }
    return `${output}${this.emitted ? "\n" : ""}`;
  }

  private block(header: string | undefined, body: string): string {
    const emitHeader =
      header !== undefined &&
      (this.forceNextHeader || header !== this.lastHeader);
    if (header !== undefined) {
      this.lastHeader = header;
      this.forceNextHeader = false;
    }
    if (hasRawTextLine(body)) {
      this.forceNextHeader = true;
    }
    const chunk = emitHeader ? `${header}\n${body}` : body;
    if (chunk === "") {
      return "";
    }
    const separator = this.emitted ? "\n\n" : "";
    this.emitted = true;
    return `${separator}${chunk}`;
  }

  /** Prints every slot of the run and empties it. */
  private flushRun(): string {
    const output = this.printSlots(this.openSlots);
    this.openSlots = [];
    return output;
  }

  /** Prints the slots nothing holds back (`releaseSlots`); later slots
   *  stay open. */
  private release(): string {
    const { released, open } = releaseSlots(this.openSlots);
    this.openSlots = open;
    return this.printSlots(released);
  }

  private printSlots(slots: readonly RunSlot[]): string {
    return slotBlocks(slots, this.options.maxToolArgChars)
      .map(({ header, body }) => this.block(header, body))
      .join("");
  }

  private pushAssistant(record: SDKAssistantMessage & MessageRecord): string {
    const timestampMs = recordTimestampMs(record);
    const thinkingSeconds =
      timestampMs !== undefined &&
      this.previousTimestampMs !== undefined &&
      timestampMs >= this.previousTimestampMs
        ? (timestampMs - this.previousTimestampMs) / 1000
        : undefined;
    this.trackTimestamp(record);
    registerToolCalls(record.message, this.formatState);
    this.openSlots.push(
      ...assistantSlots(
        assistantElements(record.message, { cwd: undefined, thinkingSeconds }),
        this.nextBlockId++,
        this.options,
      ),
    );
    return this.release();
  }

  /** The output of a results-only user record while the run holds a
   *  pending call; undefined otherwise (the record flushes the run). */
  private absorbResults(record: MessageRecord): string | undefined {
    const message = record as SDKUserMessage;
    if (
      ("isReplay" in message && message.isReplay) ||
      !holdsPendingCall(this.openSlots) ||
      userTextBlocks(message, this.options).length !== 0
    ) {
      return undefined;
    }
    const results = toolResultsOfContent(
      message.message.content,
      message.tool_use_result,
    );
    if (results.length === 0) {
      return undefined;
    }
    for (const result of results) {
      this.placeResult(result);
    }
    this.trackTimestamp(record);
    return this.release();
  }

  /** Puts a result into the open slots: joined to its pending call,
   *  after its held call, or at the end. */
  private placeResult(result: ToolResult): void {
    const toolCallId = result.toolUseId;
    const heldSlot = (
      lines: readonly string[],
      blockId: number,
    ): HeldLinesSlot => ({
      kind: "lines",
      header: ASSISTANT_HEADER,
      body: lines.join("\n"),
      blockId,
      awaitedResultCallId: undefined,
    });
    const resultSlots = (): RunSlot[] => {
      const lines = unjoinedResultLines(result, this.formatState, this.options);
      return lines.length === 0 ? [] : [heldSlot(lines, this.nextBlockId++)];
    };
    const pendingIndex = this.openSlots.findIndex(
      (slot) =>
        slot.kind === "pendingCall" && slot.element.toolCallId === toolCallId,
    );
    const pendingSlot = this.openSlots[pendingIndex];
    if (pendingSlot?.kind === "pendingCall") {
      // Joined as data: a clause, or on a decline the call with its result
      // once, at the declined level, in its message's block.
      const output = elementOutput(
        { ...pendingSlot.element, result },
        "coalesced",
        this.options.maxToolArgChars,
      );
      this.openSlots[pendingIndex] =
        output.kind === "clause"
          ? { kind: "clause", clause: output.clause }
          : heldSlot(output.lines, pendingSlot.blockId);
      return;
    }
    const heldIndex = this.openSlots.findIndex(
      (slot) =>
        slot.kind === "lines" && slot.awaitedResultCallId === toolCallId,
    );
    if (heldIndex === -1) {
      this.openSlots.push(...resultSlots());
      return;
    }
    const heldLinesSlot = this.openSlots[heldIndex] as HeldLinesSlot;
    this.openSlots.splice(
      heldIndex,
      1,
      { ...heldLinesSlot, awaitedResultCallId: undefined },
      ...resultSlots(),
    );
  }

  private trackTimestamp(record: MessageRecord): void {
    const timestampMs = recordTimestampMs(record);
    if (timestampMs !== undefined) {
      this.previousTimestampMs = timestampMs;
    }
  }
}

/** The record's entry timestamp as epoch ms; undefined when absent or
 *  unparseable (live-captured records may carry none). */
function recordTimestampMs(record: MessageRecord): number | undefined {
  if (typeof record.timestamp !== "string") {
    return undefined;
  }
  const parsed = Date.parse(record.timestamp);
  return Number.isNaN(parsed) ? undefined : parsed;
}
