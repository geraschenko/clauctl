# Development Rules

## Verification

- Before handing work over, run `npm run ready` (formats, then runs the presubmit assertions).
- `npm run test:sdk` runs the live CLI (slow, costly, and it rewrites checked-in captures): run it after bumping the SDK or changing `tests/sdk/`; otherwise `npm run ready` suffices. To run one live file you changed, set the flag yourself: `CLAUCTL_LIVE_CLI=1 node --test tests/sdk/<file>`. The flag guards against accidental live runs, not deliberate ones.
- `npm test` sets `PI_HYPERLINKS=0`: pi-tui otherwise asks the attached tmux client whether it forwards OSC 8 links, so header rows would render as links in a hyperlink-enabled tmux and not elsewhere. Tests of the linked path set the capability themselves (`withHyperlinks` in `src/tui/components/tool-execution.test.ts`).
- `npm run knip` (part of `npm run ready`) fails on an export nothing imports, an unused file, or an unused dependency (`knip.json`). Remove the `export`, or delete the symbol when nothing in its file uses it either. A type may stay exported while its own file uses it. A barrel type export that nothing imports yet takes `/** @public */` on its specifier in the barrel when it appears in the signature of something the barrel exports that is used (`scripts/code-transformation/public-type-tags.ts`, part of `npm run ready`, rejects a tag on any other type); otherwise remove it from the barrel. Generated and ported files are excluded in `knip.json`, not edited.
- Format with `npm run fmt` (treefmt). Raw `prettier --write` ignores treefmt's excludes and reformats files the repo leaves alone.

## Permission policy: never `bypassPermissions`

No spawned claude or clauctl instance (derisk probes, `tests/sdk/`, the `scripts/tui-parity/` and `scripts/claude-tools/` harnesses) may pass `permissionMode: "bypassPermissions"` (or `allowDangerouslySkipPermissions`). Choose by whether the run needs the tool calls to actually run:

- results not needed → `permissionMode: "dontAsk"` (auto-denies anything not pre-approved);
- results needed → `permissionMode: "auto"` (classifier approves or denies; no interactive prompt).
- the permission prompt itself is under test (`tests/sdk/hook-events/`: PermissionRequest, Notification) → leave the mode unset and answer through `canUseTool`.

## Code Quality

- Every assumption about Claude Code or SDK behaviour (message shapes, tool schemas, native wording, event ordering) is pinned by an SDK test in `tests/sdk/` or a scenario in `scripts/tui-parity/`, and the code relying on it names that test.
- Before writing a helper, look for it where the shared ones are: `src/core/generated/` (`util.ts`, `text.ts`; synced from pictl, so import from it and never edit it here), and for tests the `*-fixtures.ts` file beside the type the fixture builds. `scripts/code-transformation/exported-function-names.ts` (part of `npm run ready`) fails on a top-level function named like one another file exports: import the exported one, or rename yours when it is a different thing.
- Rename a symbol with `scripts/code-transformation/rename.ts` rather than search-and-replace: it follows the symbol across files, leaves equal text alone, and refuses a new name that is already in scope. The directory's `README.md` lists the other tools and says how to write a one-off edit script.
- Minified identifiers from decompiled code belong only in the derisk findings docs, never in product code or comments.

## Stream merge

clauctl sees a session twice: as frames on the SDK query stream and as
entries in the session file, which lags. `docs/stream-merging.md`
explains how the two are merged; read it before reasoning about the
order of a frame and an entry, or about what the state holds while the
file is behind.

- Every event is a node of the merge, including one the other stream
  never carries (a result frame, a `cost-state` entry).
- A node is resolved only after every node before it on its stream is.
  So a result frame stays unresolved until the file has delivered the
  twin of each frame before it.
- A session is settled when nothing the file owes is pending. Evidence
  from the file (usage, model, session totals) counts by that rule.

## Barrels

- A barrel directory (the list is `barrelPatterns` in `eslint.config.js`) is imported from outside only through its `index.ts`. This holds for every importer: product code, tests, `tests/sdk/` and scripts. When a file outside needs a symbol the barrel lacks, export it from the barrel. A barrel directory's `*-fixtures.ts` is its second surface, for tests only. Inside the directory, siblings import each other and never their own barrel.

## Naming

- `docs/glossary.md` defines the repo's terms (event, node, resolved node, seed, history entries, notice, …) and lists the words to avoid for each. Use its terms in names, comments, docs and reports. Before coining a word for a concept, look there; when work names a new concept or renames one, update the glossary in the same change (`docs/AGENTS.md`, "The glossary").
- Generic words that collide in this codebase: `model` (the assistant model, `SessionModel`, `QueueModel`) and `state` (`AgentState`).
- An id is typed by its role (`src/core/ids.ts`): `SessionId`, `NodeId` (a stream-merge node) and `EntryId` (accepted wherever a `NodeId` is). Only that file's functions brand a value; tests use `src/core/id-fixtures.ts`.
- Our names say `entryId`, `nodeId`, `sessionId`. "uuid" stays only in names the SDK or the session file defines (`entry.uuid`, `parentUuid`), names about a uuid's text form (`UUID_PATTERN`), and values typed plain `UUID`.
- A type named `…View` has a method named `render` returning its rendering; parsed data is a part, not a view. Transcript views and who may use entry rows: `src/view/AGENTS.md`.
- Directory instructions go in `AGENTS.md`; `npm run ready` symlinks `CLAUDE.md` to it (`scripts/normalize-agent-files.sh`).

## User Override

If the user's instructions conflict with any rule in this document, ask for explicit confirmation before overriding. Only then execute their instructions.
