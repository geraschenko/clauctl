# Step 6a: the resolution buffer

Status: phase spec of [step-6.md](step-6.md), phase 1. Written
2026-11-30 from the approved usage sketch
[step-6.sketch.ts](step-6.sketch.ts) (sections 1 and 2) and the
overview's decisions. Not yet reviewed by Anton.

# SPEC

## Problem

The TUI pairs each merge node with the events observed under it in
src/tui/session-models.ts and session-model.ts. Phase 6b's `tail` needs
the same pairing. `SessionModels` also mixes the pairing with the trees,
the snapshot cut and the prompt-text map, and it reports a resolution as
`(uuid, entry | undefined)`, so the events under a query-only node
never reach a renderer. The TUI's event banners are strings built at
four call sites (`addEventBanner`, `applyState`, `Transcript.append`'s
`result` and `system` cases), so `format` can't print them.

## Success criteria

1. `ResolutionBuffer` (src/core/resolution-buffer/) reports, per
   session, every node exactly once, in transcript order: the history's
   entries from the constructor, then each step's resolved nodes, each
   with the events observed under it. Unit tests pin the rules below.
2. The TUI runs on it. `SessionModels` and `SessionModel` are gone, and
   `SessionTrees` (src/tui/session-trees.ts) holds what remains: per
   session `byUuid`, `toolCalls`, the trees, `pathToLeaf`, and the
   anomaly checks against the trees. The session-models tests move to
   the buffer and `SessionTrees`; the other TUI tests and the parity
   scenarios pass unchanged, apart from step-6.md's visible changes (Phases).
3. The TUI's event banners are `NoticeElement`s, built by
   `eventElements` (which `subscriptionNodeElements` maps over a node)
   and rendered by
   `ElementComponent` through a notice element view.
4. `TranscriptElements` produces the resolved part's elements,
   including a notice when the model or permission mode changes. An SDK
   test in tests/sdk/ pins the session-file facts it relies on, and
   `entryModel` and `entryPermissionMode` name it: each assistant entry's
   `message.model`, and the `permissionMode` field on each prompt's
   `user` entry (step-6.md, "Controls come from entries"). History and
   rebuilds therefore show mode changes: both entries have uuids.
5. `entryElements` returns `EntryElement[]`; the tree and entry rows take
   `EntryElement`.
6. `npm run ready` passes; the parity captures are recaptured, and step-6.md's visible changes (Phases) are their only differences.

## Type design

The sketch's sections 1 and 2 give the types. `HeldLiveEvents` moves
unchanged to src/core/resolution-buffer/held-live-events.ts. Rules the
code doesn't show:

- **`ResolutionBuffer` construction.** The constructor reports each
  history entry, in order, as `(stateAtCut.fileSessionId, {kind:
  "history", entry})`. It reports nothing when `stateAtCut.fileSessionId`
  is undefined. It records the entries' uuids, and the seed's pending
  nodes per session: on `query`, and on `session` unless also seen on
  `query`, as `SessionModels.seed` does.
- **`observe(event, state)`** counts socket positions from 1.
  1. **Record.** For each session the fold observed the event on
     (`observedSessions`), it records the event under its first merge node
     (`eventNodes(event)[0]`), iff the fold observed that node on the
     event's stream (`eventStream`).

     Why the first node and not the identity (`eventUuid`, the last)
     (Anton, 2026-11-30, Open 1): only a `queued_command` attachment
     has two nodes. Its `source_uuid` is the queued prompt's uuid, which
     clauctl sets when it queues the prompt and which the dequeue
     carries on `query`; its own uuid is session-only. Filed under the
     source node, the attachment twins with the dequeue, so the source
     node resolves holding the entry, and the TUI swaps it in place for
     the prompt it drew at the dequeue (today's `entryFor` fallback,
     `attachmentBySource`, which this replaces). Filed under its own
     uuid, the source node would resolve with no entry, and the prompt
     would render a second time as a new item. The own node resolves
     with no events and renders nothing. The buffer's code carries a
     comment saying this at the line that picks the node, and a test
     pins the steer case. That holds when the merge node, or the step's
     `resolved` entry for it, lists the stream in `seenOn`: today's
     `recordIfObserved` rule.
  2. **The cut.** A `sessionEntry` whose entry has a uuid, at a position
     within `eventsBefore`, is not recorded: the history holds its
     entry. A stamped (uuid-less) one is recorded, since the history
     lacks it (Edge cases), and reported once the buffer observes its
     resolution, after the whole history.
  3. **Report.** Then, for each session of `state`, in `resolved` order,
     each node is reported as `{kind: "subscription", id, events, state}`,
     except two kinds of node. They retire silently:
     - a node the history reported (its uuid is a history entry's: an
       echo that arrives after the cut);
     - a node never recorded and not pending in the seed. These are
       reported to `onInvalid` as "resolved but never observed", as
       today.
  4. **Prune.** It drops the sessions `state` no longer has.
- **`pendingEvents(sessionId)`**: the recorded events of the session's
  unresolved nodes, in arrival order.
- **`subscriptionEntry(node)`**: the entry of the node's `sessionEntry`
  event, if it has one.
- **`isQuerySessionNode(sessionId, node, stateAtCut)`**: `sessionId`
  equals `stateAtCut.querySessionId` for a history node, and
  `node.state.querySessionId` for a subscription node.
- **`eventElements(event, callOf)`** gives one event's notices (Anton,
  2026-11-30, Open 2). The TUI draws a notice when its event arrives, as
  it draws query frames, and swaps it in place at resolution. A stamped
  event on `query` resolves only behind the query tail, so waiting for
  resolution would delay `compacting…`. The notices:
  - an `sdkMessage` → `sdkMessageElements` of its frame;
  - `compactSent` → `compacting`;
  - `permissionResolved` → `permissionResolved`, with
    `callOf(toolUseId)`. None when that call is AskUserQuestion: its
    tool result already shows the answer or the decline (Anton, Open 5,
    as `resolutionBanner` does today).
  - `trackerAnomaly` → `trackerAnomaly`;
  - `permissionRequested` → `permissionRequested`, carrying the request
    (Anton, 2026-12-01: a `tail` user must see that the agent waits on
    them; step-6.md, "Hold each tool"). Its view names the asked call. AskUserQuestion's ask is included.

  Other events give none. An SDK frame with `parent_tool_use_id` set
  (subagent activity) gives none.
- **`subscriptionNodeElements(node, callOf)`** is `eventElements` of
  each event under the node, in order.
- **`sdkMessageElements(message)`**:
  - an error `result` → `turnFailed { subtype }`;
  - `conversation_reset` → `conversationReset` (Anton, Open 3: the
    TUI's "conversation reset" banner);
  - a `system` frame → the variant its banner is today
    (system-banner.ts). Each is a `NoticeElement` variant carrying the
    fields `systemBanner` reads:
    - `notification { text }`;
    - `informational { content }` (only for a level other than info);
    - `modelRefusal { content, category, explanation, fallbackModel }`
      (`fallbackModel` is undefined for `model_refusal_no_fallback`).

  Anything else gives none.
- **The notice element view** renders each variant as its banner text
  today, in its colour:
  - `trackerAnomaly`: warning, through `anomalyReport`;
  - `modelRefusal`: error;
  - `permissionResolved`: through `resolutionBanner`, which moves to
    src/view;
  - `modelChanged` and `permissionModeChanged`: as `ControlElement`'s
    view renders a model or permission-mode change (`TranscriptElements` builds
    them);
  - the other variants dim.

  `elementLevel` gives a notice its policy level.
- **Policy keys**: a `notice:<name>` family with `notice:*`, like
  `attachment:`. Presets (Anton, Open 4):
  - default: `notice:*` expanded: notices are rare, and a long one is the
    one to read (review decision 12, [step-6a-review.md](step-6a-review.md));
  - conversation: `notice:*` hidden (review decision 14).
- **`TranscriptElements`** (src/view; step-6.md, Data flow) is the
  sketch's `resolvedNodeElements` with its state: the last model and
  permission mode, entry timestamps for `entryThinkingSeconds`, and the
  tool calls for `callOf`. The TUI's `Transcript` holds one. A rebuild
  makes a fresh `Transcript`, hence a fresh one, and pushes the display
  path's entries as `history` nodes. `Transcript.appendEntry` and its
  own thinking-seconds and call bookkeeping for entries go.
- **`EntryElement`**: `entryElements`, `entryRow`, `entryMarks`,
  `entryPlaceholder` and the tree's builders take or return it.
  `isAssistantElement` takes `Element`. `ControlElement` stays in
  `Element` until 6b (`format messages` builds it).

## The TUI on the buffer

- **Attach.** `handleEvent` holds every event in `HeldLiveEvents` until
  the history arrives, as today. `SessionModels` observed events while
  they were held; nothing does now. `reloadHistory` then:
  1. builds the `SessionHistory`, with `emptyHistory(agentState)` on a
     failed fetch;
  2. constructs the buffer;
  3. observes every held event, while `applyState` releases each;
  4. then calls `renderHistory`.
- **The callback** applies every node to `SessionTrees` (history and
  subscription, every session). It then reaches the transcript only for
  the query session's nodes, and only once the transcript shows live
  events. That is today's gate: not while events are held, not during a
  scan window. History nodes never reach `transcript.resolve`, because
  the attach render draws the history from `pathToLeaf`, which leaves
  out abandoned branches. This corrects the sketch's call site, which
  sent history nodes to the transcript.
- **Rendering.** A subscription node holding a `contextChanged` rebuilds
  the transcript. Any other node goes to `transcript.resolve(node)`,
  which:
  - moves the items rendered under `node.id` to the resolved part;
  - places `TranscriptElements.push(node)` if the node has a
    `subscriptionEntry` (the twins rule; a model or permission-mode
    change puts its notice before the entry's elements), and otherwise
    keeps the notices drawn at arrival (`eventElements`);
  - draws the same uuid at most once (`renderedUuids`).
- **`SessionTrees.apply(sessionId, node)`**:
  - a history node, or a subscription node with a `subscriptionEntry`
    that has a uuid, pushes the entry into that session's trees;
  - a subscription node holding a `sessionFileChanged` resets the
    session's trees first (`resetTrees`);
  - the "resolved behind N queued entries" check stays, against the
    trees.

  It drops sessions the latest state no longer has.
- **Rebuild** (`renderHistory`) draws the query session's `pathToLeaf`,
  then replays `pendingEvents(querySessionId)` through `renderEvent`'s
  arrival rendering. That covers query frames, a dequeued prompt, and
  arrival notices. It replaces `queryMessages`.
- **The prompt-text map** stays in the TUI (interactive mode):
  - it is seeded from `seed.queuedMessages` and filled by
    `userMessageQueued`;
  - on `userMessageDequeued` it joins the run's prompts (`joinedPrompt`)
    under the run key (`eventUuid`);
  - it drops a run key when its node resolves.

  Arrival rendering and the rebuild both read it.
- **Banners that are not events stay `Banner`s**: the welcome line,
  startup warnings, fetch failures, keybinding reloads, `prompt failed`,
  and `onInvalid` reports. They aren't transcript content and have no
  node.

## Data flow

At attach:

1. `handleEvent` puts each arriving event, with the state it folded to,
   in `HeldLiveEvents`.
2. `reloadHistory` fetches the history and builds the `SessionHistory`.
3. It constructs the `ResolutionBuffer`. The constructor reports each
   history entry as a `history` node; the callback applies each to
   `SessionTrees`.
4. It releases each held event: `applyState`, then `buffer.observe`.
   The nodes each step resolves go to `SessionTrees`. The transcript
   gate is still closed.
5. `renderHistory` draws the query session's `pathToLeaf`: each entry
   goes through `TranscriptElements.push` as a `history` node and the
   elements are placed. Then it replays `pendingEvents(querySessionId)`
   through the arrival rendering.

Live, per event:

1. `applyState` folds the state into the footer, the pending area and
   the ask prompt.
2. `buffer.observe` reports the nodes the step resolved. The callback
   applies each to `SessionTrees`. For a query-session node it then
   rebuilds the transcript (a `contextChanged`) or calls
   `transcript.resolve(node)`.
3. `transcript.resolve` pushes a node that has an entry through
   `TranscriptElements` and places the elements over what was drawn at
   arrival. A node without an entry keeps its arrival rendering.
4. `renderEvent` draws the event's arrival rendering if nothing has
   drawn its node yet: a query frame, a dequeued prompt, or
   `eventElements`' notices.

## Edge cases

- **The history holds uuid-bearing entries only**:
  `tracker.uuidsAfter` serves the history (request-handlers.ts,
  `get-entries`). A uuid-less entry therefore reaches the buffer only as
  a stamped `sessionEntry`, never twice. One that arrives before the
  cut is reported after the history rather than in file position. The
  TUI renders none of them today (`enqueueEntry` drops them).
- **An echo after the cut** of a history entry retires its node silently
  (rule 3).
- **A node pending in the seed** resolves with no events. A query-only
  one renders nothing, as today (its frame was never seen).
- **A history for a session a held event drops.** The buffer reports it
  against `stateAtCut`, and the TUI's trees prune it once the state drops
  it. Today `applySnapshot` discards it instead, but nothing renders it
  either way, because `renderHistory` reads the current query session.

## Non-goals

- `format`, `tail` and `prompt` stay as they are (6b).
- Placement is not shared: the TUI's `placeElements` stays.

## Open (for Anton)

1. _Resolved: the first merge node (Type design, Record)._ **A steer's
   prompt.** A `queued_command` attachment has two nodes
   (`eventNodes` gives `[sourceUuid, ownUuid]`). Its identity, `eventUuid`,
   is its own uuid. Under the sketch's rule ("an event belongs to its
   identity node"), the source node resolves with only the dequeue,
   which renders nothing. The attachment's own node then renders the
   prompt. Today `entryFor(sourceUuid)` gives the attachment, so the
   prompt rendered at the dequeue swaps for the attachment in place.
   Should a `queued_command` attachment belong to its source node (its
   twin is the dequeue), or keep the identity rule, with the TUI
   replacing the arrival prompt when the own node resolves?
2. _Resolved: `eventElements` (Type design)._ **Arrival notices.** The TUI draws `compacting…` when `compactSent`
   arrives (`addEventBanner`), and draws permission and anomaly banners
   while it releases held events (`applyState`). These come before
   resolution: a stamped event on `query` resolves only behind the query
   tail. `subscriptionNodeElements` takes a resolved node, so arrival
   rendering would need a per-event builder (`eventElements(event,
   callOf)`, which `subscriptionNodeElements` would map over the node's
   events). Or should notices render at resolution only?
3. _Resolved: yes._ **`conversation reset`.** `Transcript.reset` draws this banner on a
   `conversation_reset` frame, but the derisk's list of notices omits
   it. Should it be a `conversationReset` variant (from
   `sdkMessageElements`)?
4. _Resolved: yes (Type design)._ **Presets.** Default: `notice:*` one-line (banners always show today).
   Conversation: `notice:*` hidden, except `modelChanged` and
   `permissionModeChanged` one-line (`control` is one-line there today)?
5. _Resolved: the builder skips it._ **AskUserQuestion's resolution.** `resolutionBanner` gives none,
   because its tool result already shows the answer. Should
   `subscriptionNodeElements` build no notice for it (a builder rule like
   `suppressNoResponse`), or build one that `elementLevel` hides?

# IMPLEMENTATION IDEAS

- Order: (1) `EntryElement` and the notice variants with their view and
  policy keys (src/view); (2) the buffer and its tests (core);
  (3) the TUI on the buffer and on notices.
- The buffer's tests can reuse the session-models tests' event
  sequences: they are the same rules, now reported as nodes.

# WORK LOG

**Instructions**: Update this section during each work session. Add new
tasks, mark completed ones with [x], document decisions and problems
encountered.

- [x] Written 2026-11-30 from the sketch and step-6.md; critiqued (Open
      1–5 found in critique).
- [x] Open 1–5 answered by Anton 2026-11-30 and recorded in place.
- [x] Anton's review (95b4643 and chat, 2026-12-01): the shared
      `TranscriptElements`, the `permissionRequested` notice, the mode
      read from the prompt entry. Approved for implementation
      2026-12-01.
- Anton, 2026-12-01: live SDK runs are fine for Task 1; follow
  docs/derisk/AGENTS.md for SDK experiments; any SDK behaviour 6a relies
  on without an SDK test gets one in tests/sdk/. Specs and sketch are
  committed (baseline). The attention-log review comes after
  implementation and review.
- Task 1(a) done 2026-12-01: tests/sdk/transcript-controls.test.ts
  passes live (one session, haiku then sonnet, dontAsk then
  acceptEdits): the prompt's `user` entry has a uuid and
  `permissionMode`; assistant entries carry the turn's
  `message.model`. No daemon change needed for history.
- [x] Task 1 (2026-12-01): the unverified facts hold.
      (a) tests/sdk/transcript-controls.test.ts, live pass (above).
      (b) AskUserQuestion's ask is a `permissionRequested`: the broker
      emits one for every `canUseTool` ask (permission-broker.ts,
      `request`), and tests/sdk/ask-user-question.test.ts pins that
      AskUserQuestion comes through `canUseTool`.
      (c) tests/sdk/ask-entry-before-answer.test.ts, live pass: the
      call's assistant entry is filed while its ask is open, so the
      `permissionRequested` node (on `query`, behind the call's frame)
      resolves before the answer.
      Both new SDK tests are untracked files for Anton to commit; neither
      rewrites a capture.
- Anton, 2026-12-01 (stepped away): continue implementing 6a through
  compactions without stopping. Next: implement.md's first step, the
  types building with stubs (the sketch included), for Tasks 2-4; then
  the tracer bullet through the TUI.
- [x] Task 2: src/view: `EntryElement`, the notice variants, their view,
      policy keys (`notice:<name>`), presets, `eventElements`,
      `sdkMessageElements`, `subscriptionNodeElements`.
- [x] Task 3: src/core/resolution-buffer/: the buffer, `SessionHistory`,
      `ResolvedNode`, `subscriptionEntry`, `isQuerySessionNode`,
      `HeldLiveEvents` (moved); tests from the session-models tests. The
      first-merge-node comment and the steer test.
- [x] Task 4: `TranscriptElements` (src/view) and its tests.
- [x] Task 5: the TUI: `SessionTrees`, the callback, `transcript.resolve`
      on nodes, arrival notices, the prompt-text map; delete
      `SessionModels`, `SessionModel`, `Banner` uses that became notices.
- [x] Task 6: docs/session-views.md and docs/stream-merging.md; recapture
      parity; `npm run ready`.
- [x] Critical review (spec skill's review.md)

- Tasks 2-4 code written 2026-12-01 (bodies, not stubs; no tests yet):
  - src/view: `EntryElement`/`NoticeElement` (element.ts),
    `notice-element-view.ts`, `notice:<name>` policy (element-kind.ts,
    policy.ts, presets.ts, show-arg.ts), `element/notice-elements.ts`
    (`eventElements`, `sdkMessageElements`, `subscriptionNodeElements`),
    `element/transcript-elements.ts` (`TranscriptElements`, with
    `callOf`). `PLAIN_DENY_MESSAGE`/`REJECTION_PREFIX` moved to
    core/protocol/permission.ts; `resolution-banner.ts` deleted (its text
    is in the notice view).
  - src/core/resolution-buffer/: `resolved-node.ts`,
    `resolution-buffer.ts`, `held-live-events.ts` (moved with its test),
    `index.ts`; a `core/resolution-buffer` row in
    `.dependency-cruiser.cjs`.
  - Remaining for these tasks: unit tests (buffer rules incl. the steer
    test, from src/tui/session-models.test.ts; `TranscriptElements`;
    notice view/policy; `--show notice:` parse), and deleting
    `src/tui/transcript/system-banner.ts` once the TUI uses notices.
  - Next: Task 5. `interactive-mode.ts` still imports
    `./held-live-events.ts` and `./resolution-banner.ts` (tsc errors
    there are expected until Task 5). Rename the TUI's existing
    `TranscriptElements` (src/tui/transcript/transcript-elements.ts) to
    `FrameElements`; write `src/tui/session-trees.ts`.

- Task 5 code written 2026-12-01: `src/tui/session-trees.ts`
  (`SessionTree` per session, `SessionTrees.apply`); `session-models.ts`,
  `session-model.ts`, `system-banner.ts(+test)`, `resolution-banner.ts`
  deleted (git rm); the TUI's old `TranscriptElements` is `FrameElements`
  (frame-elements.ts); `Transcript.resolve(resolvedNode)`,
  `Transcript.addNotices(notices, uuid)`, `callOf` public;
  interactive-mode.ts on `ResolutionBuffer` (`onResolvedNode`,
  `trackPrompts`, `renderArrival`, `releasedNotices`). Product code
  type-checks. Next: fix the tests that still compile against the old API
  (`transcript.test.ts` calls `resolve(uuid, entry)`; the old
  `session-models.test.ts` / `session-model.test.ts` must be ported to
  `resolution-buffer.test.ts` and `session-trees.test.ts`, then deleted),
  run `npm test`, then new unit tests (steer test first), Task 6.

- State 2026-12-01 (after Task 5 wiring): `tsc` is clean except the two
  old test files; `src/tui/transcript`, `src/tui/interactive-mode` and
  `src/view` tests pass (360). `transcript.test.ts` now wraps its
  `resolve` calls in a `resolvedNode(uuid, entry)` helper.
  - A background sub-agent is porting `src/tui/session-models.test.ts` and
    `session-model.test.ts` to
    `src/core/resolution-buffer/resolution-buffer.test.ts` (with the steer
    test and the cut/echo/never-observed cases) and
    `src/tui/session-trees.test.ts`, and `git rm`s the old two. It was
    told not to touch product code and to report suspected bugs. Wait for
    its notification; check its report for bugs in `ResolutionBuffer`.
  - Still to do after it: (1) unit tests for the view's
    `TranscriptElements` (model / permission-mode notices, `frameCallOf`),
    `notice-elements.ts`, the notice view, `--show notice:<name>` and the
    presets; (2) full `npm test`; (3) Task 6: docs/session-views.md,
    docs/stream-merging.md, src/view/AGENTS.md mention of notices,
    recapture parity (`scripts/tui-parity/`, read its README first; never
    `bypassPermissions`), `npm run ready`; (4) the critical review
    (~/.claude/skills/spec/review.md); (5) report to Anton, listing the
    two untracked SDK tests, the Tensions and "Needs your decision"
    items below.

- Task 6, docs done 2026-12-01: docs/session-views.md (the TUI bullet)
  and docs/stream-merging.md (the notice wording, `SessionTree`, a
  resolution-buffer paragraph). `follow-ups/fold-resolved-events.md` was
  referenced from the replaced paragraph: check whether it still needs a
  pointer. src/view/AGENTS.md still says "the TUI transcript and `format
  messages` render element views directly" (true); add a line on notices
  if useful. Parity recapture and `npm run ready` remain.

- State 2026-12-01 (Tasks 2–6 done, review pending):
  - Tests: `resolution-buffer.test.ts` and `src/tui/session-trees.test.ts`
    (ported from the old `session-model(s)` tests by a sub-agent, the old
    two `git rm`'d); `transcript-elements.test.ts`,
    `notice-elements.test.ts`, `notice-element-view.test.ts`; notice cases
    in `policy.test.ts`. `npm run ready` passes.
  - Bug found by the port and fixed: `ResolutionBuffer.record` marked only
    an event's first merge node as known, so a steer attachment's own node
    went to `onInvalid`. It now marks every node the fold observed; events
    stay under the first.
  - Lint: the switches in `notice-elements.ts` list every SDK frame type
    and `system` subtype (no `default`).
  - Parity: the 10 transcript scenarios are byte-identical between HEAD
    (a `git archive` export under /tmp) and the working tree. The 23
    dialog scenarios (live, vs. the 2026-11-27 captures) differ by model
    wording plus the listed visible changes: notices are one clipped,
    dim, 2-space-indented line (the old banners wrapped in full, 1
    space); a `permission requested: <Tool> <args>` line stays in the
    transcript; a notice packs against a following one-line row with no
    blank between.
  - Behaviour the port pinned, for the report: a pre-cut `contextChanged`
    is now reported as a subscription node (the old `applySnapshot` did
    not replay it); `byUuid` no longer holds unresolved entries.
  - Stubs-first (implement.md) was skipped: bodies were written directly.
  - Open: `resolution-buffer.test.ts` is 1044 lines (ceiling 1000): split
    the cut/history cases out after the review. Then the critical review,
    then the report.

- Critical review 2026-12-01 (fresh-context reviewer; its probes are in
  /tmp/critic-6a/). Findings, each to be fixed or answered here:
  - R1 bug: `Transcript.placeNotices` inserts an unkeyed item
    `before` an item `resolveThrough` just moved to resolved;
    `TranscriptItems.topLevelPartItems` sends unkeyed items to pending
    when anything is pending, so a model / permission-mode notice lands
    at the end of the pending part. Usual live case. Untested.
  - R2 bug: a pre-cut `sessionFileChanged` of the history's session is
    still recorded and reported after the history; `SessionTrees.apply`
    then resets the trees the history filled, and the cut entries never
    return. Fix in the buffer's cut; add a behind-the-buffer test.
  - R3 bug (regression): frame notices (`turnFailed`, `notification`,
    `informational`, `modelRefusal`) are keyed by `message.uuid` and
    drawn pending; when their node resolved in its own step (before
    `renderArrival`) nothing resolves them: the `resolvedNodeIds` rule
    covers only the non-`sdkMessage` branch. Relatives: arrival is not
    gated on session but resolution is; a post-cut frame whose node
    retires silently is never told.
  - R4 bug (minor): notices of entry-less nodes resolved while the gate
    is closed: `releasedNotices` draws them after post-cut entries of the
    same release; the scan window drops them; every rebuild loses
    resolved event notices; `releasedNotices` survives a query-session
    change.
  - R5 design: (a) draw arrival before `observe` in `handleEvent`:
    removes `resolvedNodeIds` and the fabricated node, fixes R3. (b) at
    attach render the history, then replay held events through the live
    path: removes `releasedNotices`.
  - R6 design: `callOf` has four owners; the notice view reads neither
    `call` nor `toolUseId`; `eventElements`' `callOf` exists only for the
    AskUserQuestion skip, which `askedCalls` alone answers. Simplest:
    `toolName` on the `permissionResolved` event. `frameCallOf`'s reason
    (two tests) may be a test artefact or subagent calls: say which.
  - R7 design: `Transcript.resolve` reads only `id` and the entry; its
    `history` branch is unreached (`appendEntry` survives, against the
    spec); `entryNodeElements(resolvedNode, entry)` takes the entry
    twice; `TranscriptElements.push` returns one array its caller splits
    by kind (and admits `ControlElement`); `withoutBlankText(
    suppressNoResponse())` stays in the TUI though 6b needs it.
  - R8 unrecorded deviations: `isQuerySessionNode` unused;
    `resolvedNodeIds` and the synthetic `resolve`; `SessionTree` +
    `SessionTrees`; stale names in docs/architecture.md:92,
    docs/protocol.md:96, docs/user-message-tracking.md:95,
    src/core/session/track-tool-calls.ts:3,
    src/core/agent-state/classification.ts:70, src/core/tree/nodes.ts:93.
  - R9 opportunities: `queuedPrompts` duplicates the pre-fold
    `queuedMessages`; `--show notice:<typo>` matches nothing silently;
    `"<synthetic>"` literal in 3 places; `OnInvalid` imported from
    core/tree/loader.ts; "behind N queued" repeats per later entry;
    `report` quadratic in bursts.
  - R10 stale comments: interactive-mode.ts ~298-307, ~1014, ~583;
    transcript.ts ~116, ~709.
  - Names: `eventElements` / `sdkMessageElements` /
    `subscriptionNodeElements` return notices only (→ `…Notices`);
    `permissionResolved` vs `permissionRequested`; the `notice` tag
    field; `addNotices` vs `placeNotices`; `Transcript.entryNodeElements`;
    `frameCallOf`; `SessionTree` vs core's session tree;
    `resolvedNodeIds`; `releasedNotices`; `subscriptionEntry`;
    resolved-node.ts also holds `SessionHistory`.
  - Missing tests: notice with items pending (R1); frame notice resolved
    in its own step (R3); arrival notice moving at resolution;
    `releasedNotices` order; rebuild replaying `pendingEvents`; R2
    through buffer + trees; attach ending inside a scan window;
    `contextChanged` resolving with other nodes.

- Adjudication 2026-12-01 (R numbers above):
  - R1 fixed: `Transcript.resolve` takes the run's first item before
    `resolveThrough`, and `placeNotices` keys the notice by the entry's
    uuid so `part: "resolved"` holds. Tests:
    `src/tui/transcript/transcript-notices.test.ts`.
  - R2 fixed: the buffer's cut also drops a pre-cut `sessionFileChanged`
    of the history's session (its node still resolves, without the
    event). Tests updated by a sub-agent (buffer + trees regression).
  - R3 fixed with R5(a): `handleEvent` draws arrival, then `observe`,
    then the file-change reset / scan rebuild. `resolvedNodeIds` and the
    fabricated node are gone. Stands: arrival is not gated on session (an
    event of a non-query session draws a keyed notice nothing resolves);
    a post-cut frame of a history uuid off the display path. Both rare;
    for Anton with R5(b).
  - R4 partly: `releasedNotices` carry their session and only the query
    session's are drawn. Stands: they draw after the release's post-cut
    entries; a scan window drops entry-less nodes' notices; a rebuild
    loses resolved event notices (the trees hold entries only). Root:
    resolved entry-less nodes have no home. → Tensions.
  - R5(b) not done: replaying held events through the live path after
    rendering the history needs the history rendered against
    `stateAtCut` and a rebuild on a query-session change inside the
    held run, neither of which exists. → Tensions.
  - R6 not done (type changes): → Tensions.
  - R7: `appendEntry` removed per the spec: `resolve` takes history
    nodes (attach render, `render-session.ts`, tests through a local
    helper). `TranscriptElements.push` returns `(NoticeElement |
    EntryElement)[]`. Stands: the caller still splits notices from
    entry elements; `withoutBlankText(suppressNoResponse())` in the TUI
    (6b decides where the shared rule lives).
  - R8: stale names fixed in docs/architecture.md, docs/protocol.md,
    docs/user-message-tracking.md and three core comments.
    `isQuerySessionNode` stays unused in 6a: the Type design names it and
    6b's formatter is its caller. `SessionTree` + `SessionTrees`: one
    class per session keeps `apply` a dispatch.
  - R9: none done; listed for Anton (YAGNI / decisions).
  - R10 fixed.
  - Names: none renamed; the spec's approved names. Listed for Anton.
  - Missing tests: R1, R3-at-transcript and replay-once covered in
    `transcript-notices.test.ts`; R2 in the buffer and trees tests.
    Open: an interactive-mode test over a real fold (arrival then
    resolution; rebuild replaying `pendingEvents`).

- State 2026-12-01 (after the review fixes):
  - Buffer tests now live in `src/core/resolution-buffer/tests/`
    (`harness.ts`, `cut.test.ts`, `queue.test.ts`, `resolution.test.ts`,
    `resolved-node.test.ts`); earlier log lines naming
    `resolution-buffer.test.ts` mean these. `tsconfig.build.json`
    excludes `src/**/tests` so the harness stays out of `dist`.
  - The trees regression test for R2 was seen red with the fix disabled.
  - Parity after the fixes: transcript scenarios still identical to
    HEAD; `bash-plain`, `amend-no`, `askuser` dialogs differ from the
    pre-review captures by model wording only.
  - Running: a sub-agent writes
    `src/tui/interactive-mode/interactive-mode.resolution.test.ts` (real
    fold: arrival then resolution, held release, rescan, context change,
    model notice) and extracts `mount` / `scriptedClient` to a shared
    helper. Then: handle its report (skipped `REPORT:` tests are
    suspected product bugs), `npm run ready`, report to Anton.

- 6a closed for review 2026-12-01: `npm run ready` passes (1301 tests).
  `interactive-mode.resolution.test.ts` (14 tests over the real fold;
  shared `tests/mount.ts`) found one more bug, fixed: `Transcript.resolve`
  of an entry-less node moved its notices without redrawing the resolved
  boundary. Reported to Anton; open items are under Tensions and in the
  adjudication above. Next: Anton's decisions, the attention-log review,
  step-6b.md.

## Implementation-Time Decisions

- **`--show notice:<name>` takes the variant's name as written**
  (`notice:modelChanged`), like `attachment:<type>`; an unknown name is
  a usage error (review decision 13): clauctl defines every notice, so
  it can only be a typo.
- **The "resolved behind N queued entries" check lives in the buffer**,
  not `SessionTrees`: the trees no longer hold unresolved entries, the
  buffer does.
- **A history node's later resolution is silent only when no
  `sessionEntry` was recorded under it.** After a `sessionFileChanged` the
  tracker re-emits every uuid; those nodes must be reported again so the
  reset trees refill.
- **The cut skips pre-cut entries of the history's session only**; the
  history says nothing about another session.
- **`entryModel` ignores sidechain entries and the `<synthetic>` model**:
  neither is a model the user chose.
- **Notices resolved while held events are released** (an anomaly
  during attach) are collected and drawn after the history
  (`releasedNotices`); before, the banner was drawn above the history.
- **A model or permission-mode notice is placed before the item of the
  entry that shows it** (`Transcript.placeNotices`), including when that
  item was drawn at arrival from its frame.
- **The AskUserQuestion skip reads the event's own `toolName`**
  (`permissionResolved.toolName`, set by the broker from the ask): the
  resolution of an AskUserQuestion draws no notice, since the tool
  already shows its answers. Review decision 1
  ([step-6a-review.md](step-6a-review.md)); before it, the TUI looked
  the name up through resolved entries, frames and its own `askedCalls`.
- **`TranscriptElements` takes `frameCallOf`** (constructor): a call no
  pushed entry made yet but the sink drew from a query frame. Without it
  a hook output or result whose call came from a frame lost its tool
  (two transcript tests failed). 6b's formatter passes `() => undefined`.
- **The `permissionRequested` line** is `permission requested: <Tool>
  <identifying args>` (`formatToolArguments`).

## Tensions

- **Resolved entry-less nodes have no home** (review R4, R5b). The trees
  hold entries, so a rebuild (`contextChanged`, `scanComplete`) redraws
  entries and pending events but loses resolved event notices (a failed
  turn, a permission resolution), while model / permission-mode notices
  survive because entries regenerate them. The attach release keeps such
  notices in `releasedNotices` and draws them after every released
  entry. Options: keep the query session's resolved notice nodes beside
  the trees and replay them through `TranscriptElements.push`; or replay
  held events through the live path after rendering the history at
  `stateAtCut`.
  Resolved by review decision 11 (task 21e2): `entryNotices` builds the
  notices entries record; the rest are lost on rebuild. The table of
  notices by source is in step-6a-review.md's WORK LOG.
- **`callOf` had four owners** (review R6). Resolved by review
  decision 1: `permissionResolved` carries `toolName`, so `askedCalls`,
  the TUI's `callOf` and the notice builders' `callOf` parameters are
  gone. What still maps a tool-use id to its call, one per consumer:
  `TranscriptElements` (resolved entries, falling back to `frameCallOf`
  for results and hook outputs), the transcript's tool items (calls drawn
  from frames), and `SessionTree.toolCalls` (the tree selector's rows).

- **Name collision: the TUI already has a `TranscriptElements`**
  (src/tui/transcript/transcript-elements.ts: frames and streams as
  elements, with cwd and thinking time). The spec named the new shared
  class the same. Taken: the TUI's becomes `FrameElements` (its entry
  half moves to the shared class). Anton approved `FrameElements`.

# ATTENTION LOG

1. **Catch: a question Anton couldn't parse** (Open 1, 2026-11-30). I
   asked it in my shorthand: "the steer's own node", "its source's",
   "the last of them", "loses its swap". Those named code facts
   (`eventNodes` gives a `queued_command` attachment two merge nodes)
   without stating them, and the pronouns pointed at nothing. Anton's
   picture of the mechanism differed from the code, and the question
   couldn't reveal that. Fix: restated in chat with the code quoted. A
   process fix goes to the end-of-spec attention-log review: "a
   question to the user states the facts it rests on, with the code that
   shows them, before it asks".
2. **Understanding: why history lacks permission-mode entries** (chat,
   2026-12-01). I wrote "the history fetch serves only uuid-bearing
   entries" as the reason their notices are live-only in the TUI. Anton
   expected them to resolve in the history phase like any entry. The
   missing fact: the daemon's tracker indexes entries by uuid
   (`entryIndex`), `get-entries` answers from that index, and the
   TUI's trees and `pathToLeaf` hold uuid-bearing entries only. So a
   uuid-less entry has no place in the history response or on a display
   path. Fix: the sample session shows the mode also sits on each
   prompt's `user` entry (`permissionMode`), which has a uuid;
   `entryPermissionMode` reads that. My earlier claim that the file
   records the mode only in `permission-mode` entries came from reading
   one entry type, not the whole file.

## Closing review of the implementation rounds (2026-12-07, task ca40)

No entry was added for the review rounds of 2026-12-02 to 12-07, apart
from the nine in step-6a-subscribe-with-history.md. Entries 3–16 were
written afterwards from the `TDC:` comments of the fifteen "review
feedback" commits: 133 comments. Those commits were squashed into the 6a
commit. They stay reachable from 199f26f while Anton keeps a ref to it;
5f9280b and 2c183a2e predate the rebase. Comments made only in chat are
covered only where a WORK LOG or a carried summary recorded them. The
counts are approximate.

3. **Catch: names that are not noun phrases, and one-letter names**
   (about 22 comments, in six of the rounds). `recorded`, `h`, `q`
   (5f9280b); `isObserved` (f49559e); `f`, `written`, `observed`,
   `handling`, `pending` (ebde413); `entries` holding a response
   (560cd81); `placed`, `added`, `walked`, `appending`, `redirected`
   (9a33821). This cost Anton the most frustration. CLAUDE.md had the
   rules. The spec skill's Names lens ran in the 6a critical review and
   passed `recorded`, `h` and `q`. Anton named one cause: an agent copies
   the names the file already uses. So a rule plus a lens did not hold;
   it needs a deterministic check. Landed: the short-name audit and
   `scripts/code-transformation/short-names.ts`, which `npm run ready`
   does not run. Proposed: (a) run short-names.ts as a presubmit check;
   (b) derisk a lint for a variable, parameter or field whose name is one
   bare participle (`…ed`, `…ing`) and whose type is not boolean. A
   text search on 2026-12-07 finds about 535 `const` or `let`
   declarations in src, tests and scripts with a one-word name ending in
   `ed` or `ing` (`observed` 22, `parsed` 20, `resolved` 15). Some are
   booleans or nouns (`seed`), so the count is an upper bound. It shows
   what an agent reading any file copies.
4. **Catch: sentences that cannot be parsed on the first reading**
   (about 12 comments: 5f9280b, ebde413, 88ea34d). Comments with colons,
   parentheticals and several clauses; "Reports" opening a sentence;
   "go" for "left out"; "answer the entries"; long sentences in
   step-6a-review.md. Landed: CLAUDE.md "Every sentence is understandable
   on the first reading"; the comments of the 190b diff were rewritten;
   docs/follow-ups/prose-audit.md holds the repo-wide audit. Proposed: a
   review lens, "Prose": a fresh-context reader lists every added comment
   or doc sentence it had to read twice.
5. **Catch: comments that are not the symbol's contract** (about 8
   comments: ebde413, 5f9280b). A doc comment listing callers or
   prescribing use; a comment restating the code; a detail stated as if
   callers may rely on it ("query first"); "Response data:" comments
   where a type should say it. Landed: the CLAUDE.md doc-comment rule;
   docs/follow-ups/protocol-response-types.md. The "Prose" lens of entry
   4 would check it.
6. **Catch: the buffer re-derived what the merge and the fold already
   knew** (about 20 comments on resolution-buffer.ts and its harness in
   5f9280b). They read as separate questions: how `nodeIds` stays in step
   with `events`, why two states, how an observation can be missing, what
   the "behind N" check catches, why the buffer keeps every history id.
   One cause explains them, found only when answering them together. The
   buffer kept its own copy of merge state and re-asserted merge
   guarantees. This extends elements-as-data.md's entry 2 (types
   rebuilding what `AgentState` owns) from types to state and checks. A
   second cause sat under it: the two-request attach
   (step-6a-subscribe-with-history.md, entry 3). The span from the
   approved design to the redesign was one full review round and task
   190b. Proposed, for the spec skill's usage sketch and for a review
   lens: for each field of new state, name the existing owner of the same
   fact and why it cannot be read there; for each check, name whose
   guarantee it asserts, and delete it when a dependency already gives
   that guarantee.
7. **Catch: a change too large to review** ("exhausting", twice in
   5f9280b; 55 comments in that one commit). All of 6a was implemented
   and handed over as one change, while Anton was away and had said to
   continue. What worked afterwards: one task-graph task per concern,
   each reviewed and committed alone, then a rewind. Those rounds drew
   0–15 comments each. The exception was 190b (29 comments in ebde413),
   again one large piece; its types and usage sketch had been reviewed
   first, and that moved 16 comments (986261b, 907962f) to the cheap
   stage. Proposed for the spec skill's implement.md: split a phase into
   tasks with dependencies before coding, and hand over each task alone;
   a new module goes for review before its consumers are rewritten.
8. **Catch: tests that cannot be read without opening their harness**
   (about 14 comments: 5f9280b, ebde413). Harness defaults, `feed`,
   `statesAfter`, duplicated entry fixtures, an oversized test file, a
   harness type mirroring `ResolvedNode`, asserts gathered at the end
   through an `answers` list, a test doing what product code never does.
   Landed: shared fixtures, the `tests/` import rules, no defaults.
   Proposed: an AGENTS.md line, "a test helper takes no default argument;
   a test states its seed, its events and its expectation in its own
   body".
9. **Catch: a value that travels beside what determines it** (about 9
   comments). `entry` beside `resolvedNode`, `elements` beside `entry`,
   `events` as an array holding at most one event per stream (5f9280b); a
   state passed for history nodes, which have none (986261b); a response
   typed `unknown` and a union return type (ebde413). CLAUDE.md has the
   rules. This repeats elements-as-data.md's entries 3 and 15. Its
   proposed lens (check every new type against CLAUDE.md's type rules)
   was never added to review.md. Proposed: add it, as "Types".
10. **Catch: one fact with several owners, each added to pass a test**
    (about 6 comments in 5f9280b: `callOf`'s four owners, the three
    ordered lines of the release loop, the if-return chain, state
    tracked in a method that looks pure, notices split in the transcript
    instead of in `push`). The agent recorded `callOf` as a Tension, but
    after building all four. Proposed for implement.md: adding a second
    lookup for a fact, or a workaround so a second consumer passes, is a
    linchpin; stop and ask before building it.
11. **Understanding, then Decision: which id is this** (3 comments in
    5f9280b, then 21 over the four rounds of 0455). Every id was typed
    `UUID`, so a reader could not tell a session id from a node id.
    Landed: the branded types, the cast lint, `no-useless-rename`,
    uuid-shaped test ids. The decision "uuid leaves our names" came in
    round two, because the opening proposal asked where values get
    branded and not what the names become. An agent could have asked:
    when a change replaces a type, the proposal says what happens to the
    names built from the old type's name.
12. **Catch: a claim nobody checked** (3 comments in 4b21501; one in
    chat). docs/follow-ups/refusal-frame-uuid.md described resolutions
    that the merge's ordering guarantee rules out. In chat the agent said
    a prompt's node can hold several query events; it cannot. This
    repeats elements-as-data.md's entry 4. CLAUDE.md's "a hedge about
    something you could check" covers hedges; these were stated without
    one. No new fix proposed beyond the "Types" and "Prose" lenses: a
    reviewer who reads a claim about the merge can test it against
    docs/stream-merging.md.
13. **Understanding: words the agent coined** (about 7 comments).
    "query session", "step" for an event (88ea34d); "SessionHistory",
    `eventsBefore` for a count (5f9280b); "entries" against "history"
    (907962f). CLAUDE.md has "Use the established terminology", and
    nothing lists the established terms. Proposed: a short glossary in
    docs/ (event, stream, node, resolved node, history entries, seed,
    the session the transcript shows), named from AGENTS.md's Naming
    section.
14. **Catch: an error message without the ids it is about** (1 comment,
    ebde413). Landed: CLAUDE.md "A message carries what its reader needs
    to act".
15. **Decisions** (raised as "Needs your decision" or in a `TDC:`; no
    process fix): notices recovered from entries only; notices expanded
    and unclipped; unknown notice names rejected; the conversation preset
    hides notices and thinking; branded ids over aliases; the protocol
    client keeps the fold; arrival order inside a node is not kept; nodes
    pending at the seed are their own variant; `subscribe` answers
    `{ seed }`; `frameCallOf` keeps its name. One miss: item 3 of the
    first report had bullets that did not relate to its title.
16. **Catch: this log stopped.** After 2026-12-03 the work ran as
    task-graph tasks with a rewind after each. The instruction to log a
    round is in the spec skill's attention.md, read once at the start.
    Neither "Working the tasks" in step-6a-review.md nor any carried
    summary repeated it, so no agent after a rewind knew of it. The
    squash then removed the review commits from the branch. Proposed:
    (a) the spec skill's task-closing steps say "log the round's
    comments" beside "close with a report"; (b) the attention review
    happens before a squash, or the squash leaves a ref at the old tip.
