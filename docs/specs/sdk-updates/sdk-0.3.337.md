# SDK migration report: 0.3.332 → 0.3.337

Status: DONE, awaiting Anton's review (2026-12-09). Bundled Claude Code 2.1.332 → 2.1.337.
Target chosen over 0.3.340 because 2.1.337 is the last binary with readable
JavaScript (`docs/follow-ups/sdk-checks-without-binary-source.md`).

## How the SDK is changing

- **Binaries compiled ahead of time from 2.1.339.** Source is no longer
  readable in the binary; our binary-reading checks end at 2.1.337.
- **Auto mode's unchecked calls become visible** (after 337: option
  `askWhenAutoModeCannotCheck`, `autoModeUnchecked` on asks; in 337: SDK
  runs end with `is_error: true` when auto mode could not check a call).
- **A new `Interrupt` hook event** says who stopped a turn.
- **`mcpServersDelivery` defaults to `'initialize'`** (after 337); clauctl
  already sets it.
- **Auto-compact window near 400K on 1M models** (2.1.334, rolling out);
  compaction no longer re-attaches files (2.1.333).
- **More frames marked `@internal`** reach the query stream undeclared
  (44 `system` subtypes have schemas the declarations omit).

## Declaration changes and disposition

- No new `SDKMessage` variant, no new `Query` method, no new `Options` key
  in 0.3.337; the argv builder emits the same flag set (`parseClaudeFlags`
  stamp updated).
- `HookEvent` gains `Interrupt`: `interrupt` trigger added to
  tests/sdk/hook-events (the hook is called; no hook frame reaches the
  query stream). No other hook literal changed.
- `PermissionDecisionClassification` gains `config`; four new
  `SDKStartupFailureReason` values: unused by clauctl.

## Runtime drift (not in declarations) and disposition

- `system/permission_check_status` (undeclared, already sent by 2.1.332):
  declared as `PermissionCheckStatusFrame`; pinned by
  tests/sdk/permission-check-status.test.ts; follow-up
  docs/follow-ups/permission-check-spinner.md.
- Tool-schema capture (2026-12-09): roster and every input schema equal
  the 2.1.332 capture; only descriptions changed. No new variant
  description. Two environment causes had to be removed first
  (docs/derisk/tool-roster/FINDINGS.md, "Telemetry variables"):
  - `DISABLE_TELEMETRY=1`, inherited from the invoking session's
    settings.json, turned the feature gates off and four tools vanished.
    `scrubbedEnv` in `scripts/claude-tools/capture.ts` now drops it,
    `DO_NOT_TRACK` and `DISABLE_GROWTHBOOK`.
  - The account's claude.ai connectors connect mid-capture; one declares
    resources, which adds `ListMcpResourcesTool`, `ReadMcpResourceTool`
    and `ReadMcpResourceDirTool`. `capture-addon.py` ignores them like
    late `mcp__` tools.
- Gate `tengu_clever_orbit` still defaults to false in 2.1.337.
- TUI parity recapture: the only native change is the notice mark,
  `·` → `∷`, on "Conversation compacted". clauctl keeps drawing no mark
  for now (Anton, 2026-12-09): the mark lands with the `format messages`
  overhaul (task f386), with one source of truth for element glyphs
  (`docs/specs/presentation-policy/elements-as-data/element-glyphs.md`
  in the main checkout; docs/follow-ups/notice-mark.md).
- Dialog recapture (Anton ran it), catalogued in
  docs/derisk/tui-parity/diff-catalog-2.1.337.html and triaged by Anton.
  Matched in `src/tui/permission-views.ts`: two blank lines in every
  bespoke permission dialog; the plan dialog's question ("Would you like
  to proceed?") and subtitle spacing. Kept as `differ`: the plan footer's
  path. "This command requires approval" is no longer drawn natively.
- Binary read of the wire normalization
  (docs/derisk/api-context-view/P0-binary-read.md, "2.1.337"):
  - The CLI drops two more attachment types before rendering,
    `attachment_answer` and `blocked_prompts_withdrawn`: added to
    `MESSAGE_FILTER_DROPPED_TYPES` (`render-attachment.ts`).
  - The user-merge anchor cited in `to-api-messages.ts` held minified
    names and stopped matching; replaced by `.seamsAtRow++`. The merge
    and the thinking-only drop were restructured with the same behaviour.
  - Found, older than this bump: the CLI folds an attachment by the
    entry's `renderedRole`; clauctl uses a static type list instead
    (see Unresolved risks).

## Tests

- Offline: typecheck and `npm test` (1,334) pass.
- Free shim runs: hook-events literals regenerated on 2.1.337;
  permission-check-status passes.
- `npm run test:sdk` (2026-12-09, 162 s): 214 of 219 pass.
  - `ask-user-question` 4.2 failed once and passed alone: haiku left the
    `preview` field out of its call. A model flake, not CLI behaviour.
  - The new `interrupt` trigger failed about every other run (four test
    names, one cause): it interrupted from `canUseTool` while the
    PermissionRequest hook was still running, and the CLI emits that
    hook's `cancelled` frame and the error result in either order.
    Fixed: a scenario's `reply` is a factory over `RunContext` (Anton,
    2026-12-09); the trigger interrupts when the request reaches the
    shim and the shim never answers (`HeldReply`). 8 of 8 runs pass.
  - The answering shim logged no unknown request feature.
- Fixture tests rerun with `FIXTURE_VERSION` 2.1.337
  (`api-context`, `resume-synthetics`): 28 of 28 pass.
- Core smoke (isolated `CLAUCTL_DIR` and `CLAUDE_CONFIG_DIR`, haiku, no
  tools, `--max-budget-usd 0.25`): `system/init`, manifest
  `claudeCodeVersion` 2.1.337, reply "pong", `result/success` ($0.011),
  no anomaly, clean archive.
- api-context step 3, `capture-api-request.ts --check` under 2.1.337:
  - plain session (`scripts/tui-parity/out/sessions/edit.jsonl`): passes;
  - a session with a `nested_memory` attachment: 2 failing differences;
  - a session with a manual compaction: 14 failing differences.
    Both failures are identical under SDK 0.3.332, so the bump did not
    cause them (docs/follow-ups/api-messages-check-failures.md).

## Unresolved risks

- The context view can misplace attachments and mis-order a compacted
  session's context (the two `--check` failures above). Not fixed here:
  both predate the bump. Reading `renderedRole` is tg 6081191b, before
  release 0.2.4 (Anton, 2026-12-09); the compaction failure goes to the
  loader-oracle audit (tg def6680a).
- 44 undeclared `system` subtypes await triage (tg 88c05bf2, release
  blocker).
- Changelog bullets not tested live: auto-compact window (2.1.334),
  compaction re-attachment (2.1.333), `is_error` on unchecked auto-mode
  calls (2.1.337).
- Version stamps left at 2.1.332 on purpose: claims read from the binary
  and not re-read (`src/loader-oracle/`, `src/core/tree/relink.ts`,
  `scripts/claude-tools/roster-drift.ts`, the WebFetch size units), and
  references to `diff-catalog-2.1.332.html` entries. The loader-oracle
  audit is sdk-surprises phase 2 (tg def6680a).

# WORK LOG

- [x] Steps 1–3: baseline, diff, install, compile (Anton committed 03ce568)
- [x] Step 5 (partial): Interrupt trigger, parser stamp, new undeclared frame
- [x] Step 5: version-stamp sweep, only for claims a live run confirmed
- [x] Step 6: tool-schema capture
- [x] Step 7: TUI parity recapture
- [x] Step 7: dialog recapture, catalog written
- [x] Step 7: catalog triaged (Anton: match all three; `∷` → docs/follow-ups/notice-mark.md); dialog views match 2.1.337; `mcp` and `webfetch` rerun
- [x] Step 7: version stamps in the dialog tests
- [x] Steps 8–9: matrix approved; `npm run test:sdk` run (see Tests)
- [x] Step 9: `interrupt` trigger race fixed. A scenario's `reply` is a
      factory over `RunContext` (Anton, 2026-12-09). The interrupt
      scenario calls `interrupt()` when the request reaches the shim
      (`ScriptStep.onRequest`) and the shim never answers it (`HeldReply`,
      `calls: "held"`). A held reply replaces the planned paused stream:
      a pause is a clock, and the CLI's abort already closes the
      connection. Only the interrupt literals changed; 8 of 8 runs pass.
      Recorded in docs/derisk/hook-events/FINDINGS.md.
- [x] Notice mark `∷`: omitted in this bump (Anton, 2026-12-09). It
      lands with the `format messages` overhaul (task f386), together with
      one source of truth for element glyphs. Design input:
      `docs/specs/presentation-policy/elements-as-data/element-glyphs.md`
      in the main checkout. docs/follow-ups/notice-mark.md points there;
      the catalog keeps `notice-mark` as a known `differ`.
- [x] Step 9: core smoke; api-context steps 2–3; shim warnings (none);
      stamp sweep
- [x] Step 10: report finished

Scratch: changelog range and triage in /tmp/cc-changelog/ (range.md);
declaration diffs in /tmp/claude-agent-sdk-diff.fpe8Te (332→337).
Related tasks: head-mismatch release blocker tg 762d4a53.
