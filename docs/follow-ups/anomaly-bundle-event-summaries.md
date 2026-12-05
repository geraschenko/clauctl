# Widen the anomaly bundle's event summaries

An anomaly bundle (`<agent dir>/anomaly-<timestamp>.json`, written by
`AnomalyRecorder` in src/core/protocol-server/anomaly-bundle.ts) keeps the
last `ANOMALY_CONTEXT_EVENTS` events of both streams as context. `summarize`
reduces each event to an `EventSummary`: for `sdkFrame` and `sessionEntry`
it keeps type, subtype, uuid, session id, the API message id and (entries)
the parent link; for every other event kind it keeps the kind alone.

That is too little to read a bundle without the live agent. Diagnosing the
`awaiting-anchor` anomalies of agent 55d08c1e (2026-12-04) needed the session
file itself: the bundle showed that a `userMessageQueued` and a
`contextChanged` had happened, not which prompt or which head.

## Decided (Anton, 2026-12-05)

- **A bundle holds no sensitive information**, so that a user is comfortable
  sharing it: identities and metadata, never content (prompt text, tool
  input and output, file paths inside content). It must still hold enough
  to understand the anomaly. The sdk-surprises spec
  (docs/specs/presentation-policy/elements-as-data/sdk-surprises.md,
  phase 1) adds a comment stating this at the bundle writer, and its
  `unknown-frame` anomaly follows it: the detail names the frame's type,
  subtype, uuid and field names.
- The current summaries are arguably too restrictive; widening them is this
  follow-up, not part of that spec.

## Open

Which fields each event kind keeps. Candidates, all identities or metadata:

- `userMessageQueued`, `userMessageDequeued`: the prompt's uuid (the node
  the merge relates to an entry and a frame), never its text.
- `contextChanged`, `sessionFileChanged`, `querySessionChanged`,
  `sessionAppended`: the uuids, session ids and head they carry.
- `scanComplete`, `compactSent`, `interruptSent`, `controlApplied`,
  `shutdown`: whatever they carry besides content (check each type in
  src/core/protocol/; `controlApplied` may hold a model name or a mode,
  which is metadata).
- `trackerAnomaly`: the earlier anomaly's kind and detail (details are
  already written to be shareable).
- `permissionRequested`, `permissionResolved`: the tool-use id and tool
  name; the tool input is content.
- Entries: `isCompactSummary`, `isSidechain`, `toolDenialKind`, the
  `timestamp`, and for attachments the attachment type. These decide
  classification and would have shown the auto-compact attachments
  directly.

A shape to consider: an allowlist per event kind in one exhaustive switch,
so that a new event kind or field is a deliberate choice between "kept" and
"content", rather than a denylist that leaks whatever is added later.

Also open: whether the bundle's `state` snapshot (an `AgentState`) holds
content today (queued prompt text, pending permission inputs). Verify by
reading `AnomalyRecorder.write` and one real bundle; if it does, the same
rule applies to it.
