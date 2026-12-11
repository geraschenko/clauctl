# Should clauctl support the CLI's mods UI engine?

Claude Code lets a user change its interface with mods: a theme, a pane
beside the chat, a band above the prompt, a status line, a hook on a
prompt or a tool call. clauctl's TUI shows none of them. This doc is the
starting point for a derisk with Anton that decides whether it should.
If the answer is no, delete this doc.

## What we know

Little, and none of it from a test of ours.

- **The CLI told us it exists.** The live SDK run of 2026-12-07 received
  an undeclared frame, `{ type: "system", subtype: "ui_invalidate", event:
  "ui.render", uuid, session_id }`, in `tests/sdk/amend-allow.test.ts`
  (docs/specs/presentation-policy/elements-as-data/sdk-surprises.md, work
  log). clauctl declares it (`UiInvalidateFrame`,
  src/core/protocol/sdk-frame.ts) and ignores it.
- **What the CLI binary's schema text says** (read with `strings` from
  `node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`, SDK
  0.3.332; descriptions marked `@internal`):
  - An engine inside the CLI runs the mods. A client asks it what to
    draw for a surface with a `ui_render` control request and gets a tree
    of nodes with props. A session with no hooks module loaded answers
    with a bare engine node and `hooked: false`.
  - `ui_invalidate` says the `ui.render` event's version moved: the
    client should ask again for every mounted instance.
  - There is a notion of a remote surface attaching to a session
    (`session.attach`), a `ui_press` request, and named surfaces such as
    `AbovePrompt`, `BesidePrompt` and `Pane`.
- **`sdk.d.ts` declares none of this**: no `ui_*` control request appears
  in it. Anything clauctl sends would go through an untyped call, pinned
  by an SDK test.
- The frame arrived in a test that configures SDK callback hooks and, as
  far as its code shows, no mod. Whether every SDK client gets it is
  unverified: the other 25 test files saw none.

- **A loaded mod makes the CLI send more undeclared frames** (read from
  the 2.1.337 binary, not tested:
  docs/derisk/undeclared-system-frames/FINDINGS.md). `ui_log`, `ui_toast`,
  `ui_status`, `ui_placed` and `ui_panes` are sent when a mod calls the
  matching `$.ui.*` function, with no client attached. clauctl accepts
  them as unpinned frames (`UnpinnedSystemFrame`) and ignores them. `ui_invalidate` arrives with no mod because the
  engine sends it when plugins load.

## Decided (Anton, 2026-12-08)

- Anton suspects clauctl will want to support mods. Nothing else is
  decided; the derisk comes first.

## Questions for the derisk

1. What is a mod, concretely? Read the `plugin-authoring` skill (it
   describes making one) and write one trivial mod of each surface kind.
2. Which control requests can an SDK client send, and what does the
   render tree look like? Probe with a mod loaded: send `ui_render`,
   record the answer, then trigger a `ui_invalidate`.
3. Which parts apply to a client that is not Claude Code's own TUI?
   A theme and a hook on tool calls may work with no client code; a pane
   needs clauctl to draw the tree with pi-tui (src/tui/AGENTS.md: check
   for a pi counterpart first).
4. How stable is an `@internal` surface? A cost of supporting it is
   following its changes at every SDK bump.
5. What do the user's installed mods do today under clauctl: nothing, or
   do their hooks run with nowhere to draw?
