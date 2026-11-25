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
  with its result, an attachment, a text block, a user-turn part) at the
  level it shows at. `shownElement` decides that level before anything
  renders (`elementLevel`, then coalesced only where the view gives a
  clause; a tool's attached hook outputs at their levels travel in its
  `ShownElement`); views render exactly the level given: a width-free `clause`
  for coalesced, `render` of a `LinesShownElement` for the rest. A sink
  switches on `shownElement.level`: a coalesced element's clause (held
  by the `ShownElement`) joins its run; at a lines level
  `elementView.render` gives the lines and the sink places them (gutter,
  indentation, a command output's `⤷` via `placedUserTurnPart`). No
  type wraps the two: `ShownElement` is already that union.
- **Entry row** (`entry-row/`): one session entry as a sink's row.
  `entryRow` builds the entry's elements once (`entryElements`), takes
  each one's level once (`shownElements`), drops the hidden ones, and
  adds the entry's marks (`entryMarks`: glyph and size, of the whole
  entry). The sink lays out its rows from the marks, then renders each
  at its width with `entryRowView.render(entryRow, presentationContext)`,
  every element through its element view. Only the tree
  (`tree/tree-lines.ts`) and `format entries` use entry rows; the TUI
  transcript and `format messages` render element views directly. The `entry-row-importers` rule in
  `.dependency-cruiser.cjs` keeps this boundary.
- A `…View`'s `render` returns the rendering of what it views: element
  views their finished lines (wrapped or cut to the context's width,
  styled, markdown rendered, no gutter), the entry row view
  `EntryRendering` (each shown element's lines, in order), permission
  views `PermissionRendering`. A sink only places lines and clauses: its
  gutter, indentation, order, and merging coalesced runs. A sink decides
  from data (a `ShownElement`'s level, an element's kind), never from a
  rendered line's shape, which changes with the look.
- A view family with a registry (`tool-view/`, `attachment-view/`) has one file per view and a `…-view-for.ts` registry,
  the only importer of the views from outside the family. Inside a family, a `-view.ts`
  file produces that family's view.
