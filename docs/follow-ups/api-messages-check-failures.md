# `capture-api-request --check` fails on two real sessions

_Written 2026-12-09 during the SDK 0.3.337 bump
(`docs/specs/sdk-updates/sdk-0.3.337.md`). Both failures reproduce
identically under SDK 0.3.332, so the bump did not cause them. Neither is
diagnosed to a fix; re-check the code before acting._

`node scripts/capture-api-request.ts <session.jsonl> --check` compares the
request the CLI builds for a session with what `toApiMessages`
(`src/core/api-messages/`) synthesizes. A plain session passes under
2.1.337 (`scripts/tui-parity/out/sessions/edit.jsonl`). Two real sessions
fail. A wrong synthesis means the context view shows an agent's context in
the wrong order or role.

## 1. The recorded role is ignored

Tracked as tg 6081191b, a subtask of release 0.2.4 (Anton, 2026-12-09:
read `renderedRole`, before the next release).

**Session:**
`~/.claude/projects/-home-anton--treehouse-clauctl-90dce5-2-clauctl/d07faaa2-fa11-414f-b70f-77f54774c29e.jsonl`
(2 failing differences).

**Symptom:** a `nested_memory` attachment ("Contents of …/CLAUDE.md")
reaches the wire as wrapped user text in `messages[18]`. The synthesis
puts it, unwrapped, into the following system message.

**Cause (read from the binary, 2.1.332 and 2.1.337):** the CLI decides
whether an attachment folds into the system message from the entry's
top-level `renderedRole` field (`"user"` or `"system"`). A type predicate
is only the fallback for entries without the field. clauctl does not read
`renderedRole`; `NEVER_FOLDED` in `to-api-messages.ts` is a static list of
twelve types. Details and the predicate's members:
`docs/derisk/api-context-view/P0-binary-read.md`, "2.1.337".

**Size:** across 4,283 recorded entries in 150 recent sessions the list
and the recorded role disagree for three types:

<!-- dprint-ignore -->
| type | recorded | `NEVER_FOLDED` predicts |
| --- | --- | --- |
| `nested_memory` | 85 user | system |
| `file` | 34 user, 4 system | system |
| `queued_command` | 45 system | user |

**Likely fix direction:** `renderAttachmentEntry` (or its caller) reads
`renderedRole` and the fold follows it; the static list stays only as the
fallback for entries without the field, extended to the predicate's
unconditional members. `SessionEntry` needs the field typed, and an SDK
fixture in `tests/sdk/api-context.test.ts` must pin it ("every assumption
names its keeper").

**To verify first:**

- Which entries lack `renderedRole` (older CLI versions; the exempted
  subset the CLI re-decides even when the field is present).
- Whether `queued_command` recorded as `system` interacts with the steer
  path (`humanTurn`, `commandMode: "prompt"`) in `to-api-messages.ts`.
- Whether `renderedInHumanTurn`, a sibling field seen on some
  `queued_command` entries, matters to the wire.

## 2. A manual compaction with a preserved segment

**Session:**
`~/.claude/projects/-home-anton-git-geraschenko-geraschenko-com/3b9dc908-83ed-41ec-8301-3388e48d57d2.jsonl`
(14 failing differences, from `messages[0]` on).

**Symptom:** the captured request starts with the compact summary ("This
session is being continued from a previous conversation…"). The
synthesis starts with content from before the boundary: the instructions
reminder, the session context, and the original prompt. Every later
message is then off by one role.

**Facts in hand:** line 54 of the file is a `compact_boundary` with
`trigger: "manual"`, `parentUuid: null`, a `logicalParentUuid` and a
`compactMetadata.preservedSegment`; line 55 is the summary
(`isCompactSummary`), whose parent is the boundary. Written by 2.1.332.

**Not yet known:** whether the fault is in the entries `--check` hands to
`toApiMessages` (`leafContext` in `src/commands/format.ts`,
`splitPromptTurn`), in the relink of the preserved segment
(`src/core/tree/relink.ts`), or in `toApiMessages` itself. Start by
listing which entries the synthesis consumed for `messages[0]`
(`/tmp/capture-api-request-<id>/split.json`). Anton (2026-12-09): the loader-oracle audit (tg def6680a,
`docs/specs/presentation-policy/elements-as-data/sdk-surprises.md`
phase 2) looks at this first; it may also be the same defect as the
auto-compact anchor (tg b558f36c). No separate task yet.

## Process gap

The bump skill's api-context step 3 asks for one real session. One plain
session passes and hides both failures. The skill now asks for sessions
that contain a `nested_memory` or `file` attachment and a compaction.
