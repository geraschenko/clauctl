# Accepted TUI parity deviations

clauctl's transcript deliberately differs from claude's in the places
listed here. When the SDK is bumped and the parity comparison re-run
(docs/specs/tui-parity.md), a difference listed here is expected. Any
other difference is a regression or a new claude behaviour to triage, and
an accepted one gets added here.

Each entry gives: the scenario that shows it (scenarios.ts), what differs,
and the spec that decided it.

- **write-preview**: claude previews a long Write's content cut to its
  first lines plus a `… +N lines` marker. clauctl's Write is collapsed by
  default, showing only its outcome; expanded (ctrl+o) shows every
  numbered line. Decided in docs/specs/presentation-policy.md (Write
  follows Edit: preview expanded only) and
  presentation-policy/stage-3-policy.md (Edit and Write).
- **Edit (any scenario with an Edit)**: clauctl's expanded Edit is its
  diff, without the JSON arguments claude shows. Its collapsed form is
  the outcome alone (`Added 11 lines, removed 1 line`). Decided in
  docs/specs/presentation-policy.md (ToolView; success criterion 5).
- **AskUserQuestion**: clauctl's expanded form adds the option
  descriptions and previews. Decided in docs/specs/presentation-policy.md
  (AskUserQuestion; success criterion 5).
