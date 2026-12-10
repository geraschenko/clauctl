# Loader-oracle audit against CLI 2.1.337 — work log

Scratch notes for tg def6680a (sdk-surprises phase 2a), kept so that a
compaction loses nothing. FINDINGS.md is written from this at the end.
Minified identifiers below are from the 2.1.337 binary
(`node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`); a
2.1.332 binary is in the primary checkout's node_modules.

Tools (in /tmp/loader-audit, to be moved here): `region.py <binary>
<literal> <before> <after> <out>` extracts the code around a literal and
writes a copy with minified identifiers replaced by `ID`, so two versions
diff cleanly.

## Done

- `api-messages-check-failures.md` section 2 (session 3b9dc908) is NOT an
  oracle defect: a native rewind past a compaction (line 100 "BRANCH"
  parents on line 41, cut by the boundary at line 54). The captured
  request equals `loadedContext` (summary, preserved 8d77b1db, f1d74f37,
  BRANCH…). The context tree follows the raw parent: the open decision in
  docs/specs/context-tree.md, Edge cases, "A native rewind past a
  compaction". `check-context-at` reports it.
- Relink (`CAr`, helper `AAr`), walk (`iGt`), expansion (`OAr`): 332 → 337
  normalized diff shows no change except cloud-session gap bridging
  (`xAr`, events `tengu_ccr_stored_gap_*`, `late_row_moved_off_kept_row`)
  and relink now recording reattached uuids in a set for it.

## Candidate differences, oracle vs source (each to confirm)

1. `PAr` after the walk: appends to the chain the non-user/assistant
   descendants of the leaf (children map `Xmn`: rows with a parent whose
   type is not user/assistant), breadth-first, timestamp-sorted. The
   oracle drops rows after the last user/assistant. Need: the leaf choice
   in the caller, and whether context-check compares that tail.
2. Pre-boundary test uses the uuid map's index (FIRST occurrence of a
   re-persisted uuid); oracle uses the LAST occurrence. Check real files
   for a uuid on both sides of the last boundary.
3. `preservedSegment` without `preservedMessages` relinks by walking
   tailUuid → headUuid (`AAr`, source "walk"); oracle treats as wipe
   (documented). 2.1.332+ writes both fields, so only old files differ.
4. Expansion: tool results recovered by call id
   (`tengu_chain_tool_result_recovered_by_call_id`, gated by a flag
   function): a result whose parent does not hold its call is attached to
   the call's entry via `sourceToolAssistantUUID` or the tool_use id.
   Check `apiMessageIndex.resultsByCallEntryId`.
5. Expansion: tail chains are also recovered under on-chain tail rows
   inside the group span ("anchored", inserted right after that row);
   oracle looks only under members and results.
6. `isVirtual` tool_use/tool_result rows count as tail rows and continue
   a span; oracle does not read `isVirtual`. Check whether files hold any.
7. Span continuation `UIe`: attachment → true, system non-boundary →
   true, user → isMeta or tool_result. Oracle `continuesGroupSpan`
   matches (isTailEntry for the default case). OK unless 6.

## To do

- Caller of the walk: leaf selection (callers near offsets 360224800,
  360259766, 360322014, 360333510, 360346135).
- Stage 4 sanitizer (`outTrailingUnresolvedToolUseIds`, ~361771573):
  diff 332 vs 337, then compare with `sanitizeForResume`.
- relink.ts (`effectiveParent`, `compactBoundaryOf`, `invalidRelinkReason`).
- Auto vs manual order of boundary, attachments, summary (task report).

## Progress (2)

- Tools now in this directory: `tokdiff.py <old-binary> <new-binary>
  <literal> <before> <after>` prints token-level changes with minified
  identifiers ignored (more robust than region.py's line diff).
- Leaf selection lives in the file reader's `finish()` → `nd(tail)`,
  just after the literal `tengu_transcript_ends_on_file_snapshot`
  (2.1.337 offset ≈ 360303558 for the `CAr(` call). It builds
  `leafUuids`; the loader then takes `uY(messages, in leafUuids &&
  !isSidechain && user/assistant)`: the LATEST BY TIMESTAMP (first on a
  tie). 332 → 337: unchanged except one feature-flag check removed
  (`if(Ls&&wu()&&YQ(…` became `if(Ps&&Zc(`). `nd` itself is long
  (last-prompt checkpoint rows, helpers `vpn`, `bpn`, `Tpn`, `Cpn`,
  `wpn`) and NOT yet read in detail; FINDINGS §2 summarizes it as "last
  user/assistant entry; a leaf marker overrides; after a relink the
  rewritten chain's tip".
- Stage 4 sanitizer (region around `not_continued_rewind_anchor`):
  63 changed token runs between 332 and 337 (new: an
  `interrupted_prompt` kind, `openCallsOfLastTurn`,
  `callsWithALaterReply`). This is the part that moved. To read next.
- Walk region: 35 changed runs, all in cloud-session gap bridging as far
  as inspected.

## State at the first report (2026-12-09)

FINDINGS.md holds everything confirmed. Candidates 1–7 above became
D1–D7 there. Remaining, in order:

1. Stage 4 caller (`source-2.1.337/4-resume-sanitizer-caller.txt`):
   when `dropSiblingBlocks` is set, what `En` (open calls of the last
   turn) and `xo` (calls with a later reply) do, the heal. Compare with
   `sanitizeForResume`. Diff against 2.1.332 with
   `tokdiff.py <old> <new> not_continued_rewind_anchor 9800 2500`.
2. Leaf choice `nd`
   (`source-2.1.337/file-reader-finish-and-leaf-selection.txt`): how
   `leafUuids` is built; compare with the oracle's "last surviving row,
   climb to user or assistant".
3. D4 and D5: decide by reading `OAr` again whether the gate function is
   on for local sessions; measure on real files.
4. Wire checks need Anton's approval (cost): D1 first.

## State at the second report (2026-12-10)

Leaf choice and the stage 4 caller are read; FINDINGS.md has them (D9,
D10) and the `measure.py` counts. The archive's file-reader region now
starts at the leaf-choice helpers (`wpn` … `Cpn`).

Decided: fix D1, D2, D5 in the oracle and the product. D3, D6 stay
documented. D4, D9, D10: awaiting Anton.

Remaining, in order:

1. D1 wire check: DONE (p22, FINDINGS "D1 on the wire"). The context
   tree already holds the trailing rows; the fix is in the oracle and in
   `loadedLeafContext` (context-check.ts), which stops trimming them.
2. Fix D1, D2 (first occurrence) and D5 in the oracle; D2 and D5 also in
   the product (`relink.ts`, `tool-group-linearizer.ts`), so that
   context-check keeps passing at every prefix. Not started.

## State after the D9 wire check

- Done: p23 run and recorded (FINDINGS "D9 on the wire (p23)"); p22 and p23
  registered in the probe suite; `node check-reports.mjs` passes offline
  (84 assertions over p0b–p23).
- Not started: the code fixes. No file under `src/` has changed yet.
  1. D1: `src/loader-oracle/loaded-context.ts` appends the leaf's
     non-user/assistant descendants after the walk; delete the trimming in
     `loadedLeafContext` (`src/loader-oracle/context-check.ts`, lines
     153–190). Name p22 as the pinning test. Look into the missing
     `local_command` row from p23 "branch" first.
  2. D2: first occurrence of a re-persisted uuid, in the oracle (`deleted`
     uses `lastIndexOf`) and in `src/core/tree/relink.ts`.
  3. D5: tail chains under on-chain tail rows within a group's span, inserted
     right after that row; oracle `expandParallelToolGroups` and the product
     `tool-group-linearizer.ts`.
  4. Document D3, D4, D6, D9 (names p23), D10 in the oracle's file comment.
  5. Read `docs/session-views.md` and the tree files in full before editing
     `src/core/tree/`. Add tests, run `npm run ready`, close tg def6 with a
     report.

## State after the oracle fixes (D1, D5 done; D2 reverted)

- D1 and D5 are in `src/loader-oracle/loaded-context.ts` with tests; the
  trimming in `loadedLeafContext` is deleted (`context-check.ts`).
- D2 was implemented, then reverted. Two real files over 5 MB (459fef4e,
  8d56d531) hold copies re-persisted after a boundary; first-occurrence
  cutting made the oracle disagree with the tree on 1100 prefixes there.
  The reader of files over 5 MB (`zIe`, threshold `pIe` = 5242880) skips
  rows before the last boundary line as it reads, which is last-occurrence
  behaviour. The small-file reader uses the map position (first
  occurrence). The earlier "0 files" count for D2 was wrong. Needs Anton's
  decision; a probe on a small file could confirm the small-file path.
- Baseline for comparisons: `/tmp/check-base.txt` (HEAD) against
  `/tmp/check-new.txt`, both over `/tmp/recent-sessions.txt` (400 files).
- Left: rerun the 400-file comparison, FINDINGS update (D2, D5 product
  note, large-file reader), oracle file comment (D3, D4, D6, D9, D10),
  `npm run ready`, report, close tg def6.

## State after Anton's D2 decision

- D2 is back in the oracle as first occurrence (small-file reader), with
  its test; FINDINGS "D2 in real files" has the evidence and the decision.
- Oracle file comment lists D3, D4, D6, D9, D10 and the large-file reader.
- Do not sweep all 400 files with `check-context-at` again: minutes of
  CPU, and Anton objected. Check named files only.
- Left: `npm run ready`, report, close tg def6. Open question for Anton:
  whether the product linearizer needs a D5 change (not examined).

## Closed (2026-12-10)

Phase 2a is closed (tg def6680a). The record is FINDINGS.md; the summary
is in the WORK LOG of
`docs/specs/presentation-policy/elements-as-data/sdk-surprises.md`.
Nothing is left open here. Phase 2b (tg b558f36c) is next.
