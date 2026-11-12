# Views

- **Layout.** `element/`: the element data model (element types, the
  builders, and the SDK and session-entry conversions they read).
  `element-view/`: element views. `entry-row/`: entry rows.
  `presentation-policy/`: levels per element kind. `style/`: styles,
  glyphs, number formats and line layout (wrapping, cutting, gutters,
  markdown, the expand hint) shared by views and sinks. `tree/`: the session tree's
  lines. Code outside src/view imports each directory through its
  `index.ts` (the `view-barrels` rule in `.dependency-cruiser.cjs`).
- **Element view** (`element-view/`): renders one element (a tool call
  with its result, an attachment, a text block, a user-turn part) at one
  `ShownLevel`: `render(input…, level, context)`. Every sink uses element
  views.
- **Entry row** (`entry-row/`): one session entry as a sink's row.
  `entryRow` builds the entry's elements once (`entryElements`), takes
  each one's level once (`elementLevel`), drops the hidden ones, and
  adds the entry's marks (`entryMarks`: glyph and size, of the whole
  entry). The sink lays out its rows from the marks, then renders each
  at its width with `entryRowView.render(entryRow, presentationContext)`,
  every element through its element view. Only the tree
  (`tree/tree-lines.ts`) and `format entries` use entry rows; the TUI
  transcript and `format messages` render element views directly. The `entry-row-importers` rule in
  `.dependency-cruiser.cjs` keeps this boundary.
- A `…View`'s `render` returns the rendering of what it views, named
  for it: element views return `ElementRendering`, the entry row view
  `EntryRendering`, permission views `PermissionRendering`.
  `ElementRendering` is a union on the level the view rendered at: the
  coalesced clause, or finished lines (wrapped or cut to the context's
  width, styled, markdown rendered, no gutter). `EntryRendering` holds
  each shown element's `LinesRendering`, in order. A sink only places lines: its gutter, indentation, order,
  and merging coalesced runs. A sink decides from data (an element's
  kind), never from a rendered line's shape, which changes with the look.
  Readers narrow an `ElementRendering` on
  `level`, never with `"field" in rendering`, so a renamed field updates
  every reader.
- A view family with a registry (`tool-view/`, `attachment-view/`) has one file per view and a `…-view-for.ts` registry,
  the only importer of the views from outside the family. Inside a family, a `-view.ts`
  file produces that family's view.
