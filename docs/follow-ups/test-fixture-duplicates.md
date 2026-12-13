# Test builders repeated across test files

Origin: the audit of duplicate function names (2026-12-12). Anton chose
the rule that a top-level function may not have the name of a function
another file exports; `scripts/code-transformation/exported-function-names.ts`
enforces it in `npm run ready`. Functions no file exports may still
share a name, and in tests many do. Anton: "the duplicate names in tests
are likely an indication that some fixtures need to be extracted."

What was measured after the audit: 61 top-level function names are
declared in more than one file, at 208 sites, nearly all in tests. The
largest:

- `userMessage` ×21, `entryId` ×15, `assistantFrame` ×4, `promptEntry`
  ×4, `summaryEntry` ×5, `preservingBoundaryEntry` ×3 across `src`
  tests.
- `runSession` ×11, `hasToolUse` ×5, `userEntryIndex` ×3,
  `userEntryText` ×3 in `tests/sdk/`.
- `runCommand` ×4 in the command tests.

To list them again, scan every top-level function declaration under
`src`, `scripts` and `tests` and group by name (the check's
`topLevelFunctionSites` does the scan).

Not candidates:

- `summary` ×8 in `src/view/element-view/attachment-view/` and `render`
  in two view files. Each is its file's private body for one role; the
  file is the namespace.
- `main` ×6 in scripts.
- One-word helpers that only share a word (`run`, `line`, `lines`,
  `text`, `context`).

## Where entry builders stand

Session-entry builders are in `src/core/session/entry-fixtures.ts`. Its
file comment states the design every shared builder should follow: one
optional argument of overrides, spread over defaults that resemble a real
file. Use that shape for a builder moved into any `*-fixtures.ts`.

Entry builders still local, to check against the shared ones:

- `promptEntry` ×4 (one in
  `src/view/element/transcript-elements.test.ts`).
- `anchoredBoundaryEntry` in `src/tui/transcript/transcript.test.ts`
  stays: a preset over `boundaryEntry` that pairs with the local
  `boundaryFrame`.
- A `queued_command` attachment entry is built by hand in 8 test files
  (`grep -rl 'type: "queued_command"' src --include=*.test.ts`) and has
  no shared builder. `queuedCommandEntry` in
  `src/core/session/file.test.ts` is the smallest one.
- An override the test never reads (a uuid, a text equal to the
  default) is noise. The `src/core/session/` and
  `src/core/protocol-server/` tests are swept; the rest are not.

## Proposed for the rest

- For each repeated builder, compare the bodies. Identical ones move to
  the `*-fixtures.ts` beside the type they build
  (`src/core/session/entry-fixtures.ts`,
  `src/core/agent-state/agent-event-fixtures.ts`, `src/core/id-fixtures.ts`,
  `tests/sdk/session-fixture.ts`). Ones that differ keep a local name
  that says how.
- The audit renamed some local builders only to free the exported name
  (`autoStampedQueued` and `autoStampedFrameEvent` in
  `agent-state.test.ts`, `bareUserEntry` in `transcript.test.ts`). Check
  whether each can use the exported fixture instead.

Open questions:

- Whether the check should also reject a function named like a field of
  a protocol type. Such a selector forces its callers to find a second
  name for the value (`docs/specs/cache-timer.md`, ATTENTION LOG 7).
- Whether a second check should reject any name declared in more than
  some number of test files.
