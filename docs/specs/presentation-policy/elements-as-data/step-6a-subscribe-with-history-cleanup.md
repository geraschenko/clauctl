# Cleanup after the subscribe-with-history review

Anton reviewed the implementation of
[step-6a-subscribe-with-history.md](step-6a-subscribe-with-history.md)
in commit ebde4130 (`git show ebde4130`), as `TDC:` comments at the lines
they concern. This doc sorts those comments into tasks and records what
was decided in chat on 2026-12-06. Each task removes the `TDC:` comments
it resolves. The tasks are children of tg task 190b; its report is
rewritten when they close, so that task 6261 can start from it alone.

## Decided

- The two rule-2 `onInvalid` checks are deleted (done). "owns two
  history entries" stays: the CLI could write two `queued_command`
  attachments with one `source_uuid`. Its message names both entries.
- `pendingEvents` returns events in strict arrival order. The caller has
  a stream of events and wants those that have not become resolved nodes
  yet; nodes are not its concern.
- `subscribe` answers `SubscribeResponse { seed }`;
  `SubscribeWithHistoryResponse` extends it with `historyEntries`. Not
  one type with an optional `historyEntries`: its presence would depend
  on the request sent.
- The protocol client names only protocol types: `SessionEntry` is
  exported type-only from the `core/protocol` barrel, and the
  `core/protocol-client` to `core/session` edge is reverted.
- No ESLint `id-length` rule. Short names spread by imitation of the
  file an agent edits, so the fix is to remove the precedents.
- The A1 test keeps subscribing from inside an event's delivery; its
  comment has to say what is being tested.

## Tasks

### 1. Buffer: arrival order and small fixes (tg 4beb618a)

- `pendingEvents` in arrival order, with a test in which a node's
  session event arrives after another node's query event while both
  pend. One arrival-ordered list per session is the likely shape, with a
  node's events found in it.
- The slot name is not built from a string (`${stream}Event`): an
  exhaustive switch from stream to slot, so the rename in
  docs/follow-ups/stream-naming.md fails to compile if it misses it.
- `report` names the result of the delete (`wasPendingAtSeed`) and
  handles the `pendingAtSeed` case first.
- "owns two history entries" names both entries' uuids.
- `ReportedNode` (tests/harness.ts) is derived from `ResolvedNode`.

### 2. Subscribe response types (tg ad640e41)

- `SubscribeResponse` and the extending `SubscribeWithHistoryResponse`,
  on the daemon and the client. Then `PendingSubscribeRequest.seedOf`,
  the generic on `openSubscription` and the union return of
  `captureResponseData` have no reason to exist. docs/protocol.md.
- `SessionEntry` through the protocol barrel; revert the DAG edge.
- The "Response data:" comments in messages.ts: see
  docs/follow-ups/protocol-response-types.md. This task only keeps the
  two subscribe comments true.

### 3. The A1 test and the names around it (tg 4f90d302)

- Rewrite "subscribe-with-history answers the entries the seed has
  observed" (request-handlers.test.ts): a helper that takes the fixture,
  subscribes and asserts on the spot; no `answers` list. A test name
  that does not say "answers the entries". A comment that says what is
  tested and why the subscribe happens inside a delivery.
- Names: `f`, `written`, `handling`, `record`, `observed` in that file
  (the whole file, not only the two new tests); `pending` in
  protocol-client.ts (`pendingRequests`, `pendingRequest`).

### 4. Comments in the 190b diff (tg 45643858)

Rewrite for a reader who needs to use the symbol: `entryOwnerNode`, the
buffer constructor, `forgetSessionStream`, `resolvedNodeEvents` (no "query
first"), decision 2 of step-6a-review.md. Delete the two constructor
comments in `InteractiveMode`. `rebuildTranscript`'s doc says what it
does, not who calls it. Then read every other comment the 190b diff
added (`git diff a25861c ebde4130 -- src`) with the same eye.

### 5. Short-name audit (tg ce27d1c6)

Find one-letter and abbreviation names across src, tests and scripts
(`const f = fixture(t)` is the pattern that started this) and rename
them. `t` (node:test's context) and `n` (the fixture files' index,
defined in their headers) were kept by task 161c; say in the report
whether they should stay.

## Follow-ups (docs, not tasks)

- docs/follow-ups/protocol-response-types.md
- docs/follow-ups/prose-audit.md

## WORK LOG

- 2026-12-06: doc and follow-ups written; 190b reopened (`inProgress`)
  with the five tasks as its children, all `open`. Task details quote
  the section titles without the tg ids. Nothing implemented yet apart
  from the deletion under "Decided". Not yet run after that deletion
  and the docs: `npm run ready`.
- When all five close: rewrite 190b's tg report from
  step-6a-subscribe-with-history.md's WORK LOG and this doc so that
  task 6261 can start from it alone (Anton rewinds to the start of 190b
  to work 6261), then close 190b.
- 2026-12-06: `npm run ready` passes.
- 2026-12-06: task 1 (4beb618a) done. The buffer keeps one
  arrival-ordered `pendingEvents` list per session and `report` takes a
  node's events out of it; `nodeEvents(events)` (resolved-node.ts) puts
  each under its stream with an exhaustive switch. `PendingNodes.nodeEvents`
  is gone, so task 4 has no comment to rewrite there. Finding: a node
  holding both its events resolves in the step that brings the second,
  so the node-grouped order differed from arrival order only while one
  step's nodes were being reported (the mode's rebuild reads
  `pendingEvents` there). The test reads it from the callback for that
  reason. The spec's friction 4 had accepted the node-grouped order; it
  is marked removed.
- 2026-12-06: the wording for Anton's global CLAUDE.md is settled and
  in that file.
- 2026-12-06: task 2 (ad640e41) done. `SubscribeResponse { seed }` and
  the extending `SubscribeWithHistoryResponse` (messages.ts, barrel).
  Daemon: `captureResponseData: () => SubscribeResponse`. Client:
  `PendingSubscribeRequest` and `seedOf` are gone; the dispatcher reads
  `.seed` of the response whose id is `subscribeRequestId`.
  `openSubscription` returns the base `SubscribeResponse`, and
  `subscribeWithHistory` casts it to `SubscribeWithHistoryResponse`. The
  request/response pairing stays unchecked until the whole-protocol map
  (docs/follow-ups/protocol-response-types.md, which records the
  two-entry map tried here and removed). `SessionEntry` comes
  through the protocol barrel; the dependency-cruiser edge is reverted.
  Six test fakes that answer `subscribe` now answer `{ seed }`. Left for
  task 3: the `pending` naming `TDC:` in protocol-client.ts.
- 2026-12-06: task 3 (4f90d302) done. The A1 test is "subscribe-with-history
  returns exactly the entries already emitted as events, at every event
  of a scan and a drain". It compares whole entries on the spot through
  `assertHistoryIsEmittedEntries`, and `subscribeWithHistory(fixture)` is
  a module-level helper. Its comment says why the subscribe happens
  inside a delivery: a real subscribe never lands between two entries of
  one synchronous run, and the test checks those points too. Names in
  request-handlers.test.ts: `createFixture(t)` returns the `fixture`;
  `connectionLines`; `subscribeResult`; fixture fields `pushedMessages`,
  `persistedOptionsWrites`, `emittedEvents`. Beyond the five names the
  task lists, the file's other adjective and verb locals are renamed too
  (`permissionResult`, `allowResult`, `denyResult`, `applyCalls`,
  `controlApplied`, `appendedBoundary`, `firstBoundary`, `…Response` for
  the promises `handle` returns: Anton, 560cd81b), so the file holds no precedent for them. Left
  for task 5: `sid`, and the entry names `u1`, `a1`, `p1`.
  protocol-client.ts: `pendingRequests`, `pendingRequest`.
- 2026-12-06: task 4 (45643858) done. Rewritten: the docs of
  `entryOwnerNode`, `ResolvedNode`, `PendingAtSeedResolvedNode`,
  `resolvedNodeEvents` (no "query first"), the buffer class, its
  constructor, `observe`, `nodesPendingAtSeed`, `forgetSessionStream`,
  `subscribeConnection`, `SessionTrees.apply`, `subscribeWithHistory`,
  the `subscribe-with-history` request comment, and in `InteractiveMode`
  `rebuildTranscript`, `renderHistory`, `onResolvedNode` and
  `isUnidentifiedNode`. Deleted: the two constructor comments in
  `InteractiveMode`. Decision 2 of step-6a-review.md is a list of short
  sentences. Found beside the listed comments: request-handlers.ts cited
  the A1 test by its old name; it cites the current one. `TDC:` comments
  left in src are task 6261's (interactive-mode.ts `onResolvedNode`,
  transcript.ts, behind-buffer.test.ts) and task 0455's (harness.ts,
  session-state.ts).
- 2026-12-06: task 5 (ce27d1c6) done. Names changed in 40 code
  files through TypeScript's rename (the language service, so each
  rename follows the symbol). No declaration of one or two letters
  remains in src, tests or scripts outside the kept conventions: `t`
  (node:test's context), `i` (loop index), `n` (the number of a
  numbered fixture, as in `uuidN(n)`), `(a, b)` of a comparator,
  `[r, g, b]` colour channels, `fn` (a callback parameter), `fd`, and
  the words `id`, `ui`, `fs`, `ok`, `to`, `at`, `ms`. `sid` is
  `sessionId` in all ten files that had it. Entry variables named `t`
  shadowed the test context in four tree tests; they have names now.
  Not renamed: the numbered entry names (`e1`, `u1`, `a1`, `u2a`, `d2`),
  one family used by every tree test; generated files; `dir`, `ref`,
  `env`, `char`. tests/sdk files were renamed and type-check; no live
  run (renames only).
- 2026-12-06: all five tasks closed. 190b's tg report is rewritten for
  task 6261 and 190b is closed.
- 2026-12-06, after Anton's review of task 5 (6fbc0fed): 96 `key: key`
  properties are shorthand, kept by ESLint `object-shorthand`
  (eslint.config.js). The two scripts of task 5 are in
  scripts/code-transformation/ with a README (`rename.ts`,
  `short-names.ts`); short-names.ts reports nothing on the current tree.
