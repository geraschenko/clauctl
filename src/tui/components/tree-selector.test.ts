import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTree } from "../../core/tree/build-tree.ts";
import { toContextTree } from "../../core/tree/context-tree.ts";
import { toDisplayTree } from "../../core/tree/display-tree.ts";
import { entriesById, type SessionEntry } from "../../core/session/file.ts";
import type { TreeNodeRef } from "../../core/tree/nodes.ts";
import { stripAnsi } from "../../core/generated/text.ts";
import { KEY } from "../../test-support/keys.ts";
import { resolveTreePick, TreeSelectorComponent } from "./tree-selector.ts";
import type { ToolCall } from "../../core/session/track-tool-calls.ts";
import { entryIdN } from "../../core/id-fixtures.ts";
import { failOnInvalid } from "../../core/tree/build-tree-fixtures.ts";
import {
  assistantEntry,
  boundaryEntry,
  nonHumanUserEntry,
  summaryEntry,
  userEntry,
} from "../../core/session/entry-fixtures.ts";

/**
 * Raw chain user(1) → assistant(2) → user(3) → assistant(4), then an up_to
 * compaction that preserved the first exchange: boundary(5) anchored at
 * summary(6), relinking assistant(2)@5 → user(3)@5; leaf = the relinked
 * user(3)@5. Full tree: 1 → 2 → 3 → 4 → 5 → 6 → 2@5 → 3@5. Display tree:
 * the relinked rows are hidden behind the summary and the boundary
 * re-anchors at raw 3, forking there with 4.
 */
const BOUNDARY_ID = entryIdN(5);
const ENTRIES = [
  userEntry({ uuid: entryIdN(1), text: "hello world" }),
  assistantEntry({
    uuid: entryIdN(2),
    text: "hi there",
    parentUuid: entryIdN(1),
  }),
  userEntry({
    uuid: entryIdN(3),
    text: "second question",
    parentUuid: entryIdN(2),
  }),
  assistantEntry({
    uuid: entryIdN(4),
    text: "answer two",
    parentUuid: entryIdN(3),
  }),
  boundaryEntry({
    uuid: entryIdN(5),
    logicalParentUuid: entryIdN(4),
    anchorUuid: entryIdN(6),
    preservedUuids: [2, 3].map(entryIdN),
  }),
  summaryEntry({
    uuid: entryIdN(6),
    text: "summary text",
    parentUuid: entryIdN(5),
  }),
];
const ENTRY_OF = entriesById(ENTRIES);
const PARENT_MAP = buildTree(ENTRIES, failOnInvalid);
const DISPLAY_TREE = toDisplayTree(
  PARENT_MAP,
  toContextTree(PARENT_MAP, ENTRY_OF),
  ENTRY_OF,
);
const LEAF: TreeNodeRef = { entryId: entryIdN(3), viaBoundary: BOUNDARY_ID };

function resolveIn(entries: SessionEntry[], pick: TreeNodeRef): unknown {
  const byEntryId = entriesById(entries);
  return resolveTreePick(
    toContextTree(buildTree(entries, failOnInvalid), byEntryId),
    byEntryId,
    pick,
  );
}

function resolve(pick: TreeNodeRef): unknown {
  return resolveIn(ENTRIES, pick);
}

test("resolveTreePick: assistant pick rewinds to itself", () => {
  assert.deepEqual(resolve({ entryId: entryIdN(4) }), {
    rewindTo: { entryId: entryIdN(4) },
  });
});

test("resolveTreePick: user pick rewinds to its context parent with editorText", () => {
  assert.deepEqual(resolve({ entryId: entryIdN(3) }), {
    rewindTo: { entryId: entryIdN(2) },
    editorText: "second question",
  });
});

test("resolveTreePick: a viaBoundary user pick's parent keeps its occurrence", () => {
  assert.deepEqual(
    resolve({ entryId: entryIdN(3), viaBoundary: BOUNDARY_ID }),
    {
      rewindTo: { entryId: entryIdN(2), viaBoundary: BOUNDARY_ID },
      editorText: "second question",
    },
  );
});

// A post-compaction user row is raw in the display tree, but its
// context-tree parent is the relinked leaf — the rewind stays inside the
// compacted context.
test("resolveTreePick: post-compaction user pick keeps the compacted context", () => {
  const entries = [
    ...ENTRIES,
    userEntry({
      uuid: entryIdN(7),
      text: "after compaction",
      parentUuid: entryIdN(3),
    }),
  ];
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(7) }), {
    rewindTo: { entryId: entryIdN(3), viaBoundary: BOUNDARY_ID },
    editorText: "after compaction",
  });
});

// A prompt's context parent need not be an assistant: the state before
// the prompt is whatever it was parented on. Only real prompts step back;
// system entries, isMeta prompts and tool results rewind to themselves.
test("resolveTreePick: only a human prompt rewinds to its parent", () => {
  const entries: SessionEntry[] = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    assistantEntry({
      uuid: entryIdN(2),
      text: "reply",
      parentUuid: entryIdN(1),
    }),
    {
      type: "system",
      subtype: "turn_duration",
      uuid: entryIdN(3),
      parentUuid: entryIdN(2),
    },
    userEntry({ uuid: entryIdN(4), text: "next", parentUuid: entryIdN(3) }),
    {
      ...nonHumanUserEntry({
        uuid: entryIdN(5),
        text: "skill expansion",
        parentUuid: entryIdN(4),
      }),
      isMeta: true,
    },
    {
      type: "user",
      uuid: entryIdN(6),
      parentUuid: entryIdN(5),
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }],
      },
    },
    nonHumanUserEntry({
      uuid: entryIdN(7),
      text: "<command-name>/compact</command-name>",
      parentUuid: entryIdN(6),
    }),
  ];
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(4) }), {
    rewindTo: { entryId: entryIdN(3) },
    editorText: "next",
  });
  for (const n of [3, 5, 6, 7]) {
    assert.deepEqual(resolveIn(entries, { entryId: entryIdN(n) }), {
      rewindTo: { entryId: entryIdN(n) },
    });
  }
});

// Summary and boundary picks keep the compaction in effect: the state
// right after it — for up_to, the last preserved relinked row (the summary
// precedes the preserved rows in context).
test("resolveTreePick: summary and boundary picks rewind to the up_to compaction tip", () => {
  const tip = { rewindTo: { entryId: entryIdN(3), viaBoundary: BOUNDARY_ID } };
  assert.deepEqual(resolve({ entryId: entryIdN(6) }), tip);
  assert.deepEqual(resolve({ entryId: entryIdN(5) }), tip);
});

// From shape: the summary is raw under the relinked tail, so it is the
// tip; the post-compaction turn (5) is dropped.
test("resolveTreePick: from-shape summary and boundary picks rewind to the summary", () => {
  const entries = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    assistantEntry({
      uuid: entryIdN(2),
      text: "reply",
      parentUuid: entryIdN(1),
    }),
    boundaryEntry({
      uuid: entryIdN(3),
      logicalParentUuid: entryIdN(2),
      anchorUuid: entryIdN(3),
      preservedUuids: [1, 2].map(entryIdN),
    }),
    summaryEntry({ uuid: entryIdN(4), text: "recap", parentUuid: entryIdN(3) }),
    userEntry({
      uuid: entryIdN(5),
      text: "after compaction",
      parentUuid: entryIdN(4),
    }),
  ];
  const tip = { rewindTo: { entryId: entryIdN(4) } };
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(4) }), tip);
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(3) }), tip);
});

test("resolveTreePick: no-summary rewind boundary pick rewinds to its last preserved row", () => {
  const entries = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    assistantEntry({
      uuid: entryIdN(2),
      text: "reply",
      parentUuid: entryIdN(1),
    }),
    userEntry({ uuid: entryIdN(3), text: "more", parentUuid: entryIdN(2) }),
    assistantEntry({
      uuid: entryIdN(4),
      text: "reply two",
      parentUuid: entryIdN(3),
    }),
    boundaryEntry({
      uuid: entryIdN(5),
      logicalParentUuid: entryIdN(2),
      anchorUuid: entryIdN(5),
      preservedUuids: [1, 2].map(entryIdN),
    }),
  ];
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(5) }), {
    rewindTo: { entryId: entryIdN(2), viaBoundary: entryIdN(5) },
  });
});

test("resolveTreePick: wipe boundary pick is the empty context", () => {
  const entries = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    assistantEntry({
      uuid: entryIdN(2),
      text: "reply",
      parentUuid: entryIdN(1),
    }),
    boundaryEntry({
      uuid: entryIdN(3),
      logicalParentUuid: entryIdN(2),
      anchorUuid: entryIdN(3),
      preservedUuids: [].map(entryIdN),
    }),
  ];
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(3) }), {
    rewindTo: null,
  });
});

test("resolveTreePick: root user pick is the empty context with editorText", () => {
  assert.deepEqual(resolve({ entryId: entryIdN(1) }), {
    rewindTo: null,
    editorText: "hello world",
  });
});

// The tag shapes are the CLI's, parsed by userTurnPartsFromText
// (src/view/element/user-turn-parts.ts).
test("resolveTreePick: editorText is the prompt as typed, not the CLI's tags", () => {
  const editorTextOf = (text: string): unknown =>
    (
      resolveIn([userEntry({ uuid: entryIdN(1), text })], {
        entryId: entryIdN(1),
      }) as {
        editorText?: string;
      }
    ).editorText;
  assert.equal(
    editorTextOf(
      "<command-message>spec</command-message>\n<command-name>/spec</command-name>\n<command-args>the footer</command-args>",
    ),
    "/spec the footer",
  );
  assert.equal(
    editorTextOf(
      "<command-name>/cost</command-name>\n<command-message>cost</command-message>\n<command-args></command-args>",
    ),
    "/cost",
  );
  assert.equal(
    editorTextOf("<bash-input>git show 6752fdd</bash-input>"),
    "!git show 6752fdd",
  );
});

test("resolveTreePick: editorText leaves out a prompt's image, which the transcript marks [image]", () => {
  const promptWithImage = {
    ...userEntry({ uuid: entryIdN(1), text: "what is this?" }),
    message: {
      role: "user",
      content: [
        { type: "image", source: {} },
        { type: "text", text: "what is this?" },
      ],
    },
  };
  assert.deepEqual(resolveIn([promptWithImage], { entryId: entryIdN(1) }), {
    rewindTo: null,
    editorText: "what is this?",
  });
});

// A summary whose parent is not a boundary (corrupt or hand-crafted file)
// is an ordinary user prompt.
test("resolveTreePick: malformed summary pick uses user-row semantics", () => {
  const entries = [
    userEntry({ uuid: entryIdN(1), text: "hello" }),
    assistantEntry({
      uuid: entryIdN(2),
      text: "reply",
      parentUuid: entryIdN(1),
    }),
    {
      ...userEntry({
        uuid: entryIdN(3),
        text: "orphan summary",
        parentUuid: entryIdN(2),
      }),
      isCompactSummary: true,
    },
  ];
  assert.deepEqual(resolveIn(entries, { entryId: entryIdN(3) }), {
    rewindTo: { entryId: entryIdN(2) },
    editorText: "orphan summary",
  });
});

function isInverse(line: string): boolean {
  return line.includes("\x1b[7m");
}

/** The tree row lines of a render: everything between the header line and
 *  the trailing search/warning lines, ANSI-stripped, connector-only filler
 *  lines dropped. */
function renderedRows(selector: TreeSelectorComponent): string[] {
  return selector
    .render(100)
    .slice(1)
    .map((line) => stripAnsi(line))
    .filter(
      (line) =>
        !/^(search: |context changed)/.test(line) && /[a-z[]/.test(line),
    );
}

/** A rendered row line minus its graph prefix and glyph. */
function labelOf(row: string): string {
  return row.replace(/^[^a-z[(]*/u, "");
}

function selectedRow(selector: TreeSelectorComponent): string | undefined {
  const line = selector.render(100).find(isInverse);
  return line === undefined ? undefined : stripAnsi(line);
}

function makeSelector(sizes = false): {
  selector: TreeSelectorComponent;
  picks: unknown[];
  cancels: number[];
} {
  const picks: unknown[] = [];
  const cancels: number[] = [];
  const selector = new TreeSelectorComponent(
    LEAF,
    DISPLAY_TREE,
    ENTRY_OF,
    new Map<string, ToolCall>(),
    { showSizes: sizes },
    (pick) => picks.push(pick),
    () => cancels.push(1),
  );
  // Rows exist only once rendered at a width (summaries are width-bounded).
  selector.render(100);
  return { selector, picks, cancels };
}

test("selector shows the display rows with the leaf's visible row pre-selected", () => {
  const { selector } = makeSelector();
  // The relinked occurrences are hidden; the boundary re-anchors at raw 3
  // (the last preserved uuid's row), forking there with 4; rows are in
  // file order with the active chain in column 0.
  const rows = selector.render(100).slice(1).map(stripAnsi);
  assert.deepEqual(rows, [
    "❯  hello world",
    "●  hi there",
    "❯    second question",
    "├─╮",
    "│ ●  answer two",
    "═  context compacted (100 tokens, manual)",
    "□  summary text",
  ]);
  // With sizes: right-aligned at the render width; connector lines carry none.
  const sized = makeSelector(true).selector.render(100).slice(1).map(stripAnsi);
  assert.equal(sized[0], `${"❯  hello world".padEnd(97)} 11`);
  assert.equal(sized[3], "├─╮");
  // Initial selection: the hidden relinked leaf's nearest visible row, the
  // summary row.
  assert.equal(selectedRow(selector), "□  summary text");
});

test("selector enter reports the selected row's own occurrence ref", () => {
  const { selector, picks } = makeSelector();
  selector.handleInput(KEY.enter);
  assert.deepEqual(picks, [{ entryId: entryIdN(6) }]);
});

test("selector navigation stops at the ends", () => {
  const { selector, picks } = makeSelector();
  selector.handleInput(KEY.down); // already on the last row: stays
  selector.handleInput(KEY.enter);
  assert.deepEqual(picks, [{ entryId: entryIdN(6) }]);
  for (let step = 0; step < 10; step += 1) {
    selector.handleInput(KEY.up);
  }
  selector.handleInput(KEY.up); // on the first row: stays
  selector.handleInput(KEY.enter);
  assert.deepEqual(picks.at(-1), { entryId: entryIdN(1) });
});

test("selector navigation skips connector lines", () => {
  const { selector, picks } = makeSelector();
  selector.handleInput(KEY.up);
  selector.handleInput(KEY.up);
  assert.equal(labelOf(selectedRow(selector)!), "answer two");
  selector.handleInput(KEY.up); // over the ├─╮ line
  assert.equal(labelOf(selectedRow(selector)!), "second question");
  selector.handleInput(KEY.down);
  selector.handleInput(KEY.enter);
  assert.deepEqual(picks, [{ entryId: entryIdN(4) }]);
});

test("selector search filters rows and recovers selection via ancestors", () => {
  const { selector } = makeSelector();
  for (const char of "answer") {
    selector.handleInput(char);
  }
  // Only assistant(4) matches, shown as a flat glyph + label line; none
  // of the selected summary row's ancestors are visible, so the selection
  // clamps to it. The leaf visibility exemption does not apply to search.
  assert.deepEqual(renderedRows(selector), ["● answer two"]);
  assert.equal(selectedRow(selector), "● answer two");
  assert.ok(
    selector.render(100).map(stripAnsi).includes("search: answer"),
    "search query line is rendered",
  );
});

test("selector backspace edits the search query", () => {
  const { selector } = makeSelector();
  for (const char of "answerx") {
    selector.handleInput(char);
  }
  assert.deepEqual(renderedRows(selector), ["(no matching entries)"]);
  selector.handleInput(KEY.backspace);
  assert.deepEqual(renderedRows(selector), ["● answer two"]);
});

test("selector escape clears the search, then cancels", () => {
  const { selector, cancels } = makeSelector();
  selector.handleInput("z");
  selector.handleInput(KEY.escape);
  assert.equal(cancels.length, 0);
  assert.equal(renderedRows(selector).length, 6);
  selector.handleInput(KEY.escape);
  assert.equal(cancels.length, 1);
});

test("selector with zero visible rows says so and ignores enter", () => {
  const { selector, picks } = makeSelector();
  for (const char of "zzz") {
    selector.handleInput(char);
  }
  assert.ok(
    selector.render(100).map(stripAnsi).includes("(no matching entries)"),
  );
  selector.handleInput(KEY.enter);
  assert.deepEqual(picks, []);
});

test("selector warning renders persistently once set", () => {
  const { selector } = makeSelector();
  selector.setWarning("context changed while the tree selector is open");
  const lines = selector.render(100).map(stripAnsi);
  assert.ok(lines.includes("context changed while the tree selector is open"));
  selector.handleInput(KEY.down);
  assert.ok(
    selector
      .render(100)
      .map(stripAnsi)
      .includes("context changed while the tree selector is open"),
  );
});
