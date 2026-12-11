# Status bar: session totals and cache time

The footer shows the last request's context size and how much of its
input the prompt cache served (`cache 97%`, or `cache ✗` for a complete
miss; `src/tui/components/footer.ts`). Still wanted:

- **Session totals.** Total spend in dollars, maybe also tokens split
  input/output, as pi's footer has. Anton wants `AgentState` to track
  them. Re-evaluate the cache indicator then: a session-wide hit rate may
  replace the last request's.
  - **Experiment first:** what does the result frame's `total_cost_usd`
    cover? Find out whether it counts sub-agent requests, whether it
    resets on resume or after a compaction, and how to total a session
    loaded from its file (history entries carry `usage` and no cost).
- **Cache time.** How long a prompt sent now would still hit the prompt
  cache, e.g. `cache time: 12m`. It should not change quickly or draw the
  eye; in the usual case (a prompt within a few minutes) maybe show
  nothing. The next response's `usage` verifies whatever predictor we
  pick.
