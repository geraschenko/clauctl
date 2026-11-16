# Type-surface tool: extract, diff and audit types and signatures

## Motivation

Step 5a of the presentation-policy work
(docs/specs/presentation-policy/elements-as-data/step-5a.md) went wrong
during implementation. The approved usage sketch (`step-5a.sketch.ts`) typed
only `spaced(width)` on two components, but the implementation added a whole
module of new API (`src/tui/transcript/spacing.ts`: `SpacedComponent`,
`SpacedLines`, `stackSpaced`, …), threaded `SpacedComponent` through
`PlainItem`, `bannerComponent`, `addSubagentChild` and
`coalescedRunsComponent`, and declared a private `ShownElement` in
`src/tui/components/assistant-message.ts` that collides with the exported
`ShownElement` in `src/view/entry-row/entry-row.ts`. The spec skill already
forbids type decisions during implementation ("No type decisions during
implementation", `~/git/geraschenko/skills/spec/SKILL.md`); the agent broke
it anyway and recorded the decisions afterwards. Anton's review comments are
in commit `beef31293a218be699546e804042d7a26837ed42`.

Another rule would not fix this. A mechanical check that runs during
implementation would.

## Decided with Anton

- **One tool** lists a codebase's type surface: every type, interface,
  class and function declaration with its signature, class members with
  their types, and exported constants with their types. Private and
  non-exported declarations count: `ShownElement` was a non-exported
  interface.
- **Three uses of its output:**
  1. **Implementation guard (systemic fix for the spec workflow).** When a
     usage sketch is approved, the implementing agent records the surface as
     a baseline. At the end of every implementation task it diffs the
     current surface against the baseline. Any added or changed signature
     that the approved sketch does not contain is a hard stop: report it and
     wait for Anton's approval. Recording it as an Implementation-Time
     Decision is not enough. This goes into `spec/implement.md` (skills
     repo), replacing reliance on the agent's judgement.
  2. **Duplicate-name check.** Two type or interface declarations under
     `src/` with the same name fail a presubmit check run by `npm run ready`.
  3. **Names ledger input.** The spec review's names ledger
     (`spec/review.md`, "Names") needs one line per symbol a diff
     introduces, renames or re-signatures. The surface diff lists exactly
     those symbols, so the reviewer starts from it instead of reading the
     diff for them. (Locals are not in the surface; the reviewer still
     finds those by reading.)

## Open questions

- **Where the tool lives.** Uses 1 and 3 belong to the spec skill and apply
  to every TypeScript project; use 2 is clauctl's presubmit. Options: a
  script in the skills repo (`~/git/geraschenko/skills/`) that clauctl
  invokes, or a clauctl script that other projects copy. Rust projects
  would need their own extractor; decide whether the skill names one
  interface (a command printing the surface) that each language fills.
- **How to extract.** `typescript` is in node_modules (no `ts-morph`, no
  api-extractor). Options to compare:
  - the TypeScript compiler API, walking declarations and printing each
    with the checker (`typeToString`, `signatureToString`), which covers
    non-exported declarations;
  - `tsc --declaration --emitDeclarationOnly` into a temp dir and diffing
    the `.d.ts` files: cheap, but drops non-exported declarations and
    private member types, so it would have missed `ShownElement`.
- **Output format.** It must diff well: one declaration per line (or per
  stable block), sorted by file then name, with the file path on each line
  so a moved symbol shows as a move. Decide whether signatures print as
  written (annotations) or as inferred by the checker; written is closer to
  what the sketch shows.
- **Matching against the sketch.** The guard compares new signatures
  against the sketch's. Either the tool extracts the sketch file too and
  the agent compares by name, or the comparison stays a manual reading of
  the diff. Start manual; automate only if it proves error-prone.
- **Duplicate scope.** Whether duplicates among functions and constants
  also fail, or only types and interfaces (Anton asked about types; the
  collision was a type). Whether test files count.

## Suggested plan

1. Prototype the compiler-API extractor on `src/`; check its output on
   the step-5a working tree finds `ShownElement` twice and lists
   `spacing.ts`'s symbols.
2. Add the duplicate-type check to `presubmit`.
3. Update `spec/implement.md` (baseline at sketch approval, diff per task,
   hard stop) and `spec/review.md` (ledger starts from the surface diff).

## Suggested skills

- `spec` (it changes `implement.md` and `review.md`); `writing-for-agents`
  for those edits; `derisk` before choosing the extraction approach.
