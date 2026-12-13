#!/usr/bin/env bash
# Offline. Prints, for a Claude Code session file (jsonl), how often each
# sequence of content blocks occurs in one API response. A response is the
# run of `assistant` entries sharing `message.id`. Block names:
#   T-empty    thinking block with no text (only a signature)
#   T-readable thinking block with text
#   TEXT       text block
#   tool*      one or more tool_use blocks
# The last line is the rate the README's guidance rests on: of the
# responses with a lead-in before a tool call, how many delivered it as
# thinking. At 0 over a long session, the guidance is stale.
# Usage: docs/derisk/thinking-visibility/block-patterns.sh <session.jsonl>
set -euo pipefail

patterns=$(
  jq -r 'select(.type=="assistant")
    | .message.id as $responseId
    | .message.content[]
    | [$responseId,
       (if .type=="thinking" then (if (.thinking|length)==0 then "T-empty" else "T-readable" end)
        elif .type=="text" then "TEXT" else "tool" end)]
    | @tsv' "$1" |
    awk -F'\t' '{ if ($1 != id) { if (id != "") print seq; id = $1; seq = $2 } else seq = seq " " $2 }
                END { print seq }' |
    sed -E 's/( tool)+/ tool*/; s/^tool tool\*$/tool*/; s/^tool$/tool*/' |
    sort | uniq -c | sort -rn
)
echo "$patterns"
echo "$patterns" | awk '
  $2 == "T-empty" && $3 == "T-readable" && $4 == "tool*" { asThinking = $1 }
  $2 == "T-empty" && $3 == "TEXT" && $4 == "tool*" { asText = $1 }
  END { printf "lead-ins delivered as thinking: %d of %d\n", asThinking, asThinking + asText }'
