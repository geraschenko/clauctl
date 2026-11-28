# A cursor from `clauctl prompt -d`

An agent that sends a message with `prompt -d` wants to read the receiver's
response later with `clauctl tail -t <id> --since <cursor>`. Today `-d`
prints nothing, so the sender has no cursor. Anton noticed this on
2026-11-28 while confirming the new clauctl skill
(`~/git/geraschenko/skills/clauctl/SKILL.md`, `frictions-and-ideas.md`).

## Decided (Anton, 2026-11-28)

- **`-d` prints the agent's current cursor when the prompt is accepted.**
  This is the last entry before our message. It always resolves, and `-d`
  stays fire-and-forget. The trade-off: on a busy receiver, the replay
  from it includes the end of whatever turn was running.
- **Rejected options:**
  - Printing the receipt's uuid fails until the message is dequeued (see
    below).
  - Making `-d` wait for the dequeue would block the sender on a busy
    receiver.
- **One definition of "current cursor".** It is the one
  [`wait-returns-cursor.md`](wait-returns-cursor.md) gives for `wait`: an
  entry the agent actually saw, and at a compaction or `set-context`
  boundary the boundary's `anchorUuid`. Task 1d73fbdd needs a way to query
  the current cursor, and `-d` reuses it.

## Current state

- **`-d` output.** `promptCommand` in `src/commands/prompt.ts` calls
  `submitPrompt` and discards its result. The file's header says `-d`
  prints nothing because "the receipt is internal". A streamed prompt (no
  `-d`) ends with a `[cursor: <uuid>]` line (`docs/specs/prompt-parity.md`).
- **Why the receipt's uuid won't do.** The receipt's `id` is the uuid the
  daemon stamps on the message, and the message's session entry carries the
  same uuid (`src/core/protocol/agent-event.ts`, header). But that entry is
  written only when the message is dequeued, and `tail --since` throws
  `unknown entry uuid` until then (`SessionTracker.uuidsAfter` in
  `src/core/protocol-server/session-tracker.ts`).

## Open

- **Where the cursor comes from:**
  - the daemon puts the current cursor in the prompt receipt, read
    atomically with acceptance;
  - or `-d` queries it separately before submitting. Entries written in
    between are harmless: the replay shows them.
- **Output format:** the bare uuid suits scripts
  (`cursor=$(clauctl prompt -d …)`), whereas a streamed prompt prints a
  `[cursor: <uuid>]` line. Decide this together with `wait`'s output
  format.
- **No entries yet.** What `-d` prints for an agent whose session has no
  entries (a fresh spawn): nothing, and `tail` without `--since` replays
  everything.
