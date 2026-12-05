# Glossary lookup: prompt queue, delivery, turns, permissions

Lookup for task a9ad, step 2. Line numbers are from the working tree of
2026-12-08. Counts come from `grep -oiE`; "docs" means `README.md`,
`AGENTS.md`, `docs/*.md` and the `AGENTS.md` files under `src/`; "src"
means every `*.ts` under `src/`, tests and generated files included.

## Draft entries

Proposed group heading: `## Prompts and delivery`, with "Mechanism:
[`user-message-tracking.md`](user-message-tracking.md)", then
`## Turns and waiting`, then `## Permissions`.

**Prompt**:
One user message a client sends with a `prompt` request
(`ProtocolRequest`, `type: "prompt"`). The daemon wraps it in an
`SDKUserMessage` and stamps it with the `EntryId` its **entry** will
carry. A `/compact` prompt is the exception: it skips the **prompt
queue** and is announced by `compactSent`.
_Avoid_: user message, message (alone), turn (for what the client sends)

**Accepted**:
A **prompt** is accepted when `EventHub.deliverUserMessage` has stamped
it, pushed it to the SDK's input (`TurnQueue.push`) and emitted
`userMessageQueued`, in one synchronous step. The `prompt` response
carries the stamped id as the receipt.
_Avoid_: queued (for the moment of acceptance), submitted, delivered

**Prompt queue**:
`AgentState.queuedMessages`: the **accepted** **prompts** that have no
**dequeue** yet, in acceptance order, each with its stamped `entryId`.
Every subscriber rebuilds it from `userMessageQueued` and
`userMessageDequeued`. It is not Claude Code's own queue, which lives
inside the CLI and shows nothing on the `query` **stream**; say "Claude
Code's queue" for that one.
_Avoid_: modeled queue, the queue (alone, where Claude Code's could be
meant), queued user messages

**Queue model**:
The daemon-only decider that predicts when Claude Code takes each
**prompt** off its queue (`QueueModelState` and its two functions in
`src/core/protocol-server/queue-model.ts`). Its inputs are the daemon's
own acceptances and the **frames**. Its output is the
`userMessageQueued` and `userMessageDequeued` **events**. Its inference
state (`toolResultSeen`) is not part of `AgentState`.
_Avoid_: prompt queue (for the decider), prompt queue model

**Dequeue**:
One `userMessageDequeued` **event**: the **queue model's** statement that
Claude Code took one **run** off its queue. Its **fold step** removes the
run from the **prompt queue** and observes the **run key** on `query`.
It is not the handover to the SDK, which happens at acceptance.
_Avoid_: consumed, delivered, handed to the SDK, enters the assistant's
context, dequeue echo

**Filed**:
A **prompt** is filed when Claude Code has written its **entry** to the
session file: a `user` entry under the **run key**, or for a **steer** a
`queued_command` attachment whose `source_uuid` is the prompt's stamped
id. A prompt with a **dequeue** and no entry yet is unfiled: its run key
is **pending** on `query`.
_Avoid_: persisted, landed, recorded

**Priority**:
Where Claude Code places a **prompt** that arrives while a **turn** runs
(`TurnPriority`: `now`, `next`, `later`; sent as
`SDKUserMessage.priority`). An absent priority behaves as `next`
(`priorityRank`).
_Avoid_: queue placement, immediacy

**Bucket**:
The **prompts** in the queue that share one **priority** rank
(`priorityRank` in `queue-model.ts`); `next` and an absent priority share
a bucket. At a `result`, one **run** leaves the highest-ranked bucket
present.
_Avoid_: priority group, batch

**Run**:
The **prompts** one **dequeue** takes, listed in its `entryIds`
(`nextRun`). At a `result` it is the head of the top **bucket**: an
**append** alone, a `/command` alone, or the longest prefix of
**querying prompts** that are not commands. A **steer** is a run of one.
_Avoid_: batch, group, merged prompts

**Run key**:
The `EntryId` of a **run's** last **prompt**. It is the **node** of the
run's **dequeue** (`eventNodes`), and the id under which Claude Code
files the run's one entry.
_Avoid_: last uuid, dequeue id

**Joined prompt**:
The one `SDKUserMessage` a **run** becomes: its last member with the
run's contents joined the way Claude Code joins them (`joinedPrompt`).
A client that renders a **dequeue** shows this, so it shows what the
file will hold.
_Avoid_: merged prompt, coalesced prompt

**Delivery**:
How a **dequeue's** **run** reached the conversation (`MessageDelivery`
on `userMessageDequeued`): `turn`, `steer` or `append`.
_Avoid_: delivery classification, placement. See "Needs a decision" 3:
the code also says "deliver" for the handover at acceptance.

**Steer**:
The **delivery** of a **prompt** into the running **turn**: Claude Code
takes it off its queue and gives it to the assistant with the last tool
result of an API response, so it starts no turn of its own. Only a
`next`-**priority** prompt that is not a `/command` and was accepted
while the agent was not idle can be steered (`isDemotable`). A steered
prompt is **filed** as a `queued_command` attachment, never as a `user`
entry.
_Avoid_: steering prompt, injected prompt, demoted prompt, absorbed
prompt

**Demotion**:
Claude Code's own act that makes a **steer**: it removes the **prompt**
from its queue (a `remove` `queue-operation` in the session file) and
attaches it to a tool result. Recommended: leave this entry out and list
"demotion" and "demoted" under _Avoid_ of **Steer**. The code needs the
word only in `isDemotable`.

**Append**:
The **delivery** of a **prompt** sent with `shouldQuery: false`
(`prompt --no-query`): it becomes its own `user` entry and starts no
**turn**. Do not use the word for the daemon writing an entry to the
session file.
_Avoid_: no-query prompt, non-querying prompt

**`sessionAppended`** (second concept behind "append"):
The **event** for an **entry** the daemon wrote to the session file
itself (`set-context`): the entry's `SDKMessage` form, on `query`. No
living doc names the act; see "Needs a decision" 6.

**Querying prompt**:
A **prompt** whose `shouldQuery` is not `false` (`isQuerying`): one that
predicts a future `result`. Every prompt that is not an **append** is
one, a `/command` included.
_Avoid_: real prompt, turn (for the prompt)

**Trigger frame**:
The **frame** whose observation makes the **queue model** emit a
**dequeue** (`observeSdkMessage`). For a **steer** it is the first
top-level assistant frame of the API response that follows a tool
result, and the dequeue is placed before it. For a `turn` or an
**append** it is the `result`, and the dequeue is placed after it. A
prompt **accepted** while idle has none: its dequeue follows its
`userMessageQueued` directly.
_Avoid_: trigger (alone), triggering occurrence, boundary

**Prompt-visibility invariant**:
In every `AgentState`, each **accepted** **prompt** is in exactly one
place: the **prompt queue**; **pending** on `query` in the merge of
**the session the transcript shows**, under its **run key**; or
**resolved**, with its **entry** in the file. Stated in the header of
`src/core/agent-state/next-agent-state.ts`. Each move is one **fold
step**.
_Avoid_: prompt visibility (alone), the invariant (alone)

**Turn** (SDK term):
One cycle of the main agent's work that ends with a `result` **frame**.
clauctl adds nothing to it. As a **delivery** value, `turn` means the
**run** starts a turn of its own.
_Avoid_: turn (for a **prompt**: "send a turn", `TurnQueue`,
`TurnPriority`), query (for one cycle)

**`turn-end`**:
The `--until` condition met by the next `result` **frame**, a
compaction's included (`isTurnEnd` in `src/core/until.ts`). At the
**seed** it is met only when `isIdle` holds.

**`idle`**:
The `--until` condition `isIdle`: `activity` is `idle` and no **querying
prompt** is in the **prompt queue**. Live tasks do not affect it.
_Avoid_: quiescent (for this)

**`quiescent`**:
The `--until` condition `isQuiescent`: `isIdle` holds and no task is live
(subagent, background shell). It is what a `Query` restart requires.
_Avoid_: quiescent (for "idle with an empty prompt queue"; see "Needs a
decision" 4)

**`input-needed`**:
The `--until` condition `isInputNeeded`: no **frame** will come until
someone sends a **prompt** or answers a **permission ask**. It holds
whenever `quiescent` does. It is the default for `clauctl prompt`.

**`no-activity:<secs>`**:
The `--until` condition met when no **event** of any kind has arrived
for that many seconds. The stream driver's quiet timer enforces it; no
event does.

**Stopped on an ask**:
`isStoppedOnAsk`: `input-needed` holds and at least one **permission
ask** is pending, so only an answer lets the agent go on. Every
`--until` wait ends on it, ahead of its own condition, with exit 4
(`StoppedOnAskError`), or exit 5 when `prompt` had already queued its
prompt (`QueuedBehindAskError`).

**Permission ask**:
One `canUseTool` call the SDK makes and the daemon holds open until it
is answered (`PermissionRequest`; announced by `permissionRequested`).
The pending ones are `AgentState.pendingPermissions` and each task's
`pendingPermissions` (`allPendingAsks`). Short form: "ask".
_Avoid_: permission request (in prose), permission prompt (for the ask;
it names the TUI dialog), pending permission

**Permission resolution**:
How a **permission ask** ended (`PermissionResolution`, on
`permissionResolved`): the SDK's `PermissionResult` a client sent with
`permission-response`, or `{ behavior: "cancelled" }` when the CLI
aborted the ask or the daemon shut down.
_Avoid_: answer (for the cancelled case), decision, permission response
(for the outcome; it is the request that carries an answer)

**Permission mode** (SDK term):
The SDK's `PermissionMode`. `AgentState.permissionMode` is the mode the
next query will use, folded from `init`, `status` and
`set-permission-mode`; `observedPermissionModes` lists every mode seen
this daemon lifetime. clauctl never uses `bypassPermissions`
(`AGENTS.md`).

Leave out: **accepted-but-queued / delivered-but-unfiled / in the
transcript** ("the three prompt states" in candidates.txt). They are the
three places of the **prompt-visibility invariant**, already named.

Could not verify, so left out of the entries:

- That a `now` prompt interrupts the running turn. The queue model only
  ranks it first (`priorityRank`). The claim is in `README.md` 223 and
  `docs/claude-agent-sdk.md` 183-187, pinned by
  `tests/sdk/interrupt-queue.test.ts`, which I did not run.
- What the assistant sees of an **append**, and when. See "Needs a
  decision" 5.
- That a **dequeue** is always at the moment Claude Code acts. It is a
  prediction; nothing on `query` confirms it until the entry is read.

## Lookup notes

"Extra steps" counts files opened or searches run after the first place,
following pointers as a newcomer would.

<!-- dprint-ignore -->
| Term                        | First place tried                                            | Found there?                                                     | Extra steps      | Where it is                                                                                           | Code and docs agree?                                       |
| --------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| prompt                      | `docs/protocol.md`, "Requests"                               | Partly: 262-264 says what the request does, not what a prompt is | 2                | `src/core/protocol/messages.ts` 345-351 (`ProtocolRequest`); `request-handlers.ts` 290-335            | Yes. No doc mentions the `/compact` exception              |
| accepted                    | `docs/user-message-tracking.md`, "The invariant"             | No: used, not defined                                            | 2                | `event-hub.ts` 231-251 (`deliverUserMessage`); `queue-model.ts` 114-155 (`acceptUserMessage`)         | No: `docs/architecture.md` 81-83; see decision 1           |
| prompt queue                | `AgentState.queuedMessages` doc comment                      | Yes: `src/core/protocol/agent-state.ts` 66                       | 0                | same; `docs/protocol.md` 216-217                                                                      | Yes                                                        |
| Claude Code's queue         | `docs/claude-agent-sdk.md`                                   | Yes: 159-160, "The CLI's prompt queue"                           | 0                | same; `queue-model.ts` 1-14                                                                           | Yes                                                        |
| queue model                 | `src/core/protocol-server/queue-model.ts` header             | Yes                                                              | 0                | `queue-model.ts` 1-14                                                                                 | Yes                                                        |
| dequeue                     | `AgentEvent` doc comment                                     | Yes, for placement: `agent-event.ts` 39-53                       | 3                | `agent-event.ts` 39-53; `queue-model.ts` 174-263; `event-hub.ts` 296-311; `with-queue-drained.ts`     | Partly; see decisions 1 and 2                              |
| filed / unfiled             | `docs/user-message-tracking.md`                              | No: used at 55 and 65, never defined                             | 2 (one search)   | Nowhere as a definition. Uses: `agent-event.ts` 51, `queue-model.ts` 210, `next-agent-state.ts` 23-26 | Uses agree                                                 |
| priority                    | `README.md`, "Queue placement"                               | Yes, user-facing: 218-228                                        | 2                | `messages.ts` 24 (`TurnPriority`, no doc comment); `queue-model.ts` 90-105 (`priorityRank`)           | Yes                                                        |
| steer                       | `docs/claude-agent-sdk.md`, "Queued prompts coalesce by run" | Yes: 170-175                                                     | 1                | `queue-model.ts` 71-83 and 206-228                                                                    | Yes                                                        |
| demotion                    | `docs/user-message-tracking.md`                              | No: used at 19, 33-35, 46                                        | 2 (one search)   | Nowhere. `queue-model.ts` 72 says "the demote fork" and defines `isDemotable`                         | Not comparable                                             |
| append (prompt)             | `README.md` 230-231                                          | Yes                                                              | 1                | `queue-model.ts` 85-88, 143, 232-233                                                                  | Unclear; see decision 5                                    |
| append (daemon write)       | `docs/protocol.md` event table                               | Yes: 184                                                         | 0                | `agent-event.ts` 130-134                                                                              | Yes                                                        |
| querying prompt             | `docs/protocol.md` 229                                       | No: used, not defined                                            | 1 (one search)   | `selectors.ts` 75-78 and `queue-model.ts` 85-88 (`isQuerying`, defined twice)                         | Yes                                                        |
| delivery                    | `MessageDelivery` in `agent-event.ts`                        | Type is at 23, with no doc comment                               | 1                | `agent-event.ts` 23 and 39-53; `queue-model.ts`                                                       | Yes; the word has a second use, decision 3                 |
| run                         | `docs/user-message-tracking.md` 79-82                        | Yes                                                              | 1                | `queue-model.ts` 270-278 (`nextRun`); `docs/claude-agent-sdk.md` 167-192                              | Yes. `agent-event.ts` 48-50 omits the lone `/command` case |
| run key                     | `docs/protocol.md` 193                                       | No: used                                                         | 2                | `docs/user-message-tracking.md` 83-84; `with-queue-drained.ts` 4-8; `agent-event.ts` 184-194          | Yes                                                        |
| bucket                      | `docs/claude-agent-sdk.md` 176                               | No: used                                                         | 1                | `queue-model.ts` 90-105 and 230-245                                                                   | Yes                                                        |
| trigger frame               | `docs/protocol.md` 180                                       | No: used once, nowhere else                                      | 2 (one search)   | Nowhere under that name. `event-hub.ts` 296-299 and `queue-model.ts` 174-179 say "trigger"            | Yes                                                        |
| joined prompt               | `joinedPrompt` doc comment                                   | Yes: `joined-prompt.ts` 4-10                                     | 0                | same                                                                                                  | Yes                                                        |
| prompt-visibility invariant | `docs/user-message-tracking.md`, "The invariant"             | Yes                                                              | 1                | `next-agent-state.ts` 20-29                                                                           | No on two points; see decisions 1 and 8                    |
| turn                        | `docs/claude-agent-sdk.md`                                   | No                                                               | 2 (two searches) | Nowhere. Implied by `until.ts` 7-12 and `fold-sdk-message.ts` 124-143                                 | Not comparable                                             |
| `--until` conditions        | `README.md` 156-160                                          | Names only; `input-needed` gets a gloss at 149-150               | 2                | `src/core/until.ts` 1-28; `selectors.ts` 86-164                                                       | Yes                                                        |
| `input-needed` (formal)     | `isInputNeeded` doc comment                                  | No: `selectors.ts` 125-127 points to a spec                      | 1                | `docs/specs/permission-cli.md` 33-43                                                                  | Yes, but spec only                                         |
| permission ask              | `README.md` 162-172                                          | Used, not defined                                                | 2                | `permission.ts` 6-10 (`PermissionRequest`); `permission-broker.ts` 1-8; `agent-event.ts` 147-155      | Code only; the docs say nothing to compare                 |
| permission resolution       | `PermissionResolution` doc comment                           | Yes: `permission.ts` 40-42                                       | 0                | same; `permission-broker.ts` 168-188                                                                  | Code only                                                  |
| permission mode             | `docs/claude-agent-sdk.md` 54-61                             | Yes                                                              | 1                | `agent-state.ts` 55-56, 63-64; `observed-permission-mode.ts`                                          | Yes                                                        |

## Hard to find

- **accepted**. No doc or comment defines the word. Its meaning is the
  body of `EventHub.deliverUserMessage`, a function whose name says
  "deliver".
- **dequeue**. The event's placement is in the `AgentEvent` comment, the
  rule in `queue-model.ts`, the ordering in `event-hub.ts`, and the
  fold's effect in `with-queue-drained.ts`. No one place says what a
  dequeue is.
- **filed / unfiled**. Used in three docs and five code comments, defined
  in none. A reader cannot tell "filed" (Claude Code wrote the entry)
  from "resolved" (the merge saw it) without reading the merge.
- **demotion**. Defined nowhere. `docs/user-message-tracking.md` uses it
  three times before the word "steer" appears. The code has only
  `isDemotable` and "the demote fork", which point at derisk findings.
- **querying prompt**. `docs/protocol.md` 229 uses it in an invariant
  without a definition. The definition is `isQuerying`, which exists
  twice with the same body (`selectors.ts` 75 and `queue-model.ts` 85).
- **run key**. `docs/protocol.md` 193 uses it 100 lines before any doc
  mentions a run. The definition is one clause in
  `docs/user-message-tracking.md` 83-84.
- **bucket**. Used in `docs/claude-agent-sdk.md` three times. The only
  definition is the local variable and `priorityRank` comment in
  `queue-model.ts`.
- **trigger frame**. One use in the whole repo (`docs/protocol.md` 180).
  The code says "trigger" and "triggering occurrence".
- **turn**. 61 lines of the living docs use it and none defines it. The
  nearest thing is `until.ts` 7: `turn-end` is "the next `sdkMessage`
  event whose message is a `result`".
- **`--until` conditions**. `README.md` lists five and explains one. The
  definitions are in the header of `src/core/until.ts`, which no doc
  links.
- **`input-needed`**. Its formal definition is only in
  `docs/specs/permission-cli.md` 33-41; `selectors.ts` 126-127 points
  there. That is a definition in a spec, not in a living place.
- **permission ask, permission resolution**. No living doc describes
  permission handling. `permissionRequested`, `permissionResolved` and
  `pendingPermissions` do not appear in `README.md` or any `docs/*.md`;
  `docs/protocol.md`'s event table omits both events. The broker's
  header points to `docs/specs/permission-prompt.md`.
- **delivery**, **priority**. `MessageDelivery` and `TurnPriority` have
  no doc comment. Their meaning is in the `AgentEvent` comment and in
  `README.md`.
- Dead pointers met on the way: `docs/user-message-tracking.md` 4 names
  `src/core/agent-state/agent-state.ts`, which does not exist (the
  invariant is in `next-agent-state.ts`). `selectors.ts` 80 defines
  `queryingCount` by reference to "Q" in
  `docs/specs/phase-2-sdk-sock-protocol.md`. `agent-event.ts` 27-28
  points to `docs/specs/session-tracker.md`.

## Needs a decision

1. **The five "dequeue" wordings are two moments, and one doc puts the
   handover at the wrong one.** The code hands the prompt to the SDK at
   acceptance. `src/core/protocol-server/event-hub.ts` 240-244:
   `const stamped = { ...message, uuid: newEntryId() }; this.deliver(stamped); const transition = QueueModel.acceptUserMessage(...)`,
   and 44-45: "Hands an accepted message to the SDK (wired to
   turnQueue.push). Called by deliverUserMessage before the queued events
   are emitted". `docs/architecture.md` 81-83 says the opposite:
   "`queuedMessages` (accepted, not yet handed to the SDK), the query
   session's stream merge (handed over under the uuid the daemon
   stamped, its entry not yet filed)". The code's own wording for the
   first place is "accepted, not yet consumed by the CLI"
   (`agent-state.ts` 66, `next-agent-state.ts` 21). So: "handed to the
   SDK" is acceptance. "Dequeued" and "consumed" are one later moment:
   the queue model's prediction that Claude Code took the run off its
   queue. Recommendation: fix `architecture.md`, keep "dequeue", avoid
   the rest.

2. **"Enters the assistant's context" fits only a steer.**
   `docs/protocol.md` 84-85: "`userMessageDequeued` when it enters the
   assistant's context". For a steer that is close: the dequeue sits
   before the assistant frame that answers it. For a `turn` or an
   `append` the dequeue is emitted "immediately after the `result` that
   dequeued it" (`agent-event.ts` 43-44), before any request carries the
   prompt. An append starts no request at all. Recommendation: reword
   that sentence to "when Claude Code takes it off its queue".

3. **"Deliver" names two moments.** Handover at acceptance:
   `EventHub.deliverUserMessage`, the `deliver` callback, "stamped by the
   daemon before delivery" (`agent-event.ts` 45, `next-agent-state.ts`
   25). The dequeue: `MessageDelivery`, "delivered-but-unfiled"
   (`docs/user-message-tracking.md` 55), "queued and delivered user
   messages" (`docs/architecture.md` 69-70), "An acceptance receipt, not
   a delivery claim" (`request-handlers.ts` 326). A third use is Claude
   Code giving a steer to the assistant (`queue-model.ts` 207). Counts
   for "delivery": docs 3, src 72. Options: keep **delivery** for
   `MessageDelivery` and rename the hub's function and callback (for
   example to "accept" and "push"); or rename `MessageDelivery`.

4. **"Quiescent" has two definitions in code.** `selectors.ts` 103-106:
   "Nothing running anywhere: the main loop idle and no live task"
   (`isQuiescent`). `event-hub.ts` 37-38: "Must be quiescent — idle with
   empty queuedMessages", and the check at 115 tests exactly that, not
   tasks. The two differ: the first ignores queued appends, the second
   ignores tasks.

5. **What an append does is described three ways.** `README.md` 230-231:
   "appends text to the transcript without triggering a turn at all —
   the agent sees it alongside your next real prompt". `queue-model.ts`
   232-233: "an append (shouldQuery:false) at the head is a run of its
   own, entering the transcript with no turn".
   `next-agent-state.ts` 17-18: "messages with `shouldQuery === false`
   may sit across idle — they run merged into the next querying
   message". The queue model never merges an append into a querying run
   (`isMergeable`), so "run merged" cannot mean one entry. I could not
   verify what the third comment means.

6. **"Append" has two meanings** (candidates.txt conflict 13). A
   `shouldQuery: false` prompt (`MessageDelivery` `"append"`, the `prompt`
   request, `README.md`). The daemon writing an entry to the session
   file (`sessionAppended`, "clauctl's own boundary appends" in
   `docs/protocol.md` 102). Counts for the bare word: docs 14, src 267,
   most of the src uses being the general verb. Recommendation: the
   glossary term **append** is the delivery; the daemon "writes" an
   entry. Renaming `sessionAppended` is the user's call.

7. **"Turn" has three meanings.** A cycle ending in `result`. A
   `MessageDelivery` value. A prompt as sent: "send a turn"
   (`README.md` 18, `src/commands/prompt.ts` 412), "Accept a turn from a
   client" (`queue-model.ts` 115), "turns pushed by socket clients"
   (`turn-queue.ts` 4), the names `TurnQueue` and `TurnPriority`, and
   "queued turn" (`docs/protocol.md` 231, `next-agent-state.ts` 15).
   Recommendation: a prompt is never a turn; whether to rename
   `TurnQueue` and `TurnPriority` is the user's call.

8. **"Prompt" versus "user message".** Prose says "prompt": docs 133,
   src 757 (`\bprompts?\b`). "User message": docs 4, src 34. Every
   protocol identifier says "message": `userMessageQueued`,
   `userMessageDequeued`, `queuedMessages`, `QueuedMessage`,
   `MessageDelivery`, `deliverUserMessage`, `acceptUserMessage`. The doc
   is named `user-message-tracking.md` and its title says "user
   prompts". Recommendation: "prompt" is the term; the identifiers are a
   rename the user decides on.

9. **The invariant's third place has three names.** "the transcript"
   (`docs/architecture.md` 83, `docs/protocol.md` 226,
   `docs/user-message-tracking.md` 66). "resolved into the file (a
   history read covers it)" (`next-agent-state.ts` 23-24). "in the
   transcript" as a state name (`docs/user-message-tracking.md` 55).
   The code's wording is the checkable one: the node is **resolved**.
   "Transcript" already means three things (candidates.txt conflict 6).

10. **Ask, request, prompt.** "permission ask": docs 2, src 16.
    "permission request": docs 0, src 8. "permission prompt": docs 1
    (`AGENTS.md` 17), src 5. "pending ask": docs 2, src 22. Type and
    event names say "request" and "permission" (`PermissionRequest`,
    `permissionRequested`, `pendingPermissions`); selectors say "ask"
    (`PendingAsk`, `allPendingAsks`, `isStoppedOnAsk`). In the TUI,
    "permission prompt" is the dialog component
    (`src/tui/components/permission-prompt.ts`), a different thing.
    Recommendation: **permission ask** in prose; the type names are a
    rename the user decides on.

11. **Resolution, answer, decision, response.** `PermissionResolution`
    includes `cancelled`, which nobody answered. The request is
    `permission-response` and its field is `decision`
    (`messages.ts` 358-361). `README.md` 165-166 says "Answer an ask".
    Counts: "permission resolution" docs 0, src 1; `PermissionResolution`
    src 12. Recommendation: "resolution" is the outcome, "answer" is what
    a client sends.

12. **"Trigger frame" versus "trigger".** One use of "trigger frame"
    (`docs/protocol.md` 180), for a steer only. The code says "trigger"
    for both the steer's assistant frame and a turn's `result`
    (`queue-model.ts` 177-178, `agent-event.ts` 41-44). Decide whether
    the term covers the `result` too, as the draft entry does, or is
    dropped in favour of naming the frame each time.

13. **"Demotion" versus "steer".** "demot": docs 4, src 13 (all in
    `queue-model.ts` and one comment in `request-handlers.ts`). "steer":
    docs 25, src 159. They are the same event seen from Claude Code's
    queue and from the conversation. Recommendation: avoid "demotion";
    `isDemotable` could become `isSteerable`.

14. **A `/compact` prompt is not an accepted prompt.**
    `request-handlers.ts` 308-311: "Compaction deliberately bypasses the
    queue model: pushed to the TurnQueue directly and announced via its
    own event." So the prompt-visibility invariant's "every accepted
    prompt" excludes it, and no doc says so. Decide whether the glossary
    entry for **Prompt** carries the exception, as drafted.
