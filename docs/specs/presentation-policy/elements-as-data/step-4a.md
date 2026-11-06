# Step 4a: renderings are finished lines

Phase spec of [elements-as-data.md](../elements-as-data.md), step 4
(split into 4a, this spec, and 4b, the tree on elements). The derisk is
in the overview's IMPLEMENTATION IDEAS, "Step 4 derisk"; the type design
is the approved usage sketch [step-4a.sketch.ts](step-4a.sketch.ts).

Status: written 2026-11-07; Open questions resolved with Anton
2026-11-08. Ready to implement.

# SPEC

## Problem

An element view returns a `ViewRendering<H>`: a header (a string, or a
structured `ToolHeader`), body blocks (`ViewBlock {text, kind,
isConversation}`) and `nextLevelShowsMore`. Every sink finishes the job
itself after `render`, and each finishes it differently:

- The TUI's tool component draws claude's look (`▸ Bash(ls -la)`,
  wrapped to 2 lines, result blocks starting at column 2 with `⤷` and
  two spaces and hanging at column 5, the
  OSC 8 link, the expand hint); `format` and the tree bracket the same
  header (`[Bash: ls -la]`) and nest blocks with `⤷` and 2 spaces.
- The TUI renders markdown blocks with pi-tui's `Markdown`; `format`
  prints them raw.
- Sinks cut collapsed lines to their width, except conversation blocks,
  which is why `isConversation` exists.
- The tree joins several elements' headers into one row.

So one element looks different in each presentation, and the knowledge
of how it looks is spread over the view and five sinks.

## Goal

A rendering is finished text: lines in the one look, the TUI's, wrapped
or cut to the width, styled, markdown rendered. Every formatting decision
is the view's, from its `PresentationContext`. A sink only places lines:
its gutter glyph, indentation, order, and merging coalesced runs.

## Success criteria

1. `ViewRendering` holds `lines` (one line at one-line) or a coalesced
   clause, and nothing else: no header, `ViewBlock`, type parameter or
   `nextLevelShowsMore`. `renderingHeader`, `renderingBody`,
   `renderingNextLevelShowsMore`, `renderingLines` and `blockLines` are
   gone.
2. No sink wraps, cuts, prefixes or styles a view's lines. The TUI,
   `format` and the tree draw a tool call the same way (`Bash(ls -la)`),
   each behind its own gutter.
3. The TUI's transcript output is unchanged, except as listed in
   Behaviour changes: the parity captures
   (`scripts/tui-parity/out/*.clauctl.*`) recapture byte-identical apart
   from those.
4. src/view/style/markdown.ts is the only importer of pi-tui's
   `Markdown`, and a dependency-cruiser rule says so.
5. `renderTool` (tool-element-view.ts) is the only place a call, its
   result and its hook outputs join; the TUI's tool component renders a
   `ToolElement` through `elementView`.
6. `npm run ready` passes.

## Behaviour changes

- **The call look everywhere** (`format`, the tree): `Name(arg)` in place
  of `[Name: arg]`; result lines behind `⤷` and two spaces (or `✗`) with a
  3-column hang in place of `⤷` and 2 spaces; a description call
  (`Bash(description)`) with its arg on the next line above one-line.
- **The outcome follows a one-line call:** `Edit(a.ts) → +3 -1`,
  `Read(x) → error`, AskUserQuestion's answers. In the TUI too (it showed
  no outcome on the call line).
- **One-line is one line:** the TUI's one-line call no longer wraps to a
  second line.
- **Markdown** is rendered wherever the context has a theme (the TUI);
  `format` and the tree print it raw, as today.
- **The tree** (accepted in the derisk): a row's text is the first line
  of the entry's rendering and the rest nests beneath verbatim; a
  collapsed result row's text is the result's first line, not `[Read:
  ok]` / `12 lines`; a row with several elements no longer joins their
  headers (the first element's line is the row). An entry whose
  rendering is empty shows `(no content)`.
- `format entries` prints each entry's first line, as it printed its
  header.

## Type design

The sketch holds every new and changed type and the call sites that
judged them. Rules it doesn't show:

- **`ElementRendering`** (element-rendering.ts) loses its type parameter;
  `TextRendering` and `ToolRendering` go. Lines carry no gutter. The
  stop mark begins the first line; with no summary line (text at
  collapsed and expanded) it is a line of its own, as the header-alone
  mark was.
- **`PresentationContext`** (element-view.ts) is `{style, width,
  markdownTheme, hyperlinks, expandHint?}`; `width` replaces `maxChars`
  and is the room after the sink's gutter. `expandHint` is appended to
  the last line when the next level would show more or the view cut, by
  the shared hint-placement function (`withExpandHint`, moved from
  src/tui).
- **Contexts that extend it:** `ToolViewContext extends
  PresentationContext {cwd, toolName}`. `TextViewContext` and the
  attachment views' context become `PresentationContext` plus their own
  fields (`thinkingSeconds?`; `type`), `maxChars` gone.
- **`ToolView`**: `render` receives the result only at coalesced and
  one-line. `renderResult` returns the result's text with no gutter;
  its default (`resultRendering`) is, at one-line, the call's one-line
  rendering with the result, above it the result's text. `callArg(args)`
  is new. `headerLink` goes: its path is `ToolHeader.link`.
- **`ToolHeader`** is private to tool-view/ and is the input of
  `callLines` (tool-view/call-lines.ts), which replaces `oneLineHeader`
  and the TUI's `headerLines`/`wrappedHeaderLines`: claude's look,
  `→ outcome` at one-line only, the stop mark first and never cut, the
  OSC 8 link under `hyperlinks` when the arg fits untouched on one line.
  The glyph is not part of it.
- **`renderTool`** places each part it joins behind a result gutter, as
  the result's sink: `⤷` and two spaces, with a 3-column hang (`✗` and error-styled
  text for an error result below expanded, as the TUI's error block),
  then each hook output behind a grey `⤷`, each rendered at
  `width - 3`. Behind the TUI's 2-column gutter indent this is today's
  `⤷` at column 2 and 5-column hang. At coalesced with allow feedback it still
  declines to collapsed.
- **A user command's output part** is a result to its sink: the view
  returns its text, and the sink places it behind `⤷` (the TUI's
  user-command component; the tree's user-turn entry view).
- **Styling that moves into views:** the attachment views' grey lines
  (attachment.ts styled every line grey), the error result's red text.
- **`EntryRendering`** (entry-view.ts) is `{lines}`: the entry's shown
  elements' lines in order. `elementsBody` concatenates them; the
  assistant view's and results view's header composition goes.
- **Markdown** (src/view/style/markdown.ts): `markdownLines(text, width,
  theme, options?)` over pi-tui's `Markdown`, and the markdown theme
  (moved from tui/theme.ts `getMarkdownTheme`). Thinking passes pi's grey
  italic options, as today.
- **Moved from src/tui into src/view** (the views now do this layout):
  `wrapHeaderArg` and the result-block layout (`resultBlockLines`,
  `ResultBlockStyle`) from tool-execution.ts, and `withExpandHint` /
  `hintFits` from expand-hint-line.ts.

## Data flow

- Each sink builds one `PresentationContext` per render: style; width
  less its gutter; the markdown theme or undefined; hyperlinks; the
  expand hint or none. The TUI: `ANSI_STYLE`, `width - 2`, the theme,
  `getCapabilities().hyperlinks`, `keyHint("app.tools.expand", "to
  expand")`. `format`: `PLAIN_STYLE`, its width, no theme, no links, no
  hint. The tree: its style, its text column less the nesting indent, no
  theme, no links, no hint.
- The view returns lines; the sink prefixes its gutter on the first line
  and indents the rest by the gutter's width:
  - the TUI: `▸` coloured from the element's result (grey pending,
    success, error), `●` for assistant text, the `❯` band for prompts;
  - the tree: its glyph column, as today;
  - `format messages`: none (speaker blocks name the speaker);
  - `format events` and the tree's standalone result row: `⤷`/`✗`.
- Coalesced: the sink merges a run's clauses and places the run's line
  (and, in the TUI, its hint), as today.
- The TUI's tool component holds a `ToolElement`: transcript.ts hands it
  the `HookOutput` (in place of `hookContextDisplayText`'s string). Its
  subagent nesting and hint stay the component's.

## Cost

- The TUI renders an element's lines per width, markdown included; pi's
  `Markdown` component did the same work, and `CachedLinesComponent`
  caches per width. No other cost changes.
- Review effort concentrates on criterion 3: moving the TUI's layout
  into views must reproduce its bytes (the gutter and pad arithmetic of
  `withClaudeLayout` and the result hang).

## Edge cases

- An empty rendering (no text): the view returns `[""]` at one-line and
  `[]` above it; the sink decides (the tree shows `(no content)`, the TUI
  nothing).
- A width too small for the gutter: views treat `width` below 1 as 1.
- A view that declines to a higher level: the joined rendering takes the
  higher level (F8).
- Allow feedback is never cut, by its view, at any level.

## Non-goals

- The tree on elements (`entryElements`, `ShownEntry.elements`, deleting
  `RenderableElement`): step 4b.
- TUI components on elements other than the tool component, the
  streaming paths, `render-types.ts`: step 5.
- Choosing the gutter glyph from an element in a shared function.

## Open

None.

## Resolved

- The expand hint across a join: option (a) (Anton). The TUI drew one
  hint at the end of a tool when the call line was cut or any part
  would show more at the next level; `renderTool` can't tell that from
  the parts' lines. The parts it joins (the call, the result, each hook
  output) return the element-view-private `PartRendering` (sketch):
  they render without the hint, and `renderTool` appends one at the end
  when any part's `nextLevelShowsMore` is set. The public
  `ViewRendering` has no flag; a view rendering alone appends its own
  hint.
- The size indicator: recorded for 4b in the overview's WORK LOG
  (Anton).
- A one-line description call shows `Bash(description) → outcome`; the
  arg appears only above one-line (Anton).
- The prompt's inline styling (`styleInlineMarkdown`: code, bold,
  italic; the white text) moves into `userTurnPartView`'s `render`
  (Anton). The TUI keeps the band: the `❯` gutter and the background
  painted across gutter and text, because the background covers the
  gutter's cells, which the view doesn't own. `Style` gains the prompt's
  code colour (`38;5;153`, user-message.ts `promptCode`).

# IMPLEMENTATION IDEAS

- Order: move the layout helpers and the markdown theme into src/view
  first (TUI unchanged, recapture identical); then the types and every
  view at once (they don't compile apart); then the sinks.
- `withClaudeLayout` renders at width+2 and replaces the pad with the
  `●` gutter; with the gutter in the sink, the view renders at
  `width - 2` with pad 0. Check the trailing-space stripping against the
  captures.
- The hint: tool-execution put it on the header when there was no body,
  else on the last block with `mayCut = !isConversation` and the result
  indent. Inside the view this is one call to `withExpandHint` on the
  last line.
- The reader survey (overview, "4a reader survey") lists every current
  reader and what it does.
- Criterion 3's check: `node scripts/tui-parity/capture.ts` renders the
  clauctl side straight from the session files (render-session.ts) and
  reuses the cached claude captures; the generated sessions are in
  ~/.cache/clauctl-tui-parity (107 present 2026-11-08), so no API calls.
  Capture before task 1 as the baseline, then diff after each task.
- Task 1 is a pure move and can be committed alone; tasks 2 and 3 only
  compile together.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Task 1: move `wrapHeaderArg`, the result-block layout and
      `withExpandHint` into src/view, and the markdown theme and
      `markdownLines` into src/view/style/markdown.ts; the
      dependency-cruiser rule (criterion 4); TUI captures identical.
      Done 2026-11-08: style/wrap-header-arg.ts, style/result-block.ts,
      style/expand-hint.ts, style/markdown.ts (`MARKDOWN_THEME`,
      `THINKING_TEXT_STYLE`, `markdownLines(text, width, theme,
      {defaultTextStyle?, paddingX?})`); tui/theme.ts lost
      `getMarkdownTheme` and the md colours; the permission prompt, a
      fifth `Markdown` user, goes through `markdownLines` too. Parity
      baseline identical; `npm run ready` passes.
- Parity baseline (2026-11-08, at the task 1 commit): the scenarios were
  regenerated (`generate.ts`, Anton OK'd the API cost) and captured;
  the clauctl side was copied to /tmp/p4a/parity-base (88 files). The
  scratch baseline /tmp/p4a/base renders 148 sessions (list.txt, now
  including the 9 scenarios) at widths 100 and 50. Check:
  `node /tmp/p4a/render-all.ts /tmp/p4a/list.txt /tmp/p4a/now && diff -r
  /tmp/p4a/base /tmp/p4a/now`, and `node scripts/tui-parity/capture.ts`,
  then diff out/_.clauctl._ against parity-base.
- Task 2 plan (in progress):
  - view-rendering.ts: done. `ViewRendering` is lines;
    `PartRendering`, `PresentationContext` and `TextViewContext extends
    PresentationContext {thinkingSeconds?}` live here (element-view.ts
    re-exports `PresentationContext`).
  - tool-view/: each view's old `render` becomes `layout(args, level,
    context, result?) → ToolLayout` (the old `ToolRendering` shape, with
    `ToolBlock {text, part, isConversation?}` blocks; see Tensions,
    "blocks name their owner"); `headerLink` becomes the layout view's
    `link`. One wrapper (tool-view/tool-view-of-layout.ts) builds the
    public `ToolView` (`render` → the call's `PartRendering`,
    `renderResult` → the result part's paragraphs, `callArg`) from a
    layout view.
  - `callLines` (tool-view/call-lines.ts) is tool-execution.ts's
    `headerLines`/`wrappedHeaderLines` without the `▸` prefix: the
    name's width is measured without the glyph, the continuation indent
    is 4 (6 less the 2-column gutter), and the `…)` cut is at `width`
    (was `width - 2` with the gutter).
  - Then text, thinking, user-turn part, attachment, hook output, and
    the small views; then task 3's sinks.
  - Progress (2026-11-08, mid task 2), done:
    - tool-view/ compiles: views are `ToolLayoutView`s (`layout`,
      `link`), with blocks marked `part: "call" | "result" |
      "resultHang"`. Bash's command and Agent's prompt are `call`; Edit's
      diff and Write's preview are `resultHang`; the default view's args
      JSON is a `call` block of its own.
    - `layoutHeader`/`layoutBody` are in shared-renderings.ts.
    - call-lines.ts is written. It cuts plain, with `clipToWidth` instead
      of truncateToWidth, so `format` gets no resets. The description's
      arg line used truncateToWidth before, so check the parity bytes.
    - tool-view-of-layout.ts: `toolViewOfLayout` (render → the call's
      `PartRendering` with the call detail hanging by
      `CALL_DETAIL_INDENT = 3`; renderResult → `ResultPartRendering
      {level, paragraphs, nextLevelShowsMore}`, with result paragraphs
      red below expanded on an error; callArg reads the collapsed
      header's arg).
    - tool-view-for.ts wraps every layout view.
    - one-line-header.ts and its test are deleted.
    - style/result-block.ts gained `blockTextLines(text, capacity,
      layout)`.
  - Done since (the same session):
    - tool-element-view.ts is rewritten: `renderTool` and
      `renderToolResult` take a `PresentationContext` and return lines
      (`RESULT_GUTTER_WIDTH = 3`, `paragraphLines`, `hinted`). The stop
      mark is prefixed to the first call line without narrowing the
      width; a small open item.
    - hook-output-block.ts: `hookOutputBlock` is replaced by
      `hookOutputLines(hookOutput, style, width)`, which wraps.
    - `ResultParagraph.isConversation` sets `mayCut` false for the hint.
  - Done since (the same session): every element view returns lines.
    - element-view.ts: one `render` signature (the overloads went: every
      view returns `ViewRendering`); `withMalformedMark` and
      `withStopMark` (abnormal-stop.ts) mark the first line, cut back to
      the width; at one-line the view renders narrower by the mark.
      renderTool renders the call narrower by the stop mark and indents
      its later lines by it.
    - style/clip-to-width.ts: `clipToWidth` (moved from call-lines.ts;
      styled text goes to pi-tui's truncateToWidth) and `oneLineClip`.
    - text-view.ts: `conversationLines(text, kind, context)` (markdown
      under the theme, else wrapped as typed) and `collapsedText`.
    - thinking: the `Thought for N tokens` line, then its text.
    - user-turn-part-view.ts: the prompt styling (`styleInlineMarkdown`,
      white, wrapped one column short) under a markdown theme; `Style`
      gained `promptCode`.
    - the attachment views and the hook output view draw grey lines (the
      TUI's attachment.ts look: body under the header, no `⤷`).
    - the single-line views share `singleLineRendering` (view-rendering.ts).
  - Task 3 progress (same session), done: format (element-output.ts
    renders every element through `elementView` with `formatContext(width)`;
    tool-text.ts deleted, events.ts' askText renders a pending
    `ToolElement`); `thinkingSummary` (`[thinking]` prefix) deleted;
    entry views return `{lines}` via `elementsLines` (element-bodies.ts);
    tool results via `elementView` on a `ToolResultElement`; the user-turn
    entry view places command output behind `⤷` (`behindResultGutter`,
    style/result-gutter.ts, shared with renderTool); assistant entry view
    keeps `(reason)` for an otherwise empty abnormal stop; tree-lines
    takes the first line, `(no content)` when empty; renderables route
    tool calls through `renderTool`. TUI: tool-execution.ts holds a
    `ToolElement` (`addHookOutput(HookOutput)`, constructor takes the call
    id), renders via `elementView` behind the `▸` gutter at width-2;
    attachment.ts, user-message.ts (`bandLines` exported, no hint on
    prompts), user-command.ts (command line through the view, output
    behind `⤷`).
  - Also done: assistant-message.ts (`addTextRendering(view, text,
    level)` renders the text view per width behind the output pad, `●`
    above one-line; blank lines stay empty), permission-views.ts
    (`callArg`; its own `PermissionViewContext {cwd, style, toolName}`),
    ask-prompt. Non-test sources typecheck and lint clean.
  - Parity (2026-11-08): recaptured; every `.txt` identical; the only
    `.ansi` difference in all 9 scenarios is the glyph's SGR span
    (`grey("  ⤷  ")` → `"  " + grey("⤷  ")`); checked by normalizing it
    away with sed and diffing (0 lines). See Tensions.
  - Task 4 (2026-11-08): a sub-agent moved the tests to the new API,
    leaving tests that exposed product bugs failing. Fixed since:
    - one-line with a result is `Name(arg) → outcome` (`resultOutcome`
      and `withOutcome` in shared-renderings.ts; it was the result summary
      in the arg slot); AskUserQuestion's invalid input keeps only the
      outcome;
    - `renderToolResult` shows the result's paragraphs when the view
      declines coalesced (it showed the call);
    - a pending AskUserQuestion's questions are call detail (`part:
      "call"`), so they show under the pending call;
    - an unthemed one-line prompt is cut at the width (`promptWidth`); a
      command line is `oneLineClip`ped;
    - `format` places command output behind `⤷`: `placedUserTurnPart`
      (element-view/placed-user-turn-part.ts) is shared by the TUI's
      user-command, the user-turn entry view (above one-line: its one-line
      part is the tree's row) and element-output.ts;
    - the TUI's clause probes (`coalescedClauses`) rendered at an
      unbounded width, which made pi's `Text` throw when the view declined;
      they render at 80;
    - a name-only call line is cut to the width;
    - `resultBlockLines` and its styles had no product user: deleted;
      style/result-block.ts is now style/block-text-lines.ts (`git mv`).
  - Parity rechecked after these: every `.txt` identical, `.ansi` only the
    glyph's SGR span.
  - Open (Tensions, for Anton): the `format messages` header rule (6
    tests in messages.test.ts) and the tree's thinking row (1 test in
    shown-entry.test.ts) fail; every other presubmit check passes.
  - Not done: the scratch 148-session render (/tmp/p4a/render-all.ts
    needs the new API).
  - Task 5 done: src/view/AGENTS.md, and the overview's Type design, Data
    flow and WORK LOG (by a sub-agent).
  - Task 6, the critical review (by a sub-agent), found:
    1. A one-line call drops allow feedback (the spec's edge case says it
       is never cut).
    2. The tree renders the row at `textWidth`, and `dagLineText` then
       cuts it for the uuid label and the size column.
    3. user-command.ts styles the command line white in the sink.
    4. `ToolHeader.stopMark` is dead: renderTool owns the mark.
    5. The result glyph is built in 4 places and `RESULT_HANG` is defined
       twice; the standalone result's later paragraphs use a grey `⤷` on
       an error.
    6. Assistant text is narrowed by the stop mark above one-line too.
    7. Unused exports.
    8. No tests for callLines' cut cascade.
    9. Stale names and comments (`HeaderedLevel`, tool-view.ts,
       thinking-element-view.ts, tool-execution.ts).
    10. Branches on sum types that aren't exhaustive switches.
    11. Minor TUI tidy-ups.

    Fixed (2026-11-08), per finding:
    1. renderTool declines one-line to collapsed with allow feedback, as
       coalesced (test in element-view.test.ts).
    2. `rowMessage` renders at the text column less the label prefix;
       dag-lines.ts passes `message` the width less the size column
       (`sizeColumnWidth`). One tree test changed (tool:\*=expanded
       bodies wrap narrower). No sink cut fires in tree tests or 25 real
       sessions, except one cause outside the finding: `blockTextLines`
       cuts plain text with pi-tui's `truncateToWidth`, whose ANSI resets
       `truncateText` counts as width. Using `clipToWidth` there changes
       the TUI's bytes (subagent capture), so it is open, for Anton.
    3. `userTurnPartView` styles a command line white under a markdown
       theme; user-command.ts only bands it.
    4. `ToolHeader.stopMark` and callLines' marked branch deleted.
    5. `resultGlyph(style, isError)` and `RESULT_HANG` in
       style/result-gutter.ts; the standalone result's later paragraphs
       take renderTool's `✗` on an error below expanded.
    6. `stopMarkedContext` narrows by the mark at one-line and at
       coalesced (text declines coalesced with its one-line rendering).
    7. The three un-exported (no knip in this repo; tsc and lint pass).
    8. call-lines.test.ts added; tool-view.test.ts' helper is
       `renderedCallLines`.
    9. `LinesLevel` (also in the overview's Type design); comments fixed;
       attachment views' `width`.
    10. Exhaustive switches in all three.
    11. tool-execution.ts: `isHidden()` became `shownLevel(): ShownLevel |
        undefined`, since dropping the check lost the type narrowing;
        `GUTTER_WIDTH` in render. assistant-message.ts passes the text
        kind (`assistantTextLayout`).
  - The original plan for renderTool, kept for reference:
    - tool-element-view.ts `renderTool`: the call's lines; each result
      paragraph behind `⤷` and two spaces (grey; `✗` red on an error
      below expanded) or a 3-space hang; the hint via `withExpandHint` on
      the last call/result line (`mayCut` false when the last block is a
      user's words; indent 3), before the hook outputs. The hook outputs
      follow, each behind a grey `⤷` with grey text (old
      HOOK_CONTEXT_BLOCK_STYLE). The stop mark goes into the header.
      Allow feedback declines coalesced to collapsed.
    - `renderToolResult` (public): one-line is the call's one-line
      rendering with the result; above it, the paragraphs, with the
      first paragraph's glyph left to the sink.
    - Then fix element-view.ts and index.ts, the text views and the
      rest.
    - The SGR span of the result glyph moves: the old line was
      grey(" ⤷ ") + text, the new one is " " (sink) + grey("⤷ ") +
      text. Visible text is identical, the bytes are not. Record it as a
      tension if the captures differ.
- [x] Task 2: the types (sketch) and every view on lines: text, thinking,
      user-turn part, attachment and wire-text, hook output, compact
      boundary, control, interrupt marker, other; `callLines`; every tool
      view, `callArg`; `renderTool`'s join and gutters.
- [x] Task 3: the sinks: `format` (element-output.ts, tool-text.ts), the
      entry views and tree-lines.ts, the TUI components (tool-execution
      on `ToolElement`, assistant-message, user-message, user-command,
      attachment, coalesced-line), the permission dialog, compact-summary
      and question-prompt through `markdownLines`.
- [x] Task 4: tests: unit tests updated to the one look; recapture the
      parity captures and check each diff is a listed behaviour change;
      `npm run ready`.
- [x] Update the overview (Type design, Data flow, WORK LOG) and
      src/view/AGENTS.md (renderings are lines; `renderingHeader` etc.
      gone).
- [x] Critical review (spec skill's review.md)
- Decisions of 2026-11-09 implemented (one change each, `npm run ready`
  passing after each):
  - Headers: `FormatBlock {speaker, body}`, every block has a `Speaker`
    (src/format/speaker.ts); a header prints when the speaker changes;
    `hasRawTextLine`, `forceNextHeader` and `ASSISTANT_HEADER` gone, the
    cursor line is a chunk without a speaker. Surprise: the decision
    doesn't name a command's output; it is the user's (a result to the
    user's command, as a tool result is the assistant's), and a slash
    command is the user's whatever its `textKind` (command entries are
    non-human origin).
  - Thinking: one-line `(Thought for N tokens) text…` (`(Thought for
    Ns)`/`(Thought)` without tokens; the seconds drop when tokens are
    known); redacted is one line at every level but coalesced. The
    tree's thinking rows show the raw text (an empty block: an empty
    row) until 4b.
  - `(no output)`, dim, is `userTurnPartView`'s rendering of an empty
    output at every level (not `placedUserTurnPart`'s), so the tree row
    shows it too. The TUI drops an empty `!` output before the view
    (`outputText`), so only an empty slash-command output shows it there.
  - `maxToolArgChars` → `width`, `--max-tool-arg-chars` → `--width`
    ("Output width", as `format tree`/`format entries`).
  - `callArg(args, cwd)`; the generic permission view passes its cwd.
    Only Read/Edit/Write abbreviate paths and each has its own permission
    view, so no dialog shows the difference yet (test on `callArg`).
  - `blockTextLines` cuts with `clipToWidth`. Parity recaptured: no file
    in scripts/tui-parity/out changed (`.txt` or `.ansi`); the subagent
    byte change noted above did not occur.
  - `StopMark` is the mark's text (`string`), `stopMarkColumns` derives
    its width; `renderInterruptMarker`/`renderOther` inlined (files
    removed); element-bodies.ts → elements-lines.ts; tool-execution.test
    call ids `toolu_t`.
  - The TUI groups runs at render time: `rebuild()` adds each sequence
    of run members (`runMember`: tool, attachment, finalized assistant)
    as one `runMembersComponent`, whose `render(width)` runs
    `runSegments` with `coalescedClauses(width)`, cached per width until
    the next rebuild replaces it. Tool and attachment components share
    one `WidthMemo` (cached-lines.ts) of the element's rendering between
    `coalescedClauses` and `computeLines`, so a declining view's lines are
    the ones shown. Three transcript tests counted children per item;
    they now check text or the grouped count. Parity: no file in
    scripts/tui-parity/out changed.
  - Review (Anton, 9c58645): `WidthMemo` → `Memo` with one key (the
    width is one of its inputs); `RunMember`/`runMember` gone: each
    non-empty part is one `coalescedRunsComponent(part, itemClauses,
    hint)` (transcript/coalesced-runs.ts), and coalesced-line.ts only
    draws a run's line. Transcript tests assert rendered text, not
    container children.
  - One ⤷ per result (Anton, 2026-11-10): a result's later paragraphs
    hang 3 columns; hook outputs keep a ⤷ each. New test in
    element-view.test.ts (Read expanded).
  - Wide re-render (2026-11-10, /tmp/p4a/render-all.ts against
    /tmp/p4a/base): 104 of the 148 sessions were parity-cache files the
    recapture replaced (both sides ENOENT); of the other 44 at widths 100
    and 50, 61 renders are identical as plain text, 27 differ. Every
    differing hunk is one of: the default view's args JSON hangs under
    the call, its output behind its own ⤷ (blocks name their owner);
    `(no output)`; a slash command's line cut to one line (`/spec <long
    prompt>` loses the prompt); a one-line command output cut instead of
    wrapped (`/model`'s output at width 50).
  - Open (Anton, 2026-11-10: "slash-command prompts should be expanded
    by default, not cut to one line"): the command line and its output
    share the element kind `command` (collapsed by `*`), and the command
    line renders as one cut line at every level. Proposed: split the kind
    into `command` (the line: a user's words, rendered as a prompt is;
    expanded by default) and `commandOutput` (collapsed by default).
    **Decided (Anton, 2026-11-10):** four element kinds, one per part:
    `slashCommand`, `bashInput` (expanded by default; a command's words
    render as a prompt's do: in full above one-line, cut at one-line),
    `slashCommandOutput` (the part `commandOutput` renamed), `bashOutput`
    (collapsed by `*`). `--show` names the four; `command` goes; the TUI's
    `UserTurnExpansionLevels` has the four.
    Done: the TUI command block takes its command's level and its
    output's by kind (a standalone output is given its kind); a command's
    markdown stays literal (it is not a prompt's echo). Wide re-render:
    17 of 296 renders differ from base, all in the categories above minus
    the cut command line (`/spec` prompts show in full); parity unchanged.
  - `ViewRendering` → `ElementRendering` (view-rendering.ts →
    element-rendering.ts), in src, the overview's Type design and this
    spec's; src/view/AGENTS.md states the convention: a `…View`'s
    `render` returns its own `…Rendering` (element, entry, permission).
  - `ToolLayoutView.layout` → `render`, returning `ToolLayoutRendering`
    (was `ToolLayout`); its locals and the shared helpers' parameters say
    `layoutRendering`/`rendering`. The overview's Type design follows.

## Tensions

- **Unlisted behaviour changes, implemented, for Anton to accept or
  reject** (each follows from the Goal or criterion 2):
  - `format` and the tree wrap conversation text (prompts, assistant
    text, thinking) at their width; they printed it verbatim.
  - The `[thinking]` prefix (`thinkingSummary`) is gone: it was a sink
    prefixing a view's line. Thinking reads `Thought for N tokens`.
  - Attachment bodies follow the TUI's look (grey, under the header, no
    `⤷`); `format` drew `⤷`.
  - The TUI tool component declines coalesced only for allow feedback
    (renderTool's rule); it declined for any hook context.
  - A user command's line and a one-line prompt are cut to one line; they
    wrapped.
  - The tree's tool-result row shows the first result's first line; it
    showed the first failed result's header.
  - The TUI tool component has no `apiMessageFacts`, so it shows no stop
    mark (as before); `format` and the tree do.
  - A pending AskUserQuestion's questions (`format events`' ask lines)
    hang 3 columns under the call, without `⤷`: with no result they are
    the call's.
  - An empty command output shows `⤷  (no output)`, dim, in every
    sink. **Decided (Anton, 2026-11-09).**
  - `format` renders every element at its width: controls such as
    `[queued: …]` were cut at 100 whatever the option. **Decided (Anton,
    2026-11-09):** the option is `width` and the flag `--width`, as in
    `format tree`.
  - The permission dialog's default view abbreviates paths against the
    request's cwd: `callArg(args, cwd)`. **Decided (Anton, 2026-11-09).**
- **`format messages`' speaker headers repeat** (6 tests fail).
  **Decided (Anton, 2026-11-09):** a block is `== user ==` when the user
  typed it (a prompt, a slash command, a `!` command, a queued prompt) and
  `== assistant ==` otherwise; a header prints only when it differs from
  the last one printed. `hasRawTextLine` goes. Calls and results stay
  separate blocks unless the call is coalesced (`format` streams; it
  can't update a printed call). Analysis: `hasRawTextLine` (messages.ts) treats a block as
  self-delimiting when every line is bracketed; tool calls were
  `[Name: arg]` and now are `Name(arg)`, so after any tool block the
  header repeats. A line's shape no longer tells raw text apart.
  Proposed: decide by element kind. A block whose elements include
  conversation text (assistant text, thinking, a prompt or context tag)
  forces the next header. `FormatBlock` and `HeldLinesSlot` would carry
  that fact from the element. Open question: do attachment and hook
  bodies count? They are unbracketed now too.
- **The tree's thinking row shows the raw text** (1 test fails).
  **Decided (Anton, 2026-11-09):** thinking at one-line reads
  `(Thought for N tokens) text…`; redacted thinking reads `Thought for N
  tokens (text redacted)` on one line at every level but coalesced. The
  tree shows it once 4b puts it on elements; until then the failing test
  expects the raw text. Analysis: The tree renders renderables (`assistantRenderableElements`),
  whose thinking blocks lack `apiMessageFacts`, so they go through
  `thinkingView` (one-line: the text), not `renderThinking`. The row read
  `[thinking] hmm`; it now reads `hmm`. An empty (redacted) thinking
  block, common in recent sessions, gives an empty row. Options:
  - (a) accept this until 4b puts the tree on elements;
  - (b) have the renderable thinking block render `Thought` (plus its
    seconds) at one-line, with its text beneath above one-line.

  The Tension above ("Thinking reads `Thought for N tokens`") holds only
  for `format`.
- **The glyph's SGR span** is criterion 3's one byte difference: the view
  draws `grey("⤷  ")` after the sink's 2-column gutter, where the TUI
  drew `grey("  ⤷  ")`. Byte parity would need the view to own the
  gutter's cells, against F10. **Accepted (Anton, 2026-11-09).**

- Criterion 3's check as written doesn't run: out/manifest.json's 9
  transcript scenarios point at session files that no longer exist
  (`capture.ts` fails with ENOENT). The baseline instead renders 139
  sessions (the parity cache's 104 and 35 sampled from ~/.claude/projects)
  through render-session.ts at widths 100 and 50, with the scratch script
  /tmp/p4a/render-all.ts; the baseline is in /tmp/p4a/base. Regenerating
  the scenarios costs API calls, so I didn't.
- Criterion 4 can't be a dependency-cruiser rule: it sees modules, not
  named imports, and every TUI file imports pi-tui. It is an ESLint
  `@typescript-eslint/no-restricted-imports` rule on pi-tui's `Markdown`
  (eslint.config.js), using the typescript-eslint rule so that the
  per-directory `no-restricted-imports` options don't replace it.

- **The views' bodies don't split into "the call" and "one result
  behind one ⤷"** (task 2, before any edit; blocks implementation). The
  TUI today shows:
  - several ⤷ blocks per result: Read expanded (`⤷ Read N lines`, then
    `⤷ contents`) and WebSearch (one ⤷ per result entry);
    Anton expected one ⤷, on the result's first paragraph; hook outputs
    keep a ⤷ each (they delimit the result from the hook outputs).
    **Decided (Anton, 2026-11-10):** one ⤷ per result; its later
    paragraphs hang 3 columns.
  - call-side detail between the call line and the result: Bash's
    command (plain, expanded), Agent's prompt (plain, before its ⤷
    result), the default view's args JSON (a ⤷ block, expanded, pending
    too);
    (as implemented: call-side detail is `part: "call"`, never behind
    a ⤷; the ⤷ marks the result);
  - result-side plain blocks hanging with no glyph: Edit's diff, Write's
    preview.
    `renderTool` as sketched (the call's lines, then the result's text
    behind one ⤷ with a 3-column hang) reproduces the hanging plain
    blocks, but not the second and later ⤷ blocks, and it has nowhere to
    put call-side detail except the call's own lines. Criterion 3 (bytes
    identical) and the sketch conflict. **Resolved (Anton, 2026-11-08):
    option 1, blocks name their owner.** Cause: `ViewBlock.kind` said how a
    block is drawn, not whose it is, so the default view glued the args
    JSON into the result's block (stage 1.5 kept pi's "args JSON +
    output" fallback). Design:
  - inside tool-view/, a view's body blocks are `ToolBlock {text, part:
    "call" | "result" | "resultHang", isConversation?}`: call detail
    (Bash's command, Agent's prompt, the args JSON), a result paragraph
    behind its own ⤷, a result paragraph hanging (Edit's diff, Write's
    preview);
  - the call part's lines are `callLines(header)` and then the call
    blocks, hanging 3 columns; the result part is its paragraphs;
  - `renderTool` gives each `result` paragraph its ⤷ (`✗`, error-red,
    below expanded on an error result) and hangs `resultHang` ones by 3;
    the public result rendering (`renderToolResult`, the tree's
    standalone row) leaves the first paragraph's glyph to the sink;
  - behaviour change: the default view's args JSON hangs under the call
    without a ⤷.
- **Review decisions (Anton, 2026-11-09):**
  - The TUI groups coalesced runs in `render(width)`, so each component
    renders once, at the real width; no probe width.
  - `blockTextLines` cuts plain text with `clipToWidth`: pi-tui's
    `truncateToWidth` adds SGR resets even to plain text, which the
    tree's `truncateText` counts as columns.
  - `ViewRendering` becomes `ElementRendering`; `ToolLayoutView.layout`
    becomes `render`.
  - `StopMark.width` goes (it is `text`'s width plus 1);
    `renderInterruptMarker` and `renderOther` are inlined;
    `element-bodies.ts` becomes `elements-lines.ts`.

## Implementation-Time Decisions

- **The layout helpers live in src/view/style/.** The spec says "into
  src/view". style/ already holds what views and sinks share (styles,
  glyphs); a new layout/ directory would hold four files. The view
  AGENTS.md entry for style/ gets "line layout" added.
- **Command output is placed by one shared function** (`placedUserTurnPart`,
  element-view/). The spec has the sink place it, and three sinks do
  (TUI user-command, the user-turn entry view, `format`); per "upstream
  shared things" they share the placement rather than each drawing `⤷`.
- **The TUI's clause probes render at width 80** (superseded by the
  review decision to group in `render(width)`).
