# Entry sizes in tokens

The tree (`format tree --sizes`, `/tree`) and `format entries` show each
entry's size. Today the size is characters: the text, thinking and
tool-call input lengths, the result content, an attachment's wire texts.
Context surgery (set-context, rewinds) needs a different measure: the
tokens an entry adds to the assistant's context.

## Current state

- `entryMarks(entry, elements)` (src/view/entry-row/entry-marks.ts) gives
  `EntryRow.size`, applying the per-kind rules in
  src/view/entry-row/entry-size.ts (`assistantSize`, `toolResultSize`,
  `userTurnSize`, …).
- The sink places the size: dag-lines.ts right-aligns it, and `format
  entries` puts it in its column (decided in
  docs/specs/presentation-policy/elements-as-data/step-4b.md, Q3).

## Decided

- Token sizes get their own spec. They are not part of the elements-as-data
  steps (Anton, 2026-11-15).
- Real assistant entries always carry `usage`, which billing needs (Anton,
  2026-11-15). Token sizes can build on it.

## Open

- **Where the count comes from.** Sessions record no per-entry token
  count. The usage deltas between consecutive requests may give one
  (unverified). Each of an API message's entries carries the message's
  full usage (tests/sdk/api-message-facts.test.ts), so a delta belongs to
  the message, not to one of its entries.
- **Non-text blocks.** An image's or a document's token cost:
  docs/follow-ups/image-document-results.md asks the same question for a
  tool result's size.
- **User-side entries.** Prompts, tool results and attachments enter the
  context through the next request's `input_tokens`. Can a delta assign
  them a count?

## Tasks

- [ ] Verify the delta rule on a captured session: does the next
      request's `input_tokens` minus the previous request's total match
      the entries in between?
