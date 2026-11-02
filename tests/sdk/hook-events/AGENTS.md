# Hook-events suite rules

How the suite works: README.md.

- **Never edit a generated file** (everything in generated/). Change
  cases.ts or scenarios.ts, then run
  `npm run test:sdk:update-hook-literals [file prefix]`, then the suite.
  A test that fails on an unchanged tree is a cause to find, not a
  literal to regenerate. When the cause is concurrent hooks, record them
  in docs/derisk/hook-events/FINDINGS.md.
- **Await hooks that fire after a turn's result.** StopFailure fires
  after its turn's error result. Ending the input then races the hook
  against the session's teardown, so the stop-failure trigger sends one
  more prompt once `waitForHook` sees the hook. Do the same for any
  such hook.
- **Await, don't sleep:** a scenario that needs a hook to have fired
  awaits `waitForHook(event)` (it watches hook.ts's log).
