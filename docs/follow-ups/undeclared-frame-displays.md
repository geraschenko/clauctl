# Show something for the undeclared frames clauctl now ignores

Six `system` frames are declared and ignored by `sdkFrameNotices`
(src/view/element/notice-builders.ts). Pinned by
tests/sdk/undeclared-system-frames.test.ts; what provokes each:
docs/derisk/undeclared-system-frames/FINDINGS.md. Nothing is decided; the notes below are suggestions.

- **`model_fallback`**: the turn ran on another model than the one the
  user chose, and clauctl says nothing. The frame carries the CLI's own
  wording (`content`, such as "Switched to Sonnet 4.5 because Fable 5.1 is
  not available · context window 1M → 200K tokens"). The natural shape is
  a notice like `modelRefusal`'s, which already shows a fallback model.
  Check what the native TUI shows (search `model_fallback` in the 2.1.337
  source).
- **`session_title_changed`**: the session's name. clauctl could show it
  where it lists or titles sessions; it can arrive before `system/init`.
- **`code_change_published`**: a pull-request URL for the session. The URL
  is text from command output, unverified.
- **`vcs_state_changed`**: a prompt to re-read git state. Useful only
  once clauctl shows git state.
- **`per_turn_effort_changed`**, **`dev_intent`**: nothing to show.
