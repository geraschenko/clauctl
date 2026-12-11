# Entries stored under another uuid than the client's (tg 762d4a53)

A host stamps a uuid on each prompt it sends, and the CLI normally writes
the prompt's entry under that uuid. Two cases write it under a fresh uuid
and keep the stamped one in a field. Read from the CLI 2.1.337 binary
(`~/Downloads/claude-v2.1.337`, second copy of the JS; offsets are
bytes); "pinned" names the test. The anomaly this explains:
[`handoff.md`](handoff.md).

## `submitUuid`: a slash command the CLI refuses to run

- One builder (365880446) makes a `system/local_command` entry with a
  fresh uuid, and sets `submitUuid` when its caller passes the stamped
  uuid.
- Every caller that passes it refuses the command without a model call:
  disabled by policy (380885949), unavailable headless (380886853,
  `/remote-control`), unknown command (380888142; see below), a command that opens
  an interactive panel (380897228), a pre-run gate that aborted
  (380897888), unavailable in this session (380898124), a skill disabled
  by `skillOverrides` (380898703).
- Each writes two entries: the command line (`/name args`) with
  `submitUuid`, then its child, the `<local-command-stdout>` output with
  `commandOutcome` and no `submitUuid`. Both uuids are fresh.
- On the query stream no frame carries the command line's uuid, and no
  frame replays the prompt (the replay keeps `user` entries only,
  400893774). The output is an `assistant` frame with the output entry's
  uuid.
- An unknown command is usually not refused. In a non-interactive
  session (an SDK host's), a prompt without an `origin` goes to the
  model as an ordinary `user` entry under the stamped uuid, followed by
  an `unknown_command_fallback` attachment. It is refused, with
  `submitUuid`, only when the prompt carries an `origin` or the server
  flag `tengu_polished_quill_killswitch` is on (the predicate at
  380869570). Seen live on 2026-12-11: a clauctl prompt
  `/checking-non-existent-command …` reached the model. Not pinned.
- Pinned for `/remote-control` by
  `tests/sdk/refused-slash-command.test.ts`. The other six callers are
  not pinned.
- A command that runs keeps the stamped uuid on a `user` entry (pinned by
  the same test for `/cost`). So does a prompt-type command (a skill, a
  custom command): 380921059, not pinned here.

## `sentAsUuid`: a prompt stored again after a compaction

- Written at 359984927: a `user` entry gets a fresh uuid and the stamped
  one in `sentAsUuid` when the prompt is redelivered, its uuid is the
  loaded compaction's opener, and no loaded entry has that uuid
  (400846676). Gated by a server flag (401437259).
- The CLI's loader puts the stamped uuid back as the entry's `uuid`
  (359985097), so a host reading the file sees the alias and the CLI's
  own loader does not.
- Not pinned: a shim cannot set the flag. clauctl does not read the
  field. It stamps a fresh uuid on every prompt and never sends one
  twice, so it does not redeliver a prompt itself; whether the SDK or the
  CLI redelivers one on their own was not read. A
  session another client drove could hold such an entry; the tracker
  would then see the entry's uuid alone, as the CLI's loader does not.

## How the CLI reads them

One alias list (357298343) is the entry's `uuid` plus `source_uuid`, or
`submitUuid` on a `system` entry, or `sentAsUuid` on a `user` entry. The
rewind lookup (380309347) and the dedup helpers (401888374) use it, and
a rewind to a `submitUuid` entry names it by `submitUuid`.

## What clauctl does

`submittedEntryId` (src/core/session/file.ts) reads `submitUuid`, and
`entryOwnerNode` makes it the entry's owner node, as it does a
`queued_command`'s `source_uuid`: the command line twins with its
prompt's dequeue, and its own uuid is a `session`-only node
(docs/stream-merging.md). Before this, the dequeue waited for an entry
and the entry for a frame, and the tracker raised `head-mismatch`.
