# Bang commands (`!cmd`)

clauctl doesn't send bang commands yet. What follows is the starting point
for implementing them (findings of 2026-11-26, SDK 0.3.280).

## What claude records

A native `!ls` (session 7e255de4 in this repo's project dir) writes two
bare user entries, with no assistant turn between them:

1. `<bash-input>ls</bash-input>`;
2. `<bash-stdout>…</bash-stdout><bash-stderr></bash-stderr>`, whose
   `parentUuid` is the input entry's uuid.

No `<local-command-caveat>` entry precedes them (in that session one
precedes `/login`, not the bang command). claude's TUI shows `! ls`, then the full output
under `⎿`.

## How to do it through the SDK

The CLI doesn't run bash for an SDK host:

- A `!`-prefixed text prompt is an ordinary prompt. Pushed mid-turn, it
  steers like any other text: a `queued_command` attachment with
  `commandMode: "prompt"`, then a queue-operation remove with reason
  `absorbed_mid_turn` (observed while derisking step 5b; no keeper test).
- The host runs the command itself, then appends the two messages above
  as `SDKUserMessage`s with `shouldQuery: false`. sdk.d.ts
  (`SDKUserMessage.shouldQuery`): "When false, the message is appended
  to the transcript without triggering an assistant turn. It will be
  merged into the next user message that does query."
- sdk.d.ts calls this route "CCD bash mode", in the comment on
  `resumeSessionAt`'s fork guard: such appends "persist as bare user
  entries, so a fork point that leaves one in the discarded range
  refuses. Fork at or after your own last append." clauctl's fork and
  rewind must respect this.

## What the TUI already does

The transcript renders the native entry shape. The output attaches under
its input by `parentUuid`: see the bash passthrough test in
src/tui/transcript/transcript.test.ts. To compare with claude,
`node scripts/tui-parity/capture.ts --session <file.jsonl>` renders a
recorded session. clauctl shows `❯ ! ls`, then `⤷  21 lines` collapsed,
where claude shows the full output (decided: diff-catalog's
bash-passthrough row).

## Open questions (answer each with a tests/sdk keeper)

- Does the CLI echo a `shouldQuery: false` message on the stream (as a
  `user` frame, or as a replay)? With which uuid, and does the file entry
  keep the host's uuid?
- Does the host set the output's `parentUuid`, or does the CLI chain it
  to the previous entry? The TUI relies on the output's parent being its
  input.
- With no querying message after them, are the appends written to the
  file at once, or only when the next querying message merges them?
