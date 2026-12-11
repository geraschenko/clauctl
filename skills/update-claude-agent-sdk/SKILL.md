---
name: update-claude-agent-sdk
description: Migrate clauctl between exact @anthropic-ai/claude-agent-sdk versions. Use to diff the SDK's shipped TypeScript declarations, classify API and bundled-Claude behavior changes, update all SDK-coupled call sites, and run risk-based offline and opt-in live verification.
disable-model-invocation: true
---

# Update Claude Agent SDK

The version argument is the target exact version. If it is omitted, resolve
`npm view @anthropic-ai/claude-agent-sdk version`, show it to the user, and ask
for confirmation. Never infer a target from an unverified claim or install a
range.

## Fixed facts

- `package.json` pins `@anthropic-ai/claude-agent-sdk` exactly. Keep the exact pin.
- The package is closed-source. Its shipped declarations are the public contract;
  `sdk.mjs` and the bundled `claude` binary can still change behavior without a
  declaration change.
- The project directly imports `@anthropic-ai/sdk` types supplied transitively by
  the agent SDK. Peer/transitive version and declaration changes are migration
  inputs, not lockfile noise.
- `src/core/options.ts` exhaustively classifies `keyof Options`. A new or removed
  option must be deliberately classified; never weaken that compile-time tripwire.
- The full `Query` control surface is intentionally exposed. Its churn zone is
  `src/core/protocol/messages.ts`, `src/core/protocol-server/sdk-passthrough.ts`,
  and `src/commands/sdk-commands.ts`. Every new method must be exposed or have an explicit
  exclusion rationale at the mapping site.
- Message-shape changes can affect `src/core/agent-state.ts`,
  `src/core/daemon/queue-model.ts`, `src/format/`, and `src/view/`.
- `scripts/claude-tools/tool-schemas.json` is stamped with the capturing SDK
  version and checked by presubmit (`generate.ts --check`), so an SDK bump turns
  presubmit red until `capture.ts` is rerun. Capture is a live step: it runs the
  bundled claude through mitmdump with real credentials. A schema diff can also
  come from account-level feature gates rather than the version change (see
  capture.ts's header).
- The TUI parity harness (`scripts/tui-parity`, docs/specs/tui-parity.md) caches
  native-claude captures keyed to the session content, so after a bump they must
  be recaptured with `--recapture-claude`. Capture/diff of the existing corpus is
  free to repeat; only session generation (`tui-parity/generate.ts`) costs API
  calls. The corpus lives in gitignored `scripts/tui-parity/out/`.
- Live Claude calls may consume money and alter credentials/config/transcripts.
  Never run them without explicit user approval of the proposed cases and budget.
- For live tests, use a temporary `CLAUDE_CONFIG_DIR` and copy the active config's
  `.credentials.json` into it with mode `0600`. Remove the copy during cleanup and
  never retain it in captures. If it happens to expire, report the auth failure.
- Live runs execute claude in an environment no user has: the answering
  shim, the mitmdump proxy, scrubbed env, a fresh config dir with its own
  cached gates. A capability that disappears or degrades on a bump (a tool
  missing from the roster, a new denial, error or warning in a regenerated
  literal, a feature reported "unavailable") is first a suspect in that
  environment, not new CLI behaviour. Before accepting a regenerated
  literal or capture that newly contains one, find in the binary what the
  CLI checked and why our environment failed it; then fix the environment
  (the shim, the capture's env) rather than bless the degradation.
- From Claude Code 2.1.339 the bundled binary holds no readable JavaScript,
  only its strings. Every step below that reads the binary works only up
  to 2.1.337 (copy at `~/Downloads/claude-v2.1.337`). What replaces them is
  open: `docs/follow-ups/sdk-checks-without-binary-source.md`. Settle that
  with the user before bumping past 0.3.337.
- `maxBudgetUsd` is a turn-level stop, not a hard spending cap: the request that
  crosses it is still billed and may overshoot. Reserve approved headroom based on a
  full first-request cost and report actual result costs.

## Procedure

1. Require a clean worktree or identify and preserve the user's existing changes.
   Read `package.json` and inventory SDK imports with the command below. Do not read
   every matched file up front; use the declaration diff and compiler to identify
   which symbols and call sites need inspection.

   ```bash
   rg -l '@anthropic-ai/claude-agent-sdk|@anthropic-ai/sdk' src
   ```

   Record the installed and locked versions and require them to agree. Record the
   dependency tree. Run the baseline presubmit only if this branch is not already
   known green:

   ```bash
   node -p "require('./node_modules/@anthropic-ai/claude-agent-sdk/package.json').version"
   npm ls @anthropic-ai/claude-agent-sdk @anthropic-ai/sdk --all
   npm run presubmit
   ```

2. Verify the target exists, then snapshot and diff the exact npm artifacts before
   changing the install:

   ```bash
   npm view @anthropic-ai/claude-agent-sdk@<target> version
   skills/update-claude-agent-sdk/scripts/diff-types.sh <old> <target>
   ```

   Read `sdk.d.ts.diff` once and inspect `other-types.diff`, which contains only
   changed declarations outside `sdk.d.ts` (no duplicated primary diff or unchanged
   file headings). Consult `README.diff`, `package-json.diff`, or `manifest.diff` only
   when they contain a change relevant to clauctl.

   Read the Claude Code changelog for every bundled-claude version between the
   old and new `manifest.json` `version` (the declarations do not describe
   runtime-only changes: resume/compaction loading, headless lifecycle, tool
   removals, subagent result framing). https://code.claude.com/docs/en/changelog
   carries only recent releases; for older entries in the range use
   `https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md`.
   Keep only bullets that touch SDK/headless sessions, resume, compaction,
   transcripts, hooks, permissions, queueing, or tools clauctl renders.

3. Update the dependency and lockfile together, then compile early:

   ```bash
   npm install --save-exact @anthropic-ai/claude-agent-sdk@<target>
   npm run check
   ```

   The exhaustive `Options` table and other compiler errors are high-signal impact
   discovery; use them before manually reading broad call-site files. Confirm
   `package.json`, `package-lock.json`, and the installed package all report the exact
   target. Inspect the lockfile diff and rerun `npm ls`; if a directly imported
   transitive package changed, diff its declarations.

4. Make concise migration notes for only:

   - breaking or behavioral changes that affect clauctl;
   - coverage obligations from changed `Query` methods, `Options` keys, or
     `SDKMessage` variants;
   - concrete opportunities to remove a clauctl workaround.

   Trace only the items above to project call sites. For opportunities,
   describe the concrete simplification and ask before broadening the migration
   into an optional refactor.

   Separately, start the update's spec (step 10) now with a "How the SDK is
   changing" section: the release's themes across declarations and
   changelog (new capabilities, direction of the defaults), whether or not
   clauctl uses them, plus the opportunities they open. The user keeps a
   broad picture of the SDK through it, which is how new features become
   new clauctl work; per-symbol detail stays out.

   Find the installed platform package's `claude`/`claude.exe`, run its offline
   `--version`, and verify it against `manifest.json`. Inspect `--help` or a focused
   region of `sdk.mjs` only when a specific changed flag or runtime behavior remains
   unanswered; never review generated runtime source speculatively.

5. Inspect and update only the call sites implicated by the migration notes or compiler:

   - Classify every changed `Options` key in `OPTION_BUCKETS`; update flag parsing,
     persistence, invariant construction, and comments as required.
   - Re-read the `initialize()` argv builder in the target's `sdk.mjs` (find
     `"--output-format","stream-json"`) against `parseClaudeFlags` in
     `src/core/options.ts`: each emitted flag's name and value syntax
     (`--flag value` or `--flag=value`), and which of the parser's modeled
     cases, `REJECTED_FLAGS` or the `extraArgs` fallthrough receives it.
     Then set the file header's "pinned to SDK" version to the target, also
     when nothing changed: the stamp says which builder the parser was last
     checked against.
   - Keep the `Query` passthrough complete across wire types, daemon dispatch,
     persistence semantics, CLI commands, and tests.
   - Handle new message variants wherever exhaustive rendering, state folding,
     transcript conversion, or generic fallbacks require it.
   - A frame or field the CLI sends that `sdk.d.ts` does not declare is
     declared in product code, never in a test helper: a frame goes into
     `UndeclaredSdkFrame` (`src/core/protocol/sdk-frame.ts`) and gets a
     case in every switch the compiler then flags. Record it in
     `docs/claude-agent-sdk.md` ("The query stream carries frames the SDK
     does not declare"). When `stillUndeclared` in `sdk-frame.ts` stops
     compiling, the SDK now declares the frame: delete ours.
   - For each newly declared undeclared frame, find what it is for: read
     its schema description in the bundled binary (following
     `docs/derisk/AGENTS.md`) and the declarations near any related
     control request in `sdk.d.ts`. Tell the user what capability it
     points at and whether clauctl should use it. The frames declared so
     far did: `command_lifecycle` (cancelling a queued prompt),
     `ui_invalidate` (the mods UI engine) and `permission_check_status`
     (a spinner for a slow safety check).
   - Sweep for stale version stamps:
     `rg -n '\b[0-9]+\.[0-9]+\.[0-9]+\b' src scripts skills` and triage every
     hit (the bare-literal pattern is deliberate: it finds stamps regardless
     of phrasing or how many migrations behind they are). Update comments pinned to
     the old SDK version or old contract; a comment describing observed runtime
     behavior may only carry the new version once the migration confirmed the
     behavior is unchanged (declaration diff, migration notes, or a live check)
     — otherwise leave the old stamp and flag it. Leave provenance references
     (e.g. which decompiled binary a port came from), test fixture data, and
     `docs/derisk/` experiment records alone: they record which version
     something actually ran on.
   - `tests/sdk/` pins only the current version: when a behaviour drifts,
     the test asserts the new behaviour, with no version branches, version
     tables or "since X" notes; the old behaviour goes in the update's spec
     under Runtime drift.
   - Add or update offline tests for changed project behavior. Do not loosen types,
     cast away a migration error, or remove intentional functionality.

6. Refresh the captured tool schemas — presubmit stays red until
   `tool-schemas.json`'s recorded sdkVersion matches the new install:

   ```bash
   node scripts/claude-tools/capture.ts
   ```

   (capture regenerates `generated.ts` itself; `generate.ts` alone re-renders
   from the checked-in schemas.)

   Capture is live (see fixed facts): ask before running it, together with or
   ahead of the step-9 approval, and report that the schema presubmit check
   cannot pass if it is declined. Read the roster drift it prints (against the
   previous capture and the SDK's `BUILTIN_TOOL_NAMES`): find the cause of
   every line before accepting the capture, in the binary's `isEnabled()`
   predicates, and record expected absences in
   `scripts/claude-tools/roster-drift.ts`. A tool that vanished but is still
   in the binary was turned off by a gate or by the capture's environment,
   not removed. Review the resulting `tool-schemas.json` and
   `generated.ts` diff: tools without a bespoke view render through the generic
   fallback in `src/view/element-view/tool-view/default-tool-view.ts`, so for each new tool decide
   whether it needs a bespoke view or the fallback suffices, and flag removed or
   changed inputs to views that consume them. Attribute a schema diff to gate
   drift, not the bump, when the tool set changed without a matching
   binary-version change.

   The capture stores each tool's `auto`-mode copy and lists copies whose
   description differs (other threads, the default mode) as
   `descriptionVariants`; it fails when a mode or thread changes anything
   else, such as an input_schema, or when the main thread's tools or
   deferral depend on the mode. Read the "threads and modes" lines it
   prints: a variant other than Bash in the default mode is new, so find
   what its description reads (the binary, following `docs/derisk/AGENTS.md`)
   and record it in `docs/derisk/tool-roster/FINDINGS.md` ("Bash's
   description and the permission mode").

   Recheck the compiled-in default of gate `tengu_clever_orbit` (the
   web-fetch agent's rollout) in the new binary, following
   `docs/derisk/AGENTS.md` on searching it: find `"tengu_clever_orbit",`
   and read the gate read's default argument (`!1` is false). The capture
   pins the web-fetch flag on, but sessions that never fetch gates
   (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`, Anton's) read that
   default, so it decides when the rollout reaches everyone. When it turns
   true, or the gate is gone, record it in the update's spec and in
   `docs/derisk/tool-roster/FINDINGS.md` ("WebFetch"): main-thread
   WebFetch then disappears from every session.

7. When the bundled claude version changed, re-baseline the TUI parity harness
   against the existing session corpus, and recapture the permission dialogs:

   ```bash
   node scripts/tui-parity/capture.ts --recapture-claude
   node scripts/tui-parity/capture-dialogs.ts --recapture-claude
   ```

   The first is free to repeat and takes about a minute. The corpus in
   `scripts/tui-parity/out/` is gitignored, so a fresh worktree has none:
   copy it from the main checkout.

   Ask the user to run the second one in their own terminal and tell you
   when it finishes. It takes more than ten minutes (23 scenarios in
   sequence), which is past your command time limit: run by you it is cut
   off part-way and leaves a mixed corpus
   (`docs/follow-ups/parallel-dialog-capture.md`). Hand over the command
   with its output saved, for example
   `… capture-dialogs.ts --recapture-claude 2>&1 | tee /tmp/dialogs.log`.

   To triage either recapture, keep a copy of `out/` from before it and
   compare the `*.claude.txt` files old against new: the model's wording
   differs on every run, so the `.diff` files alone do not show what the
   new version changed. A scenario where the model did something else
   (ran Bash where the scenario wants the MCP tool) did not capture its
   dialog: rerun that scenario by name.

   The second is live (one haiku call per
   scenario on each side; ask with the step-9 approval): the dialog views in
   `src/tui/permission-views.ts` and `question-dialog.ts` replicate native
   dialogs, and `tests/sdk/ask-user-question.test.ts` and
   `permission-suggestions.test.ts` stamp the version their native texts
   were observed with. Update those stamps once the recapture confirms
   the texts. Treat new diffs as rendering obligations (clauctl
   rendering or `normalize()` updates); regenerate scenario sessions only when a
   migration note requires new session content, with the same approval as other
   live runs. If the local corpus is missing, say so instead of silently
   regenerating it.

   If a live pane shows "Not logged in · Please run /login", rerun the
   capture. In the 0.3.332 bump it happened once (the dialog recapture's
   `mcp` scenario) while another live run was going, and the rerun
   passed. Unconfirmed hypothesis: two concurrent runs, each with its own
   credential copy, and one rotated the shared OAuth refresh token. If it
   recurs, record whether another live run overlapped it.

   When the recapture surfaces new rendering differences (not just the
   previously decided divergences), distill them into a dated catalog
   `docs/derisk/tui-parity/diff-catalog-<claude-version>.html` in the format of
   `diff-catalog.html` (side-by-side verbatim excerpts, one entry per logical
   difference, a triage summary table) with proposed triage badges, and ask the
   user to decide match/differ/skip per entry before implementing any of them.
   Before presenting the catalog, verify completeness with a second pass over
   the raw `.diff` files: every changed line of every hunk must be attributable
   to a specific catalog entry — small hunks adjacent to large decided-differ
   hunks are the ones that get missed when triaging by expected category.

8. Run focused tests while editing, then one final `npm run presubmit`. Do not repeat
   the full suite after every small correction. Treat successful compilation as weak
   evidence for additive SDK or runtime-default changes. Do not use a reviewer by
   default; use one final review only when the migration changes lifecycle, protocol,
   or security-sensitive behavior and the extra scrutiny is worthwhile.

9. Propose a minimal live matrix derived from the migration notes and ask for explicit
   approval before running it. Always include one isolated core smoke because the
   SDK package pins the bundled Claude binary:

   - spawn with a low-cost model in temporary `CLAUCTL_DIR` and
     `CLAUDE_CONFIG_DIR` containing a copied `.credentials.json`, with tools disabled
     and `maxBudgetUsd` as a soft stop;
   - enforce an external wall-clock timeout around the whole case;
   - send a deterministic, tool-free turn and assert structural behavior rather
     than exact model prose;
   - observe `system/init`, the expected manifest `claude_code_version`, assistant
     output, `result`, idle, and clean archive.

   Always include the SDK expectation tests, which assert the SDK/CLI
   behaviors clauctl's code is built on:

   ```bash
   npm run test:sdk
   ```

   - `tests/sdk/permission-mode.test.ts` (two haiku calls): with
     `permissionMode` unset the CLI resolves settings' `defaultMode` itself,
     and an explicit value reaches the CLI. The daemon
     (`src/core/protocol-server/daemon.ts`) relies on the first: if it
     fails, the SDK forces a mode again and the daemon must pass one.
   - `tests/sdk/compact-boundary-suite.test.ts`: the loader regression
     suite (`docs/derisk/compact-boundary-injection/run-suite.mjs`), because
     the session-loading model behind `src/core/tree/` (`relink.ts`,
     `tool-group-linearizer.ts`), `src/loader-oracle/` and
     `src/core/protocol-server/set-context.ts` is empirical and pinned to the bundled
     binary (`docs/derisk/compact-boundary-injection/FINDINGS.md`). About 75
     haiku calls plus a few sonnet calls (roughly $1, 3–20 minutes); it
     rewrites the checked-in `captures/`. `check-reports.mjs` pins only the
     current version, like `tests/sdk/` (step 5): a failure is a loader-model
     finding. Characterize the new behavior and triage it against FINDINGS
     before changing that code; then re-pin the assertion to the new
     behavior, with no version branches, and record the old behavior in
     FINDINGS "Version drift" (the probes' history lives there, the spec's
     Runtime drift links to it). Never loosen an assertion to make a bump
     pass. A p4 "fixture setup failed" message is the known model flake;
     rerun that probe alone, then check-reports.

   - `tests/sdk/api-context.test.ts` (one haiku resume per fixture, no
     request reaches the API): the wire normalization behind
     `src/core/api-messages/` (docs/specs/api-messages.md) is transcribed
     from the bundled binary and the fixtures observe only what they were
     written for, so every bump does all four steps, passing tests
     included: (1) run them — a failing fixture names the CLI behaviour
     that changed; (2) for every literal in `src/core/api-messages/`
     whose comment carries a binary anchor, grep the anchor in the new
     binary
     (`grep -boa ANCHOR node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`)
     and re-read the surrounding slice.
     `python3 -I scripts/binary-read/anchor-diff.py cited <binary> src/core/api-messages/*.ts`
     lists every cited anchor with its count in the binary and fails on
     one that is gone. While the previous binary is still on disk
     (another checkout's `node_modules`),
     `python3 -I scripts/binary-read/anchor-diff.py diff <old binary> <new binary> ANCHOR…`
     prints what changed in the code around each anchor, with minified
     names normalized: an anchor that still matches says nothing about
     the code around it. Read the changed fragments against the comment
     that cites the anchor. An anchor never holds a minified name; one
     that does stops matching at the next build. Both modes need
     readable JavaScript in the binary, so they end at 2.1.337
     (`docs/follow-ups/sdk-checks-without-binary-source.md`); (3) run
     `CLAUCTL_LIVE_CLI=1 node scripts/capture-api-request.ts <session.jsonl> --check`
     (free: the answering shim replies) on real sessions and judge the
     `/tmp/capture-api-request-<id>/` files. Use at least a plain
     session, one with a `nested_memory` or `file` attachment, and one
     with a compaction: a plain session hides what the others show.
     Two differences are known: a `Tool loaded.` block
     (`docs/specs/api-messages.md`), and a session natively rewound
     past a compaction, which differs from `messages[0]` on
     (`docs/derisk/loader-oracle/FINDINGS.md`). An attachment the CLI
     keeps as a block beside a tool_result and the synthesis joins into
     it is a keep-beside case not implemented yet
     (`docs/derisk/api-context-view/P0-binary-read.md`, "Beside the
     tool results"). Rerun a
     failure under the previous SDK to tell a bump regression from an
     older defect; (4) record the run in this update's spec (step 10).
     Never widen a tolerance to make a bump pass.

   - Read the answering shim's warnings in the test output
     (`answering shim: the CLI sent an unknown …`): a request body key or
     `anthropic-beta` value outside the allowlists in
     `tests/sdk/answering-shim.ts`. A new one can announce behaviour the
     shim must now answer (2.1.332's server-side auto-mode classifier came
     as `safeguards` plus a beta, and auto mode broke silently). For each,
     find in the binary what it asks of the server, make the shim (or the
     test's `ShimReply`) answer it if needed, then add it to the allowlist.
     The free shim suites alone (`tests/sdk/hook-events/generated/`,
     `amend-allow`, `interrupt-marker`, `steer-slash-trim`,
     `ask-user-question-shim`) exercise most request shapes.

   Add only further cases for changed behavior that clauctl actually depends on:
   Query controls, queueing, tools/MCP, compaction, session rollover, resume,
   set-context, or TUI rendering. A declaration change alone does not require a
   live case. Reuse other focused harnesses under `docs/derisk/` when they
   directly cover a changed assumption; do not rerun every historical experiment. State expected assertions and dollar/time ceilings before
   seeking approval. Enforce the wall-clock ceiling
   externally; for spend, account for `maxBudgetUsd`'s one-request overshoot and stop
   before the approved headroom is exhausted. Preserve only sanitized failing
   captures—never credentials, tokens, environment dumps, or private config—and
   remove successful temporary agent state.

10. Finish the update's spec, `docs/specs/sdk-updates/sdk-<target>.md`
    (started in step 4; `sdk-0.3.332.md` is the model), containing:

- old and new exact versions;
- how the SDK is changing (step 4);
- notable declaration/runtime changes and their disposition;
- updated call sites and adopted/deferred opportunities;
- offline and live tests run (or live tests explicitly not run);
- unresolved risks, including behavior not represented in declarations.
