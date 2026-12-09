# Remote Control for clauctl sessions via the SDK bridge

_Written 2026-12-09 ~11:30 PT, from a session outside this repo. Every claim was true then; re-check versions and code before acting on them._

## Motivation

The user wants to view and drive a clauctl-hosted (Agent SDK) session from the Claude mobile app or claude.ai, the way the interactive CLI's `/remote-control` (alias `/rc`) allows.

## What's known

**The CLI's own Remote Control doesn't work under the SDK.**

- Sending `/remote-control` to an SDK session prints "/remote-control isn't available in this environment". The session file saves the outcome as `commandOutcome: {kind: "unavailable_headless"}`. The command also doesn't appear in the SDK's slash-command list.
- Passing `--remote-control` as an extra CLI argument through the SDK made startup hang; the user had to Ctrl+C. Not diagnosed. Given the `unavailable_headless` gate, this route looks unsupported, so don't pursue it.

**The SDK exposes a supported route: `@anthropic-ai/claude-agent-sdk/bridge`.** It lets the host process (clauctl) act as the Remote Control endpoint, instead of the CLI. Comments in the types call this kind of host a "multi-session worker".

- **Source:** `node_modules/@anthropic-ai/claude-agent-sdk/bridge.d.ts`, about 420 lines. Read it in full before starting; the doc comments are the documentation.
- **Versions checked:**
  - 0.3.337 (npm `latest`) and 0.3.340 have byte-identical `bridge.d.ts`. Both ship `bridge.mjs` and export `./bridge`.
  - 0.3.340 is published but not tagged `latest`, and per the user it lacks readable JavaScript.
  - clauctl's pinned 0.3.332 has the bridge too. Its only API difference is that `onInterrupt` takes no argument; 0.3.337 passes `{source: 'user' | 'session' | 'system'}`.
- **Stability:** every export is `@alpha`. Per the doc comment, "breaking changes here do NOT bump the package major".

**How it fits together, as read from the types (untested):**

1. `createCodeSession(baseUrl, accessToken, title, timeoutMs, tags?, gitContext?, cwd?, model?, …)` registers a session on claude.ai. It returns a `cse_*` ID, a classified failure, or `null` for a transient error.
2. `fetchRemoteCredentials(cseId, baseUrl, accessToken, timeoutMs, trustedDeviceToken?)` returns `{worker_jwt, api_base_url, expires_in, worker_epoch}`. The call itself registers the worker and bumps the epoch, so pass `epoch: worker_epoch` on to step 3.
3. `attachBridgeSession({sessionId, ingressToken: worker_jwt, apiBaseUrl, epoch, …callbacks})` returns a `BridgeSessionHandle`.
   - **From clauctl to claude.ai:**
     - `write(sdkMessage)` for every message `query()` yields.
     - `sendResult()` at each turn boundary, which stops claude.ai's spinner.
     - `reportState('running' | 'requires_action' | 'idle')` for session state.
     - `reportMetadata({…})` for the branch and directory shown on claude.ai.
   - **From claude.ai to clauctl:**
     - `onInboundMessage(msg)` delivers what the user typed on the phone. Echoes are already filtered.
     - `onInterrupt`, `onSetModel`, `onSetPermissionMode`, `onSetMaxThinkingTokens`, `onRenameSession`, `onStopTask` and `onBackgroundTasks` carry control requests.
   - **Permission prompts:** `sendControlRequest(can_use_tool)` sends a prompt, and `onPermissionResponse` receives the answer. `sendControlCancelRequest(id)` dismisses a prompt that was answered locally.
   - **Lifecycle:**
     - The worker JWT lasts 4 h. Refresh it with `reconnectTransport({ingressToken, apiBaseUrl, epoch?})`.
     - `onClose(code)` documents codes 401, 403, 404 and 4090–4094.
     - `getSequenceNum()` / `initialSequenceNum` resume a stream after reattaching.
     - Call `flush()` before `close()`.
   - **Watch-only mode:** `outboundOnly: true` lets the phone watch but not drive.

**Eligibility.** The Remote Control docs (https://code.claude.com/docs/en/remote-control) apply here too:

- It needs a claude.ai login, not an API key.
- On Team or Enterprise plans, an admin must enable it.
- Orgs that enforce Trusted Devices need a `trustedDeviceToken`; `fetchRemoteCredentials` then fails with `untrusted_device` or `session_stale_relogin`.
- The user's interactive CLI is eligible: `/rc` worked there once `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` was removed from `~/.claude/settings.json`.

## Decided with the user

- Do a spike first, then integrate into clauctl. The user will drive both in this repo.
- Use the SDK bridge, not the CLI's `--remote-control`.

## Open questions for the spike

Answer each by trying it; don't guess.

- **Access token:** where does the OAuth token for `createCodeSession` and `fetchRemoteCredentials` come from? The likely candidate is `~/.claude/.credentials.json`, which the CLI owns. Who refreshes it when it expires?
- **`baseUrl`:** presumably `https://api.anthropic.com`. Confirm it.
- **Which message ID the bridge echoes back:** does `onInboundMessage` give a message the host feeds into `query()`'s input as-is? And does the echo filter rely on the uuid clauctl assigns?
- **Session continuity:** does the claude.ai session (`cse_*`) map one-to-one onto a CLI session ID? What happens on `--resume`: create a new `cse_*`, or reattach with `initialSequenceNum`? `CredentialsFailure.sessionNotBridge` suggests not every session can be reattached.
- **Duplicate messages:** does writing every `SDKMessage`, including `stream_event` and `system` frames, render cleanly on claude.ai, or must some be filtered?

## Suggested plan

1. **Spike:** write a standalone script, outside `src/`, that runs one `query()` with `outboundOnly: true`. Check that the session appears on the phone and updates.
2. **Spike, part 2:** drop `outboundOnly`. Route `onInboundMessage` into the query's input and `onInterrupt` to `query.interrupt()`, and send one permission prompt through the bridge.
3. **Spec:** write it in `docs/specs/`. Per the actor pattern, claude.ai is one more client of the session actor: the bridge subscribes to its events and sends its requests like any other client.
   - Decide whether a session is bridged on demand (a clauctl `/rc`-like command) or at startup.
   - Decide how permission prompts behave when answered both locally and remotely.

## Suggested skills

- `derisk` for the spike.
- `codebase-design` when placing the bridge in clauctl's architecture.
- The repo's spec skill when writing the spec.
