# Glossary lookup: agents, daemons, lifecycle, attach

Every clause below was checked against the code named beside it, unless
the entry says "could not verify". Line numbers are from the working tree
on 2026-12-08. `docs/implementation-plan.md` calls itself historical, so
it was treated as a pointer and not as a living doc.

## Draft entries

Suggested group heading: `## Agents and their lifecycle`, with
"Mechanism: [`architecture.md`](architecture.md)". The entries from
**Client** on could form a second group, `## Clients of a daemon`, with
"Mechanism: [`protocol.md`](protocol.md), [`audit.md`](audit.md)".

**Agent**:
One long-lived, controllable `claude` conversation that clauctl manages,
named by an **agent id** and stored as an **agent directory**
(`AgentRecord`). It outlives its processes: it is **running**,
**dormant** or **archived**, and it spans a sequence of Claude session
ids.
_Avoid_: Claude agent process, claude agent (for the clauctl concept),
session (for an agent)

**Agent id**:
The name of an **agent**, which is also the name of its **agent
directory** (`AgentRecord.id`, a plain `string`). `spawn` generates a
uuid unless `--id` gives one, and `agentIdError` accepts any single path
segment of letters, digits, `.`, `_` and `-`. It is never a session id.
_Avoid_: ID, uuid (for an agent id), `CLAUCTL_ID` (that is the
environment variable that carries the id to the `claude` child)

**Target**:
The **agent** a command acts on, as the user names it: an **agent id**
or a unique prefix of one, given with `-t`/`--target` or
`CLAUCTL_TARGET` (`determineTargets`, `resolveAgentId`). An exact id
wins over a prefix, and an ambiguous prefix is an error. "Prefix" alone
is not a term: entry ids accept unique prefixes too
(`resolveEntryIdPrefix`).
_Avoid_: PREFIX, agent prefix

**Daemon**:
The process that owns one **running** **agent**: `clauctl _daemon`, one
per agent and never central (`daemon` in
`src/core/protocol-server/daemon.ts`). It holds the only SDK `Query` to
the agent's `claude` process, serves the clauctl protocol on the **agent
directory's** `socket`, and is the only writer of `agent.json`.
_Avoid_: supervisor, background process, central daemon

**Registry**:
The directory `$CLAUCTL_DIR` (`clauctlBaseDir`; by default the per-OS
user data directory), whose subdirectories are the **agent
directories**. It has no index file and no process of its own: commands
find agents by listing it (`listAgentIds`).
_Avoid_: base dir, registry dir, central registry

**Agent directory**:
`$CLAUCTL_DIR/<agent id>/` (`agentDirPath`, `AgentRecord.agentDir`): one
**agent's** `agent.json`, `socket`, `daemon.log`, audit logs and
**marker files**. An agent exists in the **registry** exactly when its
directory does.
_Avoid_: agent dir (in prose), registry entry

**Agent record**:
The contents of `agent.json`, as `AgentRecord`: the **agent id**, cwd,
tag, **persisted options**, every session id the agent has had (the last
one is current), the **daemon's** pid, and the live **attachments**.
Only the daemon writes the file (`writeAgentRecord`, atomically). Say
`agent.json` for the file and "agent record" for the data.
_Avoid_: record (alone), metadata, registry entry

**Spawn**:
Creating an **agent**: `clauctl spawn` makes the **agent directory**,
writes the **spawn options**, and launches the **daemon**
(`launchDaemon`), which writes the first `agent.json`. Launching a
daemon for an agent that already has an `agent.json` is a **revive**,
not a spawn.
_Avoid_: start, create (for spawning an agent); spawn (for launching a
daemon or a `claude` child)

**Spawn options**:
What `spawn` hands the first **daemon** through the transient file
`spawn-options.json` (`SpawnOptions`): cwd, tag, the initial **persisted
options**, and optionally a session id to resume. The daemon folds them
into the **agent record** and deletes the file.
_Avoid_: spawn options (for what `agent.json` keeps)

**Persisted options**:
The serializable subset of the SDK's `Options` that an **agent** keeps
in `agent.json` (`PersistedOptions`: the `persist` bucket of
`OPTION_BUCKETS`; `AgentRecord.persistedOptions`). `spawn` parses the
first value from the claude flags. The daemon then merges in each SDK
control mutation that has an `Options` equivalent
(`persistedOptionsAfter`), so a **revive** starts from the current
settings and not from the spawn-time ones.
_Avoid_: persisted spawn options, the spawn options' persistable subset,
respawn recipe, revival recipe

**Running**:
An **agent** whose recorded **daemon** pid is alive (`classifyAgentDir`,
`RegistryStatus` kind `running`). The check reads `agent.json` and
signals the pid; it does not touch the socket.
_Avoid_: live, up, active

**Dormant**:
An **agent** with a readable `agent.json` whose recorded **daemon** pid
is not alive, and with no `archived` **marker file** (`RegistryStatus`
kind `dormant`). See "Needs a decision" 3: the docs also use "dormant"
to include **archived**.
_Avoid_: dead, stopped, idle (for a dormant agent)

**Archived**:
An **agent** whose **daemon** is not alive and whose **agent
directory** holds the `archived` **marker file** (`archivedPath`,
`RegistryStatus` kind `archived`). `clauctl list` hides it unless
`--all` is given. `clauctl archive` stops a **running** agent politely
and sets the marker; it deletes nothing, and a **revive** clears the
marker.
_Avoid_: hidden, deleted, removed

**Revive**:
Launching a new **daemon** for a **dormant** or **archived** **agent**
(`reviveAgent`, reached through `ensureAgentRunning`). The daemon finds
the existing `agent.json`, starts `claude` with the **persisted
options**, and resumes the last session id the **agent record** lists;
with none recorded it starts a fresh session. Concurrent revives are
serialized by the `revive.lock` file.
_Avoid_: respawn, restart, resume (for an agent), implicit revival,
transparent revival

**Resume** (SDK term):
`Options.resume`: starting a `claude` process on an existing session
id's transcript. A **revive** uses it, and so does
`clauctl spawn -- --resume <session-id>`, which makes an existing
session the new agent's first one. An agent is revived; a session is
resumed.

**Reviving command**:
A subcommand that needs the **agent's** socket and therefore calls
`ensureAgentRunning` on its **target**: `prompt`, `attach`, and every
targeted subcommand in `src/commands/sdk-commands.ts`. That includes
pure reads such as `get-entries`, `get-context` and `usage`. No type
carries the split; the call to `ensureAgentRunning` does. The name is a
proposal (see "Needs a decision" 2).
_Avoid_: command that talks to the agent, protocol command, sdk command

**Non-reviving command**:
A subcommand that never **revives** its **target**: `list`, `status`,
`tail`, `wait`, `archive` and `gc`. `status` connects to a **running**
agent's socket and skips a dormant one. `tail` reads a dormant agent's
session file itself. `wait` treats a dormant or archived agent as having
met any condition. The name is a proposal (see "Needs a decision" 2).
_Avoid_: observation command, command that observes (`archive` and `gc`
do not observe)

**Reset** (SDK term):
Claude Code starting a fresh conversation in the same process on
`/clear` or `/new`, reported by the `conversation_reset` frame. It
causes a **rollover**.

**Rollover**:
A **running** **agent** moving to a new session id while its `claude`
process and `Query` stay the same. The **daemon** detects it as a
`system/init` frame whose `session_id` differs from the current one,
and appends the id to `AgentRecord.sessions` (`observeSessionId` in
`daemon.ts`). Subscribers see it as a `querySessionChanged` **event**.
The first `querySessionChanged` of a daemon announces the starting
session and is not a rollover.
_Avoid_: reset (for the agent-side fact), session change, session
switch

**Switch**:
The **daemon's** follower leaving one **tracked file** for another
(the switch worker of `TrackedSessionLog`, `switchTarget`), announced by
a `sessionFileChanged` **event** that opens a **scan window**. It
follows a **rollover**, once the query has activity on the new session.
A rescan after a follower failure is a switch to the same file. A
`set-context` restart is not a switch. Could not verify from the code
the doc's claim that the worker first waits for the old file to settle
and go quiet; only the doc and the constant `SESSION_FILE_QUIET_MS` were
read.
_Avoid_: rollover (for the follower's move), session switch, file
switch

**Client**:
A process connected to a **daemon's** socket and speaking the clauctl
protocol (`ProtocolClient` is clauctl's own implementation). The CLI
subcommands, the TUI and an **embedder** that speaks the protocol are
all clients, and none is privileged.
_Avoid_: socket client, frontend, foreign client, non-clauctl client

**Embedder**:
A program other than clauctl that presents an **agent** inside its own
interface. It either is a **client**, or runs `clauctl attach` in a pty
it owns. No type or function carries it: the word appears only in
`overview.md`, `architecture.md` and `protocol.md`.
_Avoid_: host, foreign client (a foreign client is only the first kind)

**Subscriber**:
A **client** connection that has sent `subscribe` or
`subscribe-with-history`: it received a **seed** and receives every
later **event** (`EventHub.subscribe` on the daemon,
`ProtocolClient.subscribe` on the client).
_Avoid_: listener, watcher

**Observer**:
A **subscriber** that sent no **attachment**: the **daemon** neither
records it in `agent.json` nor audits it. `tail` and `status` are
observers. This is the narrower of two meanings in use (see "Needs a
decision" 4).
_Avoid_: observer (for any subscriber, or for the TUI)

**Attach**:
Running clauctl's TUI on an **agent** in the caller's terminal
(`clauctl attach`, `runInteractive`). It is a **reviving command**, and
its TUI subscribes with `subscribe-with-history` as an **attacher**.
_Avoid_: connect, attach (for any client connecting or subscribing)

**Attacher**:
A **subscriber** that identified itself with an **attachment**. The
**daemon** lists it in `agent.json` and audits its attach and
**detach**. clauctl's TUI is the only attacher clauctl ships; any
**client** may be one.
_Avoid_: attached TUI, viewer

**Attachment**:
What an **attacher** sends in its subscribe request, `{ pid, client }`
(`SubscribeAttachment`), and the **daemon's** record of it while the
connection lives (`AttachmentInfo` in `AgentRecord.attachments`, which
adds `connectedAt`). It is unrelated to an `attachment` **entry**, which
is a Claude Code entry type in the session file: say "`attachment`
entry" for that.
_Avoid_: attachment (alone, where an entry could be meant), attachment
list

**Detach**:
The end of an **attachment**: the **attacher's** connection closes, and
the **daemon** removes the attachment from `agent.json` and audits a
`detach` event. In the TUI the `app.detach` key (default `ctrl+]`) does
it and leaves the **agent** **running** (`InteractiveOutcome` kind
`detached`). A killed attacher detaches the same way. A daemon shutdown
ends every attachment without a `detach` event.
_Avoid_: detach (for `prompt --detach`, which submits a prompt and
returns without streaming the reply), disconnect, quit

**Marker file**:
A file in the **agent directory** whose presence states a fact about the
**agent**. It is a file, not a field of `agent.json`, so that the CLI
can set it without racing the **daemon**. `archived` is the only marker
in use (`archivedPath`). `revive.lock` is a lock and not a marker.
`tombstone` is read (`classifyAgentDir`) but no product code writes it.
_Avoid_: flag file, marker (for `revive.lock`)

## Lookup notes

"First place tried" was written down before any search. A step is one
more file opened or one search run.

<!-- dprint-ignore -->
| term                            | first place tried                                            | found there?                                                            | extra steps | where it is                                                                                                                                                                                           | code and docs agree?                                                                                                |
| ------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| agent                           | `docs/architecture.md`, "Lifecycle model"                    | yes, twice, in different words                                          | 1           | `architecture.md` 148 ("the long-lived controllable slot") and 168-169 ("the agent directory plus its recorded lineage and metadata"); `AgentRecord` in `src/core/registry.ts` 29                     | yes; "lineage" is undefined (it is `AgentRecord.sessions`)                                                          |
| agent id                        | `src/core/ids.ts`                                            | no: that file has `SessionId`, `NodeId`, `EntryId` and no agent id type | 2           | `AgentRecord.id: string` and `agentIdError` in `registry.ts` 30, 78; `spawn.ts` 46                                                                                                                    | partly: the flag placeholder says `uuid` (`spawn.ts` 34), the validator accepts any safe segment                    |
| target, id prefix               | `src/commands/` (a target resolver)                          | no                                                                      | 2           | `src/core/generated/targets.ts` (`determineTargets`, `resolveTargets`; generated from pictl); `resolveAgentId` in `registry.ts` 312; README 80-89                                                     | yes                                                                                                                 |
| daemon                          | `architecture.md`, "Big picture"                             | yes                                                                     | 1           | `architecture.md` 16-23; header of `src/core/protocol-server/daemon.ts`                                                                                                                               | yes; the code header says "supervisor"                                                                              |
| registry (`CLAUCTL_DIR`)        | `architecture.md`, "`CLAUCTL_DIR` as the registry"           | yes                                                                     | 1           | `architecture.md` 111-131; header and `clauctlBaseDir` in `registry.ts` 1-6, 59                                                                                                                       | yes; the function is named "base dir", not "registry"                                                               |
| agent directory                 | `src/core/registry.ts`                                       | yes                                                                     | 0           | `agentDirPath` (67), `AgentRecord.agentDir` (56); `architecture.md` 33                                                                                                                                | yes; three spellings (see "Needs a decision" 8)                                                                     |
| `agent.json`                    | `registry.ts`, a type named something like `AgentMetadata`   | yes, as `AgentRecord`                                                   | 0           | `registry.ts` 29-57, 276; `architecture.md` 133-144                                                                                                                                                   | yes                                                                                                                 |
| spawn                           | `src/commands/spawn.ts`                                      | yes                                                                     | 2           | `spawn.ts`; `launch-daemon.ts`; startup classification in `daemon.ts` 115-166                                                                                                                         | yes; the docs also say "a new daemon is spawned" for a revive (`architecture.md` 181)                               |
| spawn options, persisted subset | a single type such as `PersistedSpawnOptions` in `src/core/` | no: it is two types in two files                                        | 3           | `SpawnOptions` in `registry.ts` 113; `PersistedOptions` and `OPTION_BUCKETS` in `options.ts` 28-138; `persistedOptionsAfter` in `sdk-passthrough.ts` 148                                              | no (see "Needs a decision" 5)                                                                                       |
| running                         | `architecture.md`, "Lifecycle model"                         | yes                                                                     | 1           | `architecture.md` 173 and 130; `classifyAgentDir` in `registry.ts` 367-388                                                                                                                            | no (see "Needs a decision" 6)                                                                                       |
| dormant                         | same                                                         | yes                                                                     | 1           | `architecture.md` 174; `RegistryStatus` in `registry.ts` 360-365                                                                                                                                      | no (see "Needs a decision" 3)                                                                                       |
| archived                        | same                                                         | yes                                                                     | 2           | `architecture.md` 175-177; `archivedPath` in `registry.ts` 199-206; `archive` and `setArchived` in `lifecycle.ts`                                                                                     | yes                                                                                                                 |
| revive                          | `src/core/revive.ts`                                         | no: no such file                                                        | 2           | `reviveAgent`, `ensureAgentRunning` in `src/commands/lifecycle.ts` 78, 149; `daemon.ts` 115-133; `architecture.md` 179-184                                                                            | yes, except that with no recorded session the daemon starts a fresh one (`daemon.ts` 133, 277), which the doc omits |
| "respawn"                       | (same lookup)                                                | n/a                                                                     | 1 search    | `OptionBucket` value `respawn` in `options.ts` 26, 124; `sdk-passthrough.ts` 4, 141; `architecture.md` 191; `overview.md` 70; `claude-agent-sdk.md` 67                                                | two senses (see "Needs a decision" 1)                                                                               |
| reviving vs observing commands  | `architecture.md`, "Lifecycle model"                         | yes, as two lists                                                       | 5           | `architecture.md` 179-188; README 126-127; callers of `ensureAgentRunning` (`attach.ts` 17, `prompt.ts` 380, `sdk-commands.ts` 82); headers of `tail.ts`, `wait.ts`, `inspect.ts`                     | no (see "Needs a decision" 2)                                                                                       |
| rollover                        | `architecture.md`, "Agent id ≠ session id"                   | used there, not defined                                                 | 4           | `architecture.md` 151; `claude-agent-sdk.md` 63-88; `observeSessionId` in `daemon.ts` 300-318; `querySessionChanged` in `protocol/agent-event.ts` 108-113                                             | yes                                                                                                                 |
| switch                          | (same lookup)                                                | n/a                                                                     | 2           | `stream-merging.md` 264-272 and 198-199; `tracked-session-log.ts` 1-8, 112-120; `AgentState.fileSessionId` comment, `protocol/agent-state.ts` 77                                                      | yes                                                                                                                 |
| reset                           | (same lookup)                                                | n/a                                                                     | 1           | `claude-agent-sdk.md` 65-88; `conversation_reset` handling in `fold-sdk-message.ts` 28                                                                                                                | yes; SDK term                                                                                                       |
| client                          | `docs/protocol.md`                                           | yes, by example only                                                    | 1           | `protocol.md` 18-19 and 60-61; `overview.md` 77-78; `ProtocolClient` in `protocol-client.ts` 45                                                                                                       | yes; "client" has other senses (see "Needs a decision" 9)                                                           |
| embedder                        | `docs/overview.md`                                           | used there, never defined                                               | 1 search    | `overview.md` 78, 87; `architecture.md` 95; `protocol.md` 61                                                                                                                                          | docs only; zero uses in `src/`                                                                                      |
| subscriber                      | `docs/protocol.md`                                           | yes                                                                     | 1           | `protocol.md` 26-28; `EventHub.subscribe` in `event-hub.ts` 145; `ProtocolClient.subscribe` in `protocol-client.ts` 208-231                                                                           | yes                                                                                                                 |
| observer                        | `architecture.md`, "Terminal attach"                         | yes                                                                     | 1 search    | `architecture.md` 103-104; `audit.md` 85-86; `SubscribeAttachment` comment in `protocol/messages.ts` 26-30                                                                                            | no: a second, broader meaning is more common (see "Needs a decision" 4)                                             |
| attach, attacher, attachment    | `architecture.md`, "Terminal attach"                         | yes                                                                     | 3           | `architecture.md` 87-104; `audit.md` 77-90; `SubscribeAttachment` (`messages.ts` 31); `AttachmentInfo` (`registry.ts` 15-21); `run-interactive.ts` 65-68; `registerAttachment` in `daemon.ts` 420-451 | mostly: `AttachmentInfo`'s comment says "A live attached TUI", but any client may attach (`audit.md` 83-84)         |
| detach                          | the TUI's keybinding table                                   | yes                                                                     | 3           | `app.detach` in `src/tui/keybindings.ts` 70-73; `InteractiveOutcome` in `interactive-mode.ts` 93; `request-handlers.ts` 239-243; `daemon.ts` 434-451, 487-493; `prompt.ts` 92 for the other sense     | yes                                                                                                                 |
| marker files                    | `architecture.md`, "`CLAUCTL_DIR` as the registry"           | named in a parenthesis only                                             | 3           | `architecture.md` 126, 131; `archivedPath`, `reviveLockPath`, `tombstonePath` in `registry.ts` 195-211; `setArchived` in `lifecycle.ts` 61; a search for `tombstone`                                  | no (see "Needs a decision" 7)                                                                                       |

## Hard to find

- **Agent id.** `AGENTS.md` says an id is typed by its role in
  `src/core/ids.ts`, so I looked there. An agent id has no type: it is a
  plain `string`, and its rules live in `registry.ts`.
- **Target.** The resolver is in `src/core/generated/targets.ts`, a file
  generated from pictl, with the prefix logic in `registry.ts`. Nothing
  in `src/commands/` or the docs points to either.
- **Spawn options and persisted options.** One phrase in the docs
  ("spawn options", "the persisted subset") covers two types in two
  files, and the mutation that keeps the persisted value current is in a
  third. The partition itself cites a spec
  (`docs/specs/phase-1-lifecycle-core.md`) as its explanation.
- **Revive.** There is no module named for it; it lives in
  `src/commands/lifecycle.ts` beside `archive` and `gc`, and the daemon's
  half is an untitled comment block in `daemon.ts` ("Startup
  classification").
- **Reviving versus observing commands.** The docs give two lists. The
  code has no list: finding the truth meant searching for callers of
  `ensureAgentRunning` and reading four command headers.
- **Rollover, switch, reset.** Three words in three docs with no
  sentence relating them. `architecture.md` uses "rollover",
  `claude-agent-sdk.md` uses "reset" and "rollover", `stream-merging.md`
  and the glossary use "switch". The relation (a reset causes a
  rollover, and a switch follows it) had to be assembled from
  `daemon.ts`, `agent-event.ts` and `tracked-session-log.ts`.
- **Embedder.** It is never defined, only used, and nothing in `src/`
  mentions it.
- **Observer.** The narrow meaning is where I expected it. A search
  then showed about twenty uses of a broader meaning.
- **Attachment.** The definition is spread over `architecture.md`,
  `audit.md`, `messages.ts` and `registry.ts`, and the request field and
  the stored record are different types.
- **Detach.** The user-facing half is in the TUI and the recorded half is
  in the daemon, under two files. `prompt --detach` shares the word and
  nothing else.
- **Marker files.** `architecture.md` names them in a parenthesis. What
  each one means is only in `registry.ts`, and that the `tombstone` file
  has no writer took a repo-wide search.

## Needs a decision

1. **"Revive", "respawn", "resume", "restart": one concept or several?**
   Counts of lines, excluding tests: "reviv…" 52 in `src/`, 11 in the
   living docs; "respawn" 18 in `src/`, 4 in the living docs
   (`architecture.md` 191, `overview.md` 70, `claude-agent-sdk.md` 67,
   plus the historical plan). The code uses "respawn" for a new `claude`
   process with the persisted options: `options.ts` 73 says "re-supplied
   by clauctl every (re)spawn", and `buildOptions` in `daemon.ts` 272
   also runs when `set-context` restarts the `Query`. The docs use it
   for a revive: `architecture.md` 190-191, "not part of the respawn
   recipe". `overview.md` 24 lists "resume" as a lifecycle verb, and
   `audit.md` 40 says "across that agent's restarts". Proposal: "revive"
   for the agent, "resume" for a session (SDK term), "restart" for the
   `Query` (`set-context`), and "respawn" only as the name of the option
   bucket.

2. **The command split has no settled names, and the docs' lists do not
   match the code.** `architecture.md` 179-180: "Commands that _talk to_
   the agent — `prompt`, `attach`, and all SDK passthrough subcommands —
   transparently revive a dormant (or archived) agent". Line 186:
   "Commands that _observe_ — `list`, `status`, `tail`, `wait` — never
   revive." README 126-127 says "observation commands". The code:
   `sdk-commands.ts` 75-82 routes every targeted subcommand through
   `ensureAgentRunning`, including `get-entries` (644-648) and
   `get-context` (596-600). `protocol.md` 40-42 files those under
   "conversation operations", not "SDK passthrough", so the first list
   omits them. They are also pure reads, so "talk to" versus "observe"
   does not describe which commands revive. `archive` and `gc` are in
   neither list and do not revive. `lifecycle.ts` 146-147 states the
   real rule: "commands that need the agent's socket". The names in use
   are "commands that talk to", "protocol commands" (`lifecycle.ts` 3),
   "an sdk command" (`lifecycle.ts` 316) and "observation commands";
   none appears more than twice. I drafted "reviving command" and
   "non-reviving command".

3. **Does "dormant" include "archived"?** Including:
   `architecture.md` 175, "**archived**: dormant and hidden"; `registry.ts`
   200, "a dormant agent the user is done with"; `lifecycle.ts` 96
   prints "reviving dormant agent" for an archived one. Excluding:
   `RegistryStatus` has separate kinds `archived` and `dormant`
   (`registry.ts` 363-364), and `list` prints them as different
   statuses; `wait.ts` 8, "A dormant or archived agent";
   `architecture.md` 180, "a dormant (or archived) agent". My draft
   follows the type (excluding). The other choice needs a word for
   "dormant and not archived".

4. **"Observer" has two meanings.** Narrow, a subscriber without an
   attachment: `architecture.md` 103-104, "Observers like `tail`
   subscribe without an attachment and stay invisible"; `audit.md`
   85-86; `protocol.md` 252; `messages.ts` 28. That is 4 uses. Broad,
   anything that follows the event stream: about 18 uses, for example
   `next-agent-state.ts` 6, `agent-event.ts` 34-37, `event-hub.ts` 75,
   `protocol.md` 39 and 182. `user-message-tracking.md` 92 contradicts
   the narrow meaning outright: "An attaching observer (the TUI)".
   Either keep "observer" narrow and change the broad uses to
   "subscriber", or drop "observer" as a term and say "a subscriber
   without an attachment".

5. **"Spawn options" names two things, and one of them is not fixed at
   spawn.** `architecture.md` 33-34: `spawn` "persists the spawn options
   in it". Lines 139-140: `agent.json` records "the spawn options'
   persistable subset". `protocol.md` 280-282: "mutations also update
   the persisted spawn options". The code has `SpawnOptions`
   (`registry.ts` 113), the transient handoff, and `PersistedOptions`
   (`options.ts` 138), which `set-model` and the other mutations rewrite.
   `architecture.md` 118-127 also lists `spawn-options.json` in the
   directory tree with no note, but `registry.ts` 100-107 calls it a
   "Transient spawn handoff" that the daemon "then removes"
   (`daemon.ts` 291-294). Phrase counts in `src/` and the living docs:
   "persisted options" 6, "persist-bucket" 3, "spawn options" 2,
   "persisted spawn options" 2, "persistable subset" 1, "respawn recipe"
   1, "revival recipe" 1. I drafted two entries.

6. **"Running" is defined two ways in one doc.** `architecture.md` 173:
   "**running**: daemon and `claude` are up; `socket` accepts
   connections." `architecture.md` 130-131: "an agent is "running" if
   its recorded daemon pid is alive". The code does the second
   (`registry.ts` 382-387), and its comment says so: "A live daemon is
   reported as `running`; distinguishing live agent state needs the
   socket probe" (355-357). A daemon that has written `agent.json` and
   not yet bound its socket is "running" by the code and not by line
   173. I could not verify whether the `claude` child is up before the
   first prompt.

7. **"Marker files" in the doc do not match the code.**
   `architecture.md` 126: "archived / revive.lock (marker files)". Line
   131: "marker files distinguishing the dormant flavors". Only
   `archived` distinguishes a flavor. `registry.ts` 208 describes
   `revive.lock` as "Serializes dormant-agent revival; holds the
   reviving process's pid": a lock. The code also has a `tombstone` file
   (`registry.ts` 4-5, "optionally a tombstone file marking the dir for
   gc") that the doc omits, and the statuses `tombstoned` and `corrupt`
   that `list` prints. No product code writes `tombstone`: the search
   found only its reader. Decide whether `tombstone` is dead code or an
   unfinished feature, and whether "tombstoned" and "corrupt" need
   glossary entries.

8. **Three spellings of one directory.** "agent directory": 4 lines in
   the living docs, 1 in `src/`. "agent dir": 1 in the docs (README
   130), 4 in `src/` comments. "registry entry": 1 (`architecture.md`
   33). The identifier `agentDir` appears on 90 lines. I drafted "agent
   directory" for prose.

9. **"Client" has three meanings.** A protocol client of the daemon
   (the glossary sense; also written "socket client", 5 lines in `src/`,
   and "protocol client", 4 in the docs). The self-reported name string
   in an attachment (`SubscribeAttachment.client`, for example
   `"clauctl attach"`). The SDK host, meaning the daemon itself:
   `options.ts` 85-88, "Client-capability declarations", and
   `claude-agent-sdk.md` 84-85, "the uuid the client stamped". The last
   one contradicts the first, since the daemon is the server of the
   clauctl protocol.

10. **"Agent" also means Claude Code's own agents.** `AgentState`
    comments say "The main agent's own asks" (`protocol/agent-state.ts`
    83) in contrast to a subagent, and the SDK has `Options.agent`,
    `agents` and `supported-agents`. The glossary entry may need one
    sentence separating a clauctl agent from the main agent and its
    subagents.

11. **The agent id is not typed and is not always a uuid.** `AGENTS.md`
    ("Naming") says "An id is typed by its role (`src/core/ids.ts`)" and
    lists three types; the agent id is a plain `string`. `spawn.ts` 34
    and `daemon.ts` 62 give the flag the placeholder `uuid`, while
    `agentIdError` (`registry.ts` 78-90) accepts any letters, digits,
    `.`, `_` and `-`. Either add an `AgentId` type or state the
    exception in `AGENTS.md`.

12. **Rollover, switch, reset are three concepts, and the docs use them
    as one.** A reset is what Claude Code does. A rollover is the
    agent's session id changing (`querySessionChanged`, the `sessions`
    list). A switch is the follower changing files
    (`sessionFileChanged`). They happen at different moments: the
    glossary's own entry "The session the transcript shows" depends on
    the gap. Uses in the session sense: "rollover" 3 in `src/`, 4 in the
    living docs; "switch" 24 lines in `src/`, 7 in the docs; "reset" 6
    lines in `claude-agent-sdk.md` and about 3 in `src/` beside the
    frame name. Misuses to fix if the three entries are accepted:
    `tail.ts` 274 ("first-wins across a session rollover" is about
    files, so a switch) and `interactive-mode.ts` 155 ("a rescan, a
    rollover" opens a scan window, so a switch). `protocol.md` 187 and
    131-132 describe the switch correctly but never name the rollover.
