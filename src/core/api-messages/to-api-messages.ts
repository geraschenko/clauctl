/**
 * The context as the assistant receives it: the CLI's stage-5 wire
 * normalization over a `contextAt` context (docs/specs/api-messages.md;
 * facts from docs/derisk/api-context-view/P0-binary-read.md §b). Pure:
 * entries in, `messages` array out, plus what each entry contributed.
 */

import type { EntryId } from "../ids.ts";
import { isRecord } from "../generated/util.ts";
import { syntheticAssistantKind } from "../session/entry-predicates.ts";
import type { SessionEntry } from "../session/file.ts";
import {
  renderAttachmentEntry,
  type AttachmentRendering,
  type RenderedBy,
} from "./render-attachment.ts";

export type { RenderedBy } from "./render-attachment.ts";

export interface ApiConversionInputs {
  /** The CLI's CLAUDE_CODE_FORCE_MID_CONVERSATION_SYSTEM: attachments go
   *  out as `role: "system"` messages instead of `<system-reminder>` text
   *  in user messages. Not persisted, so supplied by the caller. */
  forceMidConversationSystem: boolean;
  /** The model the request is for; thinking blocks of other models are
   *  removed, as the CLI does. Default: the model of the context's last
   *  assistant message. */
  model?: string;
}

/** A text block we produce, or an entry's block passed through verbatim
 *  (untrusted shape beyond `type`). */
export type ApiContentBlock = { type: string; [key: string]: unknown };

export interface ApiMessage {
  role: "user" | "assistant" | "system";
  content: ApiContentBlock[];
}

/** What one context entry put on the wire. */
export type WireContribution =
  | { kind: "message" }
  | { kind: "text"; texts: string[]; renderedBy: RenderedBy }
  | {
      kind: "none";
      reason: "skipped" | "renders-nothing" | "thinking-only" | "empty-content";
    };

export interface ApiConversion {
  messages: ApiMessage[];
  contributions: Map<EntryId, WireContribution>;
  /** The entries behind each message, aligned with `messages`. */
  entryIdsByMessage: EntryId[][];
}

/** The wrapper the CLI puts around attachment text in user messages
 *  (binary anchor `<system-reminder>\n`; observed by the
 *  tests/sdk/api-context.test.ts "total_tokens_reminder" fixture). Under
 *  mid-conversation system it is stripped again, snapshot or not
 *  ("mid-conversation system" fixture). */
const SYSTEM_REMINDER_OPEN = "<system-reminder>\n";
const SYSTEM_REMINDER_CLOSE = "\n</system-reminder>";

/** Attachment types the CLI keeps as user text even under
 *  mid-conversation system, for an entry without a recorded role
 *  (`recordedRole`; binary anchor `unknown_command_fallback`, the switch
 *  preceding the system-message flush). */
const NEVER_FOLDED: ReadonlySet<string> = new Set([
  "queued_command",
  "session_context",
  "instructions",
  "coordinator_context",
  "context_sections",
  "remote_session_change",
  "fork_briefing",
  "poll_events",
  "cowork_memory_context",
  "artifact_opening_prefetch",
  "dir_sync_notice",
  "unknown_command_fallback",
]);

/** Attachment types whose recorded role the CLI ignores (binary anchor
 *  `==="auto_mode_rules"||e==="poll_events"||`). */
const ROLE_NEVER_RECORDED: ReadonlySet<string> = new Set([
  "auto_mode_rules",
  "poll_events",
  "project_doc_reads",
  "message_pdf_reads",
]);

/** Attachment types whose text, recorded with role `user`, the CLI adds
 *  to the trailing user message as blocks of its own under
 *  mid-conversation system, where any other user-role text joins a
 *  preceding tool_result's content. Kept by the tests/sdk/api-context.test.ts
 *  "recorded role user after a tool_result" fixture (`nested_memory`); the
 *  other two are read from the binary (the set
 *  `["nested_memory","file","directory"]`) and not pinned. The conditions
 *  the binary has beside this set, which nothing here implements:
 *  docs/derisk/api-context-view/P0-binary-read.md, "Beside the tool
 *  results". */
const BESIDE_TOOL_RESULTS_AS_USER: ReadonlySet<string> = new Set([
  "nested_memory",
  "file",
  "directory",
]);

/** The role the CLI recorded for an attachment entry's text when it
 *  rendered it (the entry's top-level `renderedRole`), which decides
 *  whether the text folds into the system message; undefined for an entry
 *  without one, or of a type the CLI decides afresh. Kept by the
 *  tests/sdk/api-context.test.ts "recorded role" fixture; the binary's
 *  decision: docs/derisk/api-context-view/P0-binary-read.md, "2.1.337". */
function recordedRole(entry: SessionEntry): "user" | "system" | undefined {
  const attachment = isRecord(entry.attachment) ? entry.attachment : {};
  const role = entry["renderedRole"];
  return (role === "user" || role === "system") &&
    !(
      typeof attachment.type === "string" &&
      ROLE_NEVER_RECORDED.has(attachment.type)
    )
    ? role
    : undefined;
}

function wrapSystemReminder(text: string): string {
  return `${SYSTEM_REMINDER_OPEN}${text}${SYSTEM_REMINDER_CLOSE}`;
}

function unwrapSystemReminder(text: string): string {
  return text.startsWith(SYSTEM_REMINDER_OPEN) &&
    text.endsWith(SYSTEM_REMINDER_CLOSE)
    ? text.slice(SYSTEM_REMINDER_OPEN.length, -SYSTEM_REMINDER_CLOSE.length)
    : text;
}

function textBlock(text: string): ApiContentBlock {
  return { type: "text", text };
}

/** The entry's message content as blocks: a string becomes one text
 *  block; unknown shapes become no blocks; every block goes out as
 *  persisted, a tool_use's `caller` annotation included (observed by the
 *  `tool call` fixture in tests/sdk/api-context.test.ts). */
function apiContentBlocks(entry: SessionEntry): ApiContentBlock[] {
  const content = isRecord(entry.message) ? entry.message.content : undefined;
  if (typeof content === "string") {
    return [textBlock(content)];
  }
  return Array.isArray(content)
    ? content.flatMap((block): ApiContentBlock[] =>
        isRecord(block) && typeof block.type === "string"
          ? [block as ApiContentBlock]
          : [],
      )
    : [];
}

function isThinking(block: ApiContentBlock): boolean {
  return block.type === "thinking" || block.type === "redacted_thinking";
}

function isToolResult(block: ApiContentBlock): boolean {
  return block.type === "tool_result";
}

function isSkipped(entry: SessionEntry): boolean {
  if (entry.type === "progress" || entry.isVirtual === true) {
    return true;
  }
  if (entry.type === "system") {
    return entry.subtype !== "local_command";
  }
  if (entry.type === "attachment") {
    return (
      isRecord(entry.attachment) && entry.attachment.type === "thinking_drop"
    );
  }
  if (entry.type === "assistant") {
    return syntheticAssistantKind(entry) === "apiError";
  }
  return entry.type !== "user";
}

/** The CLI's user-into-user merge: adjacent text blocks at the seam are
 *  joined by a newline, tool_results are hoisted to the front (binary
 *  anchor `.seamsAtRow++`; observed by every
 *  tests/sdk/api-context.test.ts fixture whose attachment precedes the
 *  prompt). */
function mergeUserContent(
  previous: ApiContentBlock[],
  next: ApiContentBlock[],
): ApiContentBlock[] {
  const seamPrevious = previous.at(-1);
  const joined =
    seamPrevious?.type === "text" &&
    typeof seamPrevious.text === "string" &&
    next[0]?.type === "text"
      ? [
          ...previous.slice(0, -1),
          { ...seamPrevious, text: `${seamPrevious.text}\n` },
          ...next,
        ]
      : [...previous, ...next];
  const toolResults: ApiContentBlock[] = [];
  const others: ApiContentBlock[] = [];
  for (const block of joined) {
    (isToolResult(block) ? toolResults : others).push(block);
  }
  return [...toolResults, ...others];
}

/** The CLI's attachment-into-user merge (binary: the reducer over the
 *  attachment's messages next to the anchor `.seamsAtRow++`).
 *  Texts following a tool_result fold into that block's content; anything
 *  else is appended as blocks. Observed by the `attachment after
 *  tool_result` fixture in tests/sdk/api-context.test.ts. */
function mergeAttachmentTexts(
  previous: ApiContentBlock[],
  texts: string[],
): ApiContentBlock[] {
  const last = previous.at(-1);
  if (last === undefined || !isToolResult(last)) {
    return [...previous, ...texts.map(textBlock)];
  }
  const content = last.content;
  if (content === undefined || typeof content === "string") {
    const joined = [content ?? "", ...texts]
      .map((text) => text.trim())
      .filter(Boolean)
      .join("\n\n");
    return [...previous.slice(0, -1), { ...last, content: joined }];
  }
  if (!Array.isArray(content)) {
    return [...previous, ...texts.map(textBlock)];
  }
  const seam = content.at(-1);
  const seamed =
    isRecord(seam) && seam.type === "text" && typeof seam.text === "string"
      ? [...content.slice(0, -1), { ...seam, text: `${seam.text}\n` }]
      : content;
  return [
    ...previous.slice(0, -1),
    { ...last, content: [...seamed, ...texts.map(textBlock)] },
  ];
}

interface PendingUser {
  blocks: ApiContentBlock[];
  entryId: EntryId | undefined;
}

/** The forward build: messages in wire order with the placement and merge
 *  rules that only need the entries seen so far. */
class WireBuilder {
  readonly messages: ApiMessage[] = [];
  readonly contributions = new Map<EntryId, WireContribution>();
  /** The entries behind each message, for tail fix-up bookkeeping. */
  readonly entryIdsByMessage: EntryId[][] = [];
  /** Prompts and local-command outputs since the latest anchor (assistant
   *  or tool-result user); the CLI moves attachments before them, so they
   *  reach the wire only at the next anchor or the end. */
  private pendingUsers: PendingUser[] = [];
  /** Where each assistant `message.id` went, so parallel tool calls
   *  (tool_use entries sharing an id, interleaved with their results)
   *  regroup into one message. The CLI forgets the ids at any user
   *  message without a tool_result (binary: the map cleared by the
   *  "some tool_result" predicate next to `.seamsAtRow++`).
   * */
  private assistantIndexByMessageId = new Map<unknown, number>();
  private pendingSystemTexts: { text: string; entryId: EntryId | undefined }[] =
    [];
  private readonly inputs: ApiConversionInputs;

  constructor(inputs: ApiConversionInputs) {
    this.inputs = inputs;
  }

  private trailingUser(): ApiMessage | undefined {
    const last = this.messages.at(-1);
    return last?.role === "user" ? last : undefined;
  }

  private push(
    role: ApiMessage["role"],
    content: ApiContentBlock[],
    entryIds: EntryId[],
  ): void {
    this.messages.push({ role, content });
    this.entryIdsByMessage.push(entryIds);
    if (role === "user" && !content.some(isToolResult)) {
      this.assistantIndexByMessageId.clear();
    }
  }

  private mergeOrPushUser(
    blocks: ApiContentBlock[],
    entryId: EntryId | undefined,
  ) {
    const trailing = this.trailingUser();
    if (trailing === undefined) {
      this.push("user", blocks, entryId === undefined ? [] : [entryId]);
      return;
    }
    trailing.content = mergeUserContent(trailing.content, blocks);
    if (entryId !== undefined) {
      this.entryIdsByMessage.at(-1)!.push(entryId);
    }
  }

  private flushPendingUsers(): void {
    for (const pending of this.pendingUsers) {
      this.mergeOrPushUser(pending.blocks, pending.entryId);
    }
    this.pendingUsers = [];
  }

  /** Attachments are joined by a blank line (provenance in `pushAttachment`,
   *  where one attachment's texts are joined). */
  private flushSystem(): void {
    if (this.pendingSystemTexts.length > 0) {
      this.push(
        "system",
        [
          textBlock(
            this.pendingSystemTexts
              .map((pendingSystemText) => pendingSystemText.text)
              .join("\n\n"),
          ),
        ],
        this.pendingSystemTexts.flatMap((pendingSystemText) =>
          pendingSystemText.entryId === undefined
            ? []
            : [pendingSystemText.entryId],
        ),
      );
      this.pendingSystemTexts = [];
    }
  }

  pushUser(entry: SessionEntry): void {
    const blocks = apiContentBlocks(entry);
    if (blocks.length === 0) {
      this.contribute(entry, { kind: "none", reason: "empty-content" });
      return;
    }
    this.contribute(entry, { kind: "message" });
    if (blocks.some(isToolResult)) {
      this.flushPendingUsers();
      this.mergeOrPushUser(blocks, entry.uuid);
    } else {
      this.pendingUsers.push({ blocks, entryId: entry.uuid });
    }
  }

  pushAssistant(entry: SessionEntry): void {
    const message = isRecord(entry.message) ? entry.message : {};
    let blocks = apiContentBlocks(entry);
    // Foreign-model thinking is removed (binary: the filter selected by
    // the `keepForeignThinking` setting, default none; `<synthetic>` is
    // the CLI's own marker model, defined next to "No response
    // requested."). The CLI removes only signed or redacted thinking;
    // persisted thinking is always signed. Observed by the `foreign
    // thinking` fixture in tests/sdk/api-context.test.ts.
    if (
      this.inputs.model !== undefined &&
      typeof message.model === "string" &&
      message.model !== this.inputs.model &&
      message.model !== "<synthetic>"
    ) {
      blocks = blocks.filter((block) => !isThinking(block));
    }
    this.contribute(entry, { kind: "message" });
    this.flushPendingUsers();
    const regroupIndex = this.assistantIndexByMessageId.get(message.id);
    if (regroupIndex !== undefined) {
      this.messages[regroupIndex]!.content.push(...blocks);
      this.entryIdsByMessage[regroupIndex]!.push(
        ...(entry.uuid === undefined ? [] : [entry.uuid]),
      );
      return;
    }
    this.flushSystem();
    this.push(
      "assistant",
      blocks,
      entry.uuid === undefined ? [] : [entry.uuid],
    );
    if (message.id !== undefined) {
      this.assistantIndexByMessageId.set(message.id, this.messages.length - 1);
    }
  }

  pushLocalCommand(entry: SessionEntry): void {
    const content = typeof entry.content === "string" ? entry.content : "";
    this.contribute(entry, {
      kind: "text",
      texts: [content],
      renderedBy: "snapshot",
    });
    this.pendingUsers.push({
      blocks: [textBlock(content)],
      entryId: entry.uuid,
    });
  }

  pushAttachment(entry: SessionEntry): void {
    const rendering = renderAttachmentEntry(entry);
    if (rendering === undefined) {
      this.contribute(entry, { kind: "none", reason: "renders-nothing" });
      return;
    }
    this.foldAttachment(entry, rendering);
  }

  /** A `*_reminder_sent` record in the context's tail: the CLI re-sends
   *  its `text` on the request that follows (docs/claude-agent-sdk.md,
   *  "Reminder attachments are re-applied at request time"), folded like
   *  any attachment text. Bare, never wrapped: observed live in the
   *  session that built docs/specs/api-messages.md (WORK LOG 2026-09-30);
   *  text block vs. joined text is unverified by capture. */
  pushTailReminder(entry: SessionEntry, text: string): void {
    this.foldAttachment(entry, { texts: [text], renderedBy: "snapshot" });
  }

  private foldAttachment(
    entry: SessionEntry,
    rendering: AttachmentRendering,
  ): void {
    const attachment = isRecord(entry.attachment) ? entry.attachment : {};
    const type = attachment.type;
    // A steer (the user's mid-turn prompt) in mid-conversation system mode
    // is a pending user with the wrapper stripped (binary: the list
    // flushed at the next assistant, next to `.seamsAtRow++`).
    const steer =
      this.inputs.forceMidConversationSystem &&
      type === "queued_command" &&
      attachment.humanTurn === true &&
      attachment.commandMode === "prompt" &&
      entry.isMeta !== true;
    const role = recordedRole(entry);
    const toSystem =
      this.inputs.forceMidConversationSystem &&
      (role !== undefined
        ? role === "system"
        : !(typeof type === "string" && NEVER_FOLDED.has(type)));
    // Snapshots are persisted wrapped; the fallback is bare.
    const wireTexts = rendering.texts.map((text) =>
      toSystem || steer
        ? unwrapSystemReminder(text)
        : rendering.renderedBy === "fallback"
          ? wrapSystemReminder(text)
          : text,
    );
    this.contribute(entry, {
      kind: "text",
      texts: wireTexts,
      renderedBy: rendering.renderedBy,
    });
    if (steer) {
      this.pendingUsers.push({
        blocks: wireTexts.map(textBlock),
        entryId: entry.uuid,
      });
      return;
    }
    if (toSystem) {
      // One attachment's texts are joined by a newline (binary: the
      // attachment-to-system join before `### Phase 4: Final Plan`); the
      // attachments by a blank line (`flushSystem`). Observed on Anton's
      // 2.1.280 session (docs/specs/api-messages.md WORK LOG 2026-09-29).
      this.pendingSystemTexts.push({
        text: wireTexts.join("\n"),
        entryId: entry.uuid,
      });
      return;
    }
    // Without a trailing user message, each text is a user message of
    // its own.
    const trailing = this.trailingUser();
    if (trailing === undefined) {
      for (const text of wireTexts) {
        this.push(
          "user",
          [textBlock(text)],
          entry.uuid === undefined ? [] : [entry.uuid],
        );
      }
      return;
    }
    const staysBesideToolResults =
      this.inputs.forceMidConversationSystem &&
      role === "user" &&
      typeof type === "string" &&
      BESIDE_TOOL_RESULTS_AS_USER.has(type);
    trailing.content = staysBesideToolResults
      ? mergeUserContent(trailing.content, wireTexts.map(textBlock))
      : mergeAttachmentTexts(trailing.content, wireTexts);
    if (entry.uuid !== undefined) {
      this.entryIdsByMessage.at(-1)!.push(entry.uuid);
    }
  }

  contribute(entry: SessionEntry, contribution: WireContribution): void {
    if (entry.uuid !== undefined) {
      this.contributions.set(entry.uuid, contribution);
    }
  }

  finish(): void {
    this.flushPendingUsers();
    this.flushSystem();
  }
}

function lastAssistantModel(
  context: readonly SessionEntry[],
): string | undefined {
  for (let index = context.length - 1; index >= 0; index--) {
    const entry = context[index]!;
    const model = isRecord(entry.message) ? entry.message.model : undefined;
    if (entry.type === "assistant" && typeof model === "string") {
      return model;
    }
  }
  return undefined;
}

const TAIL_REMINDER_TYPES: ReadonlySet<string> = new Set([
  "batching_reminder_sent",
  "secondary_reminder_sent",
]);

/** The reminder records the CLI re-applies on the next request: per type,
 *  the latest `clearAt: "next_user_message"` record among the attachments
 *  trailing the last non-attachment entry (binary: the backwards walk
 *  over `clearAt==="next_user_message"` next to `batching_reminder_sent`;
 *  virtual entries are skipped, any other entry ends the walk). */
function tailReminders(context: readonly SessionEntry[]): Map<EntryId, string> {
  const reminders = new Map<EntryId, string>();
  const seenTypes = new Set<string>();
  for (let index = context.length - 1; index >= 0; index--) {
    const entry = context[index]!;
    if (entry.isVirtual === true) {
      continue;
    }
    if (entry.type !== "attachment") {
      break;
    }
    const attachment = isRecord(entry.attachment) ? entry.attachment : {};
    const type = attachment.type;
    if (
      typeof type === "string" &&
      TAIL_REMINDER_TYPES.has(type) &&
      !seenTypes.has(type) &&
      attachment.clearAt === "next_user_message" &&
      typeof attachment.text === "string" &&
      entry.uuid !== undefined
    ) {
      seenTypes.add(type);
      reminders.set(entry.uuid, attachment.text);
    }
  }
  return reminders;
}

/** Stage-5 wire normalization over a context (contextAt order). */
export function toApiMessages(
  context: readonly SessionEntry[],
  inputs: ApiConversionInputs,
): ApiConversion {
  const builder = new WireBuilder({
    ...inputs,
    model: inputs.model ?? lastAssistantModel(context),
  });
  const reminders = tailReminders(context);
  for (const entry of context) {
    const reminderText =
      entry.uuid === undefined ? undefined : reminders.get(entry.uuid);
    if (isSkipped(entry)) {
      builder.contribute(entry, { kind: "none", reason: "skipped" });
    } else if (reminderText !== undefined) {
      builder.pushTailReminder(entry, reminderText);
    } else if (entry.type === "user") {
      builder.pushUser(entry);
    } else if (entry.type === "assistant") {
      builder.pushAssistant(entry);
    } else if (entry.type === "system") {
      builder.pushLocalCommand(entry);
    } else {
      builder.pushAttachment(entry);
    }
  }
  builder.finish();
  return {
    ...fixUpTail(
      builder.messages,
      builder.entryIdsByMessage,
      builder.contributions,
      inputs.forceMidConversationSystem,
    ),
    contributions: builder.contributions,
  };
}

function isEmptyText(block: ApiContentBlock): boolean {
  return block.type === "text" && block.text === "";
}

/** The CLI's empty-text rule for assistant content (binary: the
 *  `"[Empty text removed]"` spacer in the assistant regroup merge): empty
 *  text blocks are removed, except that one sitting between two thinking
 *  blocks becomes the spacer so the thinking blocks stay apart. */
function withEmptyTextsRemoved(blocks: ApiContentBlock[]): ApiContentBlock[] {
  return blocks.flatMap((block, index) => {
    if (!isEmptyText(block)) {
      return [block];
    }
    const before = blocks[index - 1];
    const after = blocks
      .slice(index + 1)
      .find((laterBlock) => !isEmptyText(laterBlock));
    return before !== undefined &&
      after !== undefined &&
      isThinking(before) &&
      isThinking(after)
      ? [textBlock("[Empty text removed]")]
      : [];
  });
}

/** A wire message with the entries behind it, through the tail fix-up. */
interface AttributedMessage {
  message: ApiMessage;
  entryIds: EntryId[];
}

/** The passes that need the whole list: thinking-only assistants dropped
 *  (binary anchor `tengu_filtered_orphaned_thinking_message`); adjacent
 *  users merged — the CLI does this only after such a drop, or always
 *  under mid-conversation system; trailing thinking of the last assistant
 *  stripped (anchor `tengu_filtered_trailing_thinking_block`; its `[No
 *  message content]` filler is unreachable here, the thinking-only drop
 *  precedes it); whitespace-only assistants dropped and `(no content)`
 *  filled in (anchor: the `"[Empty text removed]"` definition and the
 *  predicate after it). Observed by the `thinking-only assistant dropped`
 *  fixture in tests/sdk/api-context.test.ts. */
function fixUpTail(
  messages: ApiMessage[],
  entryIdsByMessage: EntryId[][],
  contributions: Map<EntryId, WireContribution>,
  alwaysMergeUsers: boolean,
): Pick<ApiConversion, "messages" | "entryIdsByMessage"> {
  const drop = (
    entryIds: EntryId[],
    reason: "thinking-only" | "empty-content",
  ) => {
    for (const entryId of entryIds) {
      contributions.set(entryId, { kind: "none", reason });
    }
  };
  let dropped = false;
  const survivors = messages.flatMap((message, index): AttributedMessage[] => {
    const content =
      message.role === "assistant"
        ? withEmptyTextsRemoved(message.content)
        : message.content;
    const entryIds = entryIdsByMessage[index]!;
    if (
      message.role === "assistant" &&
      content.length > 0 &&
      content.every(isThinking)
    ) {
      drop(entryIds, "thinking-only");
      dropped = true;
      return [];
    }
    return [{ message: { role: message.role, content }, entryIds }];
  });
  const kept: AttributedMessage[] = [];
  let lastAssistant: ApiMessage | undefined;
  for (const attributed of survivors) {
    const previous = kept.at(-1);
    if (
      (dropped || alwaysMergeUsers) &&
      attributed.message.role === "user" &&
      previous?.message.role === "user"
    ) {
      previous.message.content = mergeUserContent(
        previous.message.content,
        attributed.message.content,
      );
      previous.entryIds.push(...attributed.entryIds);
      continue;
    }
    kept.push(attributed);
    if (attributed.message.role === "assistant") {
      lastAssistant = attributed.message;
    }
  }
  while (
    lastAssistant !== undefined &&
    lastAssistant.content.length > 0 &&
    isThinking(lastAssistant.content.at(-1)!)
  ) {
    lastAssistant.content.pop();
  }
  const result: Pick<ApiConversion, "messages" | "entryIdsByMessage"> = {
    messages: [],
    entryIdsByMessage: [],
  };
  for (const { message, entryIds } of kept) {
    const whitespaceOnly =
      message.role === "assistant" &&
      message.content.length > 0 &&
      message.content.every(
        (block) =>
          block.type === "text" &&
          typeof block.text === "string" &&
          block.text.trim() === "",
      );
    if (whitespaceOnly) {
      drop(entryIds, "empty-content");
      continue;
    }
    result.messages.push(
      message.role === "assistant" && message.content.length === 0
        ? { role: message.role, content: [textBlock("(no content)")] }
        : message,
    );
    result.entryIdsByMessage.push(entryIds);
  }
  return result;
}
