# Turn the compaction-boundary captures into SDK test expectations

The compaction-boundary SDK test (tests/sdk/compact-boundary-suite.test.ts)
pins the session-loading model through a derisk directory:

- it spawns docs/derisk/compact-boundary-injection/run-suite.mjs, which
  runs every probe;
- each probe rewrites its checked-in captures
  (`captures/*-report.json`, `*.jsonl`);
- check-reports.mjs asserts over those reports.

So the expectations live in a derisk script, spread over regenerated files,
rather than in the test.

## Decided (Anton, 2026-11-03)

- **This setup is a historical artifact.** It should eventually become
  SDK tests whose expected values are literals in the test, like the
  hook-events suite (docs/specs/hook-events/sdk-suite.md). Checked-in
  captures should then no longer be the source of expectations.

## Open

- **Which checks become tests.** check-reports.mjs carries per-version
  drift tables (p1e, p20 kill1). Decide how a literal expectation handles
  them.
- **What happens to the captures.** Do the captures and run-suite.mjs stay
  as derisk history once the tests exist?
- **Cost.** The suite makes about 75 haiku calls plus a few sonnet calls
  (about $1). Check whether the answering shim (tests/sdk/answering-shim.ts)
  could replace some of them.
- **The other SDK tests that write captures.** Verify by grepping
  tests/sdk/ for writes into `docs/`.
