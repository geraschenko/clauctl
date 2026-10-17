# Presentation policy stage 4: folds and toggles (preliminary)

Status: preliminary notes, not a spec. Recorded 2026-10-18 during stage 3's
review so the plan survives compaction; derisk with Anton before writing
the spec. Next task after stage 3 closes.

Overview: docs/specs/presentation-policy.md (Implementation order, item 4;
Tree; TUI and settings; the stage-4 items under IMPLEMENTATION IDEAS).

## Motivation (stage 3 review, Anton)

- `format tree … --show 'tool:*=coalesced' --show thinking=coalesced`
  prints every call, result and thought on its own row: stage 3 rounds
  coalesced down to one-line in the tree. Anton expected them coalesced.
- `format messages` keeps its own idea of a run (`CoalescedRun`,
  `CoalescedCallLine`, `isCoalescableAssistant`, `callLineWidth`) and its
  own clause text, and `messageLevel` exists only to turn coalesced into
  one-line for it. Anton's TDCs (src/format/messages.ts,
  src/format/message-level.ts): one-line is not coalescable; a one-line
  element renders on its own line; `format messages` must not decide how
  calls present independently of the views.
- The overview's definition "consecutive coalesced and one-line elements
  form one compact run" is wrong; the TUI already gets it right (runs hold
  only items with coalesced clauses; a one-line item stands alone).

## Scope

1. **Runs from clauses, in every sink.** A run is a maximal sequence of
   consecutive elements at coalesced whose view gives a clause; a view
   that declines renders at the level it chose and breaks the run. One-line
   is never in a run. The run's line merges the clauses as
   `coalescedLineComponent` does (`CoalescedClause` merge rule).
   - `format messages`/`events`: runs come from the views' clauses, as in
     the TUI. Delete `CoalescedRun`, `CoalescedCallLine`,
     `isCoalescableAssistant`, `callLineWidth` and the per-tool clause text;
     delete `messageLevel` (callers use `policyLevel`; hidden is a level
     the host skips). Open: append-only output means a run is still held
     back until a breaker or `end()` (today's mechanism), and a result
     still joins its call's run.
   - Bash: `format messages` today coalesces Bash with its command, the
     TUI does not. The policy decides now (Bash's view gives or declines a
     clause; default `tool:Bash=collapsed`).
2. **Tree fold lines.** Consecutive rows whose shown elements are all
   coalesced fold into one row: glyph `⋮`, the merged clauses, the run's
   first uuid. A run spans only a straight chain; a fork or merge point,
   the current leaf, or a row with a body ends it. Needs the entry's
   clauses, which the EntryView `render` → `ViewRendering` change (stage 3
   review) provides through `coalescedClause`.
   - Open (overview): fold text from the views' count phrases (TUI, claude
     parity) or the listed one-line headers (`format`), and whether that is
     itself a policy choice.
   - Open (overview): fold lines in interactive `/tree`, where rows are
     selection targets (cursor, leaf highlight, picking a relinked
     occurrence). Today `/tree` rounds every level to one-line.
3. **Toggles as policy edits.** ctrl+o "one step more expanded",
   ctrl+shift+o "one step more collapsed": a view-time shift along
   coalesced → one-line → collapsed → expanded (hidden stays hidden);
   ctrl+shift+o needs the kitty keyboard protocol (check pi-tui).
   ctrl+t toggles thinking coalesced ↔ expanded. "Expand folds"
   (coalesced → collapsed) is a separate action from ctrl+o. Replaces
   `transcriptLevel`'s toggles (src/tui/transcript/transcript-levels.ts).

## Open questions to derisk

- Whether items 1–2 and item 3 are one stage or two (Anton, 2026-10-18:
  "come back to that as our immediate next task").
- The overview's level definitions and its "Coalesced runs stay" line
  under `format` output need correcting (one-line is never in a run).
- `format messages` intended output differences from stage 3's: list them
  (Bash call lines go; one-line tools print their header on their own
  line).
