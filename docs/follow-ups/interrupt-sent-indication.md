# Show that an interrupt was sent, until it takes effect

Anton (review of step 6a, commit 5f9280b0, comment in
src/tui/interactive-mode/interactive-mode.ts at `renderArrival`): after
pressing escape nothing visibly changes until the turn ends, so he mashes
escape. He wants an indication that appears when the interrupt is sent and
disappears when it resolves.

## Current state

- The TUI's `interrupt()` (interactive-mode.ts) sends the `interrupt`
  request and ignores failures.
- The daemon emits `interruptSent` (src/core/protocol/agent-event.ts), a
  hub-stamped node on `query`.
- The fold leaves `activity` unchanged at `interruptSent`
  (src/core/agent-state/next-agent-state.ts: "the transition happens at
  the terminating `result`"); `AgentState` records nothing about an
  interrupt in flight, so a client attaching between the two cannot know.
- `renderArrival` draws nothing for `interruptSent`; no notice exists for
  it (src/view/element/notice-builders.ts returns `[]`). The CLI's
  interrupt marker in the session entry draws the "interrupted" line once
  the turn has ended.

## Decided

- The indication is wanted, and it goes away when the interrupt resolves.

## Open

- Where it shows: the activity line (the spinner's text becoming
  "interrupting…") or a transient line in the pending part. The activity
  line already disappears when the turn ends, which gives the "goes away"
  half for free.
  Anton: I like changing the spinner text to "interrupting…"
- Whether the fact lives in `AgentState` (an `interruptPending` the fold
  sets at `interruptSent` and clears at the terminating `result`), so
  every attached client and `clauctl status` see it, or only in the TUI
  that pressed the key. A pending ask is interruptible while the main
  loop is idle (interactive-mode.ts, the ask's `interrupt` binding):
  check what ends that interrupt, since no `result` may follow.
  Anton: good idea. yeah, the fact should live in AgentState.
- Whether repeated escapes should send repeated interrupts while one is
  in flight.
  Anton: no. Do they now?
  Yes: `interrupt()` sends a request on every press, with no guard.

## Sketch

1. Verify with an SDK test what follows an interrupt in each case (turn
   running, ask pending while idle, nothing running) and pin it in
   tests/sdk/.
2. Add the in-flight fact to the fold, cleared by what step 1 found.
3. Draw it in the activity line.
