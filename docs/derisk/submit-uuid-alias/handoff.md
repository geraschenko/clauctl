# Handoff: clauctl tracker `head-mismatch` anomaly after a local slash command

_Written 2026-12-09 ~11:30 PT. Every claim was true then; re-check code and files before acting on them._

**Suggested skills:** `diagnose-bug`.

## Goal

Diagnose and fix the clauctl tracker anomaly below. It fired when the user sent `/remote-control` to an SDK-hosted session. That command is a local slash command, and the CLI rejected it with "isn't available in this environment".

## Evidence

- **Anomaly bundle:** `/home/anton/.local/share/clauctl/272fde9a-1871-4265-ab08-12fd61d6f57d/anomaly-2026-12-09T19-02-30-288Z.json`
  - Top-level keys: `anomaly`, `claudeCodeVersion` (2.1.332, the CLI bundled with the SDK), `fileSessionId`, `querySessionId`, `recentEvents` (50 events), `sessionsBefore`.
- **Session file:** `~/.claude/projects/-home-anton-git-geraschenko-manager/e2993d55-8f4b-4098-aded-01bd5eacee33.jsonl`. The relevant entries are lines 207–208.
- **Message shown to the user:**
  > tracker anomaly head-mismatch: 42dfb4b1-… seen on query, skipped by session; 6911feb9-… seen on session, skipped by query

## The two sources

- **Query stream:** the frames the SDK hands to clauctl.
- **Session stream:** the entries clauctl reads from the session file.

## Merge graph from the bundle (`sessionsBefore[].merge.nodes`)

<!-- dprint-ignore -->
| uuid     | seenOn  | excludedFrom | what it is                                                                                                                                                               |
| -------- | ------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 42dfb4b1 | query   | –            | First node of the query chain. It is not among `recentEvents`' `uuid` fields, so check the full bundle for the frame that carries it.                                    |
| d5992422 | query   | session      | SDK frame `command_lifecycle`                                                                                                                                            |
| 97e801dc | query   | session      | SDK frame `command_lifecycle`                                                                                                                                            |
| 0e7b58cc | query   | session      | SDK frame `system/init`                                                                                                                                                  |
| 7ba28782 | query   | –            | SDK frame `type: "assistant"`. It is **also** in the file, as `system/local_command` with `<local-command-stdout>` and `commandOutcome: {kind: "unavailable_headless"}`. |
| 6911feb9 | session | –            | File entry `system/local_command`, `content: "/remote-control"`, **`submitUuid: "42dfb4b1-…"`**, `parentUuid: 9f2771c5-…`                                                |

Tails: query = 7ba28782, session = 6911feb9.

In the file, 7ba28782 has `parentUuid` 6911feb9.

## Hypothesis (not yet checked against clauctl code)

The CLI writes the echo of a local slash command to the session file under a **fresh uuid** (6911feb9). The entry also records the uuid of the user's submission in a new field, **`submitUuid`** (42dfb4b1).

The SDK stream identifies the same submission by the submit uuid (42dfb4b1). Look for the frame carrying that uuid in the full bundle.

The tracker matches messages by uuid alone, so it sees two different heads: 42dfb4b1 on the query side and 6911feb9 on the session side. Hence `head-mismatch`.

The command's output (7ba28782) shares one uuid on both streams but has a different type on each: `assistant` in the SDK and `system/local_command` in the file. That may matter to any code that keys on type.

**Likely fix direction:** treat a session entry's `submitUuid` as an alias of the query-side uuid when merging. Alternatively, treat a `local_command` echo entry as the same message as the frame carrying its `submitUuid`.

**Ways to disprove it:**

- Find the frame for 42dfb4b1 in the bundle. Confirm it is the submit or echo of `/remote-control`, and not something unrelated.
- Check whether clauctl's types already know `submitUuid` or `commandOutcome`. Both look new in 2.1.332. If they're unknown, follow CLAUDE.md "every assumption names its keeper": find the check that should have caught this schema change.
- Reproduce: send any local slash command that runs headless and fails, such as `/remote-control`, to an SDK session under clauctl. See whether the anomaly fires. Then repeat with a local command that succeeds.

## Related SDK documentation

In the clauctl worktree, `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts` (SDK 0.3.340, around line 5960) describes the uuid of a user message whose `/clear` was executed. Quoting it: "the client's own uuid for that message when it came from a Remote Control or stream-json client, otherwise…"

The CLI therefore deliberately keeps the uuid a stream-json client gives a message, separately from the uuid of the entry it saves. Search `sdk.d.ts` for `submitUuid` and for that client-uuid concept to see whether the mapping is documented.

## Context

- This session (`e2993d55…`) began interactively in the CLI (2.1.340). It was later resumed through clauctl, whose SDK bundles CLI 2.1.332. Earlier local commands in the session (`/remote-control` while interactive) were written by 2.1.340 and could have a different shape.
- The user reported that `/remote-control` didn't appear in the slash-command list under the SDK. That is expected, because the CLI reports it unavailable headless. It is not a clauctl bug.
