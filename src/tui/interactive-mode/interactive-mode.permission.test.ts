/**
 * InteractiveMode's permission-dialog glue, observed as a user would: keys
 * go in through the terminal, assertions read the rendered screen (the
 * harness docs/follow-ups/old/interactive-mode-test-harness.md asks for,
 * limited to the paths docs/specs/permission-prompt.md needs). Fixture:
 * the `bash-safety-default` derisk probe ask (docs/derisk/permission-prompt/out).
 */

import { newEntryId } from "../../core/ids.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { initialAgentState } from "../../core/agent-state/index.ts";
import { KEY } from "../../test-support/keys.ts";
import { permissionRequestOf } from "../../core/protocol-server/index.ts";
import type { PermissionRequest } from "../../core/protocol/index.ts";
import { mount, settle } from "./tests/mount.ts";

function probeAsk(): PermissionRequest {
  const probe = JSON.parse(
    readFileSync(
      "docs/derisk/permission-prompt/out/bash-safety-default.json",
      "utf8",
    ),
  ) as {
    asks: Array<{
      toolName: string;
      input: Record<string, unknown>;
      options: Omit<Parameters<CanUseTool>[2], "signal">;
    }>;
  };
  const ask = probe.asks[0]!;
  return permissionRequestOf(
    ask.toolName,
    ask.input,
    {
      ...ask.options,
      signal: new AbortController().signal,
    },
    0,
  );
}

/** The fixture ask's dialog, recognizable on screen by its question. */
const DIALOG_QUESTION = "Do you want to proceed?";
const MODEL_SELECTOR_HEADER = "select model (";
const MODELS = [{ value: "m", displayName: "m", description: "" }];

test("an ask in the attach seed shows the dialog at attach", async () => {
  const ask = probeAsk();
  const seed = { ...initialAgentState(), pendingPermissions: [ask] };
  const { mode, screen, sendKeys } = mount(seed, []);
  assert.ok(screen().includes(DIALOG_QUESTION));
  await settle();
  assert.ok(screen().includes(DIALOG_QUESTION));
  mode.handleEvent(
    {
      kind: "permissionResolved",
      nodeId: newEntryId(),
      toolUseId: ask.toolUseId,
      toolName: ask.toolName,
      resolution: { behavior: "allow" },
    },
    initialAgentState(),
  );
  assert.ok(!screen().includes(DIALOG_QUESTION));
  sendKeys("typed after the dialog closed");
  assert.ok(
    screen().includes("typed after the dialog closed"),
    "the editor is back and focused",
  );
});

test("an ask arriving after attach shows its dialog at once", () => {
  const ask = probeAsk();
  const { mode, screen } = mount(initialAgentState(), []);
  const blocked = { ...initialAgentState(), pendingPermissions: [ask] };
  mode.handleEvent(
    { kind: "permissionRequested", nodeId: newEntryId(), request: ask },
    blocked,
  );
  assert.ok(screen().includes(DIALOG_QUESTION));
});

test("Esc in the question dialog's notes mode returns to selection instead of interrupting", async () => {
  const ask = permissionRequestOf(
    "AskUserQuestion",
    {
      questions: [
        {
          question: "Which layout?",
          header: "Layout",
          multiSelect: false,
          options: [
            { label: "Grid", description: "", preview: "Grid preview" },
            { label: "List", description: "" },
          ],
        },
      ],
    },
    {
      signal: new AbortController().signal,
      toolUseID: "toolu_q",
      requestId: "req_q",
    },
    0,
  );
  const seed = { ...initialAgentState(), pendingPermissions: [ask] };
  const { screen, sendKeys, sent } = mount(seed, []);
  await settle();
  const interrupts = (): number =>
    sent.filter((request) => request.type === "interrupt").length;
  sendKeys("n");
  sendKeys("x");
  sendKeys(KEY.escape);
  assert.equal(interrupts(), 0);
  assert.ok(screen().includes("Notes: x"));
  assert.ok(screen().includes("n to add notes · Esc to cancel"));
  sendKeys(KEY.escape);
  assert.equal(interrupts(), 1, "Esc in selection mode interrupts");
});

test("Esc in the permission dialog's amend input closes it instead of interrupting", async () => {
  const seed = { ...initialAgentState(), pendingPermissions: [probeAsk()] };
  const { screen, sendKeys, sent } = mount(seed, []);
  await settle();
  const interrupts = (): number =>
    sent.filter((request) => request.type === "interrupt").length;
  sendKeys(KEY.tab);
  sendKeys("x");
  sendKeys(KEY.escape);
  assert.equal(interrupts(), 0);
  assert.ok(screen().includes(DIALOG_QUESTION));
  sendKeys(KEY.escape);
  assert.equal(interrupts(), 1, "Esc on the rows interrupts");
});

test("a resolved AskUserQuestion ask adds no banner; other asks do", async () => {
  const question = permissionRequestOf(
    "AskUserQuestion",
    {
      questions: [
        {
          question: "Cats or dogs?",
          header: "Pet",
          multiSelect: false,
          options: [
            { label: "Cats", description: "" },
            { label: "Dogs", description: "" },
          ],
        },
      ],
    },
    {
      signal: new AbortController().signal,
      toolUseID: "toolu_pet",
      requestId: "req_pet",
    },
    0,
  );
  const bash = probeAsk();
  const seed = {
    ...initialAgentState(),
    pendingPermissions: [question, bash],
  };
  const { mode, screen } = mount(seed, []);
  await settle();
  mode.handleEvent(
    {
      kind: "permissionResolved",
      nodeId: newEntryId(),
      toolUseId: question.toolUseId,
      toolName: question.toolName,
      resolution: { behavior: "allow" },
    },
    { ...initialAgentState(), pendingPermissions: [bash] },
  );
  assert.ok(!screen().includes("permission allowed"));
  mode.handleEvent(
    {
      kind: "permissionResolved",
      nodeId: newEntryId(),
      toolUseId: bash.toolUseId,
      toolName: bash.toolName,
      resolution: { behavior: "allow" },
    },
    initialAgentState(),
  );
  assert.ok(screen().includes("permission allowed"));
});

test("a /model fetch that completes while the dialog is up opens no selector", async () => {
  const ask = probeAsk();
  const { mode, screen, sendKeys, modelFetches } = mount(
    initialAgentState(),
    [],
  );
  await settle();
  sendKeys("/model");
  // Enter is a chunk of its own; "\r" is what the key sends in raw mode
  // ("\n" is ctrl+j).
  sendKeys(KEY.enter);
  assert.equal(modelFetches.length, 1);
  mode.handleEvent(
    { kind: "permissionRequested", nodeId: newEntryId(), request: ask },
    { ...initialAgentState(), pendingPermissions: [ask] },
  );
  modelFetches[0]!.resolve(MODELS);
  await settle();
  const shown = screen();
  assert.ok(shown.includes(DIALOG_QUESTION));
  assert.ok(!shown.includes(MODEL_SELECTOR_HEADER));
});

/** Type a slash command and submit it (Enter is a chunk of its own). */
function runCommand(sendKeys: (data: string) => void, command: string): void {
  sendKeys(command);
  sendKeys(KEY.enter);
}

test("a selector replaces the editor; Esc restores the editor with its text", async () => {
  const { screen, sendKeys, modelFetches } = mount(initialAgentState(), []);
  await settle();
  runCommand(sendKeys, "/model");
  sendKeys("draft");
  modelFetches[0]!.resolve(MODELS);
  await settle();
  assert.ok(screen().includes(MODEL_SELECTOR_HEADER));
  assert.ok(!screen().includes("draft"), "the editor left the slot");
  sendKeys(KEY.escape);
  assert.ok(!screen().includes(MODEL_SELECTOR_HEADER));
  sendKeys("!");
  assert.ok(screen().includes("draft!"), "the editor is back and focused");
});

test("/tree supersedes a pending /model even with no session file to show", async () => {
  const { screen, sendKeys, modelFetches } = mount(initialAgentState(), []);
  await settle();
  runCommand(sendKeys, "/model");
  runCommand(sendKeys, "/tree");
  assert.ok(screen().includes("no session file to navigate yet"));
  modelFetches[0]!.resolve(MODELS);
  await settle();
  assert.ok(!screen().includes(MODEL_SELECTOR_HEADER));
});

test("an ask that arrives and resolves while /model is pending supersedes it", async () => {
  const ask = probeAsk();
  const { mode, screen, sendKeys, modelFetches } = mount(
    initialAgentState(),
    [],
  );
  await settle();
  runCommand(sendKeys, "/model");
  mode.handleEvent(
    { kind: "permissionRequested", nodeId: newEntryId(), request: ask },
    { ...initialAgentState(), pendingPermissions: [ask] },
  );
  mode.handleEvent(
    {
      kind: "permissionResolved",
      nodeId: newEntryId(),
      toolUseId: ask.toolUseId,
      toolName: ask.toolName,
      resolution: { behavior: "allow" },
    },
    initialAgentState(),
  );
  modelFetches[0]!.resolve(MODELS);
  await settle();
  assert.ok(!screen().includes(MODEL_SELECTOR_HEADER));
});

test("a superseded /model that fails still shows its banner and leaves the newer request pending", async () => {
  const { screen, sendKeys, modelFetches } = mount(initialAgentState(), []);
  await settle();
  runCommand(sendKeys, "/model");
  runCommand(sendKeys, "/model");
  modelFetches[0]!.reject(new Error("first fetch lost"));
  await settle();
  assert.ok(screen().includes("first fetch lost"));
  modelFetches[1]!.resolve(MODELS);
  await settle();
  assert.ok(screen().includes(MODEL_SELECTOR_HEADER));
});

test("/effort LEVEL whose fetch returns while an ask prompt is up still sends", async () => {
  const ask = probeAsk();
  const seed = { ...initialAgentState(), model: "m" };
  const { mode, screen, sendKeys, modelFetches, sent } = mount(seed, []);
  await settle();
  runCommand(sendKeys, "/effort high");
  mode.handleEvent(
    { kind: "permissionRequested", nodeId: newEntryId(), request: ask },
    { ...seed, pendingPermissions: [ask] },
  );
  modelFetches[0]!.resolve([
    { ...MODELS[0], supportedEffortLevels: ["low", "high"] },
  ]);
  await settle();
  assert.deepEqual(
    sent.filter((request) => request.type === "apply-flag-settings"),
    [{ type: "apply-flag-settings", settings: { effortLevel: "high" } }],
  );
  assert.ok(screen().includes(DIALOG_QUESTION));
});

test("a plan edit finishing after its ask was resolved leaves the newer prompt as it is", async () => {
  const planFilePath = join(mkdtempSync(join(tmpdir(), "plan-")), "plan.md");
  writeFileSync(planFilePath, "edited plan");
  const plan = permissionRequestOf(
    "ExitPlanMode",
    { plan: "original plan", planFilePath },
    {
      signal: new AbortController().signal,
      toolUseID: "toolu_plan",
      requestId: "req_plan",
    },
    0,
  );
  const bash = probeAsk();
  const seed = { ...initialAgentState(), pendingPermissions: [plan, bash] };
  const { mode, ui, screen, sendKeys } = mount(seed, []);
  await settle();
  // `true` exits 0 without touching the file; its exit arrives only after
  // the synchronous steps below.
  const savedEnv = { VISUAL: process.env.VISUAL, EDITOR: process.env.EDITOR };
  delete process.env.VISUAL;
  process.env.EDITOR = "true";
  const editorDone = new Promise<void>((resolve) => {
    const start = ui.start.bind(ui);
    ui.start = () => {
      start();
      resolve();
    };
  });
  try {
    sendKeys(KEY.ctrlG);
    mode.handleEvent(
      {
        kind: "permissionResolved",
        nodeId: newEntryId(),
        toolUseId: plan.toolUseId,
        toolName: plan.toolName,
        resolution: { behavior: "allow" },
      },
      { ...initialAgentState(), pendingPermissions: [bash] },
    );
    // In-progress state on the newer head: the amend input with text.
    sendKeys(KEY.tab);
    sendKeys("kept");
    await editorDone;
    await settle();
  } finally {
    process.env.EDITOR = savedEnv.EDITOR;
    if (savedEnv.EDITOR === undefined) delete process.env.EDITOR;
    if (savedEnv.VISUAL !== undefined) process.env.VISUAL = savedEnv.VISUAL;
  }
  assert.ok(screen().includes(DIALOG_QUESTION));
  assert.ok(screen().includes("kept"), "the bash prompt was not remounted");
});
