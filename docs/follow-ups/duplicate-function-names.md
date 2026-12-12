# Audit of duplicate top-level function names

Origin: Anton's review of the session totals (2026-12-12). The agent
wrote a private `isRecord` in `cost-state.ts` although
`src/core/generated/util.ts` exports the same function, and kept it
after a reviewer flagged it. Anton has corrected this kind of copy
several times. The global rule "Upstream shared things" did not stop
it.

What was measured: product code (`src`, without tests and `generated/`)
declares 16 top-level function names more than once: `asEntryId`,
`asSessionId`, `assistantEntry`, `boundaryEntry`, `dequeued`,
`historyNode`, `isQuerying`, `markContinuedThinking`, `render`,
`showAtLevel`, `shownElement`, `shownTool`, `subscriptionNode`,
`summary`, `summaryEntry`, `userEntry`. Tests add more (two
`resultEvent` helpers).

Proposed:

- Audit the 16: each pair is a copy to merge into a shared place, or two
  different things of which at least one needs a more specific name.
- A presubmit check that top-level function names in product code are
  unique across the repo. Its message names the existing function and
  its file. Globally unique may prove too strong; the audit will show.
- Prose that says where the shared helpers are. Nothing in this repo
  says that `src/core/generated/util.ts` holds them. Its "DO NOT MODIFY"
  header forbids editing the file here, not importing from it.

Open questions:

- Whether tests and fixtures are in scope.
- Whether the check also rejects a function named like a field of a
  protocol type. Such a selector forces its callers to find a second
  name for the value (`docs/specs/cache-timer.md`, ATTENTION LOG 7).
- Whether the check covers the names of `generated/` exports only (the
  copy that started this) or every name.
