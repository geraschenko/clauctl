When there's redacted thinking, clauctl's TUI shows
"Thought for 98 tokens (ctrl+o to expand)"
but it's a lie. Expanding just says that the text is redacted. In this situation, we should set nextLevelShowsMore to false.
