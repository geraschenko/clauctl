# Glossary pass: findings ledger and queue

Every finding of the first glossary pass, one line each, with its status.
This is the queue we work through: pick items, do the easy ones and mark
them done, and make a task for one that needs a rewind or a compaction.
The pass is finished when no line is open.

**Source** points at the detail. `A` `agents.md`, `P` `prompts.md`,
`R` `protocol.md`, `T` `trees.md`, `V` `views-tui-audit.md`: `D3` is item
3 of that file's "Needs a decision", `H` its "Hard to find" list. `C3.16`
is item 16 of section 3 of `candidates.txt`; `C4` and `C5` are its
sections 4 and 5. "Anton" marks a ruling from his review of the pass.

**Status**: `done` (in the working tree at the close of task a9ad),
`open`, or `open (ruled)` when Anton has decided and the work remains.

Only the lines marked "verified" were checked against the code by the
agent that merged the reports. Every other claim is a sub-agent's: check
it before acting on it.

## 1. A doc contradicts the code

The code decides, so these need no decision, only a check and a diff.

<!-- dprint-ignore -->
| Finding                                                                                                                                      | Source        | Status                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ---------------------------------------------------------- |
| `stream-merging.md` table: "clauctl does not stamp" a prompt's uuid; the daemon does                                                         | R D1, C3.1    | done (verified: `EventHub.deliverUserMessage`)             |
| `stream-merging.md` anomaly list: `order-violation`, no `merge-error`; kinds not in code font                                                | R D2          | done (verified: `TrackerAnomaly`)                          |
| `user-message-tracking.md`: the TUI gets history by `get-entries`; it uses `subscribe-with-history`                                          | V, C3.3       | done                                                       |
| `user-message-tracking.md` header names `agent-state/agent-state.ts`, which does not exist                                                   | P H           | done                                                       |
| `architecture.md`: protocol "version 1"; the code is at 6                                                                                    | R D7          | done (the doc now names `PROTOCOL_VERSION`, no number)     |
| `architecture.md`: a queued prompt is "not yet handed to the SDK"; it is handed over at acceptance                                           | P D1, C3.2    | done (verified: `deliver` runs before `acceptUserMessage`) |
| `audit.md` omits the audited `permission-response` and `reload-plugins`                                                                      | V contra 3    | done (verified: `audited: true` on both)                   |
| `implementation-plan.md` is historical and sat among the living docs                                                                         | Anton         | done (moved to `docs/specs/`)                              |
| `architecture.md` 69 lists "the transcript leaf" and "current session id" as `AgentState` fields                                             | R D13         | open                                                       |
| `protocol.md` omits `permission-response`, `permissionRequested`, `permissionResolved`                                                       | R D8, P H     | open                                                       |
| No living doc describes permission handling; `input-needed` is defined only in a closed spec                                                 | P H           | open                                                       |
| `protocol.md` 84-85: a dequeue is "when it enters the assistant's context"; true only of a steer                                             | P D2          | open                                                       |
| `protocol.md` 163: "only the first copy is forwarded"; the code drops a repeat under a narrower condition                                    | R D14         | open                                                       |
| `protocol.md` and `stream-merging.md`: an anomaly is a node of the stream it happened on; the hub reports every fold-detected one on `query` | R D5          | open (doc or code: needs a decision)                       |
| `stream-merging.md` 140: "the agent is settled when the query file is the tracked file and is settled"; `settled()` does not compare the two | R D3          | open (doc or code: needs a decision)                       |
| `stream-merging.md` "Leaf": "the context leaf a client cuts history at"; Anton asks whether a client still cuts history                      | C4, Anton     | open                                                       |
| `architecture.md` 179-188: "talk to" commands revive, "observe" commands do not; every socket command revives, pure reads included           | A D2          | open (see section 4)                                       |
| `architecture.md`: "running" defined two ways (socket accepts; pid alive). The code checks the pid                                           | A D6          | open                                                       |
| `architecture.md` lists `spawn-options.json` as a standing file; the daemon deletes it                                                       | A D5          | open                                                       |
| `architecture.md` "marker files" calls `revive.lock` a marker and omits `tombstone`                                                          | A D7          | open                                                       |
| `session-views.md` 36 says a boundary is always a root of the context tree; line 24 and the code say boundaries are not in it                | T D6          | open                                                       |
| `session-views.md` 38: display-only rows "lie on no context path"; they are on it and excluded                                               | T D6          | open                                                       |
| README: messages are "the conversation units the model sees"; the projection drops `isMeta` entries the assistant sees                       | T D9          | open                                                       |
| `transcript-elements.ts` 33 and `element.ts` 105 cite `format transcript`, which does not exist yet                                          | V contra 2    | open (step 6b adds it)                                     |
| `src/core/generated/audit.ts` 9 points to a spec that is pictl's                                                                             | V H           | open (generated file)                                      |
| Root `AGENTS.md`: `npm run test:sdk` "rewrites checked-in captures"; no captures under `tests/sdk/`                                          | V unverified  | open                                                       |
| `transcript.ts` 957 "banners survive rebuilds" is false of `rebuildTranscript`                                                               | V D4          | open                                                       |
| `selectors.ts` 80, `agent-event.ts` 27, and the tree, tracker and merge file headers cite closed specs as the definition                     | P H, R H, T H | open                                                       |

## 2. The glossary

<!-- dprint-ignore -->
| Finding                                                                                                                                                                                                                                                                                          | Source             | Status                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------- |
| Display tree entry was wrong                                                                                                                                                                                                                                                                     | T D3, C3.25, Anton | done (Anton's definition, plus what the builder adds and hides)     |
| Context tree entry said "entry" where the code has occurrences                                                                                                                                                                                                                                   | T D4               | done                                                                |
| Notice entry and `NoticeElement`'s doc comment said no entry gives a notice                                                                                                                                                                                                                      | V contra 1         | done (verified: `entryNotices`)                                     |
| Resolved part entry left out a resolved node that has no entry                                                                                                                                                                                                                                   | V contra 4         | done                                                                |
| "unresolved" under _Avoid_ for Pending                                                                                                                                                                                                                                                           | C4, Anton          | done (removed: it is the plain opposite of "resolved")              |
| "caught up" under _Avoid_ for Settled                                                                                                                                                                                                                                                            | C4, Anton          | done (removed: it describes settled correctly)                      |
| "banner" under _Avoid_ for Notice while `Banner` is a live type                                                                                                                                                                                                                                  | V D2               | done (removed until banners become notices; section 4)              |
| May an _Avoid_ word be used for a different concept?                                                                                                                                                                                                                                             | C4, Anton          | done (yes; the glossary's introduction now says so)                 |
| About 175 draft entries in the five area files                                                                                                                                                                                                                                                   | A, P, R, T, V      | open: merge one area at a time, each entry checked against the code |
| Claude Code and SDK terms a reader needs (compact boundary, sidechain, turn, resume, reset)                                                                                                                                                                                                      | C2                 | open: a short group of their own, or leave out                      |
| Terms with no definition in any living place: anchor, leaf-eligible, occurrence, cut, loader stages, display rules, compaction summary, accepted, filed, querying prompt, run key, bucket, activity values, owed, skip, level values, element kind, the look, parity, embedder, recorded lineage | all H, C5          | open: comes with the area merges                                    |

## 3. One word with several meanings, or several words for one thing

Each line is one decision. "Ruled" lines need only the edit.

<!-- dprint-ignore -->
| Word                                                          | Finding                                                                                                               | Source                | Status                                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| side                                                          | Used for a stream in the docs                                                                                         | C4, Anton             | done in `protocol.md` and `stream-merging.md`; `src` not swept                                                           |
| frame                                                         | "SDK message", "query message", "query item" in the docs                                                              | C4, Anton             | done in the two docs; `src` waits for the `SDKFrame` change                                                              |
| uuid, item (for a node)                                       | Docs said "uuids" and "items" for nodes                                                                               | C4, Anton             | done in the three docs                                                                                                   |
| step                                                          | "the dequeue step"                                                                                                    | C4, Anton             | done ("dequeue event")                                                                                                   |
| message (for an event)                                        | Anton: say "frame or entry"                                                                                           | C4, Anton             | done in `protocol.md` 234 ("a node"); `stream-merging.md` 196 open                                                       |
| turn                                                          | A cycle ending in `result`; a delivery value; a prompt as sent (`TurnQueue`, `TurnPriority`)                          | P D7, C3.17           | open (ruled: a prompt is never a turn; README done by Anton; `prompt.ts` 412 and the type names open)                    |
| stopped                                                       | "stopped on a permission ask" beside "stops the processes"                                                            | C3.18, Anton          | open (ruled: "blocked on a permission ask")                                                                              |
| seenOn                                                        | The merge says `seenOn`; the term is "observed"                                                                       | C4, Anton             | open (ruled: rename to `observedOn`)                                                                                     |
| session tree                                                  | The full tree, the drawn tree, the TUI holder `SessionTree`                                                           | T D1, C3.15           | open (Anton: the drawn tree is the display tree)                                                                         |
| leaf                                                          | Eight names for the tree leaf, the pending leaf and the two combined                                                  | R D4, C3.16           | open (Anton: nearly one thing; "tree" means resolved nodes only)                                                         |
| settled                                                       | Said of a session, a file and the agent; "settled prefix" in the loader oracle is a fourth use                        | R D3, C3.21           | open (Anton: the first three are one use)                                                                                |
| query file, query session                                     | 20 uses; the glossary avoids "query session" and omits "query file"                                                   | R D11, C4             | open (Anton: both concepts must exist; the glossary entry needs rewriting from his note, kept in the commit `4224462`)   |
| row                                                           | "row" for an occurrence in tree code and `session-views.md`; _Avoid_ for an entry; "entry row" in views               | T D10, V contra 6, C4 | open (Anton: maybe "entry", unsure)                                                                                      |
| node                                                          | A merge node; `TreeNodeRef` for an occurrence                                                                         | T D8, C3.9            | open                                                                                                                     |
| occurrence                                                    | A place in a tree; a copy of a line in the file                                                                       | T D7                  | open                                                                                                                     |
| API message                                                   | A request message; an assistant response by `message.id`                                                              | T D7                  | open                                                                                                                     |
| context predecessor                                           | The tree parent; the nearest non-excluded ancestor                                                                    | T D5                  | open                                                                                                                     |
| hidden, excluded                                              | Three senses of hidden, two of excluded                                                                               | T D8, C3.8            | open                                                                                                                     |
| resolved boundary, pending boundary, seam                     | One rule in the transcript, three names; "boundary" also means compact boundary                                       | T D8, V D4, C3.22     | open (Anton asks for a name)                                                                                             |
| pending area                                                  | Where queued prompts are drawn, below the whole transcript; reads like "pending part"                                 | V D1, C4, Anton       | open ("queue area" drafted)                                                                                              |
| transcript, session file                                      | "Transcript" for the session file; six names for the file                                                             | T D2, C3.6, P D9      | open                                                                                                                     |
| dequeue, consume, deliver                                     | "Deliver" names the handover at acceptance and the dequeue                                                            | P D1, D3              | open                                                                                                                     |
| append                                                        | A `shouldQuery: false` prompt; the daemon writing an entry (`sessionAppended`); three accounts of what an append does | P D5, D6, C3.13       | open                                                                                                                     |
| prompt, user message                                          | Prose says prompt; identifiers say `userMessage`                                                                      | P D8                  | open                                                                                                                     |
| ask, request, permission prompt; resolution, answer, decision | Several words each for the ask and for its outcome                                                                    | P D10, D11            | open                                                                                                                     |
| demotion, steer                                               | One event seen from the queue and from the conversation                                                               | P D13                 | open                                                                                                                     |
| trigger frame                                                 | One use; the code says "trigger"                                                                                      | P D12                 | open                                                                                                                     |
| quiescent                                                     | `isQuiescent` (idle, no live task) and the hub's "idle with empty `queuedMessages`"                                   | P D4                  | open                                                                                                                     |
| pending                                                       | The merge sense, an activity value, a pending ask                                                                     | C3.7                  | open                                                                                                                     |
| event channel, event stream                                   | Two words; "event stream" collides with a merge stream                                                                | R D6                  | open                                                                                                                     |
| writer gate, request gate                                     | The doc's word is not in the code                                                                                     | R D10                 | open                                                                                                                     |
| file follower, log follower                                   | Three names; the code also says "session log"                                                                         | R D9                  | open                                                                                                                     |
| class, classification                                         | Two and three senses                                                                                                  | R D12                 | open                                                                                                                     |
| revive, respawn, resume, restart                              | Used across each other                                                                                                | A D1, C3.24           | open                                                                                                                     |
| reset, rollover, switch                                       | Three linked concepts used as one; two comments say rollover for a switch                                             | A D12                 | open                                                                                                                     |
| observer                                                      | A subscriber without an attachment; anything following the event stream                                               | A D4, C3.5            | open                                                                                                                     |
| spawn options, persisted options                              | Seven phrases for two types                                                                                           | A D5, Anton           | open (Anton: `SpawnOptions` is the `spawn` subcommand's, `PersistedOptions` the claude process's)                        |
| dormant, archived                                             | Does dormant include archived?                                                                                        | A D3, Anton           | open (ruled: archived is dormant and left out of `clauctl list`; a dormant agent stays listed so work survives a reboot) |
| detach                                                        | `prompt --detach` and leaving the TUI                                                                                 | C3.19, Anton          | done (ruled: one concept, stop following and leave the agent running; entry comes with the area merge)                   |
| client                                                        | A protocol client; an attachment's name string; the SDK host                                                          | A D9                  | open                                                                                                                     |
| agent                                                         | A clauctl agent; Claude Code's main agent and subagents                                                               | A D10                 | open                                                                                                                     |
| agent directory, agent dir                                    | Three spellings                                                                                                       | A D8                  | open                                                                                                                     |
| attachment                                                    | A subscribe field; a session entry type                                                                               | C3.4                  | open                                                                                                                     |
| view, sink, run, rebuild, kind, level, event, control, port   | Two or more senses each in views and the TUI                                                                          | V D1-D10              | open                                                                                                                     |
| coalesce, fold                                                | "Fold" also used for coalescing                                                                                       | V D5                  | open                                                                                                                     |
| pinned by, kept by                                            | Two phrases for a test that keeps an assumption                                                                       | V D7                  | open                                                                                                                     |
| managing process, manager                                     | Doc and code differ                                                                                                   | V D6                  | open                                                                                                                     |
| compact boundary, compaction boundary                         | Two spellings                                                                                                         | T D11                 | open                                                                                                                     |
| cursor, seed                                                  | A second, looser use of each in the docs                                                                              | C3.10, C3.20          | open                                                                                                                     |
| snapshot                                                      | Was under _Avoid_ for seed                                                                                            | Anton                 | done (both words stay; the seed is one snapshot)                                                                         |

## 4. Code

<!-- dprint-ignore -->
| Finding                                                                                                                           | Source       | Status                                            |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------- |
| `Banner` (`src/tui/transcript/banner.ts`) is a second concept beside `NoticeElement`                                              | V D2, Anton  | open (ruled: remove banners in favour of notices) |
| The agent id is a plain `string`, and `agentIdError` accepts non-uuids                                                            | A D11, Anton | open (ruled: add a branded `AgentId`)             |
| `tombstone` is read (`classifyAgentDir`, `gc`) and never written; it came with pictl's layout (verified)                          | A D7         | open (delete, unless pictl's use is wanted)       |
| `get-entries`, `get-context` and `usage` revive a dormant agent; `tail --type entries` reads the same without reviving (verified) | A D2         | open                                              |
| Model and permission-mode changes are built twice, as a `ControlElement` and as a notice                                          | V D3         | open (step 6b deletes `ControlElement`)           |
| `isQuerying` exists twice with one body (`selectors.ts`, `queue-model.ts`)                                                        | P H          | open                                              |
| A `/compact` prompt bypasses the queue model, so the prompt-visibility invariant does not cover it                                | P D14        | open                                              |
| `MessageDelivery`, `TurnPriority` and `AgentActivity` have no doc comment                                                         | P H, R H     | open                                              |

## 5. Layout: a definition was not where the reader looked first

Recorded as asked, whether or not there is a fix.

<!-- dprint-ignore -->
| What                                                                                                                               | Source   |
| ---------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Revive has no module of its own: it is in `commands/lifecycle.ts` beside `archive` and `gc`, and in a comment block of `daemon.ts` | A H      |
| Which commands revive is no list anywhere: it is the callers of `ensureAgentRunning`                                               | A H      |
| The target resolver is in a generated file (`core/generated/targets.ts`), its prefix logic in `registry.ts`                        | A H      |
| "Accepted" is defined by the body of a function named `deliverUserMessage`                                                         | P H      |
| What a dequeue is takes four files (`agent-event.ts`, `queue-model.ts`, `event-hub.ts`, `with-queue-drained.ts`)                   | P H      |
| The `--until` conditions are defined in the header of `core/until.ts`, linked from no doc                                          | P H      |
| The anomaly kinds as a set take four files                                                                                         | R H      |
| "Anchor" is merge vocabulary defined in tree code (`relink.ts`, `build-tree.ts`)                                                   | R H, T H |
| "Leaf-eligible" is defined on a private function of `query-message.ts`                                                             | R H      |
| What `/tree` draws took four files to find                                                                                         | T H      |
| The loader's stages, the display rules and the full tree's edge cases are specified only in closed specs and derisk findings       | T H      |
| What a message is spans `session/messages.ts` and `entryToSessionMessage` in `file.ts`                                             | T H      |
| The level values are in `expansion-level.ts` under `ExpansionLevel`, a name no living doc uses                                     | V H      |
| An element kind is not `element.kind`: the mapping is a private function in `element-level.ts`                                     | V H      |
| "Sink" has no type; a search finds the event hub's sinks first                                                                     | V H      |
| The presentation policy, the presets, `--show`, the look and parity are explained only in specs                                    | V H      |
| A TUI file does not say which of the four categories of `src/tui/AGENTS.md` it belongs to                                          | V H      |
| Derisk results are `FINDINGS.md` in eleven directories and `README.md` in four                                                     | V H      |
| `architecture.md` names the stream merge, `SessionTree` and `ResolutionBuffer` before any doc introduces them                      | C5       |

## 6. The pass itself

Anton plans to rerun the pass every month or two and asked what to change
in `lookup-brief.md`. From merging these reports:

- **Sort findings by kind in the report.** The four kinds above need
  different attention, and the reports mixed them.
- **Cap the decision list** at the five items most likely to mislead a
  reader. This round produced 63.
- **Mark each claim as read in the code or inferred.** The merge had to
  treat every claim as unverified.
- **Ask for a status against the last ledger**, so a rerun reports what is
  new, what is fixed and what is still open, not the whole list again.
- The stream names in `docs/follow-ups/stream-naming.md`: Anton prefers
  "sdk" and "file" to "frame" and "entry", because they say where the
  frames and entries come from. Agreed; nothing to change.
