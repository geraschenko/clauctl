# Glossary lookup: views and presentation, TUI, auditing, process words

Every clause below was checked against the code at the path named in
"Lookup notes". Where a clause could not be checked, the entry says so.

## Draft entries

### Views and presentation

Mechanism: [`src/view/AGENTS.md`](../../../src/view/AGENTS.md).

**View**:
A type named `…View` whose `render` method returns the rendering of the
thing it views (`ElementView`, `EntryRowView`, `ToolView`,
`AttachmentView`, `TextView`, `UserTurnPartView`, `PermissionView`). A
view returns lines or a rendering; it does not place them, which is the
**sink's** job. It is not one of **the three views of a session**.
_Avoid_: renderer, formatter (for a `…View`)

**The three views of a session**:
The three ways a session is seen: what is in the session file, what is
presented to the assistant (the **context tree**), and what is presented
to the user (the **display tree**). Say "view 1/2/3 of the session" or
name the tree; "view" alone means a `…View`.
([`session-views.md`](../../session-views.md))
_Avoid_: assistant view, user's view, resident view (as if they were
`…View` types)

**Element view**:
The one **view** of every **element** (`elementView`, type
`ElementView`). `clause(element)` gives the element's **clause**, or
undefined when it has none. `render(linesShownElement,
presentationContext)` gives its finished lines, wrapped or cut to the
width, without a gutter. It dispatches on the element's kind to that
kind's view.

**Level**:
How much of an **element** is shown (`ExpansionLevel`): one of five
values on one ladder, from nothing to everything.

- `hidden`: not shown. A **sink** skips the element; no view renders it.
- `coalesced`: one **clause** in a line merged with its coalesced
  neighbours.
- `one-line`: one line (tree rows, the permission dialog).
- `collapsed`: lines enough to recognize it.
- `expanded`: all of it.

`ShownLevel` is every level but `hidden`. `LinesLevel` is `one-line`,
`collapsed` and `expanded`: the levels whose rendering is lines.
_Avoid_: expansion (alone), detail, verbosity, fold state

**Element kind**:
What a **presentation policy** maps to a **level** (`ElementKind`, also
called the element's policy key). It is not the `kind` field of an
`Element`: a tool call and its result both have the kind `tool(name)`, a
user-turn part of prompt text has the kind `prompt` or `injected`, and a
thought block without text has the kind `thinkingRedacted`
(`elementKind` in `element-level.ts`).
_Avoid_: policy key (pick one; see "Needs a decision")

**Presentation policy**:
The rules that give each **element kind** its **level**
(`PresentationPolicy`): a list of policy sources in application order,
each a list of rules `pattern → level`. `policyLevel` answers with the
most specific matching rule, the last among equals, in the last source
that has any match.
_Avoid_: levels config, show rules

**Policy source**:
One list of rules of a **presentation policy** (`PolicySource`): the
default, a **preset**, or one `--show` argument.

**Preset**:
A built-in **policy source** that `--show` takes by name (`PRESETS`):
`default` (the TUI's levels), `conversation` (prompts and assistant text
only, with compaction, interrupts and controls), and `all` (everything
`collapsed`).

**Presentation context**:
What an **element view** renders with besides the element and its
**level** (`PresentationContext`): the style, the width left after the
**sink's** gutter, the markdown theme, whether to emit hyperlinks, and
the expand hint.
_Avoid_: render options, context (alone)

**Shown element**:
An **element** with the **level** it shows at, decided before anything
renders (`ShownElement`, built by `shownElement`). At `coalesced` it
holds its **clause**; a tool at a lines level holds its attached hook
outputs at their own levels. A hidden element has no shown element. A
`LinesShownElement` is a shown element at a `LinesLevel`: what
`elementView.render` takes.
_Avoid_: leveled element, visible element

**Coalesced**:
The **level** at which an **element** gives a **clause** instead of
lines. Only an element whose view gives a clause can show coalesced:
`shownElement` shows a failed call at `collapsed` and any other element
without a clause at `one-line`.
_Avoid_: folded, merged, grouped

**Clause**:
What a **coalesced** **element** contributes to a coalesced line
(`CoalescedClause`): its **element kind**, whether it is still in
progress, an amount, and a phrase for a summed amount (`read 2 files`).
It has no width.
_Avoid_: fragment, summary, fold clause

**Coalesced run**:
The **clauses** of consecutive **coalesced** **elements**, drawn as one
line (`CoalescedRun`, grouped by `runSegments`, phrased by
`coalescedLine`). Clauses of equal kind and progress merge by adding
their amounts. Say "coalesced run", because a "run" alone is a run of
queued prompts.
_Avoid_: run (alone), group, fold

**Sink**:
The code that takes what **views** render and places it: gutter,
indentation, order, and merging **coalesced runs**. The sinks are the
TUI transcript, `format messages`, `format entries` and the tree
(`tree/tree-lines.ts`). No type carries the term. A sink decides from
data (a **shown element's** level, an element's kind), never from the
shape of a rendered line. It is not a subscriber sink of the `EventHub`.
_Avoid_: host, presentation (for the consumer), renderer

**Entry row**:
One session **entry** as a **sink's** row (`EntryRow`, built by
`entryRow`): the entry's **marks** and its **shown elements**, at least
one. An entry whose elements are all hidden has no row. Only the tree and
`format entries` use entry rows. `entryRowView.render` gives its
`EntryRendering`: each shown element's lines, in order.
_Avoid_: row (alone, which also must not mean an **entry**), entry view,
entry line

**Marks**:
What an **entry row** shows of the whole **entry**, hidden elements
included (`EntryMarks`, from `entryMarks`): a glyph and a size in
model-visible characters.
_Avoid_: badge, icon, entry glyph (for both together)

**User-turn part**:
One visible piece of a user turn's text (`UserTurnPart`, parsed by
`userTurnPartsFromText`): a `prompt`, a `slashCommand`, a
`slashCommandOutput`, a `bashInput`, a `bashOutput` or a `contextTag`. As
an **element** it is a `UserTurnPartElement`, which adds whether a human
typed the text (`textKind`: `prompt` or `injected`).
_Avoid_: user block, user message part, segment

**View family**:
A directory of **views** for one kind of **element**, one file per view,
with a registry file `…-view-for.ts` that alone imports the views
(`tool-view/` with `toolViewFor`, `attachment-view/` with
`attachmentViewFor`). The registry answers every name: an unknown one
gets the family's default view.
_Avoid_: view set, view map, renderer table

**Entry element**:
An **element** that a session **entry** builds (`EntryElement`, from
`entryElements`): thinking, assistant text, a tool call, a tool result
shown apart from its call, a **user-turn part**, an interrupt marker, an
attachment, a hook output, a compact summary, a compact boundary, or
`other`. The tree and **entry rows** take only these.

**Control element**:
An **element** for a session control that `format messages` prints
(`ControlElement`): a model change, a permission-mode change, or queued
input. It comes from a `MessageControl` of the message projection, not
from an **event**. It is not an SDK control request.
_Avoid_: control (alone), control record (that is the JSONL line)

**Transcript elements**:
The stage that turns **resolved nodes** into **elements**
(`TranscriptElements` in `src/view/element/`). For each node it gives
`NodeElements`: the node's **notices**, then its entry's **entry
elements**. A node with an entry gives the entry's elements; any other
node gives its events' notices. It adds a notice where the model or the
permission mode changes between entries.

**Frame elements**:
The TUI's stage that turns **frames** and streaming partials into
**elements** before their **node** resolves (`FrameElements` in
`src/tui/transcript/`). It holds what the elements need from outside the
frame: the cwd and the time thinking is counted from.

### TUI

Mechanism: [`src/tui/AGENTS.md`](../../../src/tui/AGENTS.md),
[`session-views.md`](../../session-views.md).

**Transcript**:
What the TUI draws of a conversation above its dock (`Transcript` in
`src/tui/transcript/`): the **resolved part**, then the **pending
part**. The status line, the **queue area**, the editor and the footer
are not part of it. The session file is "the session file", never "the
transcript".
_Avoid_: chat, scrollback, history; transcript (for the session file)

**Queue area** (code and docs today: "pending area"):
The area just above the editor that lists the prompts in
`AgentState.queuedMessages` (`PendingMessagesComponent`). A prompt
appears on `userMessageQueued` and leaves on `userMessageDequeued`. It is
outside the **transcript**, so it is not the **pending part**. The name
needs a decision.
_Avoid_: pending area, pending messages, queued-message area

**Arrival**:
The drawing of an **event** when the TUI receives it, before its **owner
node** resolves (`renderArrival`). An arrival draws into the **pending
part**. Only a query **frame**, a dequeued prompt, a `sessionAppended`
message and an event's **notices** draw anything.
_Avoid_: provisional rendering, live rendering, preview

**Transcript rebuild**:
Replacing the **transcript** with a fresh one drawn from the session
trees (`rebuildTranscript`): the **display path** as the **resolved
part**, then the buffer's pending events as **arrivals**. It happens when
a **scan window** closes or a resolved node may have moved the display
path (`movesDisplayPath`). A rebuild keeps the notices that entries
record and loses those that only an event carried. `Transcript.rebuild`
(private) is a different thing: it regroups the items into **coalesced
runs** after every change.
_Avoid_: redraw, reload, refresh, replay

**The look**:
How Claude Code's own TUI draws a thing: the appearance clauctl's views
and TUI aim at. No living doc defines it; `src/tui/AGENTS.md` and
`src/view/AGENTS.md` use it. The look changes with the bundled claude
version, so code decides from data, never from a rendered line's shape.
_Avoid_: style (that is `Style`), theme, UI

**Parity**:
Agreement between clauctl's rendering and **the look** on the scenarios
of `scripts/tui-parity/` (`scenarios.ts`, `dialog-scenarios.ts`), checked
by capturing both TUIs and diffing them (`capture.ts`). An accepted
difference is listed in `scripts/tui-parity/DEVIATIONS.md`.
_Avoid_: fidelity, match

**Port**:
A file in `src/tui/` copied from pi-coding-agent and kept close to
upstream. It starts with `// Ported from pi coding-agent <path> @
<version>` and the list of its intentional differences, and it is
registered in `PORTS` of `scripts/update-ports.sh`. Today:
`footer-data-provider.ts` and `fs-watch.ts`. A file under
`src/core/generated/` is not a port: it is generated from pictl
(`scripts/sync-from-pictl.mjs`) and never edited here.
_Avoid_: vendored file, copy, fork; ported (for a pictl-generated file
or for a design)

**Pi-inspired**:
Said of a TUI file that keeps pi's structure, naming and call-site
shapes and re-wires only the data, because the upstream component is
entangled with pi's in-process state. It is not registered in `PORTS`.
Could not verify which files are pi-inspired: no file header uses the
word (see "Hard to find").
_Avoid_: adapted, pi-style

### Auditing

Mechanism: [`audit.md`](../../audit.md).

**Caller source**:
The identity an audit record attributes an action to (`CallerSource`,
from `resolveCallerSource`): `clauctl:<agent-id>` when the caller has
`CLAUCTL_ID` in its environment, else `<comm>:<pid>` of the **managing
process**, else `process:<pid>`.
_Avoid_: source (alone), caller, actor

**Managing process**:
The process behind a command, as opposed to the transient CLI process
(`ManagerInfo`, found by `walkToManager`): the first ancestor of the CLI
that is not a shell, or an interactive shell.
_Avoid_: manager (in prose), parent, owner

**Audit event**:
One line of an agent's `audit.jsonl` (`AuditEvent`). It is not an
**event** (`AgentEvent`). Its two kinds follow.
_Avoid_: event (alone), audit record, log entry

**Command event**:
An **audit event** `{ts, source, argv}` that records an attempt to run
an **audited command** (`AuditCommandEvent`, written by
`recordCommandAudit`). It is written after the target resolves and
before the command runs, and records no outcome.

**Attach event**:
An **audit event** `{ts, source, event: "attach" | "detach", pid}` that
the daemon writes when a client that subscribed with an attachment
connects or disconnects (`AuditAttachEvent`, written by
`auditAttachEvent`).

**Audited command**:
A CLI command whose route has `audited: true`: it writes one **command
event** per target before it runs. `spawn` writes its own after it
creates the agent directory.
_Avoid_: logged command, tracked command, mutation (as a synonym)

### Process words

**Pinned**:
A fact about Claude Code or the SDK is pinned when a test under
`tests/sdk/` that runs against the live CLI, or a scenario in
`scripts/tui-parity/`, fails if the fact stops holding. Code that relies
on the fact names that test. A fact that only a derisk experiment
established is "pinned by experiment only".
_Avoid_: verified, covered, kept by, locked

**Derisk experiment**:
An experiment on Claude Code or the SDK, kept in one directory under
`docs/derisk/`. It is history: nothing re-runs it.
_Avoid_: spike, investigation

**Probe**:
A script of a **derisk experiment** that runs the live CLI or SDK to
observe one behaviour (`docs/derisk/<dir>/probe*.mjs`). It runs only with
`CLAUCTL_LIVE_CLI=1` and with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
_Avoid_: test (a probe asserts nothing that `npm run ready` runs),
experiment (for one script)

**Capture**:
A recorded output of a live run, kept as a file: a probe's session file
or stream (`docs/derisk/<dir>/captures/`), or a TUI's screen
(`scripts/tui-parity/out/`). Could not verify which files
`npm run test:sdk` rewrites (root `AGENTS.md` says "checked-in
captures").
_Avoid_: recording, snapshot, fixture, dump

**Findings**:
The written result of a **derisk experiment**
(`docs/derisk/<dir>/FINDINGS.md`, in some directories `README.md`).
Minified identifiers from decompiled code may appear only there.
_Avoid_: report, results, notes

### Existing entries: proposed corrections

**Element** (current wording is correct; one addition proposed):
One piece of a conversation that a presentation can show, as data
(`Element`): an **entry element**, a **notice**, or a **control
element**. A streaming update replaces an element; nothing mutates one.
A TUI "item" (`TranscriptItem`) is not an element: it is a component
placed in the **transcript**, and one message's elements can make
several.
_Avoid_: item, block, component (for the data)

**Notice** (current wording contradicts the code):
An **element** that reports something beside the conversation
(`NoticeElement`): what an **event** reports (`eventNotices`), what a
`system` **entry** records (`entryNotices`: informational text, a model
refusal), or a change of model or permission mode between entries
(`TranscriptElements`).
_Avoid_: system message, status line; banner (see "Needs a decision")

**Resolved part** (current wording is incomplete):
The first part of the **transcript**: what **resolved nodes** drew
(`TranscriptItems.resolved`). After a **transcript rebuild** it is the
**display path's** entries, without `isMeta` and `isSidechain` entries,
with the **notices** they record. A node that resolves later also keeps
the notices its events drew on **arrival**, until the next rebuild.
_Avoid_: history, committed part

**Pending part** (current wording is right; one addition proposed):
The part of the **transcript** after the **resolved part**: the
**events** whose **owner node** is still **pending**, each drawn as it
arrived (`TranscriptItems.pending`, fed by
`ResolutionBuffer.pendingEvents`). A message still streaming is drawn
here too. Queued prompts are not in it: they are in the **queue area**.
_Avoid_: live part, tail, preview, pending area

## Lookup notes

A step is one more file opened or one search run after the first place.

<!-- dprint-ignore -->
| Term                                        | First place tried                             | Found there?                                    | Extra steps | Where it is                                                                                                                                                                    | Code and docs agree?                                                                                    |
| ------------------------------------------- | --------------------------------------------- | ----------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| view (`…View`)                              | root `AGENTS.md`, "Naming"                    | yes                                             | 1           | root `AGENTS.md` "Naming"; `src/view/AGENTS.md` lines 33-40; the seven `…View` interfaces under `src/view/element-view/`, `src/view/entry-row/`, `src/tui/permission-views.ts` | yes. `ToolView` has a second method `renderResult`, which the rule does not mention                     |
| three views of a session                    | `docs/session-views.md`                       | yes                                             | 0           | `docs/session-views.md`, title and sections 1 to 3                                                                                                                             | yes                                                                                                     |
| element view                                | `src/view/AGENTS.md`, "Element view"          | yes                                             | 1           | `ElementView` in `src/view/element-view/element-view.ts`                                                                                                                       | yes                                                                                                     |
| level                                       | `src/view/AGENTS.md`                          | no: it uses "level" and lists no values         | 2           | `EXPANSION_LEVELS`, `ExpansionLevel`, `ShownLevel`, `LinesLevel` in `src/view/element-view/expansion-level.ts`; `elementLevel` in `element-level.ts`                           | yes, but only the code lists the values                                                                 |
| element kind                                | `src/view/AGENTS.md`                          | no: one mention, "an element's kind"            | 2           | `ElementKind` in `src/view/element-view/element-kind.ts`; `elementKind` in `element-level.ts`                                                                                  | no doc explains it                                                                                      |
| presentation policy                         | `src/view/AGENTS.md`, "Layout"                | no: five words ("levels per element kind")      | 1           | `PresentationPolicy`, `policyLevel` in `src/view/presentation-policy/policy.ts`                                                                                                | yes. The file's header points to a spec for the explanation                                             |
| preset                                      | `src/view/presentation-policy/presets.ts`     | yes                                             | 1           | `PRESETS` in `presets.ts`; `parseShow` in `show-arg.ts`                                                                                                                        | no living doc mentions presets                                                                          |
| presentation context                        | `src/view/AGENTS.md`                          | no: used as an argument, not defined            | 1           | `PresentationContext` in `src/view/element-view/presentation-context.ts`                                                                                                       | yes                                                                                                     |
| shown element                               | `src/view/AGENTS.md`, "Element view"          | partly                                          | 2           | `ShownElement` in `shown-element.ts`; `shownElement` in `show-at-level.ts`                                                                                                     | yes                                                                                                     |
| coalesced, clause, run                      | `src/view/AGENTS.md`, "Element view"          | partly                                          | 3           | `expansion-level.ts`; `CoalescedClause` in `coalesced-clause.ts`; `CoalescedRun` in `coalesced-line.ts`; `runSegments` in `run-segments.ts`                                    | yes                                                                                                     |
| sink                                        | `src/view/AGENTS.md`, fourth bullet           | partly: says what a sink does, not what it is   | 1 (search)  | no type; described in `src/view/AGENTS.md` lines 37-40                                                                                                                         | yes for the view sense; three other senses in code (below)                                              |
| entry row                                   | `src/view/AGENTS.md`, "Entry row"             | yes                                             | 1           | `EntryRow`, `entryRow` in `src/view/entry-row/entry-row.ts`; `EntryRowView` in `entry-row-view.ts`                                                                             | yes                                                                                                     |
| marks                                       | `src/view/AGENTS.md`, "Entry row"             | yes                                             | 1           | `EntryMarks`, `entryMarks` in `src/view/entry-row/entry-marks.ts`                                                                                                              | yes                                                                                                     |
| user-turn part                              | `src/view/AGENTS.md`                          | no: named, not defined                          | 2           | `UserTurnPart` in `src/view/element/user-turn-parts.ts`; `UserTurnPartElement` in `element.ts`; `placedUserTurnPart` in `element-view/placed-user-turn-part.ts`                | yes                                                                                                     |
| view family, registry                       | `src/view/AGENTS.md`, last bullet             | yes                                             | 1           | `tool-view/tool-view-for.ts`, `attachment-view/attachment-view-for.ts`                                                                                                         | yes                                                                                                     |
| the look                                    | `src/tui/AGENTS.md`                           | no: used, not defined                           | 2           | nowhere defined. Used in `src/tui/AGENTS.md` lines 8 and 49, `src/view/AGENTS.md` line 40, `tool-view/call-lines.ts` line 1                                                    | no definition to compare                                                                                |
| parity                                      | `scripts/tui-parity/`                         | partly: `capture.ts` header and `DEVIATIONS.md` | 2           | `scripts/tui-parity/capture.ts` header; `DEVIATIONS.md`; the definition is in `docs/specs/tui-parity.md` (a spec)                                                              | not in a living doc                                                                                     |
| entry / notice / control element            | `src/view/element/element.ts`                 | yes                                             | 2           | `Element`, `EntryElement`, `NoticeElement`, `ControlElement` in `element.ts`; `notice-builders.ts`; `MessageControl` in `src/core/session/messages.ts`                         | `NoticeElement`'s doc comment contradicts `entryNotices` (below)                                        |
| frame elements, transcript elements         | `docs/session-views.md` lines 74-78           | partly: `TranscriptElements` only               | 2           | `FrameElements` in `src/tui/transcript/frame-elements.ts`; `TranscriptElements` in `src/view/element/transcript-elements.ts`                                                   | `FrameElements` is in no doc. `TranscriptElements`' comment names a command that does not exist (below) |
| transcript                                  | `docs/glossary.md`, "Transcript" heading      | no: a heading, no entry                         | 2           | `Transcript` in `src/tui/transcript/transcript.ts`, file comment; `TranscriptItems` in `transcript-items.ts`                                                                   | docs use the word for three things (below)                                                              |
| pending area                                | `docs/user-message-tracking.md` lines 96-97   | no: used, not defined                           | 3           | `PendingMessagesComponent` in `src/tui/components/pending-messages.ts`; `TuiParts.pendingMessages` in `src/tui/interactive-mode/layout.ts`                                     | yes, under three different names                                                                        |
| arrival                                     | `docs/session-views.md` line 72               | no: "arrival rendering", not defined            | 1           | `renderArrival` in `src/tui/interactive-mode/interactive-mode.ts`                                                                                                              | yes                                                                                                     |
| rebuild                                     | `docs/session-views.md` line 76               | partly: says what a rebuild loses               | 2           | `rebuildTranscript`, `drawTranscript`, `updateTranscript`, `movesDisplayPath` in `interactive-mode.ts`; `Transcript.rebuild` in `transcript.ts`                                | yes; the code has two rebuilds                                                                          |
| port, pi-inspired                           | `src/tui/AGENTS.md`                           | yes                                             | 2           | `src/tui/AGENTS.md`; `PORTS` in `scripts/update-ports.sh`; the two port headers                                                                                                | yes for ports; pi-inspired files are not marked                                                         |
| caller source                               | `docs/audit.md`, "Caller source"              | yes                                             | 1           | `CallerSource`, `resolveCallerSource` in `src/core/generated/audit.ts`                                                                                                         | yes                                                                                                     |
| managing process                            | `docs/audit.md`, "Caller source"              | yes                                             | 1           | `ManagerInfo`, `walkToManager` in `audit.ts`                                                                                                                                   | yes; the doc says "managing process" and "manager", the code "manager"                                  |
| command event, attach event                 | `docs/audit.md`, "The records"                | yes                                             | 1           | `AuditCommandEvent`, `AuditAttachEvent`, `AuditEvent` in `audit.ts`                                                                                                            | yes                                                                                                     |
| audited command                             | `docs/audit.md`, "Which commands are audited" | yes                                             | 2           | `audited?: true` and `recordCommandAudit` in `src/core/generated/cli.ts`                                                                                                       | no: the doc's list misses two commands (below)                                                          |
| pinned                                      | root `AGENTS.md`, "Code Quality"              | yes                                             | 1           | root `AGENTS.md` line 21; `docs/claude-agent-sdk.md` lines 14-15                                                                                                               | yes                                                                                                     |
| derisk experiment, probe, capture, findings | `docs/derisk/AGENTS.md`                       | partly: rules for probes, no definitions        | 2           | `docs/AGENTS.md` table (derisk); `docs/derisk/AGENTS.md`; `docs/claude-agent-sdk.md` lines 6-8; the directory layout                                                           | no definitions to compare                                                                               |
| Element (existing)                          | `src/view/element/element.ts`                 | yes                                             | 0           | `Element`                                                                                                                                                                      | yes                                                                                                     |
| Notice (existing)                           | `src/view/element/element.ts`                 | yes                                             | 1           | `NoticeElement`; `entryNotices` in `notice-builders.ts`                                                                                                                        | no (below)                                                                                              |
| Resolved part (existing)                    | `src/tui/transcript/transcript-items.ts`      | yes                                             | 2           | `TranscriptItems`; `Transcript.resolve`; `drawTranscript`                                                                                                                      | incomplete (below)                                                                                      |
| Pending part (existing)                     | `src/tui/transcript/transcript-items.ts`      | yes                                             | 2           | `TranscriptItems`; `ResolutionBuffer.pendingEvents`; `renderArrival`                                                                                                           | yes                                                                                                     |

## Hard to find

- **Level.** `src/view/AGENTS.md` uses the word eleven times and lists no
  value. The values are in `expansion-level.ts`, under the type name
  `ExpansionLevel`, which no living doc mentions.
- **Element kind.** The **presentation policy** is defined as "levels per
  element kind", and no doc says an element kind is not `element.kind`.
  The mapping is a private function, `elementKind` in `element-level.ts`.
- **Presentation policy and preset.** The only prose explanation is in
  `docs/specs/presentation-policy.md` and
  `docs/specs/presentation-policy/stage-3-policy.md`, which the code
  headers cite. No living doc names the presets or describes `--show`;
  the README's `format` section was not searched beyond a grep for
  "preset", which found nothing.
- **Sink.** No type or doc comment defines it. `src/view/AGENTS.md` says
  what a sink does in its fourth bullet, after using the word five times.
  A search for the word returns the `EventHub`'s sinks first.
- **User-turn part.** `src/view/AGENTS.md` names it as an element kind and
  names `placedUserTurnPart`, without saying what a part is. The
  definition is the doc comment of `UserTurnPart`.
- **The look.** Defined nowhere. `src/tui/AGENTS.md` points to
  `docs/specs/tui-parity.md`, a spec.
- **Parity.** The harness's own files explain it; the definition and the
  procedure are in a spec. Root `AGENTS.md` relies on "a scenario in
  `scripts/tui-parity/`" as a keeper without a living doc for the harness.
- **Frame elements.** No doc mentions `FrameElements`. A reader of
  `session-views.md` learns only `TranscriptElements` and `eventNotices`.
- **Transcript.** The glossary has a "Transcript" heading and no entry.
  The best definition is the file comment of `transcript.ts`.
- **Pending area.** Three steps: the doc uses the term once, a search
  finds two code comments, and the component is named
  `PendingMessagesComponent`, whose own comment calls it "the grey
  queued-message area".
- **Rebuild.** `session-views.md` says what a rebuild loses, not what it
  is or when it happens. That is in the doc comment of
  `updateTranscript`.
- **Pi-inspired.** The rule is clear, but no file says it is
  pi-inspired. Headers say "Mirrors pi's CustomEditor"
  (`prompt-editor.ts`), "Ours, claude-inspired" (`footer.ts`), "Ours (no
  pi counterpart)" (`pending-messages.ts`) and "Custom (formerly a
  verbatim port …)" (`user-message.ts`). A reader cannot tell which of
  the four categories of `src/tui/AGENTS.md` a file is in.
- **Probe, capture, findings.** `docs/derisk/AGENTS.md` gives rules for
  probes and assumes the reader knows the words. The result file is
  `FINDINGS.md` in eleven directories and `README.md` alone in four
  (`queued-batches`, `clear-vs-session-experiment`, `uuid-stamping`,
  `stream-classification`).
- **Audit code header.** `src/core/generated/audit.ts` line 9 points to
  `docs/specs/auditing-and-attach-tracking.md`. That file does not exist
  in this repo: it is pictl's. The living doc is `docs/audit.md`.

## Needs a decision

### One word, two meanings

1. **view.** A `…View` type (root `AGENTS.md` "Naming"), one of the three
   views of a session (`docs/session-views.md`), and the daemon's
   "resident view" (`docs/stream-merging.md` line 204,
   `docs/architecture.md` line 161). The drafts keep "view" for `…View`
   and require "the three views of a session" in full.
2. **sink.** Four senses in `src/`:
   - the consumer of views' renderings (`src/view/`, about 25 comment
     uses; `src/view/AGENTS.md`, 7 uses);
   - an `EventHub` subscriber callback
     (`src/core/protocol-server/event-hub.ts` lines 106-147;
     `docs/stream-merging.md` line 260);
   - `EntrySink`, "where canonical entries are rendered for the streaming
     commands" (`src/commands/entry-sink.ts`);
   - "the sink for corrupt-session-file diagnostics"
     (`src/core/protocol-server/request-handlers.ts` line 56,
     `src/core/tree/build-tree.ts` line 22).
     The view sense also has two rival words: "host"
     (`expansion-level.ts` line 16, `coalesced-clause.ts` line 6) and "a
     presentation" (`element.ts` lines 1 and 44,
     `presentation-context.ts` line 6: "What a presentation decides").
3. **run.** A **coalesced run** and a run of queued prompts
   (`docs/user-message-tracking.md` lines 79-81). `transcript.ts` line
   147 uses the prompt sense ("keys the run's last member") thirty lines
   from the coalesced sense. The draft requires "coalesced run".
4. **rebuild.** `InteractiveMode.rebuildTranscript` (a fresh transcript
   from the trees) and `Transcript.rebuild` (regroup the items, on every
   change). `transcript.ts` line 957 says "banners survive rebuilds",
   which is true of the second and false of the first: `resetTranscript`
   makes a fresh `Transcript` and only the welcome banner is added again.
5. **kind.** `element.kind` (the discriminant of `Element`) and
   `ElementKind` (the policy key). The code's own comments use "policy
   key" 4 times and "element kind"/`ElementKind` about 100 times.
6. **level.** The presentation level (`ExpansionLevel`), the SDK's
   `level` on an informational `system` frame (`element.ts` line 148: "of
   a level other than info"), and effort levels
   (`interactive-mode/effort-levels.ts`). Type name `ExpansionLevel` (72
   uses in `src/`, 0 in living docs) against "level" in every doc. The
   `--show` help says "Presentation level" (1 use).
7. **event.** An `AgentEvent` and an audit event (`AuditEvent`). The
   drafts require "audit event", "command event", "attach event".
8. **control.** A `ControlElement` and an SDK control
   (`controlApplied`, "SDK control mutations" in `docs/audit.md` line
   58).
9. **preset.** A presentation preset and the SDK's system-prompt preset
   (`src/core/options.ts` lines 310-317, `preset: "claude_code"`). The
   second is an SDK term; no change proposed.
10. **port.** A pi file under `src/tui/` (`src/tui/AGENTS.md`), and
    loosely "The design was ported from pictl" (`docs/audit.md` line 7).
    Root `AGENTS.md` line 8 says "Generated and ported files are excluded
    in `knip.json`": `knip.json` ignores `src/core/generated/**` and one
    generated file, and for the port `footer-data-provider.ts` ignores
    only its exports.

### Two words for one concept

1. **pending area / queued-message area / `pendingMessages`.** "pending
   area": 2 code comments (`interactive-mode.ts` lines 248 and 433) and 1
   doc (`docs/user-message-tracking.md` line 96). "queued-message area":
   1 (`pending-messages.ts` line 2). "queue areas": 1 (`transcript.ts`
   line 7). None is established. "Pending area" sits one line away from
   "pending part" in `user-message-tracking.md` lines 96-98 and means a
   different place. Recommendation: "queue area", and rename
   `PendingMessagesComponent`.
2. **notice / banner.** The glossary lists "banner" under _Avoid_ for a
   notice. The code has both, as different things: `NoticeElement` (an
   element, about 145 uses of "notice") and `Banner`
   (`src/tui/transcript/banner.ts`, 37 uses of "banner"): a plain text
   line the TUI itself adds through `Transcript.addBanner`, such as the
   welcome line, a startup warning or "command list fetch failed". Its
   doc comment calls it "A transcript notice". `transcript-items.ts` line
   32 says "banners: query-side notices". Decide whether a banner is a
   separate term (text from the TUI, not an element) or should become a
   notice.
3. **model and permission-mode changes are built twice.** As a
   `ControlElement` (`model_changed`, from `MessageProjector`, printed by
   `format messages` as `[model: a -> b]`) and as a `NoticeElement`
   (`modelChanged`, from `TranscriptElements`, drawn by the TUI). Two
   element kinds (`control` and `notice:modelChanged`) carry one fact,
   each with its own level in the policy.
4. **resolved boundary / pending boundary / seam.** The setting is
   `showResolvedBoundary` (`src/core/settings.ts` line 23), the component
   is `PendingBoundaryComponent`, and `docs/session-views.md` line 79
   says "draws the seam". One each.
5. **coalesce / fold.** "coalesc…" 148 uses in `src/`. "fold" for the
   same thing in `presets.ts` lines 19-26 ("WebFetch folds", "the fold
   clause") and `transcript.ts` lines 31-32 ("fold into single lines").
   "Fold" is also the `AgentState` fold. Recommendation: "coalesce" only.
6. **managing process / manager.** Doc: "managing" 2, "manager" 1. Code:
   "manager" 27 (`ManagerInfo`, `walkToManager`). Recommendation:
   "managing process" in prose, `manager` in identifiers.
7. **pinned / kept by.** "pinned" 23 uses in `src/`, 18 in living docs.
   "kept by" 3 uses in `src/` (`transcript.ts` lines 512 and 627) for the
   same relation. The user's global instructions call the checking test a
   "keeper". Recommendation: "pinned by".

### A doc or comment that contradicts the code

1. **Notice.** `docs/glossary.md` line 166: "An **element** that no
   **entry's** content gives". `src/view/element/element.ts` line 64
   says the same: "A transcript line no entry's content gives".
   `src/view/element/notice-builders.ts` lines 165-170: "The notices a
   session entry records: the `system` entries of the subtypes
   `systemMessageNotices` reads from frames." An informational or
   model-refusal notice is built from an entry's content. Both the
   glossary and the type's doc comment need the corrected wording.
2. **`format transcript`.** `src/view/element/transcript-elements.ts`
   line 33: "The one stage the TUI's resolved part and `format
   transcript` share". `src/view/element/element.ts` line 105: "`format
   transcript` holds a tool until it settles". `src/commands/format.ts`
   lines 285-327 define the routes `messages`, `events`, `entries`,
   `tree` and `api-request`; there is no `transcript`. The only user of
   `TranscriptElements` is `src/tui/transcript/transcript.ts`. The name
   appears otherwise only under `docs/specs/presentation-policy/`.
3. **Audited commands.** `docs/audit.md` lines 57-64 list `prompt`,
   `interrupt`, `set-context`, `archive`, thirteen SDK mutations and
   `spawn`. `src/commands/sdk-commands.ts` also sets `audited: true` on
   `permission-response` (line 833 onward) and `reload-plugins` (line
   966). The doc misses both.
4. **Resolved part.** `docs/glossary.md` lines 171-172: "The part of the
   transcript drawn from **resolved nodes**: the **display path**."
   `src/tui/transcript/transcript.ts` lines 718-719: "A node without an
   entry keeps what its events drew at arrival." Such a node is on no
   display path, and its notice stays in the resolved part until a
   rebuild. `docs/session-views.md` lines 76-79 agrees with the code.
5. **How the TUI fills the transcript on attach.**
   `docs/user-message-tracking.md` line 93: "history replay
   (`get-entries`) resolves what the file holds".
   `src/tui/interactive-mode/interactive-mode.ts` lines 259-265 build a
   `ResolutionBuffer` from the seed and `historyEntries` and call
   `drawTranscript`; `docs/session-views.md` lines 64-66 says
   `subscribe-with-history`. The candidates list already has this as
   conflict 3; the code sides with `session-views.md`.
6. **"Entry row" and the glossary's _Avoid_ for Entry.** The glossary
   forbids "row" for an entry. `docs/session-views.md` lines 24, 38 and
   40 say "boundary rows", "Some rows are display-only" and "display-only
   row" for entries, which now also collides with **entry row**.

### Could not verify

- Which files `npm run test:sdk` rewrites ("checked-in captures", root
  `AGENTS.md` line 6). No `captures` directory exists under `tests/sdk/`;
  the six found are under `docs/derisk/`.
- Whether a streaming partial (`stream_event`) is among
  `ResolutionBuffer.pendingEvents`. The **pending part** draws it either
  way (`Transcript.appendStreamEvent`).
- Which TUI files count as pi-inspired.
- `format events` as a sink: `src/commands/show-flag.ts` says events show
  hidden and coalesced elements at one-line, so it is one, but its code
  was not read.
