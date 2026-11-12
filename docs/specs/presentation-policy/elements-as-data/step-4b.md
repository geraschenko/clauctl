# Step 4b: the tree on elements

Phase spec of [elements-as-data.md](../elements-as-data.md), step 4
(split into 4a, renderings as finished lines, and 4b, this spec). The
derisk is in the overview's "Step 4 derisk" and this spec's
IMPLEMENTATION IDEAS; the type design is the approved usage sketch
[step-4b.sketch.ts](step-4b.sketch.ts).

Status: written 2026-11-14; approved 2026-11-15 (Anton); implemented
and reviewed 2026-11-15 (WORK LOG, Tensions).

# SPEC

## Problem

The tree (`format tree`, `/tree`) and `format entries` render a session
entry through its entry view (src/view/entry-view/). Each of the seven
views has its own `shown` and `render`:

- `shown(content, toolCalls, levelOf)` prunes an `EntryContent` to its
  shown pieces, returning a second value of the same type with a
  different meaning ("only what shows");
- `render(entry, shown, toolCalls, levelOf, ctx)` turns the pruned
  content into `RenderableElement` closures and flattens their lines;
- `levelOf` is asked twice per element, once in each;
- the raw `entry` travels beside the pruned content only so `render`
  can read the cwd;
- `EntryRendering {lines}` drops each element's level.

`format messages` and the TUI already render through `Element`s; the
tree is the last sink with its own per-kind rendering path.

## Goal

An entry is built into elements once (`entryElements`); each element
takes its level once (`elementLevel`), hidden ones dropped (`entryRow`);
the sink lays out its rows from the row's glyph and size, then renders
each row at the width the layout gives it (`entryRowView.render`), every
element through its element view.

## Success criteria

1. `EntryView` and its family are gone; the tree and `format entries`
   read no EntryContent (`entryElements`, `entryMarks`).
2. Deleted: `RenderableElement`, `assistantRenderableElements`,
   elements-lines.ts, `toolKind`, `blockElementKind`, `entryRendering`,
   `shownEntry`, `ShownEntry`, `EntryView`, `entryViews`,
   `entryViewFor`. `elementKind` is not exported from
   element-view/index.ts.
3. Every element kind's tree row comes from `elementView.render` (with
   `placedUserTurnPart` for a user-turn part above one-line).
4. `levelOf` is called once per element per row (`entryRow`).
5. `EntryRendering` holds one `LinesRendering` per shown element, in
   order.
6. Thinking seconds of a session entry are its timestamp minus its
   parent's (`entryThinkingSeconds`), in the tree and in `format
   entries`; `format messages` keeps the previous record (`secondsSince`
   is the one delta rule).
7. `userMessageElements` does not parse a raw message.
8. A wide tree re-render (as step 4a's) differs from the current output
   only in the Behaviour changes below.
9. `npm run ready` passes.

## Behaviour changes

Each follows from rendering through element views (Anton, 2026-11-12:
the element view's wording wins; the re-render confirms there are no
others).

- **An abnormal stop no longer shows an entry whose elements are all
  hidden** (Anton: Q1 (a)). `elementLevel` raises a shown element of a
  stopped message to at least collapsed; hidden stays hidden. The
  assistant view's `(reason)` fallback goes.
- **A stopped message's elements carry the stop mark** in the tree, as
  in the TUI and `format messages` (`assistantElements` sets
  `apiMessageFacts`; `assistantRenderableElements` passed none). A
  stopped message with empty content renders as its empty
  `AssistantTextElement` with the stop mark, in place of `(reason)`.
- **An interrupt entry is an `InterruptMarkerElement`**: its row takes
  the `interrupt` kind's level and look, not a prompt part's (Anton: 1).
- **The compaction row** reads `context compacted (…)`
  (`renderCompactBoundary`) in place of `[compaction: Nk tokens]`.
- **Tree thinking rows get thinking seconds** (the views passed none).
- **Two new glyphs** (Anton, 2026-11-15): an interrupt entry shows `↯`
  (was `◌`), a thinking-only entry `✻` (was `·`). glyphs.ts gains
  `INTERRUPT_GLYPH` and `THINKING_GLYPH`; `USER_BUT_NON_HUMAN_GLYPH`'s
  doc drops interrupt markers; docs/specs/entry-views.md's glyph list
  follows.

## Type design

The approved sketch [step-4b.sketch.ts](step-4b.sketch.ts) holds every
new and changed type and signature, and the call sites. Beyond it:

- **Renames:** `AssistantMessageFacts` → `StreamFacts` (its doc contrasts
  it with `ApiMessageFacts`: facts the stream supplies, not the message);
  src/view/entry-view/ → src/view/entry-row/.
- **EntryContent leaves the non-TUI path** (Anton, 2026-11-15): the tree
  and `format entries` see an entry only through `entryElements(entry,
  thinkingSeconds, callOf)`. EntryContent stays the TUI's input until
  step 5 deletes it; `entryElements` builds on `entryContent` so an entry
  has one parser. `entryContent` records the compaction boundary's
  `trigger` (where it reads the token counts; the capture that shows
  `compactMetadata.trigger` is named at the read).
- **`EntryView<C>` and its family go**; `entryMarks(entry, elements)`
  (entry-row/entry-marks.ts) gives the glyph and size, switching on the
  first element's kind (an entry's elements share one origin):
  - thinking, assistant text, tool: a call → the tool-call glyph; all
    thinking → `THINKING_GLYPH` (`✻`); else the assistant glyph;
  - tool result: any `isError`, or a failed `tool_result` without an id
    in the raw entry → the error glyph; else the result glyph;
  - user-turn part: by its `textKind`; interrupt marker:
    `INTERRUPT_GLYPH` (`↯`);
  - attachment, hook output: `wireTexts` undefined → the other-entry
    glyph; else the attachment glyph;
  - compaction summary and boundary, other, control: their glyphs.

  Sizes keep today's rules per entry kind, selected the same way.
- **Moved:** `recordTimestampMs` from format/messages.ts to
  src/core/session/record-time.ts as `timestampMs(timestamp: unknown)`
  (review, Tensions), beside the new `secondsSince`,
  `entryThinkingSeconds` and `trackTimestamps`.
- **`formatEntryLine(entry, options, toolCalls, timestampMsByUuid)`**
  computes the entry's duration itself (Anton, 2026-11-15). Since the
  review it is private: `EntryFormatter` owns both maps and calls
  `trackToolCalls` and `trackTimestamps` after each line (Tensions).
- **`entryRowView.render`** renders each `ShownElement` at its level,
  coalesced as one-line; above one-line a user-turn part goes through
  `placedUserTurnPart`, every other element through `elementView.render`.
- **`entryRow`** builds `entryElements(entry, thinkingSeconds, callOf)`,
  `entryMarks(entry, elements)`, and keeps each element whose
  `elementLevel` is not hidden.
- **`entryElements`**: a user turn through
  `userMessageElements(parts, interruptMarker, textKind)`; an assistant
  through `assistantElements(message, {cwd, thinkingSeconds})`; tool
  results one `ToolResultElement` each (call from `callOf`, else
  `UNKNOWN_TOOL_CALL`); an attachment through `attachmentElement`; a
  compaction summary, boundary or `other` entry its one element. None
  built → the empty element of its default kind: an empty
  `AssistantTextElement`, a `ToolResultElement` of `UNKNOWN_TOOL_CALL`,
  or an empty prompt part with the turn's `textKind` (Anton: these rows
  stay in `/tree` and `format entries`).
- **The sink places the size** (Anton: Q3): `EntryRow.size` is data;
  dag-lines.ts right-aligns it and `format entries` puts it in its
  column, as today.
- src/view/AGENTS.md's Layout and Entry view bullets describe entry-row/
  (rows render elements; marks give glyph and size), and
  `.dependency-cruiser.cjs`'s `entry-view-importers` rule becomes
  `entry-row-importers` over the new path.

## Data flow

1. The sink walks the entries: the tree over `parentMap` with `byUuid`,
   `format entries` over its stream (keeping `timestampMsByUuid`, first
   wins).
2. Per entry it computes `entryThinkingSeconds(entry, timestampMsOf)`
   and calls `entryRow(entry, thinkingSeconds, callOf, levelOf)`;
   undefined → no row (the tree retries the current leaf at
   `LEAF_LEVEL_OF`).
3. The tree lays out rows from `glyph`, `size` and the visible relation;
   dag-lines calls each row's `message(textWidth)`.
4. `message` calls `entryRowView.render(row, ctx)` at the text width less
   the uuid prefix; the first rendering's first line is the row's text,
   the rest nest beneath. `format entries` takes the first line only.

## Cost

Each tree row holds its `EntryRow` (elements included) until dag-lines
renders it: one element list per visible entry, the same order as the
parsed entries the tree already holds. `format entries` holds one
timestamp per uuid for the stream's life. Building elements is one pass
over the content after `entryContent`'s.

## Edge cases

- An entry without elements (an assistant entry of one server-tool
  block, an empty `local_command`, id-less tool results; an image-only
  user message classifies as `other`) gets one empty element of its default kind, so its row
  exists whenever that kind shows.
- A user turn's `results` (tool results beside an interrupt's text)
  render nowhere, as today; the interrupt marker stands for the turn.
- An empty element renders blank: one empty line at one-line, none
  above it. Either way its tree row is the uuid alone and its `format
  entries` summary is empty (Anton, 2026-11-15: blank is acceptable).
- An entry whose parent is unknown or untimestamped, or whose clock ran
  back: no thinking seconds.
- `format entries`: `EVERY_ELEMENT_LEVEL` never hides, so `entryRow(…)!`
  holds; the assertion says so.

## Non-goals

- The size as tokens added to the context (docs/follow-ups/entry-sizes-in-tokens.md).
- TUI components on elements (step 5).
- Dropping dag-lines.ts' `truncateText` backstop.

## Open

None.

# IMPLEMENTATION IDEAS

- **Why a row is deferred.** The tree must know which rows exist, and
  their glyphs and sizes, before the graph layout gives each row its text
  width; so deciding (`entryRow`) and rendering (`entryRowView.render`)
  stay two steps. What goes is the second `levelOf` lookup and the pruned
  content.
- **Why the parent, not file order** (sketch F5). `parentMap` is in
  materialization order with ids relinked across boundaries, and
  `byUuid` is first-wins over re-persisted duplicates, so "the previous
  record in file order" has no clean source in the tree. Anton
  (2026-11-12): thinking never spans branches, so either convention is
  acceptable when used consistently; SDK records have no parent uuid and
  keep the previous record.
- **Why `timestampMsByUuid`.** `format entries` streams and keeps no
  `byUuid`; one timestamp per uuid costs less than holding every entry
  (Anton, 2026-11-14).
- **Why coalesced renders as one-line in a row.** A row has no run to
  merge into (`elementsLines` did the same).
- **Expected-output checks.** As in 4a (/tmp/p4a/render-all.ts renders
  `format messages`), a tree variant: render every session in
  /tmp/p4a/list.txt with `format tree` (default levels, and every kind
  `--show`n expanded) and `format entries`, before and after, diff as plain text, and sort each hunk
  into a Behaviour change.
- **The assistant entry's message.** `entryContent`'s assistant variant
  holds a `RenderAssistant`, which drops blocks `assistantElements`
  needs (`redacted_thinking`, ids, usage). `entryElements` narrows the
  entry's message to a `BetaMessage` with the narrowing `entryContent`
  already does (one shared function), not a second parser.
- **The trigger's keeper.** Before reading `compactMetadata.trigger`,
  find a captured compaction entry (tests/sdk captures or session
  fixtures) that shows it; with none, ask Anton before a live capture.
- The stale `elementKind` doc ("its `textKind` or `command`") is fixed
  with the element-level.ts edits.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] 2026-11-12: derisk with Anton (Q1 abnormal stop, Q2 thinking
      seconds, Q3 the size, Q5 levels once; `EntryRow`; `EntryRendering`
      keeps levels; `EntryRowView`; interrupt kind; build from content).
- [x] 2026-11-14: sketch approved after Anton's TDCs (2320a49d):
      `StreamFacts`, `ShownElement`, `entryThinkingSeconds`,
      `EntryMarks`.
- [x] 2026-11-15: spec review (5edc3e17): user turns get a default
      element; EntryContent leaves the non-TUI path (step 5 deletes it);
      `trackTimestamps` and `formatEntryLine(…, timestampMsByUuid)`.
      Sketch redrafted (F4, F10–F12).
- [x] 2026-11-15: Anton's review (925bc66b): glyphs `↯` (interrupt)
      and `✻` (thinking-only), replacing `⏸` and `∴`: both are
      East Asian Width Neutral and no emoji (`⏸` is an emoji, `∴`
      Ambiguous), so 1 column in every terminal and locale. Spec and sketch approved.
- [x] Spec review; Open resolved; approval.
- [x] Task 0: the base renders for the wide check (before any change).
      /tmp/p4a/list.txt had only 44 sessions left on disk, so the set is
      a snapshot: those 44 plus 50 from ~/.claude/projects (compactions,
      interrupts, the one abnormal stop, attachments, a spread) copied to
      /tmp/p4b/sessions/. /tmp/p4b/render-all.sh renders each with
      `format tree --sizes` (default, and `--show '*=expanded'`) and
      `format entries`, widths 100 and 50; base in /tmp/p4b/base.
- [x] Task 1: record-time.ts (`recordTimestampMs`, `secondsSince`,
      `entryThinkingSeconds`, and `trackTimestamps` already: it is the
      same file's) with tests; format/messages.ts uses them. Each task
      lands compiling, rather than all stubs first: every task replaces
      an existing path whose types already compile.
- [x] Task 2: `StreamFacts`; `userMessageElements(parts,
      interruptMarker, textKind)` and its SDK callers (`userContent`
      joins the element barrel for them).
- [x] Task 3: `entryContent` records the compaction trigger through
      core's `compactionMetadata` (its doc names the capture,
      docs/derisk/compact-boundary-injection/captures/
      p0b-native-compact-post-compact.jsonl); `trackTimestamps` landed in
      Task 1. `formatEntryLine`'s new parameter moves to Task 6, where
      its body first reads it.
- [x] Task 4: `entryElements` with tests (each content kind, the empty
      defaults).
- [x] Task 5: src/view/entry-row/: `ShownElement`, `EntryRow`,
      `entryRow`, `EntryRowView`, `EntryRendering`, `LinesRendering`,
      `entryMarks`; deletions (criterion 2); the cruiser rule and
      src/view/AGENTS.md. The per-kind size rules moved from the views
      into entry-row/entry-size.ts (from message-content.ts). The old
      shown-entry tests became entry-row.test.ts, through `entryRow` and
      `entryRowView`.
- [x] Task 6: tree-lines.ts and `format entries` on rows (with
      `formatEntryLine`'s `timestampMsByUuid`, also in
      commands/entry-sink.ts, the second stream loop, and the entries
      test's loop); tests updated to the Behaviour changes, plus the
      `(Thought)` and empty-row items under Tensions. `npm run ready`
      passes.
- [x] Task 7: the wide re-render (/tmp/p4b/now against /tmp/p4b/base;
      94 sessions × 6 renders, 454 files differ). Sorted:
      - row sets are identical in every tree (no row appeared or went;
      the set has no stopped message whose elements are all hidden);
      - glyphs: only `·`→`✻` (3048 thinking-only rows) and `◌`→`↯` (48
      interrupt rows);
      - `[compaction: Nk tokens]` → `context compacted (N tokens, trigger)`;
      - thinking rows read `(Thought for Ns) …` / `Thought (Ns) (text
        redacted)` (Tensions: the `(Thought)` look);
      - stopped messages: the stop mark (`[stop_sequence]`, `[refusal]`)
      begins the row, and the raise to collapsed puts the text on the
      next line (the CLI's synthetic `API Error…`, `Prompt is too
        long`, `Login expired…`, `No response requested.` rows);
      - ~57 tree rows that read `(no content)` (mostly isMeta
      `<local-command-caveat>` user entries, whose parts are empty) now
      show their uuid alone (Tensions: the empty-element row);
      - `format entries`: only the thinking, compaction and stop-mark
      changes (it already printed "" for empty rows).
      The overview's WORK LOG updated.
- [x] Critical review (spec skill's review.md; an unanchored sub-agent
      over the spec, sketch and diff). Criteria 1–7 met; 8 met with the
      `(Thought)` look and the blank rows under Tensions. Fixed:
      - EntryContent's `thinkingOnly`, `abnormalStopReason` and
      `anyFailed` had no reader left (`entryMarks` reads the entry):
      deleted, and the header no longer says it carries glyph facts;
      - stale "entry view" wording: AGENTS.md, attachment-view.ts,
      entry-views.md's superseded note; src/view/AGENTS.md and the
      `entry-row-importers` comment said the TUI has no session entry
      (`Transcript.appendEntry` takes one): now "render element views
      directly";
      - `lineLevel` → `linesLevel` (its type is `LinesLevel`);
      - tests for listed Behaviour changes that had none: the `↯` row
      (entry-row.test.ts), thinking seconds through `entryRow`, through
      the tree's parent lookup (tree.test.ts) and through `format
        entries`' timestamp map (entries.test.ts).
      Not taken, for Anton (Tensions): the coalesced throw as a type; the
      boundary read twice; the `recordTimestampMs` alternative; the
      thinking-plus-server-tool glyph. Kept: `orDefault` (reads as
      "elements, or the default" at its call sites), entry-size.ts's name
      (the approved design's), `anyIdlessResultFailed`.
- [x] Anton's review TDCs (be4450a), each resolved in Tensions:
      blank empty rows at every level; `CompactionMetadata.postTokens`,
      with the boundary's counts typed end to end; `timestampMs`;
      `EntryFormatter`. The bytes→tokens item moved from the overview to
      docs/follow-ups/entry-sizes-in-tokens.md. The coalesced-throw
      overload was not done (Tensions: an overload is an unchecked
      claim; Anton agreed).
- [x] Anton's second round (9692a2d): the boundary's conversions to
      `CompactBoundaryElement` (format/messages.ts `controlElement`,
      `entryElements`) name each field. A spread, or returning the
      EntryContent variant itself, type-checks only because both types
      are `{kind} & CompactionMetadata`, and it would silently carry any
      field the source gains. `entryContent`'s spread of
      `compactionMetadata(entry)` stays: the parser's fresh object
      holds only the metadata keys.

## Implementation-Time Decisions

- **`UNKNOWN_TOOL_CALL` moved to element/element-builders.ts** (from
  element-view/tool-view/tool-view-for.ts). `entryElements` builds the
  default `ToolResultElement` with it, and element/ may not import
  element-view/ (the folder no-circular rule: element-view imports
  element). It is element data, not a view's, so it moves upstream; its
  importers (format/messages.ts, sdk-message.ts) take it from the element
  barrel.
- **EntryContent's assistant variant carries `betaMessage`**: the entry's
  message with its content narrowed and `stop_reason` defaulted to null,
  which `renderAssistant` also reads. This is the "one shared narrowing"
  of IMPLEMENTATION IDEAS: `entryElements` reads it from the variant
  rather than re-narrowing, so the assistant case is total. Step 5 deletes
  it with EntryContent. Alternative: a separate `entryBetaMessage(entry)`
  helper would return `BetaMessage | undefined` and need a branch that
  can't happen.
- **The id-less default `ToolResultElement`** has `toolUseId: ""`,
  content `""`, and `isError: false`; the failed id-less case is the
  glyph's (`entryMarks` reads the raw entry).

## Tensions

- **The empty-element row is blank, not `(no content)`** (spec Edge
  cases said "an empty element renders no lines; the row reads `(no
  content)`"). A one-line rendering is `lines: [string]`, so an empty
  `AssistantTextElement` renders one empty line, and `rowMessage`'s
  `(no content)` fallback (for no lines) never fires: an assistant entry
  of `[]` content (no stop) shows its uuid alone in the tree and an empty
  summary in `format entries`. Restoring `(no content)` from the line's
  emptiness would decide from a rendered line's shape (src/view/AGENTS.md
  forbids it); the other fix is in the view (an empty text's one-line
  rendering reads `(no content)`), which changes the TUI and `format
  messages` too. Tests pin the blank for now; Anton to decide. The
  review sharpened this: an empty text renders `[""]` at one-line but
  `[]` at collapsed and expanded (text-view.ts, user-turn-part-view.ts),
  so the same entry reads blank at one-line and `(no content)` where its
  kind sits higher, and the tree's fallback decides from a rendering's
  shape. Options: the empty text's one-line reads `(no content)` (the
  CLI's own wording, to-api-messages.ts) and the fallback goes, or blank
  at every level and the fallback goes. Either way the Edge cases bullet
  needs rewording.
  **Resolved (Anton, 2026-11-15): blank.** The tree's fallback is the
  prefix alone, so the row is the uuid alone at every level (tree.test.ts
  pins one-line and collapsed); Edge cases reworded.
- **Thinking rows read `(Thought) …`**, not the bare thought: the
  thinking element view's one-line look (the old path rendered thinking
  through `thinkingView`, the text view). It follows from rendering
  through element views (Anton, 2026-11-12: the element view's wording
  wins) but was not listed under Behaviour changes. A redacted or empty
  thought reads `Thought (text redacted)`.
  **Accepted (Anton).**
- **`betaMessage`'s usage defaults to `{}`** when an entry carries none:
  the thinking view reads `usage.output_tokens_details?.thinking_tokens`
  and crashed on test fixtures without usage. Real entries carry usage;
  the cast says BetaUsage for a record that may lack its counts. Readers
  today treat the counts as optional. "Real entries carry usage" has no
  keeper (AGENTS.md: every SDK assumption is pinned), and the same cast
  asserts `id`, `model` and `role`, which `apiMessageFactsOf` reads.
  Options: pin usage's presence with a capture and name it at the
  default, or have the thinking view read the counts defensively and
  drop the default.
  **Resolved (Anton): no pin.** Billing needs usage on real messages, so
  it won't go away in a later SDK, and token sizes
  (docs/follow-ups/entry-sizes-in-tokens.md) will build on it. The
  default stays, for fixtures.
- **`formatEntryLine` has three stream loops** (commands/format.ts,
  commands/entry-sink.ts, entries.test.ts), each now calling both
  `trackToolCalls` and `trackTimestamps` after the line. A small
  `EntryLineFormatter` holding both maps would keep them from drifting;
  not in the approved design.
  **Done (Anton: do it).** `EntryFormatter` (format/entries.ts), parallel
  to `MessageFormatter`: `new EntryFormatter(options)`, and
  `push(entry)` returns the line with its newline. It owns both maps, so
  `formatEntryLine` is private. The sketch shows it.
- **`EntryRendering` read by `format entries` flattens** the renderings'
  lines and takes the first (as the tree does), where the sketch read
  `elementRenderings[0]?.lines[0]`: the first element's rendering can be
  empty while a later one has text (as the old flattened lines allowed).
  **Accepted (Anton).**
- **`recordTimestampMs`'s parameter gained an index signature**
  (`{ readonly timestamp?: unknown; readonly [field: string]: unknown }`).
  The sketch's `{ readonly timestamp?: unknown }` is a weak type (all
  properties optional), and TypeScript rejects `SessionEntry`, which
  declares no `timestamp`, as having no property in common with it. The
  index signature admits both `SessionEntry` and `MessageRecord`, and
  with them any object. The honest alternative changes the signature:
  `recordTimestampMs(timestamp: unknown)`, called as
  `recordTimestampMs(entry.timestamp)`.
  **Done (agreed with Anton):** `timestampMs(timestamp: unknown)`, called
  as `timestampMs(entry.timestamp)`. Locals that held its result are
  renamed to `entryTimestampMs` and `recordTimestampMs`. The sketch
  follows.
- **A thinking-plus-server-tool message now gets `✻`**: `entryMarks`
  reads "all thinking" from the elements, and `assistantElements` drops
  `server_tool_use` blocks, so an entry of thinking and a server tool
  call, which got `·`, gets `✻`. That follows the spec's wording, but it
  is not listed under Behaviour changes.
  **Accepted (Anton).**
- **The coalesced throw could be a type**
  (entry-row/entry-row-view.ts): an `ElementView.render` overload `(…,
  level: LinesLevel, …) => LinesRendering` (and `placedUserTurnPart`'s)
  would make the invariant the type's, and the throw would go. That
  changes element-view types outside the approved design.
  **Not done (Anton agreed, 2026-11-15).** Step 5 doesn't make it irrelevant:
  it deletes EntryContent and render-types.ts, while entry rows stay as
  the tree's and `format entries`' path. But an overload wouldn't move
  the invariant into the type. `render`'s body returns `ElementRendering`,
  so a `LinesLevel` overload is an unchecked claim, like a cast. A view
  that returned coalesced when asked for lines would then hand the sink
  a wrong rendering silently, where the throw fails loudly. A checked
  version needs every view to prove it returns lines when asked for
  lines: either level-generic views (each needs casts), or a
  `renderLines` split through every view. Both cost more than the throw
  they replace. Recommendation: keep the throw, and revisit in step 5 if
  the TUI also needs `LinesRendering` from element views.
- **The compaction boundary is parsed twice** (entry-content.ts):
  `trigger` through `compactionMetadata`, and `preTokens`/`postTokens`
  from a second raw read. One parser would add `postTokens` to
  `CompactionMetadata`, which is also `MessageControl`'s compaction
  shape (`format messages` passes `postTokens: undefined` today).
  **Done (Anton: do it).** Why they differed: `compactBanner` was
  unknown-typed on purpose ("so replayed entries' compactMetadata needs
  no narrowing at the call site"). The narrowing sat in the renderers,
  and EntryContent and `CompactBoundaryElement` inherited the unknowns.
  Now `compactionMetadata` is the one parser and narrows
  `postTokens` too (its doc names FINDINGS.md). EntryContent's boundary
  is `{kind} & CompactionMetadata`, `CompactBoundaryElement extends
  CompactionMetadata`, and `compactBanner` and the boundary view take
  `number | undefined`. Behaviour change: `format messages` shows
  `a → b tokens` for a native boundary that carries `postTokens`, and
  its JSON control records include the field (messages.test.ts pins
  both the valid and the malformed case).
