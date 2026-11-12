// Usage sketch for step 4b of docs/specs/presentation-policy/
// elements-as-data.md (spec: elements-as-data/step-4b.md): the tree and
// `format entries` render session entries through elements. An entry is
// built into elements once, each element takes its level once, and the
// row renders them at the width the sink's layout gives it. Not compiled;
// implementation makes it real.
//
// FRICTION LIST (each awkward call site, with its answer)
//
// F1. Each entry view had its own `shown` (a pruned EntryContent) and
//     `render` (RenderableElement closures), and `levelOf` was asked in
//     both. Answer: `entryRow` builds the elements and their levels once;
//     `entryRowView.render` reads only the row (Anton: Q5).
// F2. The deferred row held `entry` and a pruned content beside each
//     other, overlapping. Answer: `EntryRow` holds the marks (glyph, size) and
//     the shown elements; the cwd travels in the elements.
// F3. `EntryRendering` dropped each element's level. Answer: it holds the
//     elements' renderings (Anton: (a)); the tree reads the first line.
// F4. `EntryView` renders nothing once rows render, and its per-kind
//     glyph and size were keyed by EntryContent. Answer: `entryMarks`, one
//     function over the entry's elements (Anton: EntryContent leaves the
//     non-TUI path).
// F5. Thinking seconds for a session entry. The tree walks `parentMap`
//     (materialization order, relinked across boundaries) and `byUuid` is
//     first-wins over re-persisted duplicates, so "the previous record in
//     file order" has no clean source; the entry's parent does. Answer:
//     session entries measure from their parent (`entry.parentUuid`),
//     in both the tree and `format entries`; SDK records (`format
//     messages`) keep the previous record. One function holds the delta
//     rule (`secondsSince`), moved from format/messages.ts (Anton: either
//     convention, used consistently).
// F6. `userMessageElements` re-parsed the raw message after
//     `entryContent` had parsed it. Answer: it takes the parsed facts;
//     the SDK caller parses them with the functions `entryContent` uses.
// F7. Command output behind `⤷` above one-line: the user-turn entry view
//     chose `placedUserTurnPart`. Answer: `entryRowView.render` does,
//     from the element's kind; behaviour unchanged.
// F8. `format entries`' `entryRow(…)!`. Answer: stays: its levelOf
//     (`EVERY_ELEMENT_LEVEL`) never hides, so a row always exists; the
//     assertion names that.
// F9. The interrupt entry, the compaction and `other` rows, tree
//     thinking rows, a stopped empty message: they render through their
//     element views, so their output may change. Answer: the spec lists
//     the changes; a wide tree re-render checks there are no others
//     (Anton: 1–3).

// F10. EntryContent predates elements and duplicated them (the
//     compaction boundary lost its `trigger`). Answer: the tree and
//     `format entries` see an entry only as elements
//     (`entryElements(entry, …)`); EntryContent stays the TUI's input,
//     built on by `entryElements` so an entry has one parser, until step
//     5 deletes it (Anton, 2026-11-15). The compaction boundary's trigger
//     is read where `entryContent` reads the token counts.
// F11. The entry's glyph without EntryContent. An entry's elements share
//     one origin, so `entryMarks` switches on the first element's kind.
//     Two facts no element carried: a failed tool_result without an id
//     (read from the raw entry, as sizes are), and an interrupt entry's
//     glyph (its own: `↯`; a thinking-only entry gets `✻`; Anton).
// F12. `formatEntryLine` given this entry's duration mixed stream state
//     with this entry's calculation. Answer: like `toolCalls`, it takes
//     what came earlier (`timestampMsByUuid`, updated by
//     `trackTimestamps`) and computes the duration itself (Anton).

// ─── src/view/element/element-builders.ts ────────────────────────────

/** Facts about a record that its stream supplies, not the record itself
 *  (renamed from AssistantMessageFacts): the agent's cwd there, and the
 *  time since the record it follows. ApiMessageFacts, by contrast, are
 *  what the API message says about itself (id, usage, stop reason). */
export interface StreamFacts {
  readonly cwd: string | undefined;
  /** The record's own duration (`entryThinkingSeconds` for a session
   *  entry), given to its thinking blocks. */
  readonly thinkingSeconds: number | undefined;
}

export declare function assistantElements(
  message: BetaMessage,
  streamFacts: StreamFacts,
): (ThinkingElement | AssistantTextElement | ToolElement)[];

/** The interrupt marker alone when there is one, else the parts. */
export declare function userMessageElements(
  parts: readonly UserTurnPart[],
  interruptMarker: string | undefined,
  textKind: UserTextKind,
): (InterruptMarkerElement | UserTurnPartElement)[];

/** The entry's elements, never none: an entry without any gets an empty
 *  element of its default kind (an empty AssistantTextElement; a
 *  ToolResultElement of UNKNOWN_TOOL_CALL for id-less results; an empty
 *  prompt part with the turn's textKind). Its cwd is the entry's. */
export declare function entryElements(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
): readonly [Element, ...Element[]];

// ─── src/core/session/record-time.ts (moved from format/messages.ts) ──

/** Epoch ms of a record's ISO `timestamp` field; undefined when absent
 *  or unparsable. */
export declare function timestampMs(timestamp: unknown): number | undefined;

/** Seconds from `earlierMs` to `laterMs`; undefined when either is
 *  unknown or the clock ran back. */
export declare function secondsSince(
  earlierMs: number | undefined,
  laterMs: number | undefined,
): number | undefined;

/** A session entry's duration: `secondsSince` its parent's timestamp
 *  (the tree's and `format entries`' one convention). */
export declare function entryThinkingSeconds(
  entry: SessionEntry,
  timestampMsOf: (uuid: string) => number | undefined,
): number | undefined;

/** Records the entry's timestamp under its uuid (first wins, as
 *  entriesByUuid), for `entryThinkingSeconds` of its children; the
 *  counterpart of trackToolCalls. */
export declare function trackTimestamps(
  entry: SessionEntry,
  timestampMsByUuid: Map<string, number>,
): void;

// ─── src/view/element-view/element-rendering.ts ──────────────────────

/** A rendering with lines: every level but coalesced. */
export type LinesRendering = Exclude<ElementRendering, { level: "coalesced" }>;

// ─── src/view/entry-row/entry-marks.ts ───────────────────────────────

/** What the row shows of the whole entry, hidden elements included. */
export interface EntryMarks {
  readonly glyph: string;
  /** Model-visible chars; reads the raw entry where elements lose detail
   *  (non-text tool-result parts). */
  readonly size: number;
}

/** The marks of an entry with these elements (`entryElements`). */
export declare function entryMarks(
  entry: SessionEntry,
  elements: readonly [Element, ...Element[]],
): EntryMarks;

// ─── src/view/entry-row/entry-row.ts ─────────────────────────────────

/** An element at the level it shows at (a `ShownLevel`). */
export interface ShownElement {
  readonly element: Element;
  readonly level: ShownLevel;
}

/** What a sink needs to place an entry's row before rendering it at the
 *  row's width. */
export interface EntryRow extends EntryMarks {
  readonly shownElements: readonly [ShownElement, ...ShownElement[]];
}

/** The entry's row: its elements at `elementLevel`, hidden ones dropped;
 *  undefined when every element is hidden. */
export declare function entryRow(
  entry: SessionEntry,
  thinkingSeconds: number | undefined,
  callOf: (toolCallId: string) => ToolCall | undefined,
  levelOf: (elementKind: ElementKind) => ExpansionLevel,
): EntryRow | undefined;

// ─── src/view/entry-row/entry-row-view.ts ────────────────────────────

/** An entry row's elements' renderings, in order. */
export interface EntryRendering {
  readonly elementRenderings: readonly LinesRendering[];
}

export interface EntryRowView {
  /** Each element at its level, coalesced as one-line (a row has no run
   *  to merge into); a user-turn part above one-line placed
   *  (placedUserTurnPart). */
  render(
    entryRow: EntryRow,
    presentationContext: PresentationContext,
  ): EntryRendering;
}

export declare const entryRowView: EntryRowView;

// ─── src/view/entry-row/index.ts ─────────────────────────────────────
// export { type EntryRow, entryRow } from "./entry-row.ts";
// export { type EntryRendering, entryRowView } from "./entry-row-view.ts";

// ─── call site: src/view/tree/tree-lines.ts ──────────────────────────

function rowMessage(
  labelPrefix: string,
  row: EntryRow,
  style: Style,
  textWidth: number,
): string[] {
  const [first = "(no content)", ...rest] = entryRowView
    .render(row, {
      style,
      width: textWidth - visibleWidth(labelPrefix),
      markdownTheme: undefined,
      hyperlinks: false,
    })
    .elementRenderings.flatMap((rendering) => rendering.lines);
  return [`${labelPrefix}${first}`, ...rest];
}

// In treeLines' loop over parentMap:
//
//   const entry = byUuid.get(ref.uuid)!;
//   const thinkingSeconds = entryThinkingSeconds(entry, (uuid) => {
//     const parent = byUuid.get(uuid as UUID);
//     return parent === undefined ? undefined : timestampMs(parent.timestamp);
//   });
//   const callOf = (id: string) => toolCalls.get(id);
//   const row =
//     entryRow(entry, thinkingSeconds, callOf, options.levelOf) ??
//     (id === currentLeafId
//       ? entryRow(entry, thinkingSeconds, callOf, LEAF_LEVEL_OF)
//       : undefined);
//   if (row === undefined) continue;
//   rows.push({
//     id,
//     parentId: visibleAncestor,
//     glyph: row.glyph,
//     size: options.sizes ? row.size : undefined,
//     message: (textWidth) =>
//       rowMessage(labelPrefix, row, options.style, textWidth),
//   });

// ─── call sites: src/format/entries.ts, src/commands/format.ts ────────

// formatEntryLine(entry, options, toolCalls, timestampMsByUuid):
//
//   const thinkingSeconds = entryThinkingSeconds(entry, (uuid) =>
//     timestampMsByUuid.get(uuid),
//   );
//   // EVERY_ELEMENT_LEVEL never hides, so every entry has a row.
//   const row = entryRow(entry, thinkingSeconds, (id) => toolCalls.get(id),
//     EVERY_ELEMENT_LEVEL)!;
//   const sizeColumn = row.size === 0 ? "" : ` ${formatSize(row.size)}`;
//   const summary =
//     entryRowView.render(row, {
//       style: PLAIN_STYLE,
//       width: Math.max(bodyWidth - head.length, MIN_SUMMARY_CHARS),
//       markdownTheme: undefined,
//       hyperlinks: false,
//     }).elementRenderings.flatMap((rendering) => rendering.lines)[0] ?? "";
//
// formatEntryLine is private: `EntryFormatter` (format/entries.ts) owns
// both maps, as MessageFormatter owns its stream state:
//
//   export declare class EntryFormatter {
//     constructor(options: EntryFormatOptions);
//     /** The entry's line, newline included, given the entries pushed
//      *  before it. */
//     push(entry: SessionEntry): string;
//   }
//
// The stream loops (commands/format.ts, commands/entry-sink.ts):
//
//   const entryFormatter = new EntryFormatter(options);
//   for await (const entry of input.records) {
//     …
//     this.process.stdout.write(entryFormatter.push(accepted));
//   }

// ─── call sites: src/format/messages.ts, sdk-message.ts (SDK records) ─

//   const content = userContent(message);
//   const elements = userMessageElements(
//     content === undefined ? [] : userTurnParts(content),
//     interruptMarkerText(message),
//     userTextKind(message),
//   );
//
// and pushAssistant's duration:
//
//   const thinkingSeconds = secondsSince(
//     this.previousTimestampMs,
//     timestampMs(record.timestamp),
//   );

// ─── call site: src/tui/transcript/transcript.ts (until step 5) ──────

// Unchanged: the TUI routes on `entryContent(entry)`, EntryContent's last
// reader outside element/; step 5 moves it to elements and deletes
// EntryContent.
