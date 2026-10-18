# Permission dialog taller than the screen

Observed (Anton, 2026-10): a permission dialog whose body was larger than
the terminal pushed the yes/no options off the bottom of the screen, so
the user could not see what they were answering.

## Where the fix belongs

The dialog component (`src/tui/components/permission-prompt.ts`), not
`PermissionView`: only the component knows the terminal height and how
many rows the options and question take, so only it can bound the body
to the space left. The options must always stay visible.

## Options

- Clip the body to the rows left and add a `… +N lines` marker.
- Clip, plus a key to scroll the body or expand it.
- Give `PermissionView.render` a level (short and full bodies) and let
  the component pick the level that fits. Only worth it if a short body
  needs view knowledge (which lines matter), not just a cut.

## Before choosing

Check what claude does with an oversized permission body (a
`scripts/tui-parity/` scenario with a long Bash command or a large
Write), and match it unless there is a reason to differ; record any
difference in `scripts/tui-parity/DEVIATIONS.md`.
