# Stage 1.5: level-aware views — header and body rendered together

> Status: **implemented** (2026-10-13), from Anton's review of stage 1
> (`// TDC:` comments in commit d590462e). Overview:
> docs/specs/presentation-policy.md. Predecessor:
> presentation-policy/stage-1-views.md.

# SPEC

## Problem

Stage 1 gave `ToolView` a level-independent `header` and a levelled `body`.
Review showed this is the wrong cut:

- The header depends on the level too: an expanded Bash body shows the
  command, so the header must not; AskUserQuestion's body shows its
  questions, so its header must not — except in a one-line context (tree
  rows, the permission dialog), where the header stands alone.
- Header and body need the same computation (Edit's `changedHunks` runs
  twice).
- The expand hint is threaded into views (`ToolViewContext.expandHint`),
  although only the TUI has one, and it gets wrapped or cut with the text.
- `oneLineHeader` clips each part to `maxChars` separately, so the line as a
  whole can exceed `maxChars` several times over.
- Expanded bodies of bespoke views (Read, Bash, Agent, WebSearch) repeat the
  call's args as generic JSON instead of showing what matters (file
  contents, the full command, the subagent prompt).
- Tree result rows repeat the call's header (`[Read: a.ts]` under
  `[Read: a.ts]`), telling the reader nothing about the result.

## Success criteria

1. Every view renders through one `render(args, level, ctx, result?)` that
   returns header, body and `nextLevelShowsMore` together; no view
   computes the same thing twice for one render.
2. At `"one-line"` the body is empty and the header alone identifies the
   call (or, given a result, summarizes the result — criterion 6).
3. No view sees an expand hint. The TUI shows the hint iff the view's
   `nextLevelShowsMore` or the TUI cut a line, and the width fits it
   (Decisions Q4, Q9); placement: Decisions Q8, Q16.
4. At `"collapsed"` the TUI truncates body lines to the width instead of
   wrapping them, except conversation blocks (Decisions A), which wrap; at
   `"expanded"` it wraps.
5. `oneLineHeader(..., maxChars)` returns at most `maxChars` display
   columns, brackets and separators included (clipping order: Decisions
   Q5).
6. Tree/entries result rows summarize the result, not the call:
   `[Bash: 5 lines, 45 bytes]`; a single-line result shows the line
   (`[Bash: done]`); no output `[Name: ok]` (also for an unknown call:
   `[tool: ok]`); an error `[Read → error: <first line>]`. No Bash exit
   code (not reliably available).
7. Expanded bodies:
   - Read: summary, then the file contents (no args JSON).
   - Bash: the full command (newlines kept), then the full output; the
     expanded header carries the description only.
   - Agent: header `[Agent: <subagent_type> — <description>]`; collapsed
     body is the prompt's first line (truncated by the TUI per criterion 4,
     cut to `maxChars` in `format`), then the Done summary; expanded is the
     full prompt, then the result content (Done line first when present,
     Decisions Q10).
   - WebSearch: collapsed is "Did N searches in Ts" (unchanged); expanded
     walks the structured result's `results` in order: each link list as
     one `title — url` line per hit, each commentary string as text. No
     args JSON (the query is in the header). Without a structured result
     (error, or several results in one entry), the result text as is.
   - The default view (tools without a bespoke view) keeps args JSON +
     content.
8. AskUserQuestion: the header carries the questions only at `"one-line"`;
   at collapsed/expanded the header is the name (`AskUserQuestion, user
   answered`) and the body shows questions and answers as in stage 1.
9. `--tool-results summary|full` becomes `--tool-results one-line|collapsed|expanded`
   (`MessageFormatOptions.toolResults: ExpansionLevel`).
10. Every `// TDC:` comment from d590462e that this stage addresses is
    removed; the EntryView-body one stays for stage 2.

## Type design

In src/format/entry-view/tool-view/tool-view.ts (stage 2 moves
`ExpansionLevel` to a file in src/format/entry-view/, when `EntryView` gains
levels):

```ts
/** How much of an element is shown. "one-line": the header alone, body
 *  empty by convention (tree rows, the permission dialog). */
export type ExpansionLevel = "one-line" | "collapsed" | "expanded";

export interface ToolRendering {
  readonly header: ToolHeader; // unchanged shape: name?, description?, arg?, outcome?
  readonly body: readonly ToolBlock[]; // [] at "one-line"; ToolBlock gains
  // `readonly isConversation?: true` (Decisions A)
  /** Rendering at the next level up would show more. Always false at
   *  "expanded". Drives the TUI's expand hint. */
  readonly nextLevelShowsMore: boolean;
}

export interface ToolViewContext {
  readonly cwd: string | undefined;
  readonly style: Style;
  // expandHint removed
}

export interface ToolView<Args> {
  render(
    args: Args,
    level: ExpansionLevel,
    context: ToolViewContext,
    result?: RenderToolResult,
  ): ToolRendering;
  readonly hiddenWhilePending?: true;
  headerLink?(args: Args): string | undefined; // unchanged
  foldLabel?(count: number, style: Style): string; // unchanged
}
```

Removed: `ToolView.header`, `ToolView.body`, `BodyLevel`,
`ToolViewContext.expandHint`. `summarizedBody` becomes a helper that returns
a `ToolRendering` (or is replaced per view; decided while porting, no new
exported symbol beyond it). `collapsedOutputSummary(content)` loses its hint
parameter: the TUI appends the hint.

`oneLineHeader(toolName, header, isError, maxChars)` keeps its signature;
its budget is Decisions Q5.

TUI: `src/tui/keybindings.ts` `expandHint(text)` stays; its callers append
it. A shared helper in src/tui/components/ (next to `resultBlockLines`)
truncates a line to `width - visibleWidth(hint) - 1` and appends the hint.

## Data flow

- TUI `ToolExecutionComponent`: level = expanded ? "expanded" :
  "collapsed"; draws header + body; collapsed lines truncated; the hint
  per Decisions Q4, Q8, Q9, Q16, via the hint helper. Cache key no longer needs the
  hint text from the view, only from `expandHint` (still read at render).
- Tree, entries: `render(..., "one-line", ...)`, header only, through
  `oneLineHeader`. Result rows pass the result (criterion 6); call rows do
  not.
- Permission dialog (permission-views.ts): its per-tool views mirror
  claude's native dialog wording; only the generic fallback reads a
  `ToolView`, for `Name(arg)`. It reads `render(..., "one-line",
  ...).header.arg` and keeps its own `Name(arg)` assembly (not
  `oneLineHeader`, whose `[Name: …]` shape is not native).
- `format` (tool-text.ts): `toolResults` → level; at collapsed, body lines
  are cut to `maxToolArgChars`, except conversation blocks (Decisions A).
- fold-run, compact-summary, user-command: append the hint with the shared
  helper (fold line truncated rather than wrapped; check against the
  parity capture of a fold line before relying on it).

## Decisions

Q1–Q12: Anton, 2026-10-13. Q13–Q17 and A: from critique round 2,
approved by Anton 2026-10-13 with the go-ahead to implement.

- Q1 `format` collapsed: body lines cut to `maxToolArgChars`, except
  AskUserQuestion's questions/answers/notes: they are conversation, never
  cut (until conversation messages themselves collapse). Mechanism: Decisions
  A.
- Q2 no Bash exit code.
- Q3 WebSearch: criterion 7. Source: the structured result
  (`WebSearchOutput` from the SDK's sdk-tools.d.ts: `results` interleaves
  `{tool_use_id, content: {title, url}[]}` link lists with commentary
  strings); page contents are not in the session: the CLI runs the
  search as its own API request with the server-side web_search tool, and
  only the links and the search model's commentary come back (no
  `encrypted_content`, no subagent transcript; between the call and its
  result only bookkeeping entries: `last-prompt`, `ai-title`, `mode`,
  `permission-mode`). Example: ~/.claude/projects/-home-anton-git-geraschenko-pictl/
  dea857d9-c15d-4f93-b8ea-daf397b1de56.jsonl lines 541, 546.
- Q4 the hint shows iff the view's `nextLevelShowsMore` or the TUI cut a
  line.
- Q5 header budget: brackets and separators (`:`, `—`, `→`, `…`)
  count; measured in display columns (`visibleWidth`); clipped first arg,
  then description, then outcome, then name (min 1 char + `…`); a lone
  part takes the remainder. Tests at narrow widths.
- Q6 error rows: the view puts `error: <first line>` in `outcome`;
  `oneLineHeader` adds a bare `→ error` only when a view gives no outcome.
  One shared helper builds result outcomes (`N lines, B bytes`, the single
  line, `ok`, `error: …`).
- Q7 result rows: a bespoke outcome wins over the generic one: Edit
  `+a -r`, AskUserQuestion its answers, Agent its Done totals.
- Q8 each owner hints its own block: the view's hint on its last body
  line, the subagent block keeps its own; hook context gets none (shown
  whole).
- Q9 when width < hint + 4 columns, no hint; truncation is ANSI-aware.
- Q10 Read error / non-text result → the default rendering; Agent pending
  or without totals → no Done line; Agent expanded: Done, prompt, content.
- Q11 permission dialog: see Data flow.
- Q12 `UserCommandComponent` decides from the line count whether its
  collapsed output shows the hint.
  Fixtures: every level, orphan and multiple results, fallbacks, hint
  rebinding, narrow widths, rejected old flag values; SDK/parity pins for
  anything newly read from Claude Code; `npm run ready` passes.

- Q13 result-row fields: a success summary goes in `arg`
  (`[Bash: 5 lines, 45 bytes]`, `[Edit: +1 -2]`), an error in `outcome`
  (`[Read → error: …]`); a result row has no description.
- Q14 result metrics (the shared helper): classified on the result's text
  content with trailing newlines removed; whitespace-only is empty (`ok`);
  one line shows the line; otherwise `N lines, B bytes`, B the UTF-8 bytes
  of the text content (non-text blocks not counted).
- Q15 the budget is absolute: when even `[` + one name character + `…]`
  does not fit (narrow budgets, wide characters), the bracketed name is
  cut hard to `maxChars` display columns (the closing bracket may go);
  0 → "".
- Q16 hint placement when the body is empty: the header line.
- Q17 WebSearch: expanded is the collapsed summary line (when present)
  first, then the results. `results` not an array → the result text;
  elements neither a string nor `{content: array}` are skipped; a hit
  shows whichever of title/url it has.
- B `ToolRendering.nextLevelShowsMore` (Anton, 2026-10-13): states a fact
  about the rendering; the TUI decides about the hint (Q4, Q9).
- A conversation blocks: `ToolBlock.isConversation?: true` ("a user's or
  assistant's words; whole at every level"), set by AskUserQuestion on its
  question/answer blocks. It stops sink truncation only, not what a view
  chooses to show: `format` keeps their lines whole; the TUI wraps them at
  collapsed too; a hint on such a line is appended only if it fits without
  cutting text, else on its own line. Rejected: tool-text.ts checking the
  tool name (a sink branching on a view's identity); views cutting lines
  themselves (the TUI's width is only known at draw time).

## Non-goals

- `EntryView`/`AttachmentView` levels (stage 2), presets and `--show`
  (stage 2), fold-line policy (stage 3).

# IMPLEMENTATION IDEAS

- `format messages`: "projected messages" = `get-messages` output (the SDK's
  `SessionMessage` shape, produced from session entries by
  `MessageProjector`); it has no `cwd` field, so `format` paths are not
  cwd-relative. Not fixed here (would change the wire shape).
- Edit: compute `changedHunks` once in `render`.

## Implementation-Time Decisions

- **Width in format.** `oneLineHeader` measures with pi-tui's pure
  `visibleWidth` (Q5 display columns; the layer DAG constrains internal
  modules only) but clips with its own plain helpers: pi-tui's
  `truncateToWidth` inserts ANSI resets, which `format` output must not.
- **AskUserQuestion result rows keep questions + answers.** Q13's "success
  in `arg`" is the generic rule; Q7 lets bespoke outcomes keep their
  placement, and its one-line header is unchanged from stage 1.
- **Agent header arg is `<subagent_type> — <description>`** as one arg
  (ToolHeader.description is "the call's purpose in words", which
  subagent_type is not), so `oneLineHeader` clips it as one part.
- **Generic result-only bodies** come from `defaultToolView.render(undefined,
  level, …)` (no args → no args JSON), not a new helper.
- **Wrapped ⤷ lines carry no trailing padding** (`resultBlockLines`): the
  wrapper pads to the width, which left no room for a hint beside a
  conversation block. The styles are foreground-only, so padding drew
  nothing.
- **Empty args show nothing expanded**: `{}` is not an args JSON block.
- **Several results for one call** (entry-view `toolResultSummary`): an
  error entry summarizes its first failing result, else the first result.
  An entry flagged as an error with no failing result reads
  `[Read: ok → error]`, which is the true, contradictory state.
- **A declined AskUserQuestion's row** has no `error: …` outcome: its name
  (`AskUserQuestion, user declined`) already says it, and the CLI's
  rejection text would repeat it. Invalid input keeps the generic
  `error: <first line>` outcome.
- **Empty AskUserQuestion descriptions and previews are absent**: they
  neither render (`- label:` with nothing after it) nor earn the hint.
- **Every hint follows Q9** via `hintFits` (expand-hint-line.ts): the
  subagent hint and compact summary's banner hint too.
- **A cut header earns the hint** (Q4): `headerLines` reports cuts.
- **"one-line" `nextLevelShowsMore` is exact** (Anton): `renderOneLine`
  takes the view's own collapsed rendering; collapsed adds to a result row
  the call's description or arg or a plain block, and to a pending header
  any body text.
- **Args JSON only when it adds something** (Anton): omitted when every
  argument is a preferred key with a string value
  (`identifyingArgsShowAll`), since the header then shows them all.
  The expanded header is therefore the fuller form of a cut header: the
  TUI wraps it with no line cap, and format's expanded header ignores
  `maxToolArgChars`. The arg line under a description stays truncated:
  only Bash has a description, and its expanded header drops the arg.
  Values `oneLine` would alter (whitespace runs, tabs, newlines,
  leading/trailing space) keep their JSON, since the header flattens them.
- **`--tool-results one-line`** (Anton): `toolResults` is an
  `ExpansionLevel`; one-line prints the call's header and a result row.

# WORK LOG

**Instructions**: Update this section during each work session. Add new tasks, mark completed ones with [x], document decisions and problems encountered.

- [x] 2026-10-13: draft from Anton's TDC review and his answers (one-line
      level, render returning hasMore, budgeted oneLineHeader, result rows,
      bespoke expanded bodies, collapsed|expanded flag values).
- [x] 2026-10-13: critique round 1 (reviewer 0b6233c1): not ready;
      findings recorded as open questions 5–12 with proposals.
- [x] 2026-10-13: Anton answered 1–12 (Decisions); WebSearch examples
      pulled; new Open question A.
- [x] 2026-10-13: critique round 2 (0b6233c1): Q13–Q17 and A drafted
      from its findings (owner proposals, for Anton's review).
- [x] 2026-10-13: critique round 3 (0b6233c1): Q15 made absolute (wide
      characters); reviewer: implementation-ready pending Anton's approval
      of Q13–Q17 and A.
- [x] 2026-10-13: `hasMore` renamed `nextLevelShowsMore` (Anton).
- [x] 2026-10-13: Anton approved Q13–Q17 and said proceed (A and type
      design included).
- [x] Step 1: types, `render` for every view, budgeted `oneLineHeader`,
      shared `resultSummaryHeader` + `oneLineRendering`
      (default-tool-view.ts); `summarizedBody` deleted (no user left).
- [x] Step 2: format consumers: tool-text.ts (collapsed lines cut to
      maxChars unless isConversation), entry-view.ts (result rows via
      `render(…, "one-line", result)`), `toolResultLevel` removed
      (options.toolResults is the level), flag values collapsed|expanded,
      permission-views.ts reads the one-line header's arg.
- [x] Step 3: TUI: `withExpandHint` (src/tui/components/expand-hint-line.ts),
      `resultBlockLines(…, layout)` returns `{lines, didCut}`;
      tool-execution.ts, fold-run.ts (hint cut into the line, re-set per
      width), user-command.ts. compact-summary.ts unchanged: its collapsed
      text is a short fixed banner, nothing to cut.
      Not yet checked: fold line against its parity capture.
- [x] Step 4 (2026-10-13): failures triaged; all but one were intended
      output changes (Q5 whole-header budget, Q13 `error: <line>` and result
      rows, pending AskUserQuestion's questions only in the body, hints on
      collapsed tools, empty `{}` args not shown). Bug found and fixed:
      wrap padding pushed every conversation-block hint onto its own line.
      Transcript "does not fold" tests asserted no hint as a proxy; they now
      assert the unfolded tool header. Fixtures added: one-line-header.test.ts
      (budget order, narrow, zero, wide chars), expand-hint-line.test.ts,
      WebSearch expanded layout + fallback, resultSummaryHeader metrics,
      format never cuts AskUserQuestion notes (falsified: fails without the
      isConversation check). TDCs removed: tree.test.ts, tool-execution
      .test.ts, entry-view.test.ts; entry-view.ts:46 stays (stage 2).
      `npm run ready` green (1014 tests).
      Fold line vs parity capture: not re-run (the generated session is
      absent from the parity config; regenerating costs API calls). The
      stored diff shows the same hint text and placement; its label
      difference is stage 3's.
- [x] Implementation review (0b6233c1, round 4). Fixed: fold line budget
      off by one; header cuts now trigger the hint; nextLevelShowsMore
      exact for Agent, WebSearch, AskUserQuestion; Q9 threshold (was
      hint + 5) applied to subagent and compact-summary hints too;
      invalid-input AskUserQuestion keeps `error: …`; Q14 bytes of the
      unnormalized text; Q15 wide-name hard cut; WebSearch keeper named.
      Disagreed (recorded above): declined AskUserQuestion outcome;
      user-command decides from line count (Q12). Open for Anton:
      `oneLineRendering` reports true for pending calls although a
      pending collapsed rendering often adds nothing; no sink reads the
      one-line flag.
- [x] Step 5: review pass; overview's ToolView section updated.
- [x] 2026-10-13 Anton's TDC round (61ed1e1): `renderOneLine` rename;
      `oneLineHeader` as a pure fold over CLIP_ORDER; naming audit
      (fold-run `renderedFor`/`lineWithHint`, websearch
      `genericRendering`/`linkAndCommentaryBlocks`, bash `outputBlocks`,
      `namedParts`, `drawnBlock`); exact one-line flag; repeat-only JSON
      dropped; `--tool-results one-line`.
- [x] 2026-10-13 Anton's TDC round (03d6c84): `renderOneLine`'s param
      renamed `collapsedRendering`; expanded headers wrap/print in full
      (TUI `wrappedHeaderLines`/`headerLines`, format `toolTextLines`),
      so the hint a cut header earns now reveals the cut text.
      Reviewer 0b6233c1: whitespace-altered values keep JSON (fixed);
      description-mode expanded branch had no producer (removed);
      wide-char header wrapping by `.length` (pre-existing) fixed per
      Anton: `wrapHeaderArg` measures `visibleWidth` and hard-breaks via
      `sliceByColumn` at grapheme boundaries; the "…)" cut and the
      description-mode arg line (`truncateToWidth`) measure columns too.
