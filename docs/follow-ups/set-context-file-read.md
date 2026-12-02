# set-context re-reads the whole session file

## The design question

Should the context tree record enough about each entry that `set-context`
validates a request without reading the session file? Anton is undecided
(2026-12-02): it means the context tree tracks facts it does not need for
its own job. Nothing is known to be slow today.

## What happens now

On every request the set-context handler
(`src/core/protocol-server/set-context.ts`) reads every entry of the file
from disk: `entriesByUuid(tracker.payloads(tracker.uuidsAfter(undefined)))`.
The session tracker keeps only byte ranges, not payloads; the handler's
comment names indexing pairings and message ids in the tracker as a
possible optimization.

`normalizePreservedUuids(requested, byUuid)` then uses the entries for:

| Need                                                           | Scope                             |
| -------------------------------------------------------------- | --------------------------------- |
| which uuids exist (`invalidRelinkReason`)                      | whole file                        |
| results under each call entry (`resultsByCallUuid`)            | whole file                        |
| assistant entries per API message id (`entriesByApiMessageId`) | whole file                        |
| is it a tool call, a tool result, thinking-only                | each requested or pulled-in entry |
| its `parentUuid` (a result's call entry)                       | each result                       |
| its tool call ids (`toolCallIdsOf`)                            | a rejection message only          |
| whether an assistant has an API message id                     | each placed assistant             |

The two whole-file maps come from `apiMessageIndex(entries)`
(`src/core/tree/api-message-index.ts`), whose only other caller is the
test-only oracle, `src/loader-oracle/loaded-context.ts`.

The tracker's `ContextTreeBuilder` (`src/core/tree/context-tree.ts`)
already sees every entry once, with its payload, and the handler already
holds `tracker.contextTree`. `ToolGroupLinearizer` follows the same
call/result and message-id relations while a group is open and keeps
nothing afterwards.

## Options

1. **Leave it.** One file read per set-context request.
2. **Index only.** The context tree builds the `ApiMessageIndex` in its
   pass and `normalizePreservedUuids` takes it as a parameter. Saves one
   in-memory loop; the file read stays, because the per-entry rows of the
   table still need payloads. Worth doing only as a step towards option 3.
3. **Per-entry facts too.** The context tree (or the tracker's entry
   index) also records, per entry, the kind facts in the table, so the
   handler reads nothing, or reads only the requested entries by range.
   This is the design question above.

## Agreed if option 2 or 3 is taken (Anton, 2026-10-20)

- The index is separate from `parentMap`: call/result and message-id
  relations are relations of the file (raw `parentUuid`, `message.id`),
  which is what the CLI loader groups by, not context-parent relations.
- The oracle keeps its own whole-file `apiMessageIndex(entries)`, moved
  into `src/loader-oracle/`: it exists to check the context tree
  independently.

## Open

- `ContextTree.excluded` already holds a nearby judgement ("entries no
  normalizePreservedUuids-accepted list can contain"). It is not the same
  rule: it also holds display-only rows, it does not exclude an open
  group's unanswered call while live, and its thinking-only rule is about
  the file while normalization's is about the requested list. A spec
  should say whether normalization can lean on it.
- A cheaper variant of option 3: read by range only the requested and
  pulled-in entries, with the index supplying the whole-file relations.
  Check whether the existence check and pull-in can run before any read.
- `apiMessageIndex` keeps the first occurrence of a duplicated uuid and
  skips uuid-less entries; verify `ContextTreeBuilder.place` agrees before
  sharing its pass.
- Whether the display tree, and through it the TUI, should receive the
  index to group tool results with calls. Anton raised it; no concrete
  need was named.
