Thinking that has text is mislabelled: it is a paraphrase of the
assistant's lead-in before a tool call, not reasoning
(`docs/derisk/thinking-visibility/README.md`). Open: whether a view
should show it as something other than thinking. It is the second
thinking block of its response, after an empty one; pin that in
`tests/sdk/` before relying on it.

Decided and done (Anton, 2026-12-13): redacted thinking alone offers
nothing to expand. A run of one clause shows its element at one-line
(`Thought for 98 tokens (3s)`), which carries no hint. A
run of several keeps the hint, like every run: each thought's own line
shows its duration, which the clause does not
(`src/tui/transcript/coalesced-runs.ts`).
