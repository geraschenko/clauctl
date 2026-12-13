# Derisk: thinking visibility — what of the assistant's thinking and lead-in text reaches the user?

Question: the user sees some thinking blocks with readable text and most
without. Is the readable text the assistant's reasoning? And does text
the assistant writes ahead of a tool call (a lead-in) always arrive as
text?

No probe: this is an observation of one long interactive session, made from
inside it on 2026-12-13 (model `claude-fable-5-2`, CLI 2.1.337, running under
clauctl agent a265074c). The assistant said what it had written; the session
file and the SDK stream showed what was delivered. No live run is needed to
re-derive the counts: `block-patterns.sh <session.jsonl>` is offline. The
session's content is not checked in; `captures/` holds block structure only.

## Findings

1. **Reasoning never arrives readable.** Every thinking block that opens
   a response has no text, only a signature: 32 of 32 in the session
   file, and zero-length `thinking_delta`s on the stream.
2. **A readable thinking block is a paraphrase of a lead-in.** In 9
   responses a second thinking block follows the empty one, with its own
   signature and 147–307 characters of text. Each restates, in other
   words and shorter, what the assistant saw itself as having written as
   reply text before the tool call. No text block exists in those
   responses.
3. **The paraphrase loses content.** One lead-in held three paragraphs
   answering three questions; its paraphrase was one sentence covering
   two of them. The user never received the third answer.
4. **In this session, it happened about half the time.** Of 18 responses with an empty
   thinking block, a lead-in and a tool call, 9 delivered the lead-in as
   verbatim text and 9 as a paraphrase in a thinking block
   (`captures/session-block-patterns.txt`). Over the whole session file,
   compactions included, the script counts 62 of 138.
5. **The assistant cannot tell the two apart.** In its context both
   kinds look the same: reply text before a tool call. It has no control
   over which form a lead-in takes, and none over what is redacted.
6. **A turn's final message always arrived as verbatim text** (4 of 4).
7. **The CLI is not involved.** The session file mirrors the SDK stream
   block for block. The paraphrase is already on the wire.

## Method

1. **From the session file.** The user copied the entries after the last
   compaction boundary to a file (600 lines). The assistant quoted a
   paragraph it had written before a tool call; `grep -F` did not find
   it. The response held `thinking` (empty), `thinking` (216 characters,
   a paraphrase), `tool_use`. `block-patterns.sh` then grouped every
   response by its block sequence, and phrases from ten remembered
   lead-ins were looked up: each was either in a text block or matched a
   readable thinking block's paraphrase.
2. **From the stream.** The user captured SDK frames and session entries
   with `clauctl tail -t <agent> --type events --json`. The assistant
   wrote three lead-ins carrying markers, each followed by a tool call.

   <!-- dprint-ignore -->
   | marker | delivered as | text |
   | --- | --- | --- |
   | ALPHA (long answer, 951 characters) | empty thinking, text, tool_use | verbatim |
   | BETA (one line) | empty thinking, text, tool_use | verbatim |
   | GAMMA (one line saying what comes next) | empty thinking, **thinking**, tool_use | paraphrase |

   GAMMA as written: "Two attempts, neither reproduced it. One more in
   the style of the ones that were paraphrased (a short statement of
   what I'm doing next): I'm checking whether the file and the stream
   agree for this response too. MARKER-GAMMA-9X."

   GAMMA as delivered: "Two attempts failed to reproduce the issue, so
   I'm now checking whether the file and the stream agree for this
   response as well; the marker MARKER-GAMMA-9X is included."

   `captures/stream-blocks-first-responses.txt` shows the block starts
   and delta sizes of the first six captured responses; response 4 is
   GAMMA (responses 3 and 6 had no lead-in).

## Not established

- What decides whether a lead-in arrives as text or as a second thinking
  block. GAMMA and the nine earlier cases were short statements of the
  next step, but so were several that arrived as text.
- Where the paraphrase is produced, beyond "before the SDK stream".
- What a readable thinking block is in sessions of the earlier models
  (see below). The script counts only the pattern found here: a readable
  block after an empty one, before a tool call.

## Across sessions: it depends on the model

`block-patterns.sh` over every session file on the machine (476 files,
2026-12-13), keeping the 137 sessions with at least ten lead-ins before
a tool call. The model is the one most of a session's responses name.

<!-- dprint-ignore -->
| model | sessions | sessions with any | lead-ins delivered as thinking |
| --- | --- | --- | --- |
| `opus-4-7`, `opus-4-8`, `opus-5`, `fable-5` (2026-05 to 2026-12) | 93 | 0 | 0 of about 22,000 |
| `fable-5-1` (2026-09, 2026-10) | 17 | 17 | 445 of 833 (53%) |
| `opus-5-5` (2026-10 to 2026-12) | 25 | 25 | 1,296 of 4,273 (30%) |
| `fable-5-2` (2026-12) | 2 | 2 | 87 of 197 (44%) |

Every session of the three newer models shows it and no session of the
earlier ones does. CLI versions were not separated from models.

## Consequences

- **For working with an agent:** an answer the user needs belongs in the
  turn's final message. A lead-in is still worth writing: its paraphrase
  is the only readable account of the work in progress.
- **For clauctl:** views already split thinking by whether its text is
  empty (`elementKind` in `src/view/element-view/element-level.ts`:
  `thinkingRedacted` and `thinking`). The split matches what was seen
  here: the empty kind is the reasoning, and "(text redacted)" describes
  it correctly. The other kind is shown as thinking, though its text is
  a paraphrased lead-in; it can also be recognised by position, as the
  second thinking block of a response after an empty one. Nothing reads
  that position, so no SDK test pins it; pin it in `tests/sdk/` before a
  view relies on it. Display follow-ups:
  [`follow-ups/redacted-thinking.md`](../../follow-ups/redacted-thinking.md).
- **Staleness:** `block-patterns.sh <session.jsonl>` ends with the rate
  of lead-ins delivered as thinking. When a long session shows 0, the
  guidance above no longer applies.
