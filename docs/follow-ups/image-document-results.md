# Image and document tool results: size and look

A tool result's content can hold `image` and `document` blocks (Read of a
picture or PDF, MCP tools). The decision below is a stopgap: it shows that
such a block exists, but measures it in characters and doesn't look like
the claude CLI.

## Decided (Anton, 2026-10-30; D10 in docs/specs/presentation-policy/elements-as-data.md)

- The shared `toolResultContentText(content)` (that spec's step 2) gives
  each non-text block a placeholder, `[<type>]` (`[image]`,
  `[document]`, …). Before it, the TUI and the tree dropped these blocks.
  src/format/api-messages.ts already prints `[<type>]`
  (docs/specs/api-messages.md) and switches to the shared function.
- The size in a result's summary header (`resultSummaryHeader`,
  src/view/element-view/tool-view/shared-renderings.ts) counts that
  placeholder text.

## Open

- **Size.** A result's size in tokens instead of characters, for every
  block type. How do we get an image's or document's token cost? The
  API's usage reports it per request, not per block.
- **Look.** How the claude CLI shows an image or document result: the
  header, the size, any preview line. Anton asked; it is unknown.

## Tasks

- [ ] Add a scripts/tui-parity scenario (scenarios.ts) that has claude
      Read an image and a PDF, and capture the claude CLI's rendering.
      Record differences in docs/derisk/tui-parity/diff-catalog.md.
- [ ] From the capture, decide with Anton what the TUI, the tree and
      `format` show for these blocks, and how size is measured.
