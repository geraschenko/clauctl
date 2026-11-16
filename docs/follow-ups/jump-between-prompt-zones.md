# Jump between prompt zones

## Motivation

The transcript marks user prompts and assistant messages as OSC 133 prompt
zones (`withPromptZone`, src/tui/components/prompt-zone.ts; used by
user-message.ts and assistant-message.ts), so a terminal's "jump to
previous/next prompt" could move between them. clauctl does its own
scrolling rather than leaving it to the terminal, so the terminal's jump
has nothing to scroll to and the marks don't help.

## Decided (Anton, 2026-11-24)

- clauctl implements the jump itself: Ctrl+Shift+PgUp / Ctrl+Shift+PgDn
  scroll the previous / next prompt zone to the top of the visible part of
  the transcript.
- Out of scope for presentation-policy step 5a.

## Open

- Where the transcript's zones are known as data: today the zone exists
  only as escape sequences inside rendered lines. A sink must not find
  zones by scanning lines for the OSC 133 bytes (src/view/AGENTS.md: sinks
  decide from data); the jump needs each zone's line offset from the
  components that place it.
- Whether the OSC 133 marks stay once clauctl jumps itself (they still
  help a terminal that renders clauctl's output after exit, e.g. scrollback
  of a finished session).
- Whether both prompts and assistant messages are jump targets, or prompts
  only.
- Verify the keys are free: src/tui/keybindings.ts.
