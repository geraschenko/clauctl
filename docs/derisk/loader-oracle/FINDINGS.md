# Loader-oracle audit against CLI 2.1.337

_2026-12-09, tg def6680a (phase 2a of
`docs/specs/presentation-policy/elements-as-data/sdk-surprises.md`)._

The audit compares `src/loader-oracle/loaded-context.ts` and
`src/core/tree/relink.ts` with the session loader in the CLI bundled with
SDK 0.3.337 (CLI 2.1.337). 2.1.337 is the last version with readable
source, so this directory also archives that source.

Minified identifiers below are from 2.1.337. They belong in this
directory only.

## What is here

- `source-2.1.337/`: the loader's source, one statement per line, cut
  from the binary by `extract-source.py` (rerun it on another readable
  binary to compare).
- `tokdiff.py`: token-level diff of one region between two binaries,
  with minified identifiers ignored. `region.py`: the same as a line
  diff.
- `measure.py`: counts the shapes behind the differences below over the
  most recent session files in `~/.claude/projects`. The counts in this
  file are its output on 2026-12-10 over 400 files.
- `WORK-LOG.md`: the audit's running notes.

The stages are those of
`docs/derisk/compact-boundary-injection/FINDINGS.md`, "The load
pipeline", which stays the description of the pipeline. This file
records only where the audit confirms, corrects or extends it.

## Where each stage lives in 2.1.337

<!-- dprint-ignore -->
| Stage | Function | Archive file | Changed since 2.1.332 |
| --- | --- | --- | --- |
| 1 relink and cut | `CAr`, helper `AAr` (segment walk) | `1-relink-2-walk-3-expansion.txt` | no (it now records reattached uuids for cloud sessions) |
| 2 leaf choice | the file reader's `finish` → `nd`; the loader then takes the latest-by-timestamp member of `leafUuids` (`uY`) | `file-reader-finish-and-leaf-selection.txt` | one feature-flag check removed |
| 2 walk | `iGt`; timestamp fallback `Cgd`; trailing rows `PAr` | `1-relink-2-walk-3-expansion.txt`, `tail-row-predicates-and-timestamp-fallback.txt` | no |
| 3 expansion | `OAr`; tail chains `Xri`; tail rows `ssn`; span continuation `UIe` | same | no |
| 4 resume sanitizer | caller around `not_continued_rewind_anchor`; block filter `Qme` | `4-resume-sanitizer-caller.txt`, `4-unresolved-tool-use-filter.txt` | **yes: 63 changed token runs** |

"Changed" is the result of `tokdiff.py` between the 2.1.332 and 2.1.337
binaries. The cloud-session gap bridging (`xAr`,
`tengu_ccr_stored_gap_*`) changed too; it does not run for local
sessions and the oracle does not model it.

## Audited: stages 1 and 3, and the stage 2 walk

Read in full against the oracle. Confirmed equal, apart from the
divergences the oracle already documents (invalid preserved list treated
as a wipe; duplicated preserved uuid rejected; broken parent ends the
walk where the CLI splices by timestamp):

- the last boundary alone decides the relink and the cut; a last
  boundary without metadata is a wipe;
- the chain rewrite, the anchor's other children moving to the preserved
  tail, and the reattach of a user or assistant row whose parent was cut;
- span continuation (`continuesGroupSpan` equals `UIe`) and the splice
  order by file index.

### Differences found

<!-- dprint-ignore -->
| # | Source behaviour | Oracle | Seen in 400 recent sessions | Wire-checked |
| --- | --- | --- | --- | --- |
| D1 | After the walk, `PAr` appends the leaf's descendants that are not user or assistant rows (attachments, system rows). Under a flag it walks depth-first with siblings in timestamp order; otherwise breadth-first, then sorted by timestamp. | Drops every row after the last user or assistant row. | 157 files have such a row under the leaf (mostly `turn_duration` and `token_usage`); 19 end with attachments after a prompt | p22: confirmed |
| D2 | "Before the boundary" compares positions in the uuid-keyed map, so a re-persisted uuid counts at its FIRST occurrence. | Uses the LAST occurrence. | 0 whole files; 2 old files at earlier prefixes (see "D2 in real files") | no |
| D3 | A boundary with `preservedSegment` and no `preservedMessages` relinks by walking `tailUuid` → `headUuid`. | Treats it as a wipe (documented in the file comment). | 0 (2.1.332 and later write both fields) | p1e, earlier |
| D4 | Expansion also takes a tool result whose parent does not hold its call. It finds the call's row through `sourceToolAssistantUUID` or the call id, and takes the result only when the call has no result in the context yet. Behind `tengu_foamy_spring`, which defaults to on. | `apiMessageIndex.resultsByCallEntryId` indexes a result under its parent only. | 0 of 61,844 tool result rows | no |
| D5 | Expansion recovers tail chains under on-chain tail rows inside a group's span and inserts each chain right after its row ("anchored"). | Looks for tail chains only under the group's calls and results, and places them by file index. | 2 files (a count on the raw parent chain) | no |
| D6 | Rows with `isVirtual` (a tool call or result the CLI synthesized) count as tail rows and continue a span. | Does not read `isVirtual`. | 0 files hold `isVirtual` | no |
| D7 | The walked chain includes the boundary row itself (the walk stops after a row with no parent). | Ends the chain before the boundary. | every compacted file | harmless: a boundary sends nothing |
| D9 | Leaf choice: a `last-prompt` checkpoint beats the last row when the last row does not descend from it (see "Leaf choice"). | Always starts from the last surviving row. | 1 file, written by 2.1.258 | p23: confirmed |
| D10 | Stage 4 keeps every unanswered call after the last turn opener (see "Stage 4"). | Keeps only those of the last response; drops the others. | 0 files; 2 have open calls, all in the last response | no |

Decided with Anton (2026-12-10): fix D1, D2 and D5 in the oracle; D1
after its wire check. D3, D4, D6, D9 and D10 stay documented divergences:
no current writer produces the shapes, or the count found none. The
oracle's file comment lists them.

State of the fixes (`src/loader-oracle/loaded-context.ts`):

- **D1** done: `trailingRows` appends the leaf's descendants, depth-first
  with siblings in timestamp order. That is the flagged mode of `PAr`; its
  flag (`acn`) defaults to on. The trimming in `loadedLeafContext`
  (`context-check.ts`) is deleted. The product needed no change.
- **D2** done in the oracle: a uuid counts at its first occurrence, for
  rows and for the boundary. The product needed no change:
  `SessionTreeBuilder` is first-wins, so a copy never moves a row.
- **D5** done in the oracle: a tail chain under an on-chain tail row of
  the span goes right after that row. The product linearizer
  (`tool-group-linearizer.ts`) already admits a tail row under any group
  row, in file order. Whether it needs a change for D5's order was not
  examined; the two real D5 files were not checked one by one.

## D2 in real files, and the reader of files over 5 MB

No whole file of the 400 has a copy of a row after its last boundary line,
so a resume of any of them loads the same context under first or last
occurrence. Two old files have the shape at earlier prefixes, both a
rewind past a compaction that the CLI materialized by writing copies:

- **459fef4e (2.1.280).** After a boundary that preserves one row, the CLI
  wrote 214 copies of the chain before the compaction, then the new prompt
  under the last copy. Last occurrence keeps the copies: the context is the
  214 rows and the prompt. First occurrence cuts them, and the prompt is
  reattached to the preserved tail: summary, preserved row, prompt.
- **8d56d531 (2.1.220).** The CLI wrote a copy of an earlier boundary with
  its summary, preserved row and chain. Last occurrence makes the copy the
  last boundary. First occurrence leaves the boundary where it first
  stood, so a later boundary cuts every copy.

The source has two readers. Files up to 5 MB (`pIe` = 5242880) fill a
uuid-keyed map with `set`, so a uuid keeps the position of its first copy
and the payload of its last: first occurrence. Files over 5 MB go through
a streaming reader (`zIe`) that handles boundary lines by their byte
offset. It was read only in part. That it keeps the rows after the last
boundary line, copies included, is an inference from the two files above
and from the purpose of the copies; it is not archived and not
wire-checked.

Decided with Anton (2026-12-10): the oracle follows the small-file
reader. A 2.1.332 rewind past a compaction wrote no copies (session
3b9dc908), so the shape belongs to old files, and clauctl changes context
through a boundary. With this, `check-context-at` reports the prefixes
after such a rewind in those two files (about 1,100), where the context
tree follows the raw parent. That is the open decision "A native rewind
past a compaction" in `docs/specs/context-tree.md`.

## What the D1 fix changed over the 400 files

`scripts/check-context-at.ts` over the 400 files, before and after D1 and
D5: mismatching prefixes fell from 9,792 to about 7,400 (the sweep ran
with D2 in; its 1,138 prefixes in the two files above are subtracted),
most of the fall in four large files (one from 1,892 to 160). The
trimming had hidden nothing; it had been wrong where a group's tail rows
trailed the leaf. New reports, all understood:

- A file with no user or assistant row: the loader has no leaf and loads
  nothing, the tree's leaf is the last system row. `leafContextMismatch`
  now compares such a file as empty.
- A prefix that ends at a `model_refusal_no_fallback` row (1 prefix in 1
  file): the loader takes it as a row trailing the leaf, the tree marks
  it display-only. The next row written is always the API-error reply.
- Files from old versions that wrote a row before its parent (2.1.220,
  2.1.309): the rows trailing the leaf now reach into such a row.

The sweep is quadratic in file length and takes minutes of CPU. Run it on
named files, not on all 400.

D1 is the one that changes a presented context on files that occur: a
session that stopped after a prompt and its attachments, before any
reply, resumes with those attachments in context. The oracle and the
context tree both leave them out, so `check-context-at` cannot see the
difference.

## D1 on the wire (p22)

`docs/derisk/compact-boundary-injection/p22-trailing-attachments.mjs`
resumed the p1 fixture twice under CLI 2.1.337, with rows appended under
the leaf (report: `captures/p22-report.json`).

- **An unanswered prompt, then a `token_usage` attachment.** The
  attachment's text reached the request, in the same user message as the
  prompt and before the prompt's text. The CLI then added an assistant
  message "No response requested." and persisted it as a row whose parent
  is the attachment.
- **A `token_usage` and a `queued_command` attachment under the last
  reply.** Both reached the request as one user message after the reply,
  in chain order. The new prompt's text joined that message.
- **The text sent is the row's stored `rendered` field.** The payload
  (`attachment.used`, `attachment.prompt`) was not rendered again and did
  not reach the request.
- **The next row parents on the last trailing row**, not on the last
  user or assistant row. After a resume the trailing rows are ordinary
  ancestors.

So the loaded context ends with the trailing rows, as the source says.
`ContextTree.leaf` is already the last row of the file, and
`contextAt(leaf)` already holds the trailing rows. What leaves them out
is the oracle, and `loadedLeafContext` in
`src/loader-oracle/context-check.ts`, which trims the tree's path to
match the oracle.

## Order of boundary, attachments and summary

The loader does not reorder them. The walk follows `parentUuid` from the
leaf up to the boundary (whose parent is null) and reverses.

- **Manual `/compact`** writes boundary → summary → later rows. Loaded
  order: summary first.
- **Auto-compaction** (2.1.280 file evidence in the sdk-surprises spec)
  writes boundary → `instructions` → `session_context` → `date` →
  summary, chained in that order. Loaded order: the three attachments,
  then the summary. The relink touches only the preserved uuids and the
  anchor's other children, so rows between the boundary and the anchor
  stay where the parent chain puts them.

What reaches the wire from those attachments is stage 5 (rendered role,
folding into the system message), outside the loader. Phase 2b pins it.

## Leaf choice (read)

The file reader tracks three candidates while it reads:

- the **last row**: the last row that is not a sidechain row and not a
  `file_snapshot` system row;
- the **checkpoint**: the `leafUuid` of the last `last-prompt` row. A
  compact boundary forgets it. 392 of 400 files hold `last-prompt` rows;
- the newest row by timestamp, used only in files that never held a
  checkpoint.

Without a relink, the start row is the checkpoint, unless one of these
makes it the last row:

- the last row descends from the checkpoint (`vpn`, the normal case: 43
  of the 46 files whose checkpoint is not the last row's leaf);
- the checkpoint is an unanswered call or a silent reply and the last
  row is a later sibling branch (`bpn`, `Tpn`, `Cpn`, each behind
  `tengu_foamy_spring`);
- no checkpoint exists.

The CLI then climbs from the start row to the nearest user or assistant
row. That row is the leaf.

After a relink the checkpoint is ignored unless it was explicit. The
candidates are the user and assistant rows with no user or assistant
child. When there are several, the CLI picks the one above the
checkpoint if a later checkpoint names one, else the one above the last
row. The oracle's "last surviving row, climb, redirect to the preserved
tail" gives the same row for the shapes the probe suite writes.

**D9.** When the last row is on another branch than the checkpoint and
none of the exceptions applies, the CLI resumes at the checkpoint and the
oracle at the last row. One file of 400 has the shape
(d1e42c5a, CLI 2.1.258): the checkpoint names a `local_command` system
row, and the next reply parents on that row's parent. Read literally, a
resume of that file loads two rows and leaves out the rest. Not
wire-checked.

The loader takes the latest by timestamp among `leafUuids` only when the
reader returns several, which needs trailing `file_snapshot` rows. A
compact summary's earlier timestamp therefore does not move the leaf.

## Stage 4 (read on the path clauctl uses)

The caller has two paths, chosen by `resumeInterruptedTurn` (parameter,
or env `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`). Neither clauctl nor the
SDK sets it, so the audit read the path where it is off:

- The block filter runs with `dropSiblingBlocks` off. A response whose
  calls are all dead keeps its text and thinking rows, as in
  `sanitizeForResume`. With `resumeInterruptedTurn` on, and a tail
  younger than the age limit, the option is on and those rows go too.
- The filter removes unanswered calls before the last turn opener and
  reports those after it. When the tail reads as an interrupted turn the
  caller gives each reported call a synthetic result; otherwise it
  leaves them for the request-time pairing repair. Either way they stay.
- **D10.** "After the last turn opener" covers every response of the
  trailing turn. The oracle keeps the last response's calls only and
  drops an unanswered call of an earlier response in the same turn.
- The 2.1.337 additions (`openCallsOfLastTurn`, `callsWithALaterReply`,
  the `interrupted_prompt` kind) feed the resume card and the
  interruption state. They do not change which rows load on this path.

The caller's other branches (stale tails, API error rows, restored
cards, cloud sessions) were not read line by line. The wire probes
(`tests/sdk/compact-boundary-suite.test.ts`, p17, p19, p20) passed
under 2.1.337 and remain the check for stage 4.

### Stage 4 block filter (`Qme`), read

- A call is unresolved when no tool result in the list names its id
  (results in shutdown-unwind rows can be told not to count).
- An assistant row whose tool calls are ALL unresolved is removed whole,
  including any text block in the same row. The comment on
  `sanitizeForResume` says the CLI drops only the dead block; the source
  drops the row. The CLI writes one block per row, so nothing observable
  differs (D8, comment only).
- With the option `dropSiblingBlocks`, a response all of whose calls were
  removed also loses its rows that hold no tool call (text, thinking),
  unless another row of that response keeps a call. The caller sets the
  option on some resume paths. `sanitizeForResume` drops a response only
  when what is left of it is thinking alone, so a response of text plus
  only-dead calls keeps its text in the oracle. The caller sets the
  option only with `resumeInterruptedTurn` on (see "Stage 4" above), so
  the two agree on clauctl's path.
- The trailing scope starts at the last turn opener (`J5t`), not at the
  last response: unresolved calls at or after it are reported to the
  caller (`outTrailingUnresolvedToolUseIds`, and per response in
  `outTrailingUnresolvedCallsByResponse`). 2.1.337's caller then splits
  them into the last response's open calls and calls with a later reply.
  The oracle heals the last response's group only: D10.

## The api-messages check failure (session 3b9dc908)

Not an oracle defect. The session holds a native rewind past a
compaction: the prompt at line 100 parents on line 41, which the boundary
at line 54 cuts. The captured resume request equals `loadedContext`
(summary, the two preserved rows, the rewound prompt). The context tree
follows the raw parent, which is what the rewinding process itself sent.
Which of the two clauctl presents is the open decision in
`docs/specs/context-tree.md`, Edge cases, "A native rewind past a
compaction".

## D9 on the wire (p23)

Probe `../compact-boundary-injection/p23-checkpoint-leaf.mjs` rebuilds the
one real D9 file's shape: a `last-prompt` checkpoint names a `local_command`
system row, and the next reply parents on that row's parent (the command
prompt).

- Variant "branch" (the last row does not descend from the checkpoint): the
  request ends at the command prompt plus the synthetic "No response
  requested." reply. Reply one, the next prompt and reply two are absent.
  The source reading is confirmed; the oracle would load all of them.
- Variant "control" (reply one parents on the `local_command` row): all four
  markers are present.
- Variant "trailing" (no checkpoint; the file ends at the `local_command`
  row under the unanswered command prompt): the same request as "branch".
- In "branch" and "trailing" the `local_command` row does load, as D1
  says. Its text is not in the command prompt's message, because the CLI
  puts the synthetic "No response requested." reply right after the
  unanswered prompt, before the rows trailing it. The row's text arrives
  in the last user message, with the new prompt. In "control" the row
  sits between the prompt and reply one, so its text joins the prompt's
  message. (A first run used an empty stdout and the text was overlooked
  in the last message; the probe now writes the marker `P23-STDOUT`.)

Decision: D9 stays a documented divergence. p22 (D1) and p23 (D9) are in the
probe suite (`run-suite.mjs`, `check-reports.mjs`), which
`tests/sdk/compact-boundary-suite.test.ts` runs, so both are pinned once the
CLI source is no longer readable.
