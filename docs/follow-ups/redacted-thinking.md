When there's redacted thinking, clauctl's TUI shows
"Thought for 98 tokens (ctrl+o to expand)"
but it's a lie. Expanding just says that the text is redacted. In this situation, we should set nextLevelShowsMore to false.

Thinking that does have text is mislabelled the other way: it is a
paraphrase of the assistant's lead-in before a tool call, not reasoning
(`docs/derisk/thinking-visibility/README.md`). Open: whether a view
should show it as something other than thinking. It is the second
thinking block of its response, after an empty one; pin that in
`tests/sdk/` before relying on it.
