# Audit of comments and prose

Anton, reviewing 190b (commit ebde4130, `TDC:` in
src/core/protocol/agent-event.ts): "I think we may need to do an audit
of all the comments and prose in this repo. I really don't want to set a
precedent that unclear writing is okay."

What the review found, as patterns (examples in that commit's `TDC:`
comments):

- A sentence the reader cannot parse on first read: several clauses
  joined by colons, semicolons and parentheticals.
- A doc comment that lists the symbol's callers or prescribes its use,
  instead of saying what it does.
- A comment that restates the code beside it and can drift from it.
- A detail documented as if it were a contract (`resolvedNodeEvents`,
  "query first").

Decided: the comments the 190b diff added are fixed in its cleanup
(docs/specs/presentation-policy/elements-as-data/step-6a-subscribe-with-history-cleanup.md,
task 4). The repo-wide audit is this follow-up.

Open questions:

- Scope and order: src doc comments first, or docs/ first.
- How to split it so each piece is reviewable (per directory).
- Whether an agent can judge its own prose; a fresh-context reader that
  reports each sentence it had to read twice may do better.
