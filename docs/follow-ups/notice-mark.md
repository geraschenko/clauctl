# Mark notices with `∷`

Claude Code 2.1.337 starts each of its notices with `∷` (2.1.332: `·`), for
example `∷ Conversation compacted (ctrl+o for the summary)`
(docs/derisk/tui-parity/diff-catalog-2.1.337.html, notice-mark).

clauctl draws a notice (`NoticeElement`,
src/view/element-view/notice-element-view.ts) as dim text in the
transcript's two-column gutter indent, with no mark at all.

## Decided (Anton, 2026-12-09)

- clauctl's notices take the `∷` mark.

## Open

- Who places it. Marks are a sink's job (src/view/AGENTS.md: a sink
  places gutters): the TUI transcript (src/tui/transcript/transcript.ts)
  would put `∷` in the gutter of a notice's first line, as it puts `●`
  before assistant text. `format messages` needs the same decision.
- Colour: dim like the text, or the notice's own colour (warning for a
  tracker anomaly, error for a model refusal).
- Whether every notice kind takes it, or only those that stand alone
  (`[model: a -> b]` already brackets itself).
- The glyph goes in src/view/style/glyphs.ts beside the entry glyphs;
  `OTHER_ENTRY_GLYPH` (`·`) marks session entries in the tree and is a
  different thing.

## Decision (Anton, 2026-12-09)

The SDK 0.3.337 bump omits the glyph. The mark and a single source of truth for element glyphs land with the `format messages` overhaul (task f386); the design input is `docs/specs/presentation-policy/elements-as-data/element-glyphs.md` in the main checkout (`~/git/geraschenko/clauctl`), not yet in this worktree.
