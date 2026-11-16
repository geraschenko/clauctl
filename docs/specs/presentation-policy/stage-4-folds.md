# Presentation policy stage 4: folds (overview)

Status: overview of stage 4. Each phase gets its own spec under
docs/specs/presentation-policy/stage-4-folds/ when it starts. Parent
overview: docs/specs/presentation-policy.md (Implementation order, item 4).

# SPEC

## Problem

A coalesced element should look the same in every sink: one clause in a
run line built from its view's `CoalescedClause`, as the TUI does today.
Two sinks don't do that:

- `format messages` keeps its own idea of a run (`CoalescedRun`,
  `CoalescedCallLine`, `isCoalescableAssistant`, `callLineWidth`), its own
  clause text (`[thought for 4.3s; Read a, b]`), and puts one-line calls
  in runs. `messageLevel` exists only to turn coalesced into one-line for
  it.
- The tree has no runs: `format tree --show 'tool:*=coalesced'` prints
  every call, result and thought on its own row.

The point of the stage is consistency: `format` shows a CLI agent what a
TUI user sees. When `format` output lacks detail an agent needs (the run
line drops the args), the fix goes into the views, for both sinks.

## Decisions (Anton, 2026-10-20)

- **A run** is a maximal sequence of consecutive elements at coalesced
  whose view gives a clause. A view that declines renders at the level it
  chose and breaks the run. An element that renders nothing joins
  silently. One-line is never in a run: a one-line element renders its
  own line. A run of one element still renders its run line.
- **The run line** merges the clauses as the TUI does (`CoalescedClause`'s
  merge rule) and phrases them with the views' phrases in every sink,
  `Thought for 4s, read 2 files`; not a policy choice.
- **The unit of coalescing is the tool element: the call with its
  result**, as in the TUI. A tool view gives a clause only for a settled
  non-error result (`renderCoalesced`, default-tool-view.ts), and a
  pending call a pending clause (`reading 1 file`; 4a step 3, Anton
  2026-10-21); a failed call declines with its collapsed rendering. Where the call and
  the result are separate records (`format`, the tree), the coalesced
  decision is made on the call with its result, and each part prints on
  its own record: with a clause the result record prints nothing (it is
  counted at the call); with a decline the call prints alone at collapsed
  and the result prints its own block.
- **One-line calls** print their own view line (`oneLineHeader`; the
  result summary once the result is in). `format messages`' aligned
  `[Bash cmd → 3L, 45B]` lines go. Bash coalesces only if its view gives
  a clause; the default stays `tool:Bash=collapsed`.
- **The tree carries a coalesced tool element on the call row** (as the
  TUI places a tool item at its call). The call row renders the call with
  its looked-up result; the result row's element for that call adds
  nothing when the call gave a clause.
- **Shared code**, in src/view/element-view/: `RenderableElement` (moved
  from entry-view's `EntryElement`), `assistantElements` (an assistant
  message's elements, used by the entry view and `format`) and
  `coalescedLine` (the merged run text, used by the TUI, `format` and the
  tree). The TUI keeps its own components: it splits a message across
  components and streams, so it shares the element views and
  `coalescedLine`, not `assistantElements`.

## Phases

1. **4a, runs in `format`** (stage-4-folds/4a-format-runs.md): the shared
   code above; `format messages` runs from the views' clauses; its own
   run code and `messageLevel` go.
2. **4b, tree fold rows**: consecutive rows whose shown elements all give
   clauses or render nothing fold into one row (glyph `⋮`, the run line,
   the run's first uuid). A run spans only a straight chain; a fork or
   merge point, the current leaf, or a row with a body ends it.
   `treeLines` builds the call id → result lookup in its existing pass.
   Open: fold rows in interactive `/tree`, where rows are selection
   targets (cursor, leaf highlight, picking a relinked occurrence); today
   `/tree` rounds every level to one-line. With it: `/tree` search
   filters and shows rendered node `DagLine`s (`filterLines` matches
   labels already cut to the terminal width; the search view is those
   lines without their graph); decide whether it should search rows
   instead.

Deferred to stage 5 (toggles) in the parent overview: ctrl+o and
ctrl+shift+o as level steps, ctrl+t for thinking, "expand folds".

## Non-goals

- A result row that renders only the result, without its call (Anton's
  follow-up, after stage 4).
- Toggles (stage 5).

# IMPLEMENTATION IDEAS

- 4b needs an entry rendering to expose its elements' clauses; the
  EntryView `render` → `ViewRendering` change (stage 3.5) gives
  `coalescedClause` a place, but an entry has several elements. Settle in
  4b's spec.
- 4b: a thinking clause's amount needs the entry's thinking seconds (its
  timestamp delta), as `format messages` computes it.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-10-18: preliminary notes from stage 3's review (this file's
      first version).
- [x] 2026-10-20: derisked with Anton (phases, the tool element as call
      plus result, call-row placement in the tree, views' phrases,
      one-line calls on their own lines); toggles moved to stage 5.
- [x] 4a: stage-4-folds/4a-format-runs.md, implemented and reviewed
      2026-10-20, then reviewed by Anton. Decision that 4b inherits:
      where call and result are separate records, lines after a pending
      coalesced call are held until its result decides, and a held call's
      result is placed after that call (Anton, 2026-10-20).
- [ ] 4b: spec after presentation-policy/elements-as-data.md, which
      moves every sink onto elements first.
