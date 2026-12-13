import { entryIdN } from "../core/id-fixtures.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTree } from "../core/tree/build-tree.ts";
import { toContextTree } from "../core/tree/context-tree.ts";
import { entriesById, type SessionEntry } from "../core/session/file.ts";
import type { SnapshotDocument } from "./input.ts";
import { formatSnapshotDocument } from "./tree.ts";
import { treeLines } from "../view/tree/index.ts";
import {
  atMostOneLineSource,
  DEFAULT_SOURCE,
  parseShow,
} from "../view/presentation-policy/index.ts";
import type { ToolCall } from "../core/session/track-tool-calls.ts";
import { PLAIN_STYLE } from "../view/style/index.ts";
import {
  assistantEntry,
  nonHumanUserEntry,
  userEntry,
} from "../core/session/entry-fixtures.ts";

/** `--show` arguments: every element at one-line, and today's user-only
 *  view. */
const ALL = ["*=one-line"];
const USER_ONLY = ["*=hidden", "prompt=one-line", "compact-summary=one-line"];

interface RenderOptions {
  /** `--show` arguments (default: conversation). */
  show?: readonly string[];
  fullTree?: boolean;
  width?: number;
  sizes?: boolean;
  /** `--show` applies as given (rows carry bodies at their levels). */
  bodies?: boolean;
}

/** formatSnapshotDocument with every source rounded to one-line, so rows
 *  carry no bodies; sizes off unless asked, so the geometry and label
 *  tests read as rows. */
function render(input: SnapshotDocument, options: RenderOptions = {}): string {
  return formatSnapshotDocument(input, {
    presentationPolicy: [
      atMostOneLineSource(DEFAULT_SOURCE),
      ...(options.show ?? ["conversation"])
        .map(parseShow)
        .map((source) =>
          options.bodies === true ? source : atMostOneLineSource(source),
        ),
    ],
    fullTree: options.fullTree ?? false,
    width: options.width ?? 100,
    omitUuids: false,
    sizes: options.sizes ?? false,
  });
}

// --- ordering, geometry ----------------------------------------------------------
// Exact connector geometry is renderdag's (docs/specs/tree-presentation.md);
// these pin its actual output.

test("a fork renders chronologically with the active chain in column 0", () => {
  const input: SnapshotDocument = {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Start" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "First branch",
        parentUuid: entryIdN(1),
      }),
      userEntry({
        uuid: entryIdN(3),
        text: "Second branch",
        parentUuid: entryIdN(1),
      }),
      assistantEntry({
        uuid: entryIdN(4),
        text: "active leaf",
        parentUuid: entryIdN(3),
      }),
    ],
    leaf: { entryId: entryIdN(4) },
  };
  assert.equal(
    render(input),
    "❯    00000001 Start\n" +
      "├─╮\n" +
      "│ ●  00000002 First branch\n" +
      "❯  00000003 Second branch\n" +
      "●  00000004 active leaf\n" +
      `[cursor: ${entryIdN(4)}]\n`,
  );
});

// The leaf rewound to a row with children: the active chain ends there,
// column 0 is reserved below it (terminator + padding), both branches
// move right.
test("a leaf with children keeps column 0 empty below it", () => {
  const input: SnapshotDocument = {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Start" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "First branch",
        parentUuid: entryIdN(1),
      }),
      userEntry({
        uuid: entryIdN(3),
        text: "Second branch",
        parentUuid: entryIdN(1),
      }),
      assistantEntry({
        uuid: entryIdN(4),
        text: "active leaf",
        parentUuid: entryIdN(3),
      }),
    ],
    leaf: { entryId: entryIdN(1) },
  };
  assert.equal(
    render(input),
    "❯      00000001 Start\n" +
      "├─┬─╮\n" +
      "│ │ │\n" +
      "~ │ │\n" +
      "  │ │\n" +
      "  ● │  00000002 First branch\n" +
      "    ❯  00000003 Second branch\n" +
      "    ●  00000004 active leaf\n" +
      `[cursor: ${entryIdN(1)}]\n`,
  );
});

// The active root takes column 0 even when it is not the first root; with
// no leaf, renderdag separates two unconnected one-line rows with a blank
// filler line.
test("multiple roots: the active root is column 0", () => {
  const entries = [
    userEntry({ uuid: entryIdN(1), text: "root one" }),
    userEntry({ uuid: entryIdN(2), text: "root two" }),
  ];
  assert.equal(
    render({ entries, leaf: { entryId: entryIdN(2) } }),
    "  ❯  00000001 root one\n" +
      "❯  00000002 root two\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
  assert.equal(
    render({ entries, leaf: null }),
    "❯  00000001 root one\n" + "\n" + "❯  00000002 root two\n[cursor: null]\n",
  );
});

test("a boundary and its summary render off the active path", () => {
  const boundaryEntryId = entryIdN(3);
  const input: SnapshotDocument = {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Set up the build" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "Build green",
        parentUuid: entryIdN(1),
      }),
      userEntry({
        uuid: entryIdN(4),
        text: "Fix the first failure",
        parentUuid: entryIdN(2),
      }),
      assistantEntry({
        uuid: entryIdN(5),
        text: "Fixed",
        parentUuid: entryIdN(4),
      }),
      {
        uuid: boundaryEntryId,
        parentUuid: null,
        logicalParentUuid: entryIdN(2),
        type: "system",
        subtype: "compact_boundary",
        compactMetadata: { preTokens: 42_000 },
      },
      {
        ...userEntry({
          uuid: entryIdN(6),
          text: "Earlier we set up the build",
          parentUuid: boundaryEntryId,
        }),
        isCompactSummary: true,
      },
    ],
    leaf: { entryId: entryIdN(5) },
  };
  assert.equal(
    render(input),
    "❯  00000001 Set up the build\n" +
      "●    00000002 Build green\n" +
      "├─╮\n" +
      "❯ │  00000004 Fix the first failure\n" +
      "● │  00000005 Fixed\n" +
      "  ═  00000003 context compacted (42k tokens)\n" +
      "  □  00000006 Earlier we set up the build\n" +
      `[cursor: ${entryIdN(5)}]\n`,
  );
});

// --- boundary linearization ----------------------------------------------------

/** Summary-less boundary preserving [1, 2] — a pure rewind to 2 — with
 *  the leaf on the relinked occurrence: the boundary reproduces raw 2's
 *  context, so it has no display row. */
function hiddenBoundarySession(): SnapshotDocument {
  const boundaryEntryId = entryIdN(3);
  return {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Start" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "Reply",
        parentUuid: entryIdN(1),
      }),
      {
        uuid: boundaryEntryId,
        parentUuid: null,
        logicalParentUuid: entryIdN(2),
        type: "system",
        subtype: "compact_boundary",
        compactMetadata: {
          preTokens: 1000,
          preservedMessages: {
            anchorUuid: boundaryEntryId,
            uuids: [entryIdN(1), entryIdN(2)],
          },
        },
      },
    ],
    leaf: { entryId: entryIdN(2), viaBoundary: boundaryEntryId },
  };
}

// A pure rewind has no row; the relinked leaf's chain ends on the branch
// point (the raw row), and the tree reads as a plain linear conversation.
test("a hidden boundary's relinked leaf ends the chain on its representative raw row", () => {
  assert.equal(
    render(hiddenBoundarySession()),
    "❯  00000001 Start\n" +
      "●  00000002 Reply\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

// `raw` mode is buildTree's output verbatim: the boundary roots its
// relinked block (marked `~` before the uuid), which carries the active
// chain.
test("raw mode shows the boundary block with ~ on relinked rows", () => {
  assert.equal(
    render(hiddenBoundarySession(), { fullTree: true, show: ALL }),
    "❯  00000001 Start\n" +
      "●  00000002 Reply\n" +
      "═  00000003 context compacted (1.0k tokens)\n" +
      "❯  ~00000001 Start\n" +
      "●  ~00000002 Reply\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

// The current-leaf exemption holds under every presentation policy.
test("a hidden representative leaf row shows at one-line", () => {
  const output = render(hiddenBoundarySession(), { show: USER_ONLY });
  assert.equal(
    output,
    "❯  00000001 Start\n" +
      "●  00000002 Reply\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

// End-to-end over loadedContext (the get-entries handler's leaf
// composition): a fresh up_to compaction renders linear, the chain ends on
// the summary row (the hidden relinked leaf's visible row), and the cursor
// line keeps the true leaf uuid — chain end and cursor uuid legitimately
// differ.
test("a compacted session renders linear with the chain ending on the summary", () => {
  const start = userEntry({ uuid: entryIdN(1), text: "Start" });
  const reply = assistantEntry({
    uuid: entryIdN(2),
    text: "Reply",
    parentUuid: entryIdN(1),
  });
  const boundary: SessionEntry = {
    uuid: entryIdN(3),
    parentUuid: null,
    logicalParentUuid: entryIdN(2),
    type: "system",
    subtype: "compact_boundary",
    compactMetadata: {
      preTokens: 2000,
      preservedMessages: { anchorUuid: entryIdN(4), uuids: [entryIdN(2)] },
    },
  };
  const summary: SessionEntry = {
    ...userEntry({
      uuid: entryIdN(4),
      text: "Earlier: a reply",
      parentUuid: entryIdN(3),
    }),
    isCompactSummary: true,
  };
  const failOnInvalid = (message: string): never => {
    throw new Error(`unexpected onInvalid: ${message}`);
  };
  const entries = [start, reply, boundary, summary];
  const input: SnapshotDocument = {
    entries,
    leaf: toContextTree(buildTree(entries, failOnInvalid), entriesById(entries))
      .leaf,
  };
  assert.equal(
    render(input, { show: ALL }),
    "❯  00000001 Start\n" +
      "●  00000002 Reply\n" +
      "═  00000003 context compacted (2.0k tokens)\n" +
      "□  00000004 Earlier: a reply\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

/** docs/specs/tree-presentation.md's up_to example: a compaction mid-way through a linear
 *  conversation with a follow-up turn. */
function upToSession(): SnapshotDocument {
  const boundary: SessionEntry = {
    uuid: entryIdN(6),
    parentUuid: null,
    logicalParentUuid: entryIdN(2),
    type: "system",
    subtype: "compact_boundary",
    compactMetadata: {
      preTokens: 3000,
      preservedMessages: {
        anchorUuid: entryIdN(3),
        uuids: [entryIdN(4), entryIdN(5)],
      },
    },
  };
  const input: SnapshotDocument = {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Start" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "First reply",
        parentUuid: entryIdN(1),
      }),
      userEntry({
        uuid: entryIdN(4),
        text: "Continue",
        parentUuid: entryIdN(2),
      }),
      assistantEntry({
        uuid: entryIdN(5),
        text: "Second reply",
        parentUuid: entryIdN(4),
      }),
      boundary,
      {
        ...userEntry({
          uuid: entryIdN(3),
          text: "Earlier: setup",
          parentUuid: entryIdN(6),
        }),
        isCompactSummary: true,
      },
      userEntry({
        uuid: entryIdN(7),
        text: "After compaction",
        parentUuid: entryIdN(5),
      }),
    ],
    leaf: { entryId: entryIdN(7) },
  };
  return input;
}

// Display mode: one straight chain, each occurrence exactly once.
test("an up_to compaction with a follow-up turn renders as one linear chain", () => {
  assert.equal(
    render(upToSession()),
    "❯  00000001 Start\n" +
      "●  00000002 First reply\n" +
      "❯  00000004 Continue\n" +
      "●  00000005 Second reply\n" +
      "═  00000006 context compacted (3.0k tokens)\n" +
      "□  00000003 Earlier: setup\n" +
      "❯  00000007 After compaction\n" +
      `[cursor: ${entryIdN(7)}]\n`,
  );
});

// Raw mode (success criterion 6): the relinked block appears right after
// its summary row, connected under it; the file's raw 4 and 5 keep their
// place under 2, ending that column.
test("raw mode shows the up_to block connected under its summary row", () => {
  assert.equal(
    render(upToSession(), { fullTree: true, show: ALL }),
    "❯  00000001 Start\n" +
      "●    00000002 First reply\n" +
      "├─╮\n" +
      "│ ❯  00000004 Continue\n" +
      "│ ●  00000005 Second reply\n" +
      "═  00000006 context compacted (3.0k tokens)\n" +
      "□  00000003 Earlier: setup\n" +
      "❯  ~00000004 Continue\n" +
      "●  ~00000005 Second reply\n" +
      "❯  00000007 After compaction\n" +
      `[cursor: ${entryIdN(7)}]\n`,
  );
});

// From-shape boundary with a summary (a native shape; clauctl no longer
// writes it): the list reproduces raw 2's context, so the boundary has no
// row and the summary — whose single occurrence is raw, placed under the
// relinked tail by the anchor-child rule — forks off the rewind target
// with no `~`.
test("a from-shape summary row renders under the rewind target without ~", () => {
  const boundaryEntryId = entryIdN(6);
  const input: SnapshotDocument = {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Start" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "First reply",
        parentUuid: entryIdN(1),
      }),
      userEntry({
        uuid: entryIdN(4),
        text: "Abandoned",
        parentUuid: entryIdN(2),
      }),
      assistantEntry({
        uuid: entryIdN(5),
        text: "Abandoned reply",
        parentUuid: entryIdN(4),
      }),
      {
        uuid: boundaryEntryId,
        parentUuid: null,
        logicalParentUuid: entryIdN(5),
        type: "system",
        subtype: "compact_boundary",
        compactMetadata: {
          preTokens: 4000,
          preservedMessages: {
            anchorUuid: boundaryEntryId,
            uuids: [entryIdN(1), entryIdN(2)],
          },
        },
      },
      {
        ...userEntry({
          uuid: entryIdN(7),
          text: "Recap of the abandoned tail",
          parentUuid: boundaryEntryId,
        }),
        isCompactSummary: true,
      },
      userEntry({
        uuid: entryIdN(8),
        text: "New direction",
        parentUuid: entryIdN(7),
      }),
    ],
    leaf: { entryId: entryIdN(8) },
  };
  assert.equal(
    render(input),
    "❯  00000001 Start\n" +
      "●    00000002 First reply\n" +
      "├─╮\n" +
      "│ ❯  00000004 Abandoned\n" +
      "│ ●  00000005 Abandoned reply\n" +
      "□  00000007 Recap of the abandoned tail\n" +
      "❯  00000008 New direction\n" +
      `[cursor: ${entryIdN(8)}]\n`,
  );
});

// --- filters --------------------------------------------------------------------

function toolSession(): SnapshotDocument {
  const toolUse: SessionEntry = {
    uuid: entryIdN(2),
    parentUuid: entryIdN(1),
    type: "assistant",
    message: {
      usage: {},
      id: "msg_106",
      role: "assistant",
      content: [{ type: "tool_use", id: "toolu_01", name: "Bash", input: {} }],
      stop_reason: "tool_use",
    },
  };
  const toolResult: SessionEntry = {
    uuid: entryIdN(3),
    parentUuid: entryIdN(2),
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_01", content: "ok" },
      ],
    },
  };
  return {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Run a tool" }),
      toolUse,
      toolResult,
      assistantEntry({
        uuid: entryIdN(4),
        text: "Done",
        parentUuid: entryIdN(3),
      }),
    ],
    leaf: { entryId: entryIdN(4) },
  };
}

/** toolSession with a two-line PostToolUse context on its call. */
function hookContextSession(): SnapshotDocument {
  const session = toolSession();
  const hookContext: SessionEntry = {
    uuid: entryIdN(5),
    parentUuid: entryIdN(3),
    type: "attachment",
    attachment: {
      type: "hook_additional_context",
      content: ["lint passed\nno warnings"],
      hookName: "PostToolUse:Bash",
      hookEvent: "PostToolUse",
      toolUseID: "toolu_01",
    },
  } as unknown as SessionEntry;
  return { entries: [...session.entries, hookContext], leaf: session.leaf };
}

test("a call's hook row shows at most at its call row's level; a hidden call hides it", () => {
  const capped = render(hookContextSession(), {
    show: ["*=one-line", "hook:*:context=expanded"],
    bodies: true,
  });
  assert.match(capped, /00000005 PostToolUse:Bash: lint passed no warnings$/mu);
  assert.doesNotMatch(capped, /^ +no warnings$/mu, "no expanded body");
  const callHidden = render(hookContextSession(), {
    show: ["*=one-line", "tool:*=hidden", "hook:*:context=expanded"],
    bodies: true,
  });
  assert.doesNotMatch(callHidden, /00000005/u);
});

test("conversation hides tool traffic and re-attaches visible descendants", () => {
  assert.equal(
    render(toolSession()),
    "❯  00000001 Run a tool\n" +
      "●  00000004 Done\n" +
      `[cursor: ${entryIdN(4)}]\n`,
  );
});

// The leaf exemption keeps the tool call visible; as a leaf with a child
// it gets the reserved column below it.
test("a tool-only assistant that is the current leaf stays visible", () => {
  const input = toolSession();
  input.leaf = { entryId: entryIdN(2) };
  assert.equal(
    render(input),
    "❯  00000001 Run a tool\n" +
      "▸    00000002 Bash\n" +
      "├─╮\n" +
      "│ │\n" +
      "~ │\n" +
      "  │\n" +
      "  ●  00000004 Done\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

test("a hidden tool_result leaf shows at one-line", () => {
  const input = toolSession();
  input.leaf = { entryId: entryIdN(3) };
  assert.equal(
    render(input),
    "❯  00000001 Run a tool\n" +
      "⤷    00000003 Bash → ok\n" +
      "├─╮\n" +
      "│ │\n" +
      "~ │\n" +
      "  │\n" +
      "  ●  00000004 Done\n" +
      `[cursor: ${entryIdN(3)}]\n`,
  );
});

test("user-only shows only user entries with text, and the current leaf", () => {
  assert.equal(
    render(toolSession(), { show: USER_ONLY }),
    "❯  00000001 Run a tool\n" +
      "●  00000004 Done\n" +
      `[cursor: ${entryIdN(4)}]\n`,
  );
});

test("all shows every node, with the tool call and result glyphs", () => {
  assert.equal(
    render(toolSession(), { show: ALL }),
    "❯  00000001 Run a tool\n" +
      "▸  00000002 Bash\n" +
      "⤷  00000003 Bash → ok\n" +
      "●  00000004 Done\n" +
      `[cursor: ${entryIdN(4)}]\n`,
  );
});

test("size column: char counts right-aligned at the width on every row", () => {
  assert.equal(
    render(toolSession(), { show: ALL, width: 40, sizes: true }),
    "❯  00000001 Run a tool                10\n" +
      "▸  00000002 Bash\n" +
      "⤷  00000003 Bash → ok                  2\n" +
      "●  00000004 Done                       4\n" +
      `[cursor: ${entryIdN(4)}]\n`,
  );
});

test("conversation hides isMeta user entries", () => {
  const input: SnapshotDocument = {
    entries: [
      {
        ...nonHumanUserEntry({ uuid: entryIdN(1), text: "meta text" }),
        isMeta: true,
      },
      userEntry({
        uuid: entryIdN(2),
        text: "real text",
        parentUuid: entryIdN(1),
      }),
    ],
    leaf: { entryId: entryIdN(2) },
  };
  assert.equal(
    render(input),
    "❯  00000002 real text\n" + `[cursor: ${entryIdN(2)}]\n`,
  );
});

/** A 2.1.258 session as the CLI writes a `/compact` invocation: the command
 *  echo and its stdout are user entries with text and no `origin`; the
 *  summary is admitted by isCompactSummary. */
function commandEchoSession(): SnapshotDocument {
  return {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Start" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "Reply",
        parentUuid: entryIdN(1),
      }),
      nonHumanUserEntry({
        uuid: entryIdN(3),
        text: "<command-name>/compact</command-name>",
        parentUuid: entryIdN(2),
      }),
      nonHumanUserEntry({
        uuid: entryIdN(4),
        text: "<local-command-stdout>Compacted</local-command-stdout>",
        parentUuid: entryIdN(3),
      }),
      {
        ...nonHumanUserEntry({
          uuid: entryIdN(5),
          text: "recap",
          parentUuid: entryIdN(4),
        }),
        isCompactSummary: true,
      },
      userEntry({
        uuid: entryIdN(6),
        text: "Continue",
        parentUuid: entryIdN(5),
      }),
      assistantEntry({
        uuid: entryIdN(7),
        text: "Sure",
        parentUuid: entryIdN(6),
      }),
    ],
    leaf: { entryId: entryIdN(7) },
  };
}

test("command echoes draw ◌ under all and vanish under conversation and user-only", () => {
  assert.equal(
    render(commandEchoSession(), { show: ALL }),
    "❯  00000001 Start\n" +
      "●  00000002 Reply\n" +
      "◌  00000003 /compact\n" +
      "◌  00000004 Compacted\n" +
      "□  00000005 recap\n" +
      "❯  00000006 Continue\n" +
      "●  00000007 Sure\n" +
      `[cursor: ${entryIdN(7)}]\n`,
  );
  assert.equal(
    render(commandEchoSession()),
    "❯  00000001 Start\n" +
      "●  00000002 Reply\n" +
      "□  00000005 recap\n" +
      "❯  00000006 Continue\n" +
      "●  00000007 Sure\n" +
      `[cursor: ${entryIdN(7)}]\n`,
  );
  assert.equal(
    render(commandEchoSession(), { show: USER_ONLY }),
    "❯  00000001 Start\n" +
      "□  00000005 recap\n" +
      "❯  00000006 Continue\n" +
      "●  00000007 Sure\n" +
      `[cursor: ${entryIdN(7)}]\n`,
  );
});

// --- glyphs and summaries ----------------------------------------------------------

/** Renders a single-entry snapshot under `all` and returns its row minus
 *  the uuid column: "<glyph>  <summary>". */
function summaryOf(entry: SessionEntry): string {
  const output = render(
    { entries: [{ ...entry, uuid: entryIdN(1) }], leaf: null },
    { show: ALL },
  );
  return output.split("\n")[0]!.replace("00000001 ", "");
}

test("an empty command output's row and body show (no output)", () => {
  const entries = [
    nonHumanUserEntry({
      uuid: entryIdN(1),
      text: "<command-name>/login</command-name>",
    }),
    nonHumanUserEntry({
      uuid: entryIdN(2),
      text: "<local-command-stdout></local-command-stdout>",
      parentUuid: entryIdN(1),
    }),
  ];
  assert.equal(
    render({ entries, leaf: { entryId: entryIdN(2) } }, { show: ALL }),
    "◌  00000001 /login\n" +
      "◌  00000002 (no output)\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
  assert.equal(
    render(
      { entries, leaf: { entryId: entryIdN(2) } },
      { show: ["*=collapsed"], bodies: true },
    ),
    "◌  00000001 /login\n" +
      "◌  00000002 ⤷  (no output)\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

test("summary: user text, compact summary, tool results", () => {
  assert.equal(
    summaryOf(userEntry({ uuid: entryIdN(1), text: "hi\nthere" })),
    "❯  hi there",
  );
  assert.equal(
    summaryOf({
      ...nonHumanUserEntry({ uuid: entryIdN(1), text: "meta text" }),
      isMeta: true,
    }),
    "◌  meta text",
  );
  assert.equal(
    summaryOf(
      nonHumanUserEntry({
        uuid: entryIdN(1),
        text: "<command-name>/x</command-name>",
      }),
    ),
    "◌  /x",
  );
  assert.equal(
    summaryOf({
      ...userEntry({ uuid: entryIdN(1), text: "recap" }),
      isCompactSummary: true,
    }),
    "□  recap",
  );
  const result = (isError: boolean): SessionEntry => ({
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_unknown",
          content: "output",
          ...(isError && { is_error: true }),
        },
      ],
    },
  });
  assert.equal(summaryOf(result(false)), "⤷  tool → output");
  assert.equal(summaryOf(result(true)), "✗  tool → error: output");
});

test("summary: attachments carry their type and the attachment view's text", () => {
  const attachment = (payload: Record<string, unknown>): SessionEntry => ({
    type: "attachment",
    attachment: payload,
  });
  assert.equal(
    summaryOf(
      attachment({
        type: "total_tokens_reminder",
        text: "<total_tokens>14973970 tokens left</total_tokens>",
      }),
    ),
    "⎘  total_tokens_reminder: 14973970 tokens left",
  );
  assert.equal(
    summaryOf(attachment({ type: "file", displayPath: "src/a.ts" })),
    "⎘  file: src/a.ts",
  );
  assert.equal(
    summaryOf(attachment({ type: "brand_new", detail: 7 })),
    '⎘  brand_new: {"type":"brand_new","detail":7}',
  );
  assert.equal(
    summaryOf(attachment({ type: "date_change" })),
    "⎘  date_change",
  );
});

test("summary: tool calls carry the tool header", () => {
  const call = (name: string, input: unknown): SessionEntry => ({
    type: "assistant",
    cwd: "/repo",
    message: {
      usage: {},
      id: "msg_107",
      role: "assistant",
      content: [{ type: "tool_use", id: "t1", name, input }],
      stop_reason: "tool_use",
    },
  });
  assert.equal(
    summaryOf(call("Bash", { description: "List files", command: "ls\n-la" })),
    "▸  Bash(List files)",
  );
  assert.equal(summaryOf(call("Bash", { command: "ls" })), "▸  Bash(ls)");
  assert.equal(
    summaryOf(
      call("Read", { file_path: "/repo/src/a.ts", offset: 3, limit: 2 }),
    ),
    "▸  Read(src/a.ts:3-4)",
  );
  assert.equal(
    summaryOf(call("WebSearch", { query: "q" })),
    '▸  Web Search("q")',
  );
  assert.equal(
    summaryOf(call("Grep", "not a record")),
    "▸  Grep(not a record)",
  );
});

test("summary: assistant parts, abnormal stop_reason, no content", () => {
  assert.equal(
    summaryOf({
      type: "assistant",
      message: {
        usage: {},
        role: "assistant",
        id: "msg_1",
        content: [
          { type: "thinking", thinking: "hmm" },
          { type: "tool_use", id: "t1", name: "Read", input: {} },
          { type: "text", text: "Looking." },
        ],
        stop_reason: "tool_use",
      },
    }),
    "▸  (Thought) hmm",
  );
  assert.equal(
    summaryOf({
      type: "assistant",
      message: {
        usage: {},
        role: "assistant",
        id: "msg_2",
        content: [],
        stop_reason: "refusal",
      },
    }),
    "●  [refusal]",
  );
  assert.equal(
    summaryOf({
      type: "assistant",
      message: {
        stop_reason: null,
        usage: {},
        role: "assistant",
        id: "msg_3",
        content: [],
      },
    }),
    // An empty message renders its empty text: the row is the uuid alone.
    "●  00000001",
  );
  // Above one-line an empty text renders no lines: the row is the same.
  assert.equal(
    render(
      {
        entries: [
          {
            uuid: entryIdN(1),
            type: "assistant",
            message: {
              stop_reason: null,
              usage: {},
              role: "assistant",
              id: "msg_4",
              content: [],
            },
          },
        ],
        leaf: null,
      },
      { show: ["*=hidden", "assistant-text=collapsed"], bodies: true },
    ).split("\n")[0],
    "●  00000001",
  );
});

test("summary: boundary token count and generic types", () => {
  assert.equal(
    summaryOf({
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: { preTokens: 123_456 },
    }),
    "═  context compacted (123k tokens)",
  );
  assert.equal(
    summaryOf({ type: "system", subtype: "compact_boundary" }),
    "═  context compacted",
  );
  assert.equal(summaryOf({ type: "attachment" }), "⎘  attachment");
  assert.equal(
    summaryOf({ type: "system", subtype: "informational" }),
    "·  system: informational",
  );
});

// --- width, edge cases ------------------------------------------------------------

test("width truncates the label ahead of the size column", () => {
  const input: SnapshotDocument = {
    entries: [
      userEntry({
        uuid: entryIdN(1),
        text: "a question that runs well past the width",
      }),
    ],
    leaf: { entryId: entryIdN(1) },
  };
  const output = render(input, { width: 24, sizes: true });
  assert.equal(output.split("\n")[0], "❯  00000001 a questi… 40");
  assert.ok(
    output
      .trimEnd()
      .split("\n")
      .every((line) => [...line].length <= 24 || line.startsWith("[cursor")),
  );
});

test("an empty snapshot renders just the cursor line", () => {
  assert.equal(render({ entries: [], leaf: null }), "[cursor: null]\n");
});

test("a leaf matching no occurrence renders no chain but keeps the cursor", () => {
  const input: SnapshotDocument = {
    entries: [userEntry({ uuid: entryIdN(1), text: "hello" })],
    leaf: { entryId: entryIdN(9) },
  };
  assert.equal(
    render(input),
    "❯  00000001 hello\n" + `[cursor: ${entryIdN(9)}]\n`,
  );
});

test("a duplicated raw uuid renders once, silently (first-wins)", () => {
  // Re-persisted copies are a legal CLI file shape (see
  // docs/derisk/cli-history-repersistence/FINDINGS.md).
  const entry = userEntry({ uuid: entryIdN(1), text: "hello" });
  assert.equal(
    render({ entries: [entry, { ...entry }], leaf: null }),
    "❯  00000001 hello\n[cursor: null]\n",
  );
});

test("a steered prompt's queued_command attachment is a ❯ row with the prompt as label", () => {
  const steered: SessionEntry = {
    uuid: entryIdN(3),
    parentUuid: entryIdN(2),
    type: "attachment",
    attachment: {
      type: "queued_command",
      prompt: "also say\nQUEUED",
      source_uuid: entryIdN(9),
    },
  };
  const otherAttachment: SessionEntry = {
    uuid: entryIdN(4),
    parentUuid: entryIdN(3),
    type: "attachment",
    attachment: { type: "total_tokens_reminder" },
  };
  const input: SnapshotDocument = {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "ask" }),
      assistantEntry({
        uuid: entryIdN(2),
        text: "working",
        parentUuid: entryIdN(1),
      }),
      steered,
      otherAttachment,
      assistantEntry({
        uuid: entryIdN(5),
        text: "done",
        parentUuid: entryIdN(4),
      }),
    ],
    leaf: { entryId: entryIdN(5) },
  };
  for (const show of [["conversation"], USER_ONLY]) {
    const rows = render(input, { show }).split("\n");
    assert.ok(rows.includes("❯  00000003 also say QUEUED"), show.join(" "));
    assert.ok(!rows.some((row) => row.includes("00000004")), show.join(" "));
  }
  assert.ok(render(input, { show: ALL }).includes("⎘  00000004"));
});

// --- treeLines (the /tree rendering) ----------------------------------------------

test("treeLines omitUuid drops the uuid column and the ~ marker", () => {
  const boundaryEntryId = entryIdN(2);
  const entries: SessionEntry[] = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    {
      uuid: boundaryEntryId,
      parentUuid: null,
      logicalParentUuid: entryIdN(1),
      type: "system",
      subtype: "compact_boundary",
      compactMetadata: {
        preservedMessages: {
          anchorUuid: boundaryEntryId,
          uuids: [entryIdN(1)],
        },
      },
    },
  ];
  const byEntryId = entriesById(entries);
  const fullTree = buildTree(entries, () => {});
  const toolCalls = new Map<string, ToolCall>();
  const labels = (omitUuids: boolean): string[] =>
    treeLines(fullTree, byEntryId, null, toolCalls, {
      levelOf: () => "one-line",
      style: PLAIN_STYLE,
      width: 100,
      omitUuids,
      sizes: false,
    })
      .filter((line) => line.kind === "node")
      .map((line) => `${line.glyph} ${line.label}`);
  assert.deepEqual(labels(false), [
    "❯ 00000001 hello",
    "═ 00000002 context compacted",
    "❯ ~00000001 hello",
  ]);
  // Relinked rows are told apart by rowId (the sink dims the glyph).
  assert.deepEqual(labels(true), ["❯ hello", "═ context compacted", "❯ hello"]);
});

test("treeLines rejects a row preceding its parent", () => {
  const entries = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    userEntry({ uuid: entryIdN(2), text: "reply", parentUuid: entryIdN(1) }),
  ];
  const outOfOrder = new Map<string, string | null>([
    [entryIdN(2), entryIdN(1)],
    [entryIdN(1), null],
  ]);
  assert.throws(
    () =>
      treeLines(outOfOrder, entriesById(entries), null, new Map(), {
        levelOf: () => "one-line",
        style: PLAIN_STYLE,
        width: 100,
        omitUuids: false,
        sizes: false,
      }),
    /precedes its parent/,
  );
});

// --- presentation policy -----------------------------------------------------------

/** Prompt → assistant thinking + AskUserQuestion call → its result → an
 *  attachment → assistant thinking + text. */
function askSession(): SnapshotDocument {
  return {
    entries: [
      userEntry({ uuid: entryIdN(1), text: "Pick" }),
      {
        uuid: entryIdN(2),
        parentUuid: entryIdN(1),
        type: "assistant",
        message: {
          usage: {},
          role: "assistant",
          id: "msg_5",
          content: [
            { type: "thinking", thinking: "ask" },
            {
              type: "tool_use",
              id: "q1",
              name: "AskUserQuestion",
              input: { questions: [{ question: "Which?" }] },
            },
          ],
          stop_reason: "tool_use",
        },
      },
      {
        uuid: entryIdN(3),
        parentUuid: entryIdN(2),
        type: "user",
        message: {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "q1", content: "A" }],
        },
      },
      {
        uuid: entryIdN(4),
        parentUuid: entryIdN(3),
        type: "attachment",
        attachment: { type: "date_change" },
      },
      {
        uuid: entryIdN(5),
        parentUuid: entryIdN(4),
        type: "assistant",
        message: {
          usage: {},
          role: "assistant",
          id: "msg_6",
          content: [
            { type: "thinking", thinking: "fine" },
            { type: "text", text: "A it is" },
          ],
          stop_reason: "end_turn",
        },
      },
    ],
    leaf: { entryId: entryIdN(5) },
  };
}

test("bare format tree shows every row but attachments", () => {
  const rows = render(askSession(), { show: [] }).split("\n");
  assert.deepEqual(
    rows.map((row) => row.slice(0, 12)),
    [
      "❯  00000001 ",
      "▸  00000002 ",
      // The call's line, nested under the thinking line that is the row.
      "│  AskUserQu",
      "⤷  00000003 ",
      "●  00000005 ",
      "   A it is",
      "[cursor: 000",
      "",
    ],
  );
});

test("conversation shows AskUserQuestion's rows, summaries from shown elements only", () => {
  const output = render(askSession());
  assert.ok(!output.includes("thinking"), output);
  const rows = output.split("\n").map((row) => row.slice(0, 22));
  assert.deepEqual(rows, [
    "❯  00000001 Pick",
    "▸  00000002 AskUserQue",
    "⤷  00000003 AskUserQue",
    "●  00000005 A it is",
    `[cursor: ${entryIdN(5)}]`.slice(0, 22),
    "",
  ]);
});

test("tool:*=expanded shows tool bodies under their rows with intact graph columns", () => {
  const input = toolSession();
  input.entries[2] = {
    ...input.entries[2]!,
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_01",
          content: "first line of output\nsecond line, long enough to wrap",
        },
      ],
    },
  };
  input.entries.push(
    assistantEntry({
      uuid: entryIdN(5),
      text: "Elsewhere",
      parentUuid: entryIdN(1),
    }),
  );
  // The wrapped continuation starts at the label column.
  assert.equal(
    render(input, { show: ["tool:*=expanded"], bodies: true, width: 34 }),
    "❯    00000001 Run a tool\n" +
      "├─╮\n" +
      "▸ │  00000002 Bash\n" +
      "⤷ │  00000003 first line of\n" +
      "│ │  output\n" +
      "│ │  second line, long\n" +
      "│ │  enough to wrap\n" +
      "● │  00000004 Done\n" +
      "  ●  00000005 Elsewhere\n" +
      `[cursor: ${entryIdN(4)}]\n`,
  );
});

// Stage 3 criterion 6 (docs/specs/presentation-policy/stage-3-policy.md).
test("--show conversation: summaries from shown elements, prompt and text bodies below their rows", () => {
  const thinkingAndText: SessionEntry = {
    uuid: entryIdN(2),
    parentUuid: entryIdN(1),
    type: "assistant",
    message: {
      usage: {},
      role: "assistant",
      id: "msg_7",
      content: [
        { type: "thinking", thinking: "private musing" },
        { type: "text", text: "First line\nsecond line" },
      ],
      stop_reason: "end_turn",
    },
  };
  const output = render(
    {
      entries: [
        userEntry({ uuid: entryIdN(1), text: "Question\nwith detail" }),
        thinkingAndText,
      ],
      leaf: { entryId: entryIdN(2) },
    },
    { bodies: true },
  );
  // The hidden thinking drops out of the assistant row's summary.
  assert.equal(
    output,
    "❯  00000001 Question\n" +
      "│  with detail\n" +
      "●  00000002 First line\n" +
      "   second line\n" +
      `[cursor: ${entryIdN(2)}]\n`,
  );
});

test("a thought's seconds run from its parent entry's timestamp", () => {
  const input: SnapshotDocument = {
    entries: [
      {
        ...userEntry({ uuid: entryIdN(1), text: "Think" }),
        timestamp: "2026-11-15T10:00:00.000Z",
      },
      {
        uuid: entryIdN(2),
        parentUuid: entryIdN(1),
        type: "assistant",
        timestamp: "2026-11-15T10:00:12.500Z",
        message: {
          usage: {},
          role: "assistant",
          id: "m1",
          content: [{ type: "thinking", thinking: "hmm" }],
          stop_reason: "end_turn",
        },
      },
    ],
    leaf: { entryId: entryIdN(2) },
  };
  assert.match(
    render(input, { show: ALL }),
    /✻ +00000002 \(Thought for 12s\) hmm/,
  );
});

test("a message's thinking amounts show once down each parent chain", () => {
  const thought = (
    n: number,
    parent: number,
    messageId: string,
  ): SessionEntry => ({
    uuid: entryIdN(n),
    parentUuid: entryIdN(parent),
    type: "assistant",
    timestamp: `2026-11-15T10:00:${String(12 * n).padStart(2, "0")}.000Z`,
    message: {
      usage: {},
      role: "assistant",
      id: messageId,
      content: [{ type: "thinking", thinking: `t${n}` }],
      stop_reason: "end_turn",
    },
  });
  const input: SnapshotDocument = {
    entries: [
      {
        ...userEntry({ uuid: entryIdN(1), text: "Think" }),
        timestamp: "2026-11-15T10:00:00.000Z",
      },
      thought(2, 1, "m1"),
      thought(3, 2, "m2"),
      // After m2 in the file, but its parent chain (1, 2) last counted m1.
      thought(4, 2, "m1"),
    ],
    leaf: { entryId: entryIdN(4) },
  };
  const output = render(input, { show: ALL });
  assert.match(output, /00000002 \(Thought for 24s\) t2/);
  assert.match(output, /00000003 \(Thought for 12s\) t3/);
  assert.match(output, /00000004 \(Thought\) t4/);
});

test("a hidden row passes the thinking amounts on to the leaf it follows", () => {
  const thought = (n: number, parent: number): SessionEntry => ({
    uuid: entryIdN(n),
    parentUuid: entryIdN(parent),
    type: "assistant",
    timestamp: `2026-11-15T10:00:${String(12 * n).padStart(2, "0")}.000Z`,
    message: {
      usage: {},
      role: "assistant",
      id: "m1",
      content: [{ type: "thinking", thinking: `t${n}` }],
      stop_reason: "end_turn",
    },
  });
  const input: SnapshotDocument = {
    entries: [
      {
        ...userEntry({ uuid: entryIdN(1), text: "Think" }),
        timestamp: "2026-11-15T10:00:00.000Z",
      },
      thought(2, 1),
      // Shown although thinking is hidden: it is the leaf.
      thought(3, 2),
    ],
    leaf: { entryId: entryIdN(3) },
  };
  const output = render(input, { show: USER_ONLY });
  assert.doesNotMatch(output, /t2/);
  assert.match(output, /00000003 \(Thought for 12s\) t3/);
});

test("a user entry with text and a result shows both", () => {
  const session = toolSession();
  const mixed: SessionEntry = {
    uuid: entryIdN(3),
    parentUuid: entryIdN(2),
    type: "user",
    message: {
      role: "user",
      content: [
        { type: "text", text: "also check the logs" },
        { type: "tool_result", tool_use_id: "toolu_01", content: "ok" },
      ],
    },
  };
  const output = render(
    {
      entries: [session.entries[0]!, session.entries[1]!, mixed],
      leaf: { entryId: entryIdN(3) },
    },
    { show: ALL, bodies: true },
  );
  assert.match(output, /00000003 also check the logs/u);
  assert.match(output, /Bash → ok/u);
});
