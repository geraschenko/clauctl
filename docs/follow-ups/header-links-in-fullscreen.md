# Header links don't open on a plain click in the full-screen TUI

Tool headers (Edit, Write, Read, WebFetch, …) link their path or URL with
OSC 8, but in the full-screen TUI a click doesn't open them in ghostty or
alacritty. Found with Anton, 2026-11-28.

## Findings

- **clauctl emits the links.** `argLinker` and `linkHref` in
  `src/view/element-view/tool-view/call-lines.ts` wrap the header arg in
  `file:///abs/path` (Edit, Write, Read: absolute paths only) or `http(s)`
  links, gated on `PresentationContext.hyperlinks`. The TUI's tool
  component sets that flag from `getCapabilities().hyperlinks`
  (`src/tui/components/tool-execution.ts`); standalone elements
  (`src/tui/components/element.ts`) hardcode `false`, but they have no
  header links.
- **The terminals open OSC 8 links.** A `printf` of a web link and a
  `file://` link opens both in a plain shell: ghostty with ctrl+click,
  alacritty with a plain click, COSMIC's terminal with ctrl+click (in
  tmux).
- **Cause: mouse reporting.** `TuiAltScreen` (the full-screen mode,
  `createTui` in `src/tui/interactive-mode/run-interactive.ts`) turns on
  mouse reporting (`?1000/1002/1004/1006h`, its `mouse` option defaults to
  true) and handles selection, the wheel and the scrollbar itself. The
  terminal then sends clicks to the app instead of opening the link.
  Confirmed: ctrl+shift+click opens the link in ghostty, because shift
  makes the click bypass mouse reporting. `docs/follow-ups/click-to-expand.md`
  has more on pi-tui's mouse handling.
- **Separate gap: pi-tui's terminal detection.** Outside tmux, pi-tui
  (`detectCapabilitiesFromEnvironment` in `pi-tui/dist/terminal-image.js`)
  enables hyperlinks only for terminals it recognizes:
  - **COSMIC's terminal:** not recognized, so no links are emitted outside
    tmux. Its own URL detection still makes visible URLs clickable, but
    not paths.
  - **Alacritty:** checked through `TERM_PROGRAM=alacritty`, which
    Alacritty may not set (it sets `ALACRITTY_WINDOW_ID`); unverified.
  - **Inside tmux:** pi-tui asks the client's `client_termfeatures`
    instead, and Anton's tmux config adds `*:hyperlinks`.
  - **Override:** `PI_HYPERLINKS=1` (or `0`) overrides the detection.

## Workaround

- **In the full-screen TUI:** use the terminal's bypass modifier:
  ctrl+shift+click in ghostty, shift+click in alacritty.
- **Outside tmux, on a terminal pi-tui doesn't recognize:** set
  `PI_HYPERLINKS=1`.
- **To open files in an editor:** `file://` links open through
  `xdg-open`. Anton pointed the `text/*` and common source MIME types at
  VS Code with `xdg-mime default com.microsoft.VSCode.desktop …`, which
  writes `~/.config/mimeapps.list`.

## What the fix should look like (undecided)

1. **Open links on a modifier+click in full-screen mode.** The TUI drew
   the links, so it can tell which one is under a click and open it,
   e.g. with `xdg-open`.
   - **Where:** probably upstream in pi-tui, as part of the mouse handling
     `TuiAltScreen` already owns. A clauctl-only variant would put a mouse
     handler on the tool header.
   - **To verify:** that pi-tui 0.99.2's mouse events carry the modifier
     keys, and that its line model keeps OSC 8 spans, so a hit test can
     find the link's target.
   - **Open:** which modifier opens a link (ctrl, to match the terminals?)
     and whether that conflicts with selection.
2. **Not recommended:** `mouse: false` for `TuiAltScreen`. Links would
   work, but full-screen mode would lose its selection, wheel scrolling
   and scrollbar.
3. **Optional, separate:** a `vscode://file/<abs path>[:line]` link scheme.
   It opens VS Code regardless of the MIME defaults and can carry a line
   number. It needs a setting and `linkHref` accepting `vscode:`.
4. **Upstream to pi:** recognize COSMIC's terminal and fix Alacritty's
   detection (`ALACRITTY_WINDOW_ID`), once that is verified.
