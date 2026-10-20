# Views

- **Element view** (`element-view/`): renders one element (a tool call
  with its result, an attachment, a text block, a user-turn part) at one
  `ShownLevel`: `render(input…, level, context)`. Every sink uses element
  views.
- **Entry view** (`entry-view/`): renders one session entry's shown
  elements, each at its own level, by composing element views:
  `render(entry, shown, toolCalls, levelOf, maxChars)`. Only the tree
  (`tree-lines.ts`) and `format entries` use entry views; the TUI
  transcript and `format messages` have no session entry and render
  element views directly. The `entry-view-importers` rule in
  `.dependency-cruiser.cjs` keeps this boundary.
- Element views return `ViewRendering`, a union on the level the view
  rendered at (with the coalesced clause); entry views return
  `EntryRendering`. Both exist for the transcript. A view of
  anything else (the permission dialog) returns its own `…Rendering`.
- A view family with a registry (`tool-view/`, `attachment-view/`,
  `entry-view/`) has one file per view and a `…-view-for.ts` registry,
  the only importer of the views from outside the family. Inside a family, a `-view.ts`
  file produces that family's view.
