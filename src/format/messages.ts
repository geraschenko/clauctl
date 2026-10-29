/**
 * Incremental renderer for canonical message records (`format messages` and
 * the default tail/prompt streams). Individual pieces (tool-call lines,
 * result summaries) render via the shared sdk-message.ts; this file owns the
 * stream driver: speaker headers, blank-line separation, runs of
 * coalesced elements, control-record rendering, and the
 * trailing cursor line. Lenient — unknown message types degrade to the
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
import {
  type CoalescedClause,
  isCoalescedRun,
} from "../view/element-view/index.ts";
import type { HeldLinesSlot, PendingCallSlot, RunSlot } from "./message-run.ts";
import {
  DEFAULT_POLICY,
  policyLevel,
} from "../view/presentation-policy/index.ts";
import {
  annotation,
  assistantBody,
  elementLines,
  plainAssistantElements,
  registerToolCalls,
  userBody,
  formatResult,
  genericAnnotation,
  newFormatState,
  toolResultText,
  type FormatState,
} from "./sdk-message.ts";
import { runLine } from "./run-line.ts";
import type { MessageFormatOptions } from "./types.ts";
import type { ToolResult } from "../view/element/index.ts";
import {
  renderAssistant,
  toolResultsOfContent,
} from "../view/element/index.ts";

/** The defaults `format messages`/`format events` apply for omitted flags,
 *  and what tail renders with apart from its `--show` policy — shared so
 *  tail's formatted output is byte-equal to its `--json` output piped
 *  through `format` with the same `--show`. */
export const DEFAULT_MESSAGE_FORMAT_OPTIONS: MessageFormatOptions = {
  presentationPolicy: DEFAULT_POLICY,
  maxToolArgChars: DEFAULT_FORMAT_WIDTH,
};

function renderControl(control: MessageControl): string {
  switch (control.kind) {
    case "model_changed":
      return `[model: ${control.from} -> ${control.to}]`;
    case "permission_mode_changed":
      return `[permission-mode: ${control.from} -> ${control.to}]`;
    case "compaction": {
      const parts = [
        ...(control.trigger === undefined ? [] : [control.trigger]),
        ...(control.preTokens === undefined
          ? []
          : [`${control.preTokens} preTokens`]),
      ];
      return parts.length === 0
        ? "[compaction]"
        : `[compaction: ${parts.join(", ")}]`;
    }
    case "queued_input":
      return annotation(`queued: ${control.text}`);
  }
}

/** A speaker header plus body; header-less blocks (controls, results
 *  one-liner, cursor) are role-neutral and never affect header
 *  suppression. */
interface RenderedBlock {
  readonly header: string | undefined;
  readonly body: string;
}

/** The messages-path blocks of one SDK message. Tool results are user-role
 *  in the protocol but assistant-side activity conceptually: they count as
 *  `== assistant ==`, so a result directly after a real user message
 *  reasserts the assistant header. */
function renderMessageBlocks(
  message: SDKMessage,
  formatState: FormatState,
  options: MessageFormatOptions,
): RenderedBlock[] {
  switch (message.type) {
    case "user": {
      if ("isReplay" in message && message.isReplay) {
        return [];
      }
      const results = toolResultsOfContent(
        message.message.content,
        message.tool_use_result,
      );
      // Message records are stored entries (entryToSessionMessage).
      const text = userBody(
        message.message.content,
        userTextKind(message),
        options,
      );
      const blocks: RenderedBlock[] = [];
      if (text !== "") {
        blocks.push({ header: "== user ==", body: text });
      }
      for (const result of results) {
        const body = toolResultText(result, formatState, options);
        if (body !== undefined) {
          blocks.push({ header: ASSISTANT_HEADER, body });
        }
      }
      return blocks;
    }
    case "assistant": {
      const body = assistantBody(
        renderAssistant(message.message.content, message.message.stop_reason),
        formatState,
        options,
      );
      return body === "" ? [] : [{ header: ASSISTANT_HEADER, body }];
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

const ASSISTANT_HEADER = "== assistant ==";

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
  /** A result while its pending call renders with it (the coalesced
   *  decision); removed right after. */
  private readonly joinedResults = new Map<string, ToolResult>();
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
    const blocks =
      record.type === "control"
        ? [{ header: undefined, body: renderControl(record.control) }]
        : renderMessageBlocks(
            record as SDKMessage,
            this.formatState,
            this.options,
          );
    // Controls and records that print nothing wait behind a pending call;
    // any other record flushes it.
    if (
      (record.type === "control" || blocks.length === 0) &&
      this.openSlots.some((slot) => slot.kind === "pendingCall")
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

  /** Prints the slots nothing holds back: the longest prefix ending at
   *  held lines before the first pending call (and, while one is pending,
   *  the first held call awaiting its result). Later clauses stay open. */
  private release(): string {
    const hasPending = this.openSlots.some(
      (slot) => slot.kind === "pendingCall",
    );
    const firstHeld = this.openSlots.findIndex(
      (slot) =>
        slot.kind === "pendingCall" ||
        (hasPending &&
          slot.kind === "lines" &&
          slot.awaitedResultCallId !== undefined),
    );
    const free =
      firstHeld === -1 ? this.openSlots : this.openSlots.slice(0, firstHeld);
    const end = free.findLastIndex((slot) => slot.kind === "lines") + 1;
    const output = this.printSlots(this.openSlots.slice(0, end));
    this.openSlots = this.openSlots.slice(end);
    return output;
  }

  /** Clause and pending slots (their pending clauses) print as run lines;
   *  held lines sharing a block id print as one block. */
  private printSlots(slots: readonly RunSlot[]): string {
    const groups: {
      header: string | undefined;
      blockId: number | "run";
      lines: string[];
    }[] = [];
    let clauses: CoalescedClause[] = [];
    const append = (
      header: string | undefined,
      blockId: number | "run",
      lines: readonly string[],
    ): void => {
      const last = groups.at(-1);
      if (last?.blockId === blockId && last.header === header) {
        last.lines.push(...lines);
      } else {
        groups.push({ header, blockId, lines: [...lines] });
      }
    };
    const endClauses = (): void => {
      if (isCoalescedRun(clauses)) {
        append(ASSISTANT_HEADER, "run", [runLine(clauses)]);
        clauses = [];
      }
    };
    for (const slot of slots) {
      if (slot.kind === "clause") {
        clauses.push(slot.clause);
        continue;
      }
      if (slot.kind === "pendingCall") {
        const rendering = slot.element.render("coalesced");
        if (rendering.level === "coalesced") {
          clauses.push(rendering.coalescedClause);
          continue;
        }
        endClauses();
        append(
          ASSISTANT_HEADER,
          "run",
          elementLines(
            slot.element.kind,
            rendering,
            this.options.maxToolArgChars,
          ),
        );
        continue;
      }
      endClauses();
      append(slot.header, slot.blockId, [slot.body]);
    }
    endClauses();
    return groups
      .map(({ header, lines }) => this.block(header, lines.join("\n")))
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
    const rendered = renderAssistant(
      record.message.content,
      record.message.stop_reason,
    );
    registerToolCalls(rendered, this.formatState);
    let blockId = this.nextBlockId++;
    const hold = (
      lines: readonly string[],
      awaitedResultCallId?: string,
    ): void => {
      this.openSlots.push({
        kind: "lines",
        header: ASSISTANT_HEADER,
        body: lines.join("\n"),
        blockId,
        awaitedResultCallId,
      });
    };
    const pushRunSlot = (slot: RunSlot): void => {
      this.openSlots.push(slot);
      blockId = this.nextBlockId++;
    };
    const elements = plainAssistantElements(
      rendered,
      thinkingSeconds,
      (toolCallId) => this.joinedResults.get(toolCallId),
    );
    elements.forEach((element, index) => {
      const contentBlock = rendered.content[index]!;
      const level = policyLevel(this.options.presentationPolicy, element.kind);
      if (level === "hidden") {
        return;
      }
      if (level === "coalesced" && contentBlock.type === "toolCall") {
        pushRunSlot({
          kind: "pendingCall",
          toolCallId: contentBlock.id,
          element,
        });
        return;
      }
      const rendering = element.render(level);
      if (rendering.level === "coalesced") {
        pushRunSlot({ kind: "clause", clause: rendering.coalescedClause });
        return;
      }
      const shown = elementLines(
        element.kind,
        rendering,
        this.options.maxToolArgChars,
      );
      if (shown.length === 0) {
        return;
      }
      if (contentBlock.type === "toolCall") {
        hold(shown, contentBlock.id);
      } else {
        hold(shown);
      }
    });
    if (rendered.errorMessage !== undefined) {
      hold([`[error: ${rendered.errorMessage}]`]);
    }
    return this.release();
  }

  /** The output of a results-only user record while the run holds a
   *  pending call; undefined otherwise (the record flushes the run). */
  private absorbResults(record: MessageRecord): string | undefined {
    const message = record as SDKUserMessage;
    if (
      ("isReplay" in message && message.isReplay) ||
      !this.openSlots.some((slot) => slot.kind === "pendingCall") ||
      userBody(message.message.content, userTextKind(message), this.options) !==
        ""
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
    const heldSlot = (lines: readonly string[]): RunSlot => ({
      kind: "lines",
      header: ASSISTANT_HEADER,
      body: lines.join("\n"),
      blockId: this.nextBlockId++,
      awaitedResultCallId: undefined,
    });
    const resultSlots = (): RunSlot[] => {
      const text = toolResultText(result, this.formatState, this.options);
      return text === undefined ? [] : [heldSlot([text])];
    };
    const pendingIndex = this.openSlots.findIndex(
      (slot) => slot.kind === "pendingCall" && slot.toolCallId === toolCallId,
    );
    if (pendingIndex !== -1) {
      const { element } = this.openSlots[pendingIndex] as PendingCallSlot;
      this.joinedResults.set(toolCallId, result);
      const rendering = element.render("coalesced");
      this.joinedResults.delete(toolCallId);
      if (rendering.level === "coalesced") {
        this.openSlots[pendingIndex] = {
          kind: "clause",
          clause: rendering.coalescedClause,
        };
        return;
      }
      // The view declined (an error): the call without its result, at the
      // level the view chose with the result, then the result.
      const callLines = elementLines(
        element.kind,
        element.render(rendering.level),
        this.options.maxToolArgChars,
      );
      this.openSlots.splice(
        pendingIndex,
        1,
        heldSlot(callLines),
        ...resultSlots(),
      );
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
    const held = this.openSlots[heldIndex] as HeldLinesSlot;
    this.openSlots.splice(
      heldIndex,
      1,
      { ...held, awaitedResultCallId: undefined },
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
