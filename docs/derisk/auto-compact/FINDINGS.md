# Provoking an auto-compaction (CLI 2.1.337)

What decides when the CLI auto-compacts, read from the 2.1.337 source and
checked against the answering shim. The pinning test is
`tests/sdk/auto-compact.test.ts`. Minified names are from the 2.1.337
binary.

## The threshold (source)

- `E` = the auto-compact window less `min(model max output, 20000)`
  (`xme`; the cap is `F4r=20000`).
- Threshold = `E − 13000` (`sH`; the buffer is `xKe=13000`).
- The `autoCompactWindow` setting is an integer of at least 100000
  (`autoCompactWindow:T().int().min(_I)`, `_I=1e5`). The env form
  `CLAUDE_CODE_AUTO_COMPACT_WINDOW` treats a smaller value as 100000.
- So the lowest threshold a setting reaches is 67000.

## `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` (source, not run)

- No default. A value `p` is used when `0 < p ≤ 100` (`MSe`); 0 and
  anything unparsable count as unset.
- Threshold = `min(floor(E × p / 100), E − 13000)`. It only lowers the
  threshold: 50 gives 40000 with a 100000 window, 100 changes nothing.
- The source names it `testPctOverride`. The pinning test does not use
  it.

## What the CLI measures (run)

- The CLI takes the context size from the `usage` of the last API reply.
  A shim reply that claims `input_tokens: 90000` makes the next prompt
  compact, whatever the conversation holds. The boundary records
  `preTokens: 90026`.
- A conversation of one turn does not compact: the `status` frame carries
  `compact_result: "failed"`, `compact_error: "too_few_groups"`. Five
  turns do.
- Replies that share one message id count as one group. With one id for
  every reply the auto-compaction fails the same way, and a manual
  `/compact` preserves no segment. The answering shim therefore gives
  each reply its own id.

## What a compaction writes (run)

- Auto: boundary → `instructions` (only when a CLAUDE.md applies) →
  `session_context` → `date` → summary, one parent chain. The summary's
  timestamp is earlier than the attachments'.
- Manual: boundary → summary.
- The preserved segment of the auto case is the last reply, the new
  prompt and its `token_usage` attachment.

## Hand-crafted anchor paths (run, 2026-12-10, CLI 2.1.337)

Three files built from
`docs/derisk/compact-boundary-injection/captures/p1-fixture-pre.jsonl`
(turns U1, U2, U3), each resumed against the answering shim with
`scripts/capture-api-request.ts`. Each appends a boundary that preserves
the U2 turn, then a user entry X parented on the boundary, then the
anchor S parented on X, then one last entry. The probe files were
throwaway and are not checked in.

<!-- dprint-ignore -->
| Case | The last entry's parent | The request's messages, in order | Context tree vs loader oracle (`scripts/check-context-at.ts`) |
| --- | --- | --- | --- |
| a | the anchor S | X, S, U2 turn, last entry | agree |
| b | X, between the boundary and the anchor | X, last entry | agree |
| c | U3's reply: before the boundary, not preserved | X, S, U2 turn, last entry | disagree |

- Case a: the entries between a boundary and its anchor reach the
  context for a hand-crafted boundary too, not only for an
  auto-compaction.
- Case b: the walk never passes the anchor, so the summary and the
  preserved list are both absent.
- Case c: the CLI reattaches the entry after the preserved list, as if
  it were the anchor's child. The context tree keeps the raw parent and
  yields the whole pre-boundary history. This is divergence B of
  `docs/specs/context-tree.md` ("Compaction during an in-flight turn"),
  which no code models. A fix for it would take case c as its SDK test.
