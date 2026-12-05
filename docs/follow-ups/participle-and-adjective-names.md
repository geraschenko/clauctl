# Sweep for past-participle and adjective names

Anton, reviewing the frame rename (commit 968b48e, `TDC:` in
tests/sdk/ask-user-question.test.ts, and the round after it): "I really
don't like past participle or adjective variable names. Follow my naming
guidelines." The guideline is in his global instructions, "A value's
name is a noun phrase for what it holds": an adjective reads as a
boolean, a past participle is an adjective too, and a name built from
the call (`decoded`, `parsed`) names how the value was got, not what it
is.

## Current state

- The frame rename fixed the variables named `observed` in four test
  files (`observations`, `askObservation`, `sinkAgentStates`,
  `observedModes`) and `resumed`/`appended`/`failed` lists in
  tests/sdk/. Record:
  docs/specs/presentation-policy/elements-as-data/sdk-surprises.md,
  WORK LOG, "Rename".
- A rough count on 2026-12-09 found 86 more `const`/`let` declarations
  in src, tests and scripts whose whole name is one of twelve
  participles. It undercounts: it misses parameters, fields, destructured
  names, and every word outside the list.

      git grep -nE "^\s*(const|let) (observed|resumed|appended|failed|pushed|closed|started|stamped|expected|parsed|captured|seen|sent)\b" -- src tests scripts

- Nothing checks the rule. Each case so far was caught in review.

## Decided

- The sweep is wanted, and not as part of the frame rename.

## Open

- Whether to enforce the rule with a scan beside
  scripts/code-transformation/short-names.ts, run in `npm run ready`.
  Agent a265 proposed it; Anton has not answered. Without a scan the
  sweep is one-time and the names come back.
- What the scan flags. A name that is one bare participle or adjective
  (`observed`, `closed`, `live`) is clear. Undecided: a participle that
  qualifies a noun (`observedModes`, `parsedInput`), which the guideline
  allows when the phrase names what the value is; and booleans, which
  should read as predicates (`isClosed`).
- How the scan recognises a participle. Options: a word list kept in the
  script, like `KEPT_NAMES` in short-names.ts; or the `-ed` suffix plus
  a list of irregular forms (`seen`, `sent`, `done`), with an allow list
  for nouns that end in `-ed` (`seed`, `feed`, `id`).
- Whether ported files (src/tui ports from pi, listed in
  scripts/update-ports.sh) are exempt. They keep upstream's names
  (src/tui/AGENTS.md).

## A loose plan

1. Write the scan. Its output lines start with `<file>:<line>:<name>`,
   the form scripts/code-transformation/rename.ts takes.
2. Read its list with Anton and settle the open points on a sample.
3. Choose each new name by what the value holds, and apply the list with
   rename.ts. Commit the list beside the spec, so the change is reviewed
   as the list.
4. Add the scan to `npm run ready`.
