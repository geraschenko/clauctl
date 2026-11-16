# Transcript design pass (draft for discussion, not approved)

Derisk notes for step-5a.md's first Tension. Nothing here is decided until
Anton approves it; approved parts move into a usage sketch and the spec.

## What Transcript does today (transcript.ts, 1045 lines)

Public interface (10 members): `constructor(container, policy,
showResolvedBoundary)`, `append(SDKMessage)`, `appendEntry(entry)`,
`resolve(uuid, entry)`, `batch(changes)`, `addBanner(banner, uuid?)`,
`setCwd`, `setToolsExpanded`, `setShowThinking`,
`setCompactSummaryExpanded`.

Private state and methods fall into six clusters:

1. **Two-source merge** (the class's identity): each uuid renders once,
   from whichever of query frame or session entry arrives first; a
   resolved entry re-renders its frame's item. State: `renderedUuids`,
   `itemsByUuid`. Methods: `firstRender`, `resolve`, `replaceItem`,
   `replaceUserTurn`.
2. **Item placement**: where an item lives (top-level part, or nested
   under its subagent tool) and the lookup of tools by id. State: `items`
   (TranscriptItems), `nestedItemsByToolUseId`, `toolComponents`.
   Methods: `insertItem`, `addItem`, `addPlain`, `attachAssistant`,
   `attachToolCall`, the nested half of `discardStream`, `rebuild`,
   `hint`. Three methods know where an item lives (the Tension).
3. **Streams**: one open API message per `parent_tool_use_id`. State:
   `streaming` (StreamingComponent). Methods: `appendStreamEvent`,
   `finalizeStreamBlock`, `discardStream`, `streamElements`.
4. **Element building**: frame/stream → elements with cwd and thinking
   time. State: `cwd`, `timeTracker`, `timestampMsByUuid`. Methods:
   `frameElements`, `streamElements`, `pendingThinkingSeconds`,
   `resolvedThinkingSeconds`, `trackCwd`. The thinking count's
   per-stream memory (last thinking message id per
   `parent_tool_use_id`) would join this cluster.
5. **Levels and toggles**: `transcriptToggles`, `levelOf`,
   `assistantComponents`, `compactSummaries`, `applyLevelOf`,
   `applyAttachmentLevels`, `attachmentLevel`, the three setters.
   Redesigned by stage 5 (toggles edit the policy); out of scope here.
6. **User-turn routing**: a command's output finds its command
   (`lastUserTurnItem`, `parentUserTurnItem`), a compact summary its
   boundary (`expectedSummaryUuid`), `addUserContent`, `addUserTurn`.

Dispatch (`appendMessage`, `appendStreamEvent`, `appendAssistant`,
`appendUserMessage`, `appendUser`, `appendSystem`, `appendEntry`) is the
public interface's implementation and stays in transcript.ts.

## Proposal

Transcript's one responsibility: merge the query stream and the session
file into one transcript. It delegates placement, streams and element
building to modules that own their state:

- **TranscriptItems deepens to own nesting** (cluster 2). Interface:
  `insert(item, parentToolUseId, part, before?)`, `remove(item)`,
  `resolveThrough(uuid)`, `tool(toolUseId)`, `component(hint)` (the
  parts as one component; replaces `rebuild`'s body), `clear()`.
  `remove` finds the item wherever it is, so no caller knows a stream
  key equals a tool id.
- **MessageStreams** (cluster 3) owns `streaming`: open, fold, finalize a
  block, stop, keyed by `parent_tool_use_id`.
- **Element building** (cluster 4) as a class owning cwd, timestamps and
  the thinking memory, returning elements for a frame or stream.
- Clusters 1, 5 and 6 stay in Transcript (5 until stage 5).

Open questions: see the conversation of 2026-11-24 (free functions vs
classes; thinking count placement under toggles).
