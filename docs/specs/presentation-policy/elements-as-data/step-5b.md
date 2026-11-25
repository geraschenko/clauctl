# Step 5b: the TUI's entries on elements

Phase spec of [step-5.md](step-5.md), the overview of step 5 of
[elements-as-data.md](../elements-as-data.md). The type design is the
usage sketch [step-5b.sketch.ts](step-5b.sketch.ts): its code and its
friction list (F1–F7, all answered) are the source of truth for every
type and signature; this spec adds the rules, the visible changes, the
order of work and the tests. The derisk behind it is step-5.md,
IMPLEMENTATION IDEAS, "5b derisk"; where the two differ, the sketch
wins.

Status: written 2026-11-25 (task ad62d95a), after Anton answered the
sketch's frictions. Reviewed by a fresh-context reviewer (pictl
f58ef6b3, approved after two passes); Anton approved it 2026-11-25 (after bc498f9: the help sentence
stays); implementation started the same day.

# SPEC

## Problem

After 5a, the TUI still routes session entries on `EntryContent`
(`Transcript.appendEntry`, `replaceItem`, `replaceUserTurn`), and its
user frames carry parsed parts and results beside each other rather
than elements. Consequences:

- a user entry carrying text and tool results loses its results in the
  tree (step-5.md, Known defect);
- the attachment, compact summary, compaction boundary and interrupt
  marker each have their own TUI rendering (`AttachmentComponent`,
  `CompactSummaryComponent`, `compactBanner`, the marker's
  `bannerComponent`) beside their element views;
- results of unknown calls are dropped (D7 says they render in
  `UNKNOWN_TOOL_CALL`'s terms), so are hook contexts of unknown calls
  (other hook outputs already show as attachment items), and `other`
  entries never reach the TUI, whatever the policy says;
- only hook _contexts_ attach to their tool; a tool's other hook
  outputs show as separate attachment items, and their level ignores
  the tool's;
- `UserTurnComponent` and the command component take levels from their
  own `UserTurnExpansionLevels`, not the transcript's one `levelOf`;
- a live command's output finds its command by position (the newest
  item, past attachments), so output that arrives after anything else
  never joins its command.

## Goal

An entry's only parsed form is its elements. `entryElements` classifies
the entry itself and returns every element it holds (none for an empty
entry). Live frames carry elements too, and one placement routes any
message's elements by kind. Every TUI item renders through element
views at levels from the one `levelOf`. A hook output with a known call
belongs to its tool, at a level no higher than the tool's (allow
feedback excepted).

## Success criteria

1. Deleted: `EntryContent`, `entryContent`, `AttachmentContent`,
   `entryUserFrame`, `entryAssistantFrame`, `replaceUserTurn`,
   `lastUserTurnItem`, `AttachmentComponent` and `AttachmentItem`,
   `CompactSummaryComponent`, `compactBanner`, `UserTurnExpansionLevels`,
   `CommandExpansionLevels`, `userTurnExpansionLevels`, `orDefault`, and
   `userTurnPartView` from the element-view barrel. `userContent` stays
   (format's reader).
2. Every type and signature matches the sketch; the switches on element
   kind name every kind.
3. Each visible change below is pinned by a test, and the parity
   captures (scripts/tui-parity/) are recaptured; every difference in
   them is one listed below.
4. `npm run ready` passes after each change (Tasks).

## Type design

See [step-5b.sketch.ts](step-5b.sketch.ts). Rules the sketch's code
doesn't show:

- **Attach rule.** A hook output attaches to its tool exactly when its
  call is known: its event is one of `CALL_HOOK_EVENTS` (PreToolUse,
  PostToolUse, PostToolUseFailure; src/core/session/hook-output.ts) and
  the call was seen. Any output kind attaches, not only contexts.
- **Levels** (sketch section 1). A tool rises to at least collapsed
  when an attached hook output's own policy level is not hidden, beside
  abnormal stop and allow feedback (`risesToCollapsed`).
  `attachedHookOutputLevel(hookOutput, callLevel, levelOf)` gives an
  attached output's level, where `callLevel` is the level the call
  shows at, as a value (risen, in the TUI; the call row's, in the
  tree):
  - hidden when `callLevel` is hidden;
  - allow feedback at its own level;
  - otherwise the lower of its own level and `callLevel`.

  `shownTool` decides a tool's attached outputs' levels from the
  tool's level (moved from `showAtLevel`; see Tensions) (the sketch's `ShownHookOutput`; a coalesced one shows at
  one-line), so they travel in the tool's `ShownElement`, and
  `elementView.render` takes a `LinesShownElement`. The TUI's tool
  component passes its own (risen) level. The tree records each
  tool row's level by tool-use id as it walks (a call's row precedes its
  hook rows; shown tool rows only, see Edge cases) and levels a hook row with a known
  call by `attachedHookOutputLevel`; the tree's tool rows hold no hook
  outputs, so they don't rise.
- **Policy.** `DEFAULT_SOURCE` gets `anyEventHook("context",
  "one-line")` (was hidden); the conversation preset still hides plain
  hook contexts. `POLICY_SYNTAX_HELP` keeps its sentence ("… output
  belongs to its call: hidden when the call is hidden"): the cap below
  the call's level is what a user expects, and "above" would read as
  line order (Anton, 2026-11-25).
- **entryElements** (sketch section 2). A user entry gives its turn's
  elements (`userMessageElements`), then a `toolResult` element per
  result, its call from `callOf` or `UNKNOWN_TOOL_CALL`. An entry with
  no elements gives `[]`; the tree shows `entryPlaceholder(entry)`, which
  keeps today's per-kind defaults (F4); the TUI shows nothing for it.
- **Placement** (sketch section 3, `placeElements`). Every kind has one
  destination:
  - thinking, assistantText, tool: one assistant item
    (`appendAssistant`; the frame's `messageId` is the elements'
    `apiMessageFacts.id`, F5), which adds a tool item per tool;
  - userTurnPart: one user-turn item; parts that are all a command's
    output attach under `outputTarget`'s command when it takes them;
  - toolResult: onto its tool item; with none, its own item (D7);
  - hookOutput: onto its call's tool item; with none, its own item;
  - interruptMarker, attachment, compactBoundary, compactSummary,
    other, control: its own `ElementItem`.

  The uuid check (`renderedUuids`) is made once per call, before
  placing, and gates only what would appear twice: new items (a
  message's standalone items, unknown results included) and attached
  hook outputs. The uuid is claimed when the call adds an item or
  attaches command output or a hook output to an existing item (an
  entry-first output attached under its command must stop its later
  live frame from rendering it again). Results onto known tools always apply (an entry carries
  results its frame lacked), and a message's elements never suppress
  their siblings. Every top-level message stamps its timestamp
  (`transcriptElements.stamp`), whatever it places. The frame passed
  in carries `parentToolUseId`, so a subagent's unknown result nests
  under its parent tool.
- **Command output joins its command by `parentUuid` only** (F6). An
  entry's `outputTarget` is the user turn its `parentUuid` names. A live
  frame has none: its output renders as its own item (a local slash
  command's is an assistant frame, tests/sdk/slash-command-output.test.ts),
  and when its
  entry resolves (`resolve` → `replaceItem`) and the entry's
  `parentUuid` names a command's user turn that takes the output, the
  item is removed (`TranscriptItems.remove`, and its `itemsByUuid`
  entry deleted) and the output attached there. A command that already
  holds output, or an unknown parent, leaves the item where it is.
- **resolve's replace path.** A user-turn item's entry replaces the
  turn's parts when it has any and puts its results onto their tools;
  the assistant path is unchanged. Neither reads EntryContent.

## Data flow

Session entry → `transcriptElements.entryElements(entry, callOf)`
(section 2's `entryElements` with the entry's thinking seconds) →
`placeElements(entryFrame, elements, "resolved", parentUserTurnItem)`.
Live user frame → `messageUserFrame(message, callOf)` → `appendUser`
(a subagent's frame places only its results) → `placeElements(…,
undefined)`. Live assistant frame → `messageAssistantFrame` →
`pendingFrameElements(betaMessage, frame)` → `appendAssistant`, as
today. `local_command_output`, the compact summary frame and
`compact_boundary` each build their one element and place it.

## Visible changes

1. A tool's hook outputs (any kind, from PreToolUse, PostToolUse,
   PostToolUseFailure) render under the tool, no higher than the tool's
   level (allow feedback excepted); a shown one raises its tool to at least collapsed. Today only
   contexts attach.
2. Plain hook contexts show at one-line by default (they were hidden).
3. Results of unknown calls show as their own items in
   `UNKNOWN_TOOL_CALL`'s terms (D7); hook contexts of unknown calls show
   as their own hook output items (both were dropped).
4. `other` entries show in the TUI at their policy level, hidden by
   default (Anton, 2026-11-26).
5. A user entry's tool results show in the tree (the known defect).
6. The compaction boundary reads `context compacted (a → b tokens,
   auto)` (the TUI's text plus the trigger, D3).
7. The TUI's looks move into the element views, so every sink shows
   them (dim only under a styled sink): the compaction boundary and the
   interrupt marker render dim (D2); the compact summary renders as
   markdown at every level (`markdownTextView`). In the tree and
   `format`, the summary's expanded form becomes markdown; the TUI's
   `Compacted` banner goes.
8. The tree caps a hook row with a known call at its call row's level
   (allow feedback excepted); today it only hides with a hidden call.
9. The interrupt marker and the compaction boundary take their policy
   levels (today they render whatever the policy says).
10. A live command's output renders as its own item until its entry
    resolves, then moves under its command; with nothing between them
    the move closes one blank line. Output that arrives after other
    items now joins its command once resolved (today it stays apart).

## Edge cases

- A hidden tool hides its attached outputs, allow feedback included.
- A tool hidden while pending (`hiddenWhilePending`) stays hidden until
  its result arrives, attached outputs or not (unchanged).
- The tree: a hook row whose call row it never recorded (hidden, or
  not yet walked) falls back to `elementLevel`, which hides it with a
  hidden call kind. The tree walks its display parent map, so
  compaction relinking is tested.
- A hook output whose call arrives after it stays its own item; only an
  output whose call is known when it is placed attaches.
- A nested (subagent) user frame places only its tool results.
- An entry whose assistant elements are all suppressed ("No response
  requested.") places nothing and claims no uuid; the frame of the same
  message builds no elements either.

## Non-goals

- Formatted messages on elements (step 6 of elements-as-data.md).
- Attaching live command output before its entry resolves.
- The component pattern for `Transcript` (step-5.md, Decisions).

# IMPLEMENTATION IDEAS

- `UserTurnComponent`'s children take their level through
  `showAtLevel` with the transcript's `levelOf`; user-message.ts and
  user-command.ts render through `elementView.render` (a command's
  output through `placedUserTurnPart`).
- `attachmentElement` takes the attachment's fields rather than
  `AttachmentContent`; `userMessageElements` stays exported for live
  frames.
- The tree's call-level map lives in tree-lines.ts's existing walk; no
  second pass.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

## Decisions during writing

- Attached hook outputs' levels travel in the tool's `ShownElement`,
  decided by `showAtLevel` (Anton, 2026-11-25, F3); `elementView.render`
  takes a `LinesShownElement` (forced by that). Coalesced shows at
  one-line.
- The TUI's banner and summary looks move into the element views
  (Anton, 2026-11-25): an element knows its kind, so its view owns its
  look; the TUI's own renderings existed only because the views were
  written for `format` and the tree first.

## Tasks

- [x] Task 1: the level rule (src/view). `attachedHookOutputLevel`;
      `risesToCollapsed` with attached hook outputs; the tool element
      view renders given `{ hookOutput, level }` pairs; the tree's
      call-level map; the policy default and `POLICY_SYNTAX_HELP`.
      Tests: element-level (each branch of the rule, the rise), the
      tool view, the tree (a hook row rounds down to its one-line call
      row; a hidden call hides it). TUI's tool component passes its
      shown level.
- [x] Task 1b: the element views take the TUI's looks (visible changes
      6–7), before Task 3 deletes the TUI's renderings. Tests: each
      view's lines under the ANSI and plain styles; the tree and
      `format entries` cases.
- [x] Task 2: `entryElements` classifies the entry itself (src/view/element,
      src/view/entry-row). `readonly Element[]`; the user entry's
      results; `entryPlaceholder`. Tests: a user entry with text and
      results (tree and builder); an empty entry of each kind gives `[]`
      and its placeholder matches today's default.
- [x] Task 3: the TUI on elements; EntryContent, `entryContent` and
      `AttachmentContent` go with their last readers. Frames with elements,
      `placeElements`, `ElementItem` / `ElementComponent`,
      `UserTurnComponent(elements, levelOf)`, the resolve path, command
      output by `parentUuid`, any hook output on its tool. Pin in
      tests/sdk that a live output frame's uuid is its entry's (the
      move relies on it; run `npm run test:sdk`). Tests: each visible
      change 1–10, and the preserved behaviours: dedup with enrichment
      (frame first and entry first; prompt, interrupt or result-only
      messages with results; several unknown results under one uuid);
      command output (both live forms, intervening items, unknown
      parent, a command already holding output, repeated resolution);
      steered input (`queued_command` before generic attachments,
      `source_uuid`, merged prompt echoes); compaction (anchored and
      self-anchored summaries, a nested user frame not consuming the
      expectation); toggles re-levelling `ElementItem`s and a hook
      output raising a coalesced tool; an empty assistant entry; and
      resolved facts updating existing tools. Keepers: extend tests/sdk
      with a slash command's output entry's `parentUuid` naming its
      command and its uuid matching the live frame;
      the code relying on them names those tests, and names the existing
      keepers it relies on (hook-events/timeline.ts: call events follow
      their call; stream-classification.test.ts: `source_uuid`). Recapture the parity captures and check every
      difference against Visible changes.
- [x] Critical review (spec skill's review.md): reviewer f58ef6b3, two
      rounds (WORK LOG).

- Implementation order: Task 1 (level rule: `attachedHookOutputLevel`,
  `risesToCollapsed`, `ShownElement`'s tool variant and
  `showAtLevel(element, level, levelOf)`, `elementView.render(
      LinesShownElement, context)`, the tree's call-level map, the
  context policy default), then 1b, 2, 3. Each change ends with
  `npm run ready`; hand Anton commit commands per task.

Task 3 progress (2026-11-26):

- Done: view side (`entryElements` classifies the entry;
  entry-content.ts → entry-readers.ts with `userContent`,
  `entryApiMessage`, `otherSummary`; `attachmentElement(entry,
  callOf)` unexported; `entryPlaceholder` reads only its facts); frames
  on elements; `TranscriptElements.entryElements` (suppresses "No
  response requested." and blank text, as the frame path does);
  `ElementComponent` (src/tui/components/element.ts, was attachment.ts;
  `elementPlacement` keeps the banner indent 1 and always-spaced look for
  interrupt marker and boundary, summary indent 2 with the expand hint);
  user-turn components on elements and `levelOf`; `placeElements`,
  `moveOutputUnderCommand`, `TranscriptItems.allItems` (toggles re-level
  nested items too); compact-summary.ts deleted. Existing tests updated
  for visible changes 3, 6, 7, 10; the boundary entry fixture gained its
  `trigger` (a native entry has one, capture p0b).
- Keeper written: tests/sdk/steered-bash-output.test.ts (the live output
  frame's uuid is its entry's; the entry's `parentUuid` names its `!`
  command with activity between). Its premise, that a `!` prompt pushed
  mid-turn runs as bash, failed in the keeper run below, which replaced
  it with tests/sdk/slash-command-output.test.ts.
- Added tests: a live output joins its command after intervening items
  and resolving again changes nothing; unknown parent and a command
  already holding output stay apart; any hook output under its tool once;
  an unknown call's hook output and a subagent's unknown result; toggles
  re-level an element item. `userTurnPartView` left the barrel.
- Parity: captured HEAD (`git archive` into a temp tree) and the working
  tree; only slash-command.clauctl.txt differs: the boundary's `, manual`
  (visible change 6) and the summary as cut markdown (7). The capture's
  render path binds no keys, so no hint shows there, as before.
- Stamping as Placement says: every top-level arrival stamps,
  duplicates included (`placeElements`, the live assistant case of
  `appendMessage` after its elements, `replaceItem`); `appendAssistant`
  no longer stamps.
- Review round 1 (f58ef6b3), fixed: an all-suppressed assistant entry
  finalizes its stream block (`finalizeSuppressedBlock`; see Tensions);
  the summary is unspaced at one-line, as before; one output-only rule
  for both command-output paths (`commandOutputElements`);
  `UserTurnComponent.updateContent` switches on the part kind; the echo
  test resolves the output before the command's re-render; the hook and
  nested-result tests pin layout; new tests for the suppressed block, the
  one-line summary beside a one-line `other` (part of visible change 4),
  and a second arrival's stamp. Rejected: showing an entry's unknown
  results once its frame claimed the uuid (Placement gates new items,
  unknown results included, by the uuid).
- Review round 2: no implementation blocker. Added the tests it asked
  for (an interrupt with a result and several unknown results under one
  uuid, each in both orders), plus entry-first output claiming its uuid,
  visible changes 4 and 9 at their policy levels, and a plain hook
  output raising a coalesced Read. Reviewer archived.
- Keeper run (Anton, 2026-11-26) falsified F6's premise: over the SDK a
  `!` prompt is not bash. Pushed mid-turn it is an ordinary steer
  (`queued_command`, `commandMode: "prompt"`, removed
  `absorbed_mid_turn`); no `<bash-input>` entry, no
  `local_command_output` frame. `local_command_output` is a local slash
  command's output (the SDK type's doc: /voice, /usage), and slash
  commands are never steered: they run as their own turn
  (steer-slash-command.test.ts). clauctl sends no `!` yet (Anton: an
  unimplemented feature), so a live command output is a slash
  command's today. F6 stands; the keeper is now
  tests/sdk/slash-command-output.test.ts (`/cost` after a turn: the
  output frame's uuid is its entry's, the entry's `parentUuid` its
  command's).
- Keeper run 2 (Anton, 2026-11-26): the parent link holds; the uuid
  holds, but `/cost`'s output streams as an `assistant` frame (uuid =
  the `system/local_command` entry's, followed by its own init and
  result), with no `local_command_output` frame. The keeper now pins
  that shape. Consequence: live, the TUI shows the output as an
  assistant item (`●`), and on resolve `replaceItem`'s assistant case
  found no assistant elements in the entry, so the output never moved
  under its command. Fixed when the entry resolves (Anton): see "Live
  slash-command output" below.
- Bang commands (2026-11-26, Anton's native session
  ~/.claude/projects/-home-anton-git-geraschenko-clauctl/7e255de4….jsonl):
  native claude records `!ls` as a bare user entry `<bash-input>ls
  </bash-input>` and then a bare user entry `<bash-stdout>…`, whose
  `parentUuid` is the input entry. Over the SDK the host runs the
  command and appends both with `shouldQuery: false` (sdk.d.ts names
  "CCD bash mode"); clauctl does not yet. `capture.ts --session` on it:
  the output attaches under `❯ ! ls` (claude shows it in full, clauctl
  collapsed, as decided in diff-catalog's bash-passthrough row). The TUI
  passthrough test now loads that entry shape. Also seen: visible change
  4 shows `system: turn_duration` after each turn (claude: `· Worked for
  3s`). Anton (2026-11-26): `other` defaults to hidden (DEFAULT_SOURCE).
  How to implement bang commands: docs/follow-ups/bang-commands.md.

- Anton's TDC round (441fede), 2026-11-26:
  - Live slash-command output (keeper run 2): `replaceItem` moves an
    output entry under its command whatever item its frame rendered
    (an assistant item for `/cost`); `removeItem` drops the item with
    its tracking (also used by `discardStream`). Test: "a slash
    command's output, live as an assistant frame, moves under its
    command once its entry resolves".
  - `ElementPlacement` removed: its per-kind `alwaysSpaced` and indent 1
    kept the pre-5b banner look (banner.ts: `Text` padding 1, always
    `spacedComponent`), which no spec line approved and which contradicts
    level-driven spacing. Every standalone element now stacks at one-line,
    is a spaced block at collapsed and expanded, sits two columns in, and
    gets the expand hint as every other component does.
  - Stamping: assistant frames go through `placeElements` (with
    `PlacedMessage.messageId`), so first arrivals stamp in one place;
    `replaceItem` (a second arrival) is the other.
  - `isAssistantElement` moved beside `AssistantElement`
    (src/view/element/element.ts); `replaceItem` uses it too.
  - `entryElements` and `entryPlaceholder` switch on `entry.type`, then
    the type's own discriminant (Anton chose this over a classifier sum
    type). A `compact_boundary` subtype now counts only on a system
    entry and `isCompactSummary` only on a user entry, as the CLI writes
    them.
  - The standalone element indent (two columns) is settled.
  - The field readers (`stringField`, `numberField`, `stringList`) live
    in pictl's util.ts (synced); clauctl's copies are gone (`stringArg`,
    `numberArg`, render-attachment's `text`, the `SessionEntry` copies).
  - `assistantBetaMessage` is now `entryApiMessage`: a narrowing of the
    entry's API message, with no defaults. tests/sdk/api-message-facts.test.ts
    now pins content blocks, usage and stop_reason on every assistant
    entry (run live by Anton, 2026-11-26); a malformed entry reads as
    `other`. The
    hand-written fixtures gained `usage` and `stop_reason`.

## Tensions

- F5's "an entry with no assistant elements needs no frame" misses that
  the stream takes blocks out in arrival order: a skipped block makes the
  next frame take out the wrong one (shown twice until `message_stop`).
  `PlacedMessage` carries the message's own id (`messageId`: the
  frame's, or the entry's through `entryApiMessage`), and
  `placeElements` hands every assistant message to `appendAssistant`, even
  with no elements left. Such an entry adds an empty assistant item, as
  its frame always did. Forced: no element is left to carry the id.

Forced type changes in Task 1 (each the one reasonable option; the
sketch records the new signatures):

- `attachedHookOutputLevel` takes the `HookOutput`, not a
  `HookOutputElement & { call }`: a tool element holds bare
  `HookOutput`s, so `showAtLevel` would otherwise invent a `wireTexts`.
  For the same reason `hookOutputElementLines` takes the `HookOutput`
  (the only field it read).
- `showAtLevel` takes no `levelOf` and no tool (Anton, 2026-11-25, TDC
  on the plumbed `levelOf`): `showAtLevel(element: Exclude<Element,
  ToolElement>, level)` declines coalesced; `shownTool(tool, level,
  levelOf)` shows a call with its attached outputs' levels, the one
  place the policy reaches a level already decided. `shownElement`
  dispatches between them; sinks showing a call at a chosen level
  (`format messages`' pending calls, with `slotBlocks` taking the format
  options) call `shownTool`. Overloads return `LinesShownElement` at a
  lines level (`shownElement` for a lines-level `levelOf`, as format
  events has).
- The shown-element types move to their own `shown-element.ts`, and
  `shownElement` / `showAtLevel` / `shownElements` to `show-at-level.ts`:
  `elementView.render` takes a `LinesShownElement`, and the types beside
  the functions made an import cycle.

Implementation choices in Task 1 (no type change):

- The tree caps hook rows after `entryRow` (`withHookOutputsCapped` in
  tree-lines.ts): `entryRow`'s `levelOf` is per kind and can't see a
  toolUseId. The leaf fallback stays uncapped, so the current leaf
  keeps its row.
- A row shows a coalesced tool at one-line with `hookOutputs: []`: a
  shown attached output raises its tool to collapsed, so a coalesced
  tool has none.
- At a one-line call, its shown hook outputs follow the call line.

Task 1b:

- Decision (Anton, 2026-11-26): the compact summary renders through
  `markdownTextView` at every level, so one-line is its text on one
  line and collapsed its cut markdown with the context's expand hint.
  The dim `Compacted` banner of the first draft was a special case for
  collapsed that no sink needs; visible change 7 is updated. The TUI
  keeps its own banner until Task 3 renders the summary through its
  element view, which drops the banner there too.

Task 2:

- `entryElements` still reads `entryContent` here; its classification
  moves into `entryElements` in Task 3, when the TUI (its last other
  reader) stops using `EntryContent`, so it never exists twice.
- `apiMessageFactsOf` is exported from the element barrel for
  `entryPlaceholder` (forced: the placeholder needs the message's facts).
