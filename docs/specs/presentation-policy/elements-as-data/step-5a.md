# Step 5a: the TUI's assistant messages and tools on elements

Phase spec of [step-5.md](step-5.md), the overview of step 5 of
[elements-as-data.md](../elements-as-data.md). The type design is the
approved usage sketch [step-5a.sketch.ts](step-5a.sketch.ts): its code
and its friction list (F1–F10) are the source of truth for every type
and signature; this spec adds the rules, the order of work and the
tests. The revision sketch
[step-5a.spacing.sketch.ts](step-5a.spacing.sketch.ts) supersedes it
where they differ: element views, `elementLevel`, spacing, thinking
time, the nested subagent transcript and live tool facts. Its
friction list is cited as S-F1–S-F5.

Status: written 2026-11-15 after Anton approved the sketch; Tasks 1–7
implemented (cd647e1). Revised 2026-11-21 after Anton's partial review
found spacing asked of renderings (`spaced(width)`); the revision
sketch was approved the same day; Tasks 8–11 implemented it. The
Transcript design pass (step-5a.transcript.sketch.ts) was approved
2026-11-24; D1–D4 implemented it, and Anton reviewed them the same day
(through 9667882). 5a is done.

# SPEC

## Problem

The TUI renders assistant messages from `RenderAssistant`
(render-types.ts), which drops redacted thinking, maps stop reasons onto
pi's `StopReason` and carries no token counts.
`AssistantMessageComponent` joins thinking blocks, names coalesced
thinking in seconds and adds its own stop notices.
`ToolExecutionComponent` holds its call, result and hook outputs apart
and takes its level from `transcriptLevel`, so `elementLevel`'s raises
never reach it. Each component draws its own leading blank line, so
one-line tools cannot sit one per line. Step-5.md's Problem has the
whole list.

## Goal

Every assistant frame, streaming or final, is a `BetaMessage` that
`assistantElements` builds into elements. `AssistantMessageComponent`
holds a message's elements, `ToolExecutionComponent` a `ToolElement`,
and both level each element with `elementLevel` and the transcript's
one `levelOf`. `elementLevel` decides the level an element shows at
before anything renders, and views render exactly that level. A block
shown at collapsed or above carries its own blank lines; placers only
join blocks.

## Success criteria

1. Deleted: render-types.ts, `renderAssistant`, `toStopReason`,
   `renderBlockOf`, EntryContent's assistant `message`, thinking.ts
   (`hasThinking`), `hiddenThinkingLabel`, `AssistantExpansionLevels`
   and `assistantExpansionLevels`, `setThinkingSeconds`, the tool
   component's `setExpansionLevel`, `AssistantItem.rendered`,
   `AssistantFrame.apiMessageId` and `.rendered`, `thinkingView`,
   thinking-phrase.ts (`thinkingPhrase`, `displayThinkingSeconds`),
   `TextViewContext`, and time-tracker.ts's `timestampMs`.
2. The stream fold lives in src/view/element/streaming-message.ts over a
   partial `BetaMessage`; sdk-render.ts is renamed user-turn-parts.ts and
   keeps only the user-content parsing (F6).
3. The assistant and tool components level every element with
   `elementLevel(element, levelOf)`; a toggle hands them a new `levelOf`
   (`Transcript.levelOf`), and their caches key on its identity (F4).
4. The OSC 133 sequences and the zone wrapping exist once
   (src/tui/components/prompt-zone.ts, `withPromptZone`), used by the
   assistant and user-message components (F10).
5. Spacing as in "Spacing": no level or spacing flag crosses a
   component boundary. Deleted: `SpacedComponent`, `SpacedLines`,
   `spacedLines`, `stackSpaced`, `isSpacedLevel` and every `spaced`
   method.
6. `NO_RESPONSE_REQUESTED` names a tests/sdk/ assertion that pins it
   (F7).
7. The TUI's output changes only as in "Behaviour changes", each pinned
   by a transcript test; the parity recapture (scripts/tui-parity/)
   shows no other difference.
8. `npm run ready` passes after each task.
9. Views render exactly the level they are given: every view family
   has a width-free `clause` and a `render` over `LinesLevel`
   (revision sketch §1); no view has a decline branch. Deleted:
   `ElementRendering`, `LinesRendering`, `singleLineRendering`, and the
   coalesced variant of `ToolLayoutRendering`.
10. `shownElement` returns the level the element's view renders at,
    with the clause at coalesced (revision sketch §2). `ShownElement` and `shownElements` live in
    element-view/; entry-row.ts has no `ShownElement` of its own.
11. `ThinkingElement.thinkingTime: ThinkingTime` replaces
    `thinkingSeconds` (revision sketch §5).
12. The transcript owns nested subagent items as a part; deleted:
    `addSubagentChild`, `addSubagentChildBefore` (revision sketch §6).

## Behaviour changes

The sketch's B1–B7, in brief:

- **B1, stop mark.** The after-content notices go; every element of a
  message that stopped abnormally begins its header with the stop mark
  (`[max_tokens]`, `[refusal]`), the tool's call line included.
- **B2, thinking per block.** Each thinking block renders on its own.
- **B3, thinking amounts.** Above one-line, thinking keeps the header
  `Thought for N tokens (5s)`; coalesced thinking is a run clause in
  tokens, summed once per API message per run.
- **B4, redacted thinking** shows under `thinking-redacted` (coalesced
  by default): a clause in its run; above coalesced, `Thought for N
  tokens (5s) (text redacted)`.
- **B5, tool levels** come from `elementLevel`: allow feedback and an
  abnormal stop raise a tool to at least collapsed.
- **B6, live thinking.** A stream gives its clauses like any item, so
  coalesced live thinking joins its run's line as `Thinking` (a pending
  clause) until the entry brings `thought for N tokens`; above
  coalesced its header reads `Thinking…`, without a count. `Thinking…
  (ctrl+t to show)` goes. A streamed block before its first delta is
  not redacted.
- **B7, spacing.** See Spacing.
- **B8, expand hints never add a line.** The hint sits at the end of
  the last line; with hook outputs, at the end of the result's last
  line, above them. Beside a clipped summary (one-line renderings, tool
  and attachment lines) the line's end is cut to make room, as today;
  beside conversation text, which is never cut, the hint is cut, ending
  in `…`, and dropped when not even that fits (S-F3). A subagent's
  `(ctrl+o to expand)` is the call's own expand hint
  (`sinkShowsMoreBelow`), so it no longer adds a line under a collapsed
  or one-line call, nor draws alone under a coalesced one.
- **B9, blank text.** Whitespace-only text (assistant text, a user-turn
  part's text, the compact summary) is dropped from the TUI's and the
  formatters' elements (`withoutBlankText`), so it never splits a
  coalesced run nor prints an empty line; the tree still shows blank
  entries (Anton, 2026-11-21); whitespace-only thinking
  is redacted thinking (B4).
- **B10, nested runs.** A subagent's transcript under an expanded call
  forms coalesced runs and spaces its blocks as the top level does.
- **B11, live stop marks.** A live tool shows B1's mark and B5's
  abnormal-stop raise once its message's entry arrives, as history
  does.

## Spacing

A blank line separates a block shown at collapsed or above from its
neighbours; one-line and coalesced neighbours sit on consecutive lines,
so one-line tools read one call (or call and result) per line.

- Whoever renders an element at collapsed or expanded wraps its lines
  in `spacedBlock` (one blank line above, one below). Placers only
  `joinBlocks`: where two blocks meet, two blank lines become one. A
  block's own lines are never merged, so content with consecutive
  blank lines (expanded output, markdown) keeps them.
- Blocks are the elements of one `AssistantMessageComponent`, each tool
  and attachment, each coalesced run's line (never spaced), and the
  items of the transcript's parts as `coalescedRunsComponent` places
  them, across all parts (resolved, boundary, pending) and inside a
  subagent's nested part.
- The user turn, the banners (the compaction boundary, the interrupt
  marker, `addBanner`'s notices) and the compact summary are spaced
  blocks, as today's look, until 5b puts them on element levels. The
  pending boundary is never spaced: a debugging aid, so no rule of its
  own (Anton).
- The OSC 133 zone wraps a message's content before `spacedBlock`
  pads it: zone marks on a blank line would make it non-blank, and the
  junction merge would miss it.
- The transcript keeps its first and last blocks' outer blank lines.

## Thinking time

- A stream's thinking elements are `still-thinking`: no seconds, no
  count. Every other thinking element is `thought`, with its seconds
  when known, as below. A duration for still-thinking (how long so far)
  is new functionality, out of scope (Anton).
- A pending item's thinking elements get `TimeTracker`'s figure (the
  previous top-level record's delta; arrival time for a frame without a
  timestamp); a nested frame's get none (F8).
- A resolved item's get `entryThinkingSeconds(entry, (uuid) =>
  timestampMsByUuid.get(uuid))`, as the tree and `format entries` show:
  `replaceItem` and `appendEntry` build with it (F9). The transcript
  records every entry it is handed (`trackTimestamps`), before the
  `transcriptShows` filter.
- Only entries carry `parentUuid`, so only a resolved item can use the
  parent rule; it needs the parent's timestamp recorded by the time the
  entry arrives. Session entries arrive in file order, and an entry's
  parent is written before it, so this holds on the live merge and the
  history rebuild alike. When the parent is missing anyway (outside the
  loaded history), `entryThinkingSeconds` gives undefined and the header
  shows no seconds: total, no fallback (Anton, 2026-11-16).

## Data flow

1. A `message_start` opens a `StreamingMessage` from its message;
   deltas fold into `partial`; each fold rebuilds the stream's elements
   (`assistantElements(partial, { cwd, thinkingTime: { kind:
   "still-thinking" } })`) into its component.
2. A finalized frame (query or entry) builds its elements once, through
   `suppressNoResponse`; its thinking time as above. The assistant
   component takes the whole list; each `ToolElement` in it becomes a
   `ToolExecutionComponent`, top level or in its subagent's nested
   part.
3. A result or hook output replaces the tool component's element
   (`updateResult`, `addHookOutput`); the entry's facts replace the
   frame's (`updateApiMessageFacts`, from `replaceItem`).
4. Each component takes its elements' levels once per elements and
   `levelOf` (`shownElements`), with no width. At render, the part
   container asks each item for its clauses (`itemClauses`: defined only
   when all it shows is coalesced), draws runs from them, renders every
   other item's lines through `elementView.lines`, and joins the blocks.

## Cost

Each streaming delta rebuilds the stream's elements: one pass over the
partial's blocks, small beside the markdown re-render each delta already
causes. Recording every entry's timestamp costs one map entry per entry
for the conversation's lifetime, like `itemsByUuid`. Every render
regroups each part's runs and renders each run line afresh: linear in
the transcript per frame, with clauses memoised per item. The view
split (Task 8) touches every view and most of the diff; review effort
belongs on the deleted decline branches matching `elementLevel`'s
rules, and on the junction merge.

## Edge cases

- A message whose elements are all hidden draws nothing and is no
  block.
- A message mixing a coalesced element with lines drops the clause
  (S-F4): entries carry one block each and the CLI emits each block's
  frame before the next block starts, so only a lost or late frame
  reaches it.
- A streaming partial holding text and a call: the call's element
  withholds the OSC 133 zone, as today; the call itself renders only
  once its finalized frame arrives.
- An entry without `usage` builds with empty usage: no token phrase
  (D9).

## Non-goals

- Entries on elements, EntryContent's removal and the 5b items
  (step-5.md, Phases).
- The spacing rule in `format messages` and the tree (step-5.md: a
  follow-up).

# IMPLEMENTATION IDEAS

- The order below lands the refactors first, each as its own logical
  change: the prompt zone, the stream fold over `BetaMessage`, then the
  components.
- Transcript tests drive both sources (`append` and `appendEntry`), so
  each behaviour change is pinned once per source where they differ.
- The revision lands as four changes, in the WORK LOG's order: the view
  split first (behaviour-neutral but for B8 and B9), then spacing, then
  thinking time, then the nested part and live facts.
- Task 8's deletions are checked branch by branch: each decline branch
  removed from a view names the rule that now decides it: `shownElement`'s
  (no clause → one-line; failed call → collapsed) or `elementLevel`'s
  (allow feedback and abnormal stop → collapsed).

## Signature check (until the type-surface tool exists)

docs/follow-ups/type-surface-tool.md describes the tool that will do
this. Until it exists, before marking a task done: list every exported
or class-member declaration the task's diff adds or changes (`git diff`
on `export`, `interface`, `type`, `class` and method lines), and compare
each against the two sketches. A signature neither sketch has stops the
task: report it to Anton and wait. Recording it as an
Implementation-Time Decision is not enough. Search the repo for each new
name before using it.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Task 1: prompt-zone.ts; both components on `withPromptZone`.
- [x] Task 2: streaming-message.ts over a partial `BetaMessage`;
      sdk-render.ts renamed user-turn-parts.ts.
- [x] Task 3: the tests/sdk/ assertion for `NO_RESPONSE_REQUESTED`
      (synthetic-assistant.test.ts: the resume turn closer carries it).
      `suppressNoResponse` on elements moves to Task 5 (its callers hold
      a `RenderAssistant` until then).
- [x] Task 4: `ToolExecutionComponent` on `ToolElement` and `levelOf`;
      `Transcript.levelOf`, rebuilt by each toggle setter. B5's allow
      feedback raise is pinned by the existing transcript test of a Read
      absorbing allow feedback (now through `elementLevel`); the
      abnormal-stop raise needs `apiMessageFacts`, which tool elements get
      from `assistantElements` in Task 5 (transcript.ts builds them with
      none until then).
- [x] Task 5: `AssistantMessageComponent` on elements; frames on
      `BetaMessage`; `suppressNoResponse` on elements; thinking seconds;
      render-types.ts and the thinking text-view pieces deleted;
      `markdownTextView` leaves the element-view barrel. The failing
      tests were B1 (the mark leads the header), B3 (clauses in tokens)
      and two unlisted changes (Tensions), plus two pinning replaced
      mechanisms: the per-width grouping cache (now "items regroup at
      each render's width") and the late-arrival baseline, now the
      parent-rule test (`TimeTracker`'s monotonicity keeps its unit test
      in time-tracker.test.ts). New tests: parent-rule seconds on
      `appendEntry` and on `replaceItem`, a missing parent (no seconds),
      and the stop mark beginning a tool's call line.
- [x] Task 6: spacing. src/tui/components/spacing.ts holds
      `SpacedComponent`, `isSpacedLevel` and `stackSpaced`; every
      transcript component reports `spaced` and draws no leading blank
      line (tools, attachments, the assistant message, user messages and
      commands, banners, the compact summary, the run line, the pending
      boundary). Tests: spacing.test.ts, coalesced-runs.test.ts (runs end
      at a part's edge; gaps across parts), and the transcript test
      "one-line tools sit on consecutive lines; a collapsed neighbour
      brings a gap".
- [x] Task 7: parity recapture. The corpus sessions (scripts/tui-parity/
      out/sessions/) were rendered with render-session.ts from HEAD (a
      `git archive` copy) and from the working tree, then diffed with
      control sequences stripped. Every difference is B4 (the corpus's
      thinking blocks are empty, so `thinkingRedacted`: a clause in its
      run, or a run line of its own) or B7 (the blank lines around those,
      and no blank line above the first item). The OSC 133 marks move
      from the dropped leading blank line onto the first content line.
      Two bugs found and fixed, each with a test: `withPromptZone` put a
      one-line zone's end marks before its start mark (prompt-zone.test.ts),
      and the thinking clause read "Thought" mid-run ("Read 1 file,
      Thought…"; the transcript test "thinking after a tool in a run reads
      in lower case").
- [x] Critical review (spec skill's review.md): one sub-agent, unanchored.
      Fixed:
      - every toggle setter hands the new `levelOf` to assistants and
      tools (`applyLevelOf`; `setToolsExpanded` and
      `setCompactSummaryExpanded` had left assistants on an old one);
      - `resolvedThinkingSeconds` and `frameElements`, parallel to
      `pendingThinkingSeconds` and `streamElements`;
      - `StreamingComponent.state` renamed `streamingMessage`;
      `apiMessageId` dropped for `streamingMessage.partial.id`;
      - the run line is the pure `coalescedRunLines(run, hint, width)`;
      its render cache was dead once runs regroup per render;
      - `AssistantMessageComponent` caches its lines
      (`CachedLinesComponent`); `shownElements` and `paddedLines`;
      - OSC 133 constants named for their marks; stale comments; tests
      for B4, B6 and `withoutBlock`.
      Answered:
      - `ToolExecutionComponent.spaced` reports the call's rendering, and
      children drawn under a pending `hiddenWhilePending` call would
      not count. Only AskUserQuestion is `hiddenWhilePending`, and it
      nests nothing.
      - `CompactSummaryComponent.spaced` follows its level, though it
      draws the collapsed banner at one-line and coalesced too: "from
      its level", as Spacing says.
      - Cost: every render regroups each part's runs (`runSegments`
      over the items, clauses memoised per item) and renders each run
      line afresh. That is linear in the transcript, per frame.
- [x] Revision (2026-11-21): Anton's partial review of cd647e1 (beef312)
      found `spaced(width)` derived spacing from renderings, at a width
      no level depends on, and a private `ShownElement` colliding with
      entry-row's. Both were types the approved sketch lacked, added
      during Task 6 and recorded afterwards instead of asked. Derisked
      into step-5a.spacing.sketch.ts (approved); Spacing, B6, B8–B11,
      the data flow and the criteria above follow it. Tasks 8–11
      implement it, each under the signature check (IMPLEMENTATION
      IDEAS).
- [x] Task 8: the view split (revision sketch §1–2). `clause` and
      `render` (lines) on `ElementView` and every family; decline branches
      deleted; `elementLevel` decides them; `withoutBlankText` in the TUI,
      format messages and format events (not the tree);
      `ShownElement` (a sum type carrying the clause at coalesced),
      `shownElement` and `shownElements` in element-view, where the
      coalesced declines live (Anton, 2026-11-21: sketch §2); the hint is
      cut beside conversation text (B8's first half). Sinks follow:
      format messages and events, entry-row-view, the TUI components.
      Tests: an `elementLevel` test per rule; B8's cut hint;
      `withoutBlankText` (B9), and a tree test showing a blank entry.
      Progress (2026-11-21): implemented; `npm run ready` passes (1173
      tests). New tests: shown-element.test.ts (one per `shownElement`
      rule), B8's cut hint beside text (text-view.test, expand-hint.test),
      `withoutBlankText` (element-builders.test), a blank entry's tree row
      (entry-row.test). src/view/AGENTS.md updated for clause/lines.
      Signature check done; awaiting Anton on the list below.
      Derived signatures beyond sketch §2's list, to report to Anton
      before marking done:
      - `hookOutputElementClause`/`hookOutputElementLines` and
      `toolElementClause`/`toolElementLines`/`toolResultElementLines`
      (the approved `hookOutputLines` and `toolClause` collided with
      existing names);
      - `showAtLevel(element, level: ShownLevel): ShownElement`, for
      sinks holding a level (AttachmentComponent, format's pending
      call slots), instead of a dead `?? …` branch;
      - `messagesLevel` → `messagesShownElement(element, options):
        ShownElement | undefined`;
      - `elementOutput(shownElement, width)`;
      `EntryRendering.elementRenderings` → `elementLines`;
      - `withStopMark(lines, level, stopMark, firstLineIsSummary, width)`;
      `placedUserTurnPart` over `LinesLevel` returning lines;
      - `withoutBlankText<SinkElement extends Element>` (generic so the
      TUI keeps `AssistantElement[]`);
      - user-message and user-command map coalesced → one-line inline
      (no clause for user turns; 5b puts them on elements);
      - sketch §1 says redacted thinking gives no clause; B4 says it
      coalesces as a clause. Kept B4 (thinkingClause for all thinking).
      - `PresentationContext.sinkShowsMoreBelow?: true` (§6) added now,
      unread until Task 11; `PartRendering` deleted (`CallLines` carries
      its information);
      - tension: AGENTS.md's "a `…View` has a method named `render`"
      against the approved `ElementView { clause; lines }`.
      - attachment and tool views' uniform `clause` bodies are
      placeholders: each view's coalesced presentation is designed after
      this spec, so `clause` stays per view (Anton, 2026-11-21).
      Applied `withoutBlankText`: transcript.ts streamElements and
      frameElements; format messages (user and assistant elements) and
      sdk-message (format events). Compact summaries: only `entryElements` builds
      them, and only entry rows (tree, format entries) read those, which
      keep blank entries; the TUI and format messages put them on
      elements only in 5b.
- [x] Task 9: spacing (§3–4). `spacedBlock`, `joinBlocks`;
      spacing.ts's old types and every `spaced` deleted; the OSC 133
      zone inside the padding; `itemClauses` and `coalescedClauses`
      without width; `PlainItem.component: Component`. Tests: the
      junction merge keeping a block's own blank lines; the zone order;
      the existing B7 transcript tests unchanged.
      Done 2026-11-21, `npm run ready` passes (1177 tests). Derived,
      for the combined review:
      - `bannerLineComponent(banner): Component` (banner.ts): the
      banner's line unspaced, so the compact summary spaces it by
      level (one-line unspaced, as before); `bannerComponent` is it
      in a `spacedBlock`;
      - AssistantMessageComponent's private `paddedLines(element, level,
        lines)` became `elementLines(element, level, width)` (it also
      renders: its one caller rendered then padded); AttachmentComponent
      gained a private `elementLines(level, width)`;
      - the tool's spaced block is built in `computeLines`, so it is
      cached (the caching test caught a per-frame array); a subagent
      hint under a collapsed call goes inside the block's closing blank
      line until Task 11 makes it the call's own hint;
      - the transcript's outer blank lines: the chrome test now has a
      leading blank line (as before 5a) and a trailing one (new).
- [x] Task 10: thinking time (§5). `ThinkingTime` through
      `assistantElements`, `streamElements` and the thinking view.
      Tests: B6 (`Thinking` in a run, `Thinking…` header, then the
      entry's count); an empty streamed block is not redacted.
      Derived (2026-11-21): `ThinkingTime` lives in element.ts (exported
      through the barrel); streams pass still-thinking, frames, entries
      and `format` pass thought with seconds (`entryElements` keeps its
      `thinkingSeconds` parameter and wraps it); a private
      `stillThinkingLines` in thinking-element-view.ts (`Thinking…`
      header, `(Thinking…) text` at one-line, no expand hint).
- [x] Task 11: the nested part and live facts (§6). Nested items
      owned by the transcript, `setSubagentTranscript`,
      `sinkShowsMoreBelow`; `updateApiMessageFacts` from `replaceItem`.
      Tests: B10 (nested coalesced thinking forms a run), B8's subagent
      hint on the call line at one-line and collapsed and absent at
      coalesced, B11 (the live path's `[max_tokens] Bash(ls)`, added to
      the resolve test).
      Derived (2026-11-21):
      - one private `insertItem(item, parentToolUseId, part, before)`
      places tool and assistant items, top-level or nested, and gives
      the tool its subagent transcript on the first nested item;
      `attachAssistant` always returns its item, so
      `StreamingComponent.item` is an `AssistantItem` for nested streams
      too, and `discardStream` removes a nested stream's item from its
      tool's items (a nested stream's component used to stay among the
      children, drawing nothing);
      - the run hint is a private `hint()` reading the current toggles,
      shared by the top-level and nested runs (was a closure in
      `rebuild`);
      - `sinkShowsMoreBelow` hints the call's lines only
      (`toolElementLines`), not a result element apart from its call;
      - `replaceItem` skips a tool element without `apiMessageFacts`
      (`ToolElement.apiMessageFacts` is optional; an entry's elements
      always carry it).
- [x] Parity recapture as in Task 7; every difference is B1–B11.
      Done (2026-11-21): the corpus rendered at width 100 from dc38306
      (before 5a) and from the working tree, diffed with control
      sequences stripped. Every difference is:
      - B4: the corpus's empty thinking blocks read `Thought for N
      tokens`, a clause in their run or a run line of their own;
      - B7: the blank line after such a run line, and the transcript's
      trailing blank line.
      The leading blank line is as before 5a. The corpus replays
      history, whose sidechain entries the transcript skips, so B8's
      subagent hint and B10 show only in the transcript tests.
- [x] Critical review (review.md) of all of 5a (`git diff dc38306`),
      one sub-agent reviewer kept for later rounds; then Anton's
      combined review of 5a.
      Round 1 (2026-11-21), fixed:
      - B9's thinking half was missing: whitespace-only thinking is now
      redacted (`elementKind`, `thinkingLines`; `text.trim() === ""` at
      both sites, since a shared predicate would be a new signature); the
      transcript test that pinned the run split now pins the clause;
      - `discardStream` removed a nested stream's item by its key, so a
      stream that went top-level (its tool unknown at its start) deleted
      the tool's last nested item; it now removes the item from where it
      is (regression test);
      - `CompactSummaryComponent` spaced its banner at coalesced; it gives
      no clause, so coalesced shows unspaced, as one-line (exhaustive
      switch);
      - exhaustive switches over `LinesLevel` in
      `ToolExecutionComponent.computeLines` and `stillThinkingLines`;
      - a still-thinking block without text drew `Thinking…` over a blank
      line (two blank lines below it on screen) and `(Thinking…)` at
      one-line; it now draws the header alone (found by the new unit
      test);
      - the still-thinking clause's amount is undefined, not 0;
      - `AssistantMessageComponent` drops empty blocks before placing the
      OSC 133 zone (a spaced block with no lines would have cut a content
      line out of the zone);
      - `ToolExecutionComponent.render` draws the subagent transcript at
      the shown level expanded, not the policy level;
      - dead `item !== undefined` guard in `appendAssistant`; stale
      comments (render-width grouping, `renderTool`,
      `StreamingComponent.apiMessageId`, `CoalescedClause`'s amount and
      `pending`, `ThinkingElement.text`); `suppressNoResponse`'s doc now
      claims only the pinned case (the turn closer);
      - unit tests: still-thinking clause and lines, whitespace-only
      thinking, `sinkShowsMoreBelow`.
      Round 1, answered (stands):
      - `isFailedCall` beside the tool views' clause: it decides the
      level a failed call shows at, which stays a level rule while the
      views' clause bodies are placeholders;
      - `coalescedClauses`' two lookups give different outcomes (`[]`
      hidden, undefined standing alone); one union for them would be a
      new type;
      - `ToolElement.apiMessageFacts` stays optional (narrowing it for
      entry elements is a type decision outside the sketch);
      - pending and thought clauses merge apart ("thought …, thinking"):
      `CoalescedClause`'s merge rule;
      - `stillThinkingLines(text)` takes only what it reads;
      - `AttachmentComponent` taking `levelOf` like tools and assistants
      (removing `attachmentLevel` and `applyAttachmentLevels`): an
      opportunity beyond 5a, proposed to Anton separately;
      - the B9 user-turn half holds without `withoutBlankText` in the
      TUI: `userTurnParts` already drops blank prompt text;
      - pre-5a, unchanged: `appendAssistant` rebuilds twice;
      `withStopMarkLine` beside `withStopMark`.
      To Anton: Tensions "transcript.ts is over the size ceiling",
      "joinBlocks reads blank lines" and "the hint precedes hook
      outputs".
      Round 2 (2026-11-21): every round-1 fix confirmed. Fixed:
      - `showAtLevel` checks `isFailedCall` before asking for a
      clause, so "a failed call shows collapsed" is its rule alone, not
      the views' error branches (the reviewer's pushback on round 1's
      answer);
      - docs: `ThinkingElement.text` (redacted only for a thought block),
      `assistantElements`, `stillThinkingLines`' blank case; the
      toggles' TODO no longer cites a step; a stale test comment
      (seconds no longer shown); test import order; `every` renamed
      `constantLevelOf` (it parallels element-level.test's `constant`,
      which also records the kinds asked).
      Round 2, stands: the zone sequences' names differ across
      prompt-zone.test (`START`) and assistant-message.test
      (`ZONE_START`), raw bytes kept test-local; a duplicate `at`
      helper beside `atSeconds` in transcript.test (pre-5a);
      tests/sdk/synthetic-assistant.test.ts:4's line length (a tests/sdk
      edit means rerunning the live suite); docs/follow-ups/
      type-surface-tool.md's Plan step 1 expects two `ShownElement`s,
      which the revision merged (Anton's doc).
      To Anton: Tensions "a blank context tag draws an empty prompt
      band" and "a message's thinking tokens repeat", and the sharpened
      three above.
      Round 3: the reviewer is satisfied; it corrected the context-tag
      Tension (trimming alone leaves a band; dropping changes only the
      tree). Next: Anton's combined review of 5a and the five open
      Tensions at the top of "## Tensions".
  - Anton's review (commit 5cd1199, 2026-11-24), self-contained items
    done:
    - `shownElementAt` renamed `showAtLevel` (Anton);
    - spec ids and spec stages removed from test names and comments;
    - `bannerComponent` is now the line, and standalone banners use
      the new `spacedComponent` (spacing.ts);
    - the OSC 133 constants are exported, and the tests import them
      as `ZONE_START`/`ZONE_END`;
    - element-rendering.ts split into coalesced-clause.ts and
      presentation-context.ts;
    - wire-text-lines.ts became default-attachment-view.ts (the
      default view, `wireTextLines`, `attachmentClause`);
    - `withoutBlankText` moved to element/without-blank-text.ts;
    - `withSlot` renamed `withBlock`;
    - the parser drops blank context tags;
    - docs on `addHookOutput` (cache identity) and
      `subagentTranscript` (why optional, not a variant);
    - follow-up jump-between-prompt-zones.md;
    - stage 5 toggle notes in presentation-policy.md;
    - the duplicate coalesced decline moved to step-5.md's 5b list.

    Next: the Transcript design pass (/codebase-design, the first
    Tension), which also designs the thinking count and
    `ShownElementRendering` (both decided under Tensions).
  - 2026-11-24: design pass approved (first Tension). Implementation
    order, one logical change each, `npm run ready` after each:
    - [x] D1 `ElementOutput` deleted: sinks switch on `shownElement.level`
          (the `ElementOutput` Tension).
    - [x] D2 Transcript split: TranscriptItems deepened, MessageStreams,
          TranscriptElements; appendAssistant takes elements. Departures
          from the sketch:
          - `TranscriptItems` keeps its `resolved`/`pending` getters for
          its own tests; `last()` went (unused).
          - `TranscriptElements.trackCwd(entry)` is separate from
          `trackEntry`, because timestamps are tracked before the
          `transcriptShows` filter and cwd after it.
          - `entryFrameElements(betaMessage, entry)` takes the message
          rather than a frame, because `replaceItem` has no frame.
          - `MessageStreams.fold` returns whether the runs must regroup
          (see D3).
          - `ToolExecutionComponent.toolCallId` was added, so
          `TranscriptItems` can index tools on insert.
    - [x] D3 rebuild walks on change: `coalescedRunsComponent` groups
          when built, and `TranscriptItems.component()` builds the
          top-level component and each subagent transcript anew. A
          stream event rebuilds when its item's clauses change (by
          value), not only when it switches between clauses and lines.
          The reason: a run's line holds the clauses captured at
          grouping, so a clause that changed in place would go stale.
          Tests:
          - transcript.test.ts "a batch walks the items once and a
          render walks none". It fails, with 40400 calls for 200
          entries, when batch does not defer.
          - coalesced-runs.test.ts "a render asks no item for its
          clauses".
    - [x] D4 thinking count through element data (library, format,
          tree, TUI); delete docs/follow-ups/cleanup.md.
          - Revised in review (see the thinking-count Tension):
          `ThinkingTime` = still-thinking | thought { seconds } |
          thought-continued; `markContinuedThinking` and
          `markContinuedThinkingShown`
          (element-view/continued-thinking.ts); `amountKey` removed.
          - The TUI marks blocks in `TranscriptItems.component()` via
          `AssistantMessageComponent.markContinuedThinking`; `format
            messages` folds per `parent_tool_use_id`
          (`MessageFormatter.withContinuedThinking`); `format entries`
          folds in stream order (`EntryFormatter`); the tree folds down
          the parent chain (`lastThoughtMessageIdThrough` in
          tree-lines.ts), a hidden row passing its incoming id on.
          - Tests: tree.test.ts "…once down each parent chain" (fails
          under a file-order fold) and "a hidden row passes the
          thinking amounts on…"; entry-row.test.ts, transcript.test.ts
          and messages.test.ts "…first … only"; element-view.test.ts
          "a continued thinking block shows its text without a summary
          line". No TUI test for a hidden first thinking block: every
          thinking element shares one level there, so one hidden means
          all hidden.
          - Fixtures: assistant messages without `id` break
          `ApiMessageFacts.id: string` (real entries always carry one)
          and matched each other as one message; they got ids.
          - Review round (d58c861): `TranscriptItems` helpers
          `topLevelPartItems`/`nestedPartItems`; `Transcript` fields
          `transcriptItems`/`transcriptElements`/`messageStreams` with
          comments; `trackCwd` folded into `trackEntry`; `entryRow`
          returns `EntryRow | undefined`.
          - Review round (0aa43ba): `ShownElementGroup`
          (continued-thinking.ts) is what `markContinuedThinkingShown`
          returns, the assistant component's memo, and `EntryRow`'s base
          (`EntryRow` narrows `shownElements` to non-empty).
          `assistantContent` converts only an entry whose `message.id`
          is a string, pinned by tests/sdk/api-message-facts.test.ts
          "every assistant entry carries a string message id…"; id-less
          fixtures now fail and got ids.

## Implementation-Time Decisions

- **Task 2 bridges the stream to `RenderAssistant`.** Until Task 5
  moves the assistant component onto elements, transcript.ts hands it
  `renderAssistant(partial.content, null)`; `renderAssistant` and its
  helpers sit in render-types.ts (with their tests,
  render-types.test.ts) so user-turn-parts.ts holds only the user-content
  parsing. Task 5 deletes both files. Alternative: land Tasks 2 and 5
  together, one large change.
- **The F7 trigger is the resume turn closer.** synthetic-assistant.test.ts
  already produces it (an interrupted turn, then a resumed prompt), so
  the assertion costs no new live calls; `NO_RESPONSE_REQUESTED` is
  exported through the transcript barrel for it.

- **Appending an assistant frame takes its thinking seconds.**
  `appendAssistant(frame, part, thinkingSeconds)`: the message path
  passes `pendingThinkingSeconds(frame)` (`TimeTracker`, none for a
  nested frame), `appendEntry` the parent rule. The sketch computed them
  inside `appendAssistant`, which cannot tell an entry's frame from a
  query's. Every entry is recorded (`trackTimestamps`) in `appendEntry`
  and `resolve`, before the `transcriptShows` filter.
- **Spacing's types.** spacing.ts (`SpacedComponent`, `SpacedLines`,
  `isSpacedLevel`, `spacedLines`, `stackSpaced`) types F3's rule. It
  reaches `PlainItem.component`, `bannerComponent`'s result,
  `addSubagentChild(Before)` and `coalescedRunsComponent`'s items, none
  typed in the sketch. **Withdrawn**: a type decision made during
  implementation; the revision replaces it (Task 9).
- **`coalescedRunsComponent` regroups at every render.** It cached the
  grouping per width, which went stale once a stream gives clauses (B6):
  its clauses change with each delta. It now runs `runSegments` per
  render; the items' memos keep the clause lookups cheap.

## Tensions

- **transcript.ts is over the size ceiling.** 5a grows it from 950 to
  about 1040 lines (the ceiling is about 1000). The cohesive part to
  move out is nested-item placement (`nestedItemsByToolUseId`,
  `insertItem`, the nested half of `discardStream`), but it needs a
  signature the sketches lack: a small class over the nested items
  (insert before, remove, the tool's subagent transcript on the first
  item) or free functions over the map. The split has a design
  reason too: `insertItem`, `discardStream` and `rebuild` each know
  where an item lives, and `discardStream` looks a stream's key up as a
  tool id, which works only because the two are equal. An owner with
  `insert(item, parentToolUseId, before)` and `remove(item)` would hold
  that knowledge alone. **Resolved** (Anton, 2026-11-24; design pass in
  step-5a.transcript-design.md, approved usage sketch
  step-5a.transcript.sketch.ts):
  - Transcript's one responsibility is to merge the query stream and the
    session file. It keeps that merge, dispatch, user-turn routing, and
    levels/toggles (until stage 5).
  - It delegates to classes that own their state, not free functions:
    where items live goes to `TranscriptItems` (deepened: `insert`,
    `remove`, `tool`, …); open streams go to `MessageStreams`; frame and
    stream elements go to `TranscriptElements`.
  - `appendAssistant` takes the frame's elements, so its caller chooses
    the pending rule or the entry rule.
  - rebuild and batch stay. Run grouping and thinking-count placement
    walk every item, so they run in rebuild, on change, and are cached;
    a frame renders only what is cached. A stream event calls rebuild
    only when its item switches between giving clauses and giving lines.
    A test counts item walks, so that a batch of N appends stays linear
    and a render walks nothing. This supersedes the
    Implementation-Time Decision "regroups at every render".
  - The cleanup of `assistantComponents` and the toggle pushing is
    deferred to stage 5 (listed in presentation-policy.md).
  - After D2, transcript.ts is 879 lines, under the ceiling.
- **`joinBlocks` reads blank lines.** src/view/AGENTS.md says a sink
  decides from data, never from a rendered line's shape. `joinBlocks`
  (approved in the spacing sketch) merges where one block ends and the
  next begins with `""`, so the nested transcript's indentation keeps
  blank lines blank, and the OSC 133 zone counts one blank line per
  spaced edge. The data alternative: blocks as `{ lines; isSpaced }`
  (a named `Block` type), with `joinBlocks` adding the separators. Then
  the zone wraps content lines and nothing inspects a line. Today the
  zone also assumes one spacer line at each spaced edge: content that
  itself begins or ends with a blank line would open the zone on it,
  making it non-blank. Resolved (Anton): stays as is. The rule keeps
  sinks from parsing rendered text for information the data holds;
  merging blank lines is a fact of the rendered text itself, and the
  zone is placed from `isSpaced`, which is data.
- **The hint precedes hook outputs.** B8 puts the expand hint "at the
  end of the last line", but a tool with hook outputs carries it on its
  result's last line, above the hook lines (as before 5a). Moving it
  below would put the hint on a collapsed hook output's count line.
  The cheap resolution is B8's wording: "the end of the call's or
  result's last line" (only collapsed has hook lines). Resolved
  (Anton): the hint stays at the end of the result; B8 says so.
- **A blank context tag draws an empty prompt band.** B9 drops
  whitespace-only user-turn text, and the formatters do
  (`withoutBlankText`), but the TUI renders user-turn parts, not
  elements. The parser trims prompts but keeps a context tag's inner
  text, so `<ide_selection>  </ide_selection>` draws a band with an
  empty line. Fixes: the parser drops blank context tags (the
  formatters already drop them, so only the tree's rendering of such
  an entry changes), or the user-turn component filters blank parts
  with `isBlankWords` exported (one rule, two callers). Trimming alone
  does not help: a tag with `""` text still draws a band. Open.
  Resolved (Anton, 2026-11-24): the parser (`userTurnPartsFromText`,
  user-turn-parts.ts) drops a blank context tag. That also fixes the
  tree, whose row for `<ide_selection>  </ide_selection>fix it` showed
  the blank tag's empty line instead of `fix it`.

- **A message's thinking tokens repeat.** docs/follow-ups/cleanup.md
  notes a redacted thinking item followed by regular thinking claiming
  the same token count. That is B3 as specified: the count is the
  message's, every block of the message carries it, a run counts it
  once, and each header repeats it, so by default a run clause and a
  header both read `Thought for N tokens`. Options: the count on the
  message's first thinking item only; wording it as the message's; or
  headers without the count. Decided (Anton, 2026-11-24), to design in
  the Transcript design pass: the count, tokens and seconds, goes on the
  message's first shown thinking item only, so a hidden first block
  (e.g. `thinkingRedacted` hidden, `thinking` shown) passes the count to
  the next shown one. A stream sink knows a message's first thinking
  from the last thinking message id per stream (the session file never
  interleaves messages; live subagent frames are told apart by
  `parent_tool_use_id`), the memory elements-as-data.md's builder-memory
  discussion settled on; the tree decides from the entry's parent. Once
  it lands, `CoalescedClause.amountKey` may go (only the first block
  carries an amount), and docs/follow-ups/cleanup.md is deleted.
  Designed (Anton, 2026-11-24; the sketch's thinking-count section),
  then revised in review (Anton, 2026-11-24): the first design's
  `ThinkingTime = still-thinking | thought { count: ThinkingCount |
  undefined }` with `ThinkingCount { tokens, seconds }` needed a second
  source-side type (`ThinkingDuration`, still-thinking | thought
  { seconds }) and paired confusable names (count/time/duration). The
  tokens are already on every element (`apiMessageFacts.usage`), so one
  flat type serves source and sink:
  - `ThinkingTime` is `still-thinking | thought { seconds } |
    thought-continued`. Sources pass the first two
    (`StreamFacts.thinkingTime`); the thinking view reads tokens from
    `apiMessageFacts.usage` on a `thought` block only.
  - `markContinuedThinking(element, lastThoughtMessageId)` turns a
    `thought` block of the last shown thought block's message into
    `thought-continued`; `markContinuedThinkingShown` folds it over
    shown elements. Each sink folds it in order:
    - format, per stream key;
    - the tree, down the parent chain (`EntryRow.lastThoughtMessageId`;
      a hidden row, `entryRow` undefined, passes its incoming id on);
    - the TUI, in rebuild's walk
      (`AssistantMessageComponent.markContinuedThinking`).
  - A continued block has no summary line: its text alone at collapsed
    and expanded, `(Thought) text` at one-line, `(text redacted)` /
    `Thought (text redacted)` when redacted (Anton, 2026-11-24: no
    `Thought` header line).
  - `amountKey` goes.
- **`ElementOutput` is a shown element's rendering.** First decided
  (Anton, 2026-11-24) as a shared `ShownElementView.render(shownElement,
  ctx)` returning `ShownElementRendering` (clause | lines). Implemented
  that way, it was a pass-through over `elementView`: its clause branch
  returned the clause the `ShownElement` already holds, and its
  user-turn branch added only the `⤷` gutter, which is placement (each
  sink places it its own way). **Resolved** (Anton, 2026-11-24): no
  rendering type. `ShownElement` already is the clause-or-lines union:
  a sink switches on `shownElement.level`, a coalesced element's clause
  joins its run, and at a lines level `elementView.render` gives the
  lines and the sink places them. `ElementOutput` and `elementOutput`
  are deleted; `format`'s `formatLines(element, level, width)` renders
  plain and places command output behind `⤷` (`placedUserTurnPart`).
  Why `ElementView` has both `clause` and `render`: the clause is asked
  while deciding the level (`shownElement`), before any render and
  without a width; `render` runs after, at a lines level.
- **A live tool never shows B1's mark or B5's abnormal-stop raise.**
  Tool components are built from the query frame, whose
  `apiMessageFacts` carry `stop_reason: null`. `replaceItem` rebuilds
  the assistant component's elements from the entry but leaves the tool
  components as they are. Only `appendEntry` (history) shows `[max_tokens]
  Bash(ls)`, so the two sources disagree. F5 ("`updateResult` and
  `addHookOutput` fit") missed this. The fix needs a method the sketch
  lacks: `ToolExecutionComponent.updateCall(toolElement)` (keeping
  result and hook outputs) or `updateApiMessageFacts(facts)`, called by
  `replaceItem` for each `ToolElement`. **Resolved** by the revision:
  `updateApiMessageFacts` (B11, Task 11).
- **A subagent's coalesced thinking draws nothing.** The nested
  transcript under an expanded tool stacks its children (`stackSpaced`)
  and forms no runs, so a nested message at coalesced thinking draws
  nothing. Before, it drew `Thought for Ns (ctrl+t to show)`. (Nested
  coalesced tools already drew nothing.) The fix makes the nested
  transcript a part: `coalescedRunsComponent([children], …)`, which needs
  clauses from each child (nested `TranscriptItem`s, or a clauses method
  on `SpacedComponent`). **Resolved** by the revision: the transcript
  owns nested items as a part (B10, Task 11).
- **An empty streamed thinking block reads as redacted.** A streamed
  thinking block starts with `thinking: ""`, which `elementKind` reads
  as `thinkingRedacted`. With thinking shown, a stream reads `Thought
  (text redacted)` until its first delta. Empty text stands for
  redaction; a `redacted` field (from `redacted_thinking`) would
  separate them. **Resolved** by the revision: a stream's block is
  `still-thinking`, never redacted (B6, Task 10).

- **Neighbours span the parts.** The spec makes neighbours "the items
  of one transcript part", but the resolved part's last item and the
  pending part's first are neighbours on screen, and each used to lead
  with its own blank line. `coalescedRunsComponent` now takes the parts
  (`[resolved, boundary, pending]`, the pending boundary a plain item in
  a part of its own when shown): runs still end at a part's edge, as
  before, and gaps are placed across all of them. **Resolved** by the
  revision: Spacing joins blocks across all parts.
- **The nested subagent transcript and the user turn place gaps too.**
  Neither is in the spec's list of placers. A tool's expanded subagent
  children used to lead with their own blank lines; they now stack with
  `stackSpaced`, a gap below the call's own lines. `UserTurnComponent`
  stacks its parts the same way, every part spaced (user turns report
  true, as banners do, until 5b moves them onto element levels). Both
  keep today's look. **Resolved** by the revision: both are in
  Spacing's list of blocks.

- **Whitespace-only thinking shows its header above coalesced.** The
  thinking view renders a block's header whatever its text, so a
  thinking block of only whitespace now draws `Thought…` when thinking
  is shown, and in a coalesced run it renders lines and so splits the
  run. Before, such blocks drew nothing. Not in B1–B7; transcript tests
  "whitespace thinking above coalesced shows its header and splits the
  run" and "coalesced thinking beside visible text in one message draws
  nothing" pin the current behaviour. **Resolved** by the revision:
  whitespace-only thinking is redacted thinking (B9, Task 8); the
  first test changes with it.

- **A coalesced element beside lines draws nothing.** In a message that
  stands alone (some element renders lines), a coalesced element's
  clause has no run to join, so `AssistantMessageComponent` drops it.
  Entries carry one block each, and the CLI emits each block's frame
  before the next block starts (tests/sdk/stream-classification.test.ts),
  so a stream's partial never holds both. This is reachable only when a
  frame is lost or late. Kept (S-F4, Edge cases).

- **No shared place for a view-typed test fixture.** tool-execution.test.ts
  and cached-lines.test.ts both build a pending `ToolElement`; the shared
  place, src/test-support/, must not import src/view/ (dependency-cruiser
  `no-folder-cycles`: view tests import test-support), so each file has
  its own five-line `pendingToolElement`. Production builds one by hand
  twice as well (src/format/events.ts, src/format/messages.ts): a builder
  in element-builders.ts would serve all four. **Resolved** (Anton agreed):
  `toolElementWithoutApiMessage(toolCallId, call, cwd, result?)` in
  element-builders.ts, used by both production sites, both tests and
  message-run.test.ts's `readCall`.
