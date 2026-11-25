# Step 5: the TUI on elements (overview)

Status: overview spec of step 5 of
[elements-as-data.md](../elements-as-data.md), written 2026-11-15 from
the derisk with Anton. Step 5 lands in two phases, each with its own
phase spec beside this one, written when the phase starts:
[step-5a.md](step-5a.md) (assistant messages and tools) and step-5b.md
(entries). This overview records the decisions so far; the phase specs
settle the rest.

# SPEC

## Problem

The TUI (src/tui/transcript/, src/tui/components/) is the last
presentation that renders from intermediates other than elements:

- assistant messages reach their component as `RenderAssistant`
  (src/view/element/render-types.ts, built by `renderAssistant` and the
  stream fold in sdk-render.ts), which drops redacted thinking, maps
  stop reasons onto pi's `StopReason`, and carries no token counts;
- `AssistantMessageComponent` joins a run of thinking blocks, names
  coalesced thinking in seconds (`hiddenThinkingLabel`), and adds its
  own stop notices after the content;
- `ToolExecutionComponent` holds its call, result and hook outputs
  apart and takes a level from `transcriptLevel`, not `elementLevel`, so
  the allow-feedback and abnormal-stop raises never reach it;
- `Transcript.appendEntry` and `replaceItem` route on `EntryContent`,
  EntryContent's last readers outside src/view/element/;
- the compaction boundary's text (`compactBanner`) and the compact
  summary's rendering are the TUI's own, beside their element views.

## Success criteria

1. After step 5: render-types.ts, `renderAssistant` and EntryContent
   are gone; an entry's only parsed form is its elements (Anton,
   2026-11-15, step 4b's review).
2. Every TUI component that renders conversation content takes its
   level through one `levelOf: (elementKind: ElementKind) =>
   ExpansionLevel` (`transcriptLevel` with the policy and toggles
   applied), and levels each element with `elementLevel`; a toggle
   hands every component a new `levelOf`. `AssistantExpansionLevels`,
   `UserTurnExpansionLevels` and the tool's `setExpansionLevel` go.
3. The overview's "Later steps" behaviour changes reach the TUI
   (abnormal stop, redacted thinking, thinking amounts, thinking per
   block, hook contexts, results of unknown calls), each pinned by a
   test.
4. The parity captures (scripts/tui-parity/) are recaptured in each
   phase; every difference is one the phase spec lists.
5. `npm run ready` passes after each phase.

## Decisions

- **Two phases.** 5a: assistant messages and tools on elements; 5b:
  entries on elements (Phases).
- **One `levelOf`** for every component (Success criteria 2).
- **Thinking seconds** in the TUI: a resolved item's are its entry's
  parent rule (`entryThinkingSeconds`), so it shows what `format
  entries` and the tree show (Anton, 2026-11-15, reversing the first
  derisk answer); a pending item's are the previous top-level record's
  delta, arrival time standing in for a live frame's missing timestamp
  (`TimeTracker`, through record-time.ts's `secondsSince` and
  `timestampMs`; its own `timestampMs` goes). Either way the figure is
  `StreamFacts.thinkingSeconds`.
- **Spacing** (Anton): a blank line separates two neighbouring
  transcript items, or two elements of one component, exactly when
  either renders at collapsed or above; one-line tools read one call (or
  call and result) per line. `format messages` takes the same rule in
  step 6 (elements-as-data.md WORK LOG); whether the tree and `format
  entries` should is undecided.
- **Redacted thinking** gets its own policy key, `thinking-redacted`
  (default coalesced), added ahead of 5a as its own change (Anton).
- **`hasThinking` goes.** It only guarded computing the seconds; the
  builder gives them to thinking elements alone, so computing them for
  every top-level frame is harmless. Consequences: blank and redacted
  thinking get seconds too (D4), and seconds show only in thinking
  headers above coalesced (the coalesced line is tokens-only).
- **`suppressNoResponse`** applies to elements: a message of
  assistant text alone reading "No response requested." (a named
  constant) builds no elements.
- **OSC 133 marks.** `AssistantMessageComponent` holds the whole list
  `assistantElements` returns; it renders thinking and text, and its
  tool elements only decide the prompt zone (pi's rule: a message with
  tool calls gets none). Tool calls stay their own components.
- **An entry with no elements** (5b): `entryElements` returns
  `readonly Element[]`, empty when the entry has none. The tree's
  default becomes its own function in src/view/entry-row/
  (`entryPlaceholder(entry): Element`), which `entryRow` calls only for
  an empty list. The TUI renders nothing for an empty entry and claims
  no uuid for it, as today.
- **Non-goal: the component pattern.** `Transcript` stays a stateful
  class; rewriting it to the component pattern
  (~/git/geraschenko/skills/docs/component-pattern.md) is its own spec.

## Known defect (fix in 5b)

`entryElements`' `userTurn` case builds only `userMessageElements`, so a
user entry carrying text (or an interrupt marker) and tool results
loses its results: `entryContent` gives the `userTurn` variant
`results`, and `entryElements` drops them. The tree shows no rows for
them (found 2026-11-15, read from the code). The TUI reads
`content.results` for user turns, so routing it on `entryElements`
without the fix would drop those results there too. 5b builds them as
`ToolResultElement`s after the turn's elements, and pins the case in a
tree test and a transcript test.

## Phases

1. **5a: assistant messages and tools on elements.** The stream fold
   folds into a partial `BetaMessage`, and `assistantElements` builds
   every assistant frame, streaming or final.
   `AssistantMessageComponent` holds a message's elements: one per
   thinking block, the stop mark in headers (its after-content notices
   go), the coalesced thinking clause in tokens.
   `ToolExecutionComponent` holds a `ToolElement`, levelled by
   `elementLevel`. Deletes render-types.ts, `renderAssistant`,
   `hiddenThinkingLabel`, `hasThinking`, `thinkingView`,
   `thinkingPhrase`, `displayThinkingSeconds` and
   `TextViewContext.thinkingSeconds`. Leaves the entry routing on
   EntryContent (its assistant variant already carries the
   `BetaMessage`).
2. **5b: entries on elements.** `appendEntry` and `replaceItem` route
   on `entryElements`; EntryContent goes, `entryElements` parsing the
   entry itself; `UserTurnComponent` takes `UserTurnPartElement`s, and
   user-message.ts and user-command.ts take their levels through
   `showAtLevel` rather than each turning coalesced into one-line
   (Anton, 2026-11-24). Both render their parts' lines through
   `elementView.render` (a command's output through
   `placedUserTurnPart`, which renders through it too), never
   `userTurnPartView.render` directly: elementView is the one path from
   an element to its lines, and a sink only places them (src/view/AGENTS.md,
   Element view). Today both call `userTurnPartView.render` on bare
   parts (user-message.ts, the command line in user-command.ts); once
   neither does, `userTurnPartView` leaves the element-view barrel. The
   compaction boundary and the compact summary render through
   `elementView` (`compactBanner` goes, so the boundary reads `context
   compacted (a → b tokens, auto)`); the known defect above; results of
   unknown calls (D7); the overview's two Open items (a TUI tool's level
   with other hooks' outputs; a hook context with no call); the
   transcript.ts renames (elements-as-data.md WORK LOG).

# IMPLEMENTATION IDEAS

- An `AssistantItem`'s `rendered` field only kept an open stream out of
  coalesced runs; a stream now gives its clauses like any item (Anton),
  so 5a's sketch drops the field and the check.
- `thinkingView` (text-view.ts) loses its last reader with
  `AssistantMessageComponent`'s move to `elementView`, and
  `thinkingPhrase` and `displayThinkingSeconds` with it.

## 5b derisk (2026-11-24/25, with Anton)

Settled in step-5b.sketch.ts and step-5b.md, which win where they
differ from these notes (the level rule is its own function,
`attachedHookOutputLevel`; the sink resolves attached outputs' levels).

- **Placement by element kind.** `appendEntry` places each of
  `entryElements`' elements by an exhaustive switch on its kind:
  thinking, assistantText and tool → the assistant item and its tool
  items; userTurnPart → one user-turn item for the entry's parts;
  toolResult → its tool, else its own item in `UNKNOWN_TOOL_CALL`'s
  terms (D7); a hook output with a known call → its tool's
  `hookOutputs`, else its own item (contexts included: no longer
  dropped); interruptMarker, attachment, compactBoundary, compactSummary,
  other, control → an item holding that one element. Nothing is hidden
  except by the policy (`other` and `control` show in the TUI by
  default, as in `format` and the tree). This fixes the known defect: a
  user turn's results are elements like any other.
- **Live frames carry elements too** (Anton: everything goes through
  elements): `UserFrame` becomes `{ uuid, parentToolUseId, timestampMs,
  elements }`, built with `userMessageElements` and `toolResult`
  elements, so both sources share one placement.
- **One single-element component** (`ElementComponent(element,
  levelOf)`, rendering through `elementView`) replaces
  `AttachmentComponent`, `CompactSummaryComponent`, `compactBanner` and
  the marker's `bannerComponent`; the summary's expand hint takes
  elementView's wording (Anton: that consistency is the point).
- **Attach rule:** a hook output attaches to its tool exactly when its
  call is known (`CALL_HOOK_EVENTS`: PreToolUse, PostToolUse,
  PostToolUseFailure, and the call was seen); any kind of output.
- **Attached hook output levels** (Anton, 2026-11-25): a tool rises to
  at least collapsed when an attached hook output's own policy level is
  not hidden (beside abnormal stop and allow feedback in
  `risesToCollapsed`); a hidden tool stays hidden. An attached output
  shows at the lower of its own level and its tool's (after the rise),
  one function for the TUI's lines under the tool and the tree's
  separate rows (the tree's hidden-with-its-call rule is its special
  case). Allow feedback is exempt from rounding down (Anton: the text the
  user typed shows in full, the overview's Absorption); it is still
  hidden with a hidden tool, and still raises its tool.
- **The level rule, precisely (sharpened 2026-11-25).** It lives in
  `elementLevel` (element-level.ts), beside today's hidden-call rule:
  - a `tool` element: at least collapsed when one of its `hookOutputs`
    has an own level (`levelOf` of its kind) other than hidden;
    `risesToCollapsed` needs `levelOf` for this;
  - a `hookOutput` element with a known call: hidden when the call's
    level is; allow feedback at its own level; otherwise
    `min(own, call's level)`. **The call's level is
    its shown level, a value, not its kind's policy level** (Anton,
    2026-11-25): docs/follow-ups/click-to-expand.md will give each tool
    component its own level, so the rule takes the call's level as an
    input. The TUI's tool component passes its own; the tree keeps its
    call rows' levels by tool-use id as it walks (a call's row precedes
    its hook rows: one pass). The tree's tool rows hold no hook outputs
    (separate entries), so they do not rise; the hook rows round down
    (Anton: the tree applies the inheritance, not the joining).
    No `atLeastCollapsed` (Anton): the TUI's tool passes its risen
    level, and the tree shows rows one-line, so a hook row never rises
    above its call row. The sink resolves attached outputs' levels; the
    tool view renders the levels given (sketch F3).
  - `UserFrame`'s elements get a narrowed type (Anton: try it in the
    sketch).
  - `tool-element-view` renders each attached output through the hook
    output's element view at that level (`elementLevel` of the output
    as a `hookOutput` element), not `hookOutputLines` at one level.
- **Implementation order** (one phase spec, three changes): (1) the
  level rule, the context policy change and the tool view's hook lines
  (src/view; the tree changes with it); (2) `entryElements` without
  EntryContent, the known defect, `entryPlaceholder`; (3) the TUI:
  elements in `UserFrame`, placement by kind, `ElementComponent`,
  `UserTurnComponent` on elements, D7 and unknown-call contexts.
- **What step-5b.sketch.ts covers** (call sites first, types beside
  them; check each name against the repo before using it):
  `elementLevel` / `risesToCollapsed` with the hook rule;
  `entryElements(entry, thinkingSeconds, callOf): readonly Element[]`
  and `entryPlaceholder`; `UserFrame` with its elements (a narrowed
  union of what a user message builds: user-turn parts, interrupt
  marker, tool results?) and `messageUserFrame` / `entryUserFrame`;
  `appendEntry` and `appendUser` placing by kind (an entry's assistant
  elements stay one `appendAssistant` call; the frame comes from the
  entry, its message id from `apiMessageFacts`); `resolve`'s replace
  path without `replaceUserTurn`'s content checks;
  `ElementComponent(element, levelOf)`; `UserTurnComponent(elements,
  levelOf)`, `updateContent`, `attachOutput`; the tool component's
  `addHookOutput` for any attached kind. Friction list beside it.
- **Policy change:** plain hook contexts default to one-line
  (`anyEventHook("context", "one-line")`; conversation still hides
  them). Anton: make things visible, tamp down if noisy.
- **Hook output in `format messages`: step 6, not 5b** (Anton). Entries
  reach it only through the message-record projection, which drops
  attachments; step 6 of elements-as-data.md (WORK LOG) renders
  formatted messages from elements and deletes the projection and
  `MessageFormatter`. 5b only provides the attach rule and the level
  function step 6 reuses.
- **Forced:** `UserTurnComponent(elements, levelOf)` with children
  through `showAtLevel` (`UserTurnExpansionLevels`,
  `CommandExpansionLevels`, `userTurnExpansionLevels` go);
  `entryElements` returns `readonly Element[]` and classifies the entry
  itself (`EntryContent`, `AttachmentContent` go; `userContent` stays
  for `format`); `entryPlaceholder` in src/view/entry-row/. The
  elements-as-data WORK LOG's "transcript.ts renames" item is already
  done.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Phase 5a (step-5a.md): usage sketch step-5a.sketch.ts and its
      friction list; type design approval; write, implement, review.
      Sketch approved and spec written 2026-11-15; `thinking-redacted`
      landed ahead of it (default coalesced). Done and reviewed
      2026-11-24 (step-5a.md WORK LOG).
- [x] Phase 5b (step-5b.md): derisk, sketch, approval; write,
      implement, review. Derisk started 2026-11-24 (task ad62d95a);
      its findings are IMPLEMENTATION IDEAS, "5b derisk", all decided.
      Scope sharpened 2026-11-25. Usage sketch step-5b.sketch.ts:
      section 1 (the level rule) settled, F1–F3 answered 2026-11-25;
      every friction answered 2026-11-25. step-5b.md written the same
      day and approved. Done and reviewed 2026-11-26; keepers run live
      (step-5b.md WORK LOG).
- [x] Critical review (spec skill's review.md): covered by 5a's and
      5b's reviews (Anton, 2026-11-26).
