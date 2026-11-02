import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolElement } from "../view/element/index.ts";
import { elementOutput } from "./element-output.ts";
import {
  ASSISTANT_HEADER,
  type ClauseSlot,
  type HeldLinesSlot,
  type PendingCallSlot,
  releaseSlots,
  type RunSlot,
  slotBlocks,
} from "./message-run.ts";

function readCall(toolCallId: string, filePath: string): ToolElement {
  return {
    kind: "tool",
    toolCallId,
    apiMessageFacts: undefined,
    call: { name: "Read", input: { file_path: filePath } },
    cwd: undefined,
    hookContexts: [],
  };
}

function pending(toolCallId: string, blockId = 0): PendingCallSlot {
  return {
    kind: "pendingCall",
    element: readCall(toolCallId, `${toolCallId}.ts`),
    blockId,
  };
}

function settled(toolCallId: string): ClauseSlot {
  const output = elementOutput(
    {
      ...readCall(toolCallId, `${toolCallId}.ts`),
      result: {
        toolUseId: toolCallId,
        content: "ok",
        isError: false,
        toolUseResult: undefined,
      },
    },
    "coalesced",
    100,
  );
  assert.equal(output.kind, "clause");
  return { kind: "clause", clause: output.clause };
}

function lines(
  body: string,
  blockId: number,
  awaitedResultCallId?: string,
): HeldLinesSlot {
  return {
    kind: "lines",
    header: ASSISTANT_HEADER,
    body,
    blockId,
    awaitedResultCallId,
  };
}

test("releaseSlots: without a pending call, through the last lines slot", () => {
  const slots: RunSlot[] = [settled("a"), lines("x", 0), settled("b")];
  assert.deepEqual(releaseSlots(slots), {
    released: slots.slice(0, 2),
    open: slots.slice(2),
  });
});

test("releaseSlots: a pending call holds itself and what follows", () => {
  const slots: RunSlot[] = [lines("x", 0), pending("a"), lines("y", 1)];
  assert.deepEqual(releaseSlots(slots), {
    released: slots.slice(0, 1),
    open: slots.slice(1),
  });
});

test("releaseSlots: while a call is pending, lines awaiting a result hold too", () => {
  const slots: RunSlot[] = [
    lines("x", 0),
    lines("[Bash: ls]", 1, "b"),
    pending("a", 1),
  ];
  assert.deepEqual(releaseSlots(slots), {
    released: slots.slice(0, 1),
    open: slots.slice(1),
  });
});

test("slotBlocks: a run's clauses print one run line; a pending call its pending clause", () => {
  assert.deepEqual(
    slotBlocks([settled("a"), settled("b"), pending("c")], 100),
    [{ header: ASSISTANT_HEADER, body: "[Read 2 files, reading 1 file]" }],
  );
});

test("slotBlocks: lines slots of one block print together, a run splits them", () => {
  assert.deepEqual(
    slotBlocks(
      [
        lines("x", 0),
        lines("y", 0),
        settled("a"),
        lines("z", 0),
        lines("w", 1),
      ],
      100,
    ),
    [
      { header: ASSISTANT_HEADER, body: "x\ny" },
      { header: ASSISTANT_HEADER, body: "[Read 1 file]" },
      { header: ASSISTANT_HEADER, body: "z" },
      { header: ASSISTANT_HEADER, body: "w" },
    ],
  );
});

test("slotBlocks: a pending call that declines prints its lines in its message's block", () => {
  const declining: PendingCallSlot = {
    kind: "pendingCall",
    element: {
      ...readCall("a", "a.ts"),
      result: {
        toolUseId: "a",
        content: "boom",
        isError: true,
        toolUseResult: undefined,
      },
    },
    blockId: 0,
  };
  assert.deepEqual(slotBlocks([lines("x", 0), declining], 100), [
    { header: ASSISTANT_HEADER, body: "x\n[Read: a.ts → error]\n⤷ boom" },
  ]);
});
