import assert from "node:assert/strict";
import { test } from "node:test";
import { shownTool } from "../view/element-view/index.ts";
import { DEFAULT_MESSAGE_FORMAT_OPTIONS } from "./messages.ts";
import type { MessageFormatOptions } from "./types.ts";
import {
  type ToolElement,
  toolElementWithoutApiMessage,
} from "../view/element/index.ts";
import {
  type ClauseSlot,
  type HeldLinesSlot,
  type PendingCallSlot,
  releaseSlots,
  type RunSlot,
  slotBlocks,
} from "./message-run.ts";

const OPTIONS: MessageFormatOptions = {
  ...DEFAULT_MESSAGE_FORMAT_OPTIONS,
  width: 100,
};

function readCall(toolCallId: string, filePath: string): ToolElement {
  return toolElementWithoutApiMessage(
    toolCallId,
    { name: "Read", input: { file_path: filePath } },
    undefined,
  );
}

function pendingCallSlot(toolCallId: string, blockId = 0): PendingCallSlot {
  return {
    kind: "pendingCall",
    element: readCall(toolCallId, `${toolCallId}.ts`),
    blockId,
  };
}

function settledCallSlot(toolCallId: string): ClauseSlot {
  const shownCall = shownTool(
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
    () => "coalesced",
  );
  assert.ok(shownCall.level === "coalesced");
  return { kind: "clause", coalescedShownElement: shownCall };
}

function lines(
  body: string,
  blockId: number,
  awaitedResultCallId?: string,
): HeldLinesSlot {
  return {
    kind: "lines",
    speaker: "assistant",
    body,
    blockId,
    awaitedResultCallId,
  };
}

test("releaseSlots: without a pending call, through the last lines slot", () => {
  const slots: RunSlot[] = [
    settledCallSlot("a"),
    lines("x", 0),
    settledCallSlot("b"),
  ];
  assert.deepEqual(releaseSlots(slots), {
    released: slots.slice(0, 2),
    open: slots.slice(2),
  });
});

test("releaseSlots: a pending call holds itself and what follows", () => {
  const slots: RunSlot[] = [lines("x", 0), pendingCallSlot("a"), lines("y", 1)];
  assert.deepEqual(releaseSlots(slots), {
    released: slots.slice(0, 1),
    open: slots.slice(1),
  });
});

test("releaseSlots: while a call is pending, lines awaiting a result hold too", () => {
  const slots: RunSlot[] = [
    lines("x", 0),
    lines("[Bash: ls]", 1, "b"),
    pendingCallSlot("a", 1),
  ];
  assert.deepEqual(releaseSlots(slots), {
    released: slots.slice(0, 1),
    open: slots.slice(1),
  });
});

test("slotBlocks: a run's clauses print one run line; a pending call its pending clause", () => {
  assert.deepEqual(
    slotBlocks(
      [settledCallSlot("a"), settledCallSlot("b"), pendingCallSlot("c")],
      OPTIONS,
    ),
    [{ speaker: "assistant", body: "[Read 2 files, reading 1 file]" }],
  );
});

test("slotBlocks: lines slots of one block print together, a run splits them", () => {
  assert.deepEqual(
    slotBlocks(
      [
        lines("x", 0),
        lines("y", 0),
        settledCallSlot("a"),
        lines("z", 0),
        lines("w", 1),
      ],
      OPTIONS,
    ),
    [
      { speaker: "assistant", body: "x\ny" },
      { speaker: "assistant", body: "Read(a.ts) → ok" },
      { speaker: "assistant", body: "z" },
      { speaker: "assistant", body: "w" },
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
  assert.deepEqual(slotBlocks([lines("x", 0), declining], OPTIONS), [
    { speaker: "assistant", body: "x\nRead(a.ts)\n✗  boom" },
  ]);
});
