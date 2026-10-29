# `format events`: what a session entry's line says

A `sessionEntry` event prints identity only (src/format/events.ts,
`eventBodyChunks`):

```
[entry <uuid> <type/subtype> sdk twin|session-only leaf <uuid>]
```

A shared entry's payload prints at its `sdkMessage` twin, so its line
needs no more. A session-only entry (an attachment such as hook context,
a date change or a token-usage reminder) prints nothing beyond its
identity, although it entered the agent's context. `format messages`
skips attachments too (they have no message-record projection, except
`queued_command`, which becomes the steered user message); only the TUI
and the tree render them, through the attachment views.

Decided (Anton, 2026-10-29): `format events` does not render session
entries through views. Each stays one line of the form
`[entry <uuid> <type> ...]`.

Open:

- What `...` holds for a session-only entry: the attachment's own type
  (`attachment/date_change` rather than `attachment`), a short summary,
  a size?
- Whether `sdk twin`/`session-only` and `leaf <uuid>` stay on every line.
- Whether `format messages` should show attachments at all (that changes
  the records it reads, not only their formatting).
