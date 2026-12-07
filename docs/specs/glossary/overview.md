# Glossary: first pass over the whole repo

Task a9ad. Goal: `docs/glossary.md` covers the whole repo, and we learn
which definitions are hard to find.

## Process

1. **Collect.** A sub-agent that did not know the repo read `README.md`,
   the top-level docs (not `implementation-plan.md`, which is historical)
   and the four `AGENTS.md` files under `src/`. It listed every term used
   in a clauctl-specific way, defined in a doc, or needed by a naive
   reader. It read no code. Its report, unedited:
   [`candidates.txt`](glossary/candidates.txt). Sections 3 to 5
   of that report (one word with two meanings, docs that contradict the
   glossary or use its _Avoid_ words, places a naive reader got lost) are
   findings in their own right.
2. **Look up.** One sub-agent per area looks each term up in the code and
   the top-level docs, starting where a newcomer would look first. It
   records the first place it looked, how many steps the definition took,
   and where it was. A closed spec is a pointer, not an authority: a
   definition found only in a spec is a finding. Each writes
   `<area>.md` with draft entries and its lookup notes.
3. **Merge.** The main agent checks the drafts against the code, writes
   the entries into `docs/glossary.md`, and lists below what was hard to
   find and what needs Anton's decision.

Limit: this finds only terms the docs mention. A concept the code names
and no doc explains does not turn up.

## Areas

| Area                                    | File                 |
| --------------------------------------- | -------------------- |
| Agents, daemons, lifecycle, attach      | `agents.md`          |
| Protocol, state, stream-merge additions | `protocol.md`        |
| Prompt queue, delivery, permissions     | `prompts.md`         |
| Session file, trees, context            | `trees.md`           |
| Views, TUI, auditing, process words     | `views-tui-audit.md` |

## Findings

[`findings.md`](findings.md) is the ledger: every finding of the pass,
one line each, sorted by kind, with its status. It is also the queue.
Anton decided (2026-12-08) to work through it a few items at a time
instead of as one overhaul, because the volume was too much to review at
once: an easy item is done and marked, and a hard one gets its own task
when work on it starts. The draft entries stay in the area files until
their area is merged into `docs/glossary.md`.

## WORK LOG

- 2026-12-08: step 1 done; step 2 agents launched.
- 2026-12-08: `protocol.md` is in (44 draft entries, 12
  hard-to-find notes, 14 decision items). Not yet checked or merged.
  Its headline claims, each to verify before acting: the daemon does
  stamp a prompt's uuid (`EventHub.deliverUserMessage`), so the table
  cell in docs/stream-merging.md ("clauctl does not stamp") is wrong;
  stream-merging.md lists an `order-violation` anomaly where
  `TrackerAnomaly` has `merge-error`; architecture.md says protocol
  version 1 (code: 6); protocol.md omits `permission-response`,
  `permissionRequested`, `permissionResolved`; "writer gate" is "request
  gate" in code.
- 2026-12-08: `trees.md` is in (30 draft entries, 3 "leave
  out", 11 decision items). Not yet checked or merged. Claims to verify:
  the Display tree entry in docs/glossary.md is wrong (display-only
  entries are already in the context tree, marked excluded,
  `context-tree.ts`; the display tree adds compact-boundary occurrences
  and removes hidden ones, `display-tree.ts`); the Context tree entry
  should say "occurrence", not "entry"; session-views.md says a boundary
  "is always a root" of the context tree while the code leaves
  boundaries out; "session tree" has three meanings; README's definition
  of "messages" contradicts `entryToSessionMessage`. It also drafted an
  Anchor entry: compare with the one in `protocol.md`.
- 2026-12-08: `prompts.md` is in (30 draft entries, 14
  hard-to-find items, 14 decision items). Not yet checked or merged.
  Claims to verify: the daemon hands a prompt to the SDK at acceptance
  (event-hub.ts, `deliverUserMessage`), and "dequeued" is the later,
  predicted moment Claude Code takes the run off its own queue, so
  docs/architecture.md ("accepted, not yet handed to the SDK") has the
  handover at the wrong moment; permissions have no living doc
  (`permissionRequested`, `permissionResolved`, `pendingPermissions`;
  `input-needed` is defined only in docs/specs/permission-cli.md);
  "turn" is used on 61 doc lines and defined nowhere; "quiescent" has
  two meanings in code; a `/compact` prompt bypasses the queue model;
  user-message-tracking.md points to a nonexistent
  src/core/agent-state/agent-state.ts.
- 2026-12-08: `views-tui-audit.md` is in (41 new draft
  entries, corrected wording for Element, Notice, Resolved part, Pending
  part). Not yet checked or merged. Claims to verify: the Notice entry
  and the doc comment at `src/view/element/element.ts` ("no entry's
  content gives") contradict `entryNotices` (notice-builders.ts), which
  builds notices from `system` entries; `Banner`
  (src/tui/transcript/banner.ts) is a live concept, so "banner" cannot
  simply sit under _Avoid_ for Notice; the level values live only in
  `expansion-level.ts` (`ExpansionLevel`) and in no living doc; "sink"
  has four senses and no type; "rebuild" has two (`rebuildTranscript`,
  `Transcript.rebuild`); docs/audit.md omits `permission-response` and
  `reload-plugins` (both `audited: true`); comments in
  transcript-elements.ts and element.ts cite a `format transcript`
  command that does not exist yet (it is 6b's); it drafted "Queue area"
  for the pending area of queued prompts, which is Anton's decision.
- Still running: the agents/lifecycle lookup (`agents.md`).
- Step 3 plan: for each area file, check the draft entries against the
  code, merge into docs/glossary.md, trim _Avoid_ lines the living docs
  contradict, fix the doc errors that are plain facts (stamping, the
  anomaly kind, the protocol version, the dead path), and collect every
  "Needs a decision" and "Hard to find" item into "Findings" above for
  Anton. Do not decide a two-meanings word for him.
- 2026-12-08: `agents.md` is in (30 draft entries, 11
  hard-to-find notes, 12 decision items). All five lookups are done;
  step 3 has not started. Claims to verify: every targeted subcommand in
  src/commands/sdk-commands.ts goes through `ensureAgentRunning`, so
  pure reads (`get-entries`, `get-context`, `usage`) revive, and the
  revive/observe split in docs/architecture.md does not match; "spawn
  options" is two types (`SpawnOptions`, a transient handoff file, and
  `PersistedOptions` in `agent.json`); reset (SDK) causes a rollover
  (`querySessionChanged`), which a switch follows
  (`sessionFileChanged`): three concepts, related in no doc; "running"
  is defined two ways in architecture.md; "observer" has a narrow and a
  broad meaning; `tombstone` is read and never written; the agent id has
  no type in src/core/ids.ts.
- 2026-12-08: all five reports in. Anton reviewed (commit `4224462`); his
  comments are carried by the ledger and removed from the files. Wrote
  `findings.md`. Done from it: eight doc fixes the code decides, eight
  glossary corrections, and the wording Anton ruled on ("side", "frame",
  "uuid" for a node, "dequeue step") in the top-level docs.
  `docs/implementation-plan.md` moved to `docs/specs/`. No draft entry is
  merged yet. Task a9ad closed; the rest of the ledger is one task under
  de59.
