# Read the prompt queue from `command_lifecycle`, and cancel queued prompts

Native claude lets the user cancel or edit a prompt that is still queued.
clauctl cannot. Two things found during the sdk-surprises work
(docs/specs/presentation-policy/elements-as-data/sdk-surprises.md, phase 1)
suggest it could. Neither is verified by a test of ours; the first step is
a derisk.

## What we know

- **The CLI reports each stamped prompt's fate.** For every prompt whose
  `SDKUserMessage.uuid` the daemon stamps, the query stream carries
  `command_lifecycle` frames (`CommandLifecycleFrame`,
  src/core/protocol/sdk-frame.ts): `{ command_uuid, state }` with `state`
  running `queued` → `started` → `completed`, or ending `cancelled`. The
  frame carries no prompt text. An unstamped submission produces none.
  `sdk.d.ts` does not declare the frame.
- **The CLI accepts a cancel request.** `sdk.d.ts` declares the control
  request `cancel_async_message { message_uuid }`: it drops a pending
  prompt from the command queue by uuid and is a no-op once the prompt is
  dequeued for execution. The SDK's runtime has a `cancelAsyncMessage(uuid)`
  method on the query object that sends it and returns whether the prompt
  was cancelled. The `Query` type does not declare that method, so a call
  goes through a cast.
- **An interrupt can cancel the whole queue.** The interrupt control
  request takes `cancel_queued: true`; its response lists `still_queued`
  and `cancelled` uuids. The typed `Query.interrupt()` takes no argument.
- **Today the daemon infers the queue.** src/core/protocol-server/queue-model.ts
  models enqueue and dequeue from what the daemon sent and what the session
  file later shows. A `cancelled` prompt is not shown to the user at all.

## Decided (Anton, 2026-12-08)

- Cancelling a queued prompt and reading the lifecycle frames are one
  piece of work.
- queue-model.ts stays, for the prompt text.

Everything under "Work" is a suggested plan, not a decision.

## Work

1. **Derisk** (docs/derisk/, then SDK tests in tests/sdk/):
   - Queue a stamped prompt behind a running turn, call
     `cancelAsyncMessage`, and record the response, the `cancelled`
     lifecycle frame, and what the session file holds for that uuid
     (nothing, or a `queue-operation` record).
   - The same for a prompt already dequeued (expected: no-op), and for
     `interrupt` with `cancel_queued: true`.
   - How the lifecycle frames order against the frames queue-model.ts
     reads today, including for a steer and across `/clear`
     (tests/sdk/clear-session.test.ts already drives a session by them).
2. **queue-model.ts consumes the lifecycle frames.** It stays: it holds
   the prompt text, which the frames lack, and it must still cover
   unstamped input if any remains. The frames replace its inference of
   when a prompt was dequeued, and add `cancelled`.
3. **A notice for a cancelled prompt**, so a prompt the CLI dropped (a
   `now` prompt aborting the turn, an interrupt) does not vanish silently.
4. **Cancel and edit in the TUI.** Cancel is the request above. Edit is
   cancel plus resubmit, which puts the edited prompt at the back of the
   queue; check what native claude does with its position.
5. **Docs.** docs/claude-agent-sdk.md ("The live stream omits user
   prompts") says the queue is invisible live; correct it for stamped
   prompts. docs/user-message-tracking.md follows the queue model.

## Open questions

- Does every prompt the daemon sends get a stamp, so that the lifecycle
  frames cover the whole queue?
- Is `cancelAsyncMessage` stable enough to depend on while it is absent
  from `sdk.d.ts`? The SDK test that pins it is its keeper.
