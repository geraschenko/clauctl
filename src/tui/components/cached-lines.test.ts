import assert from "node:assert/strict";
import { test } from "node:test";
import type { Component } from "@earendil-works/pi-tui";
import { KeybindingsManager, setKeybindings } from "@earendil-works/pi-tui";
import { CLAUCTL_KEYBINDINGS } from "../keybindings.ts";
import { CachedLinesComponent } from "./cached-lines.ts";
import { spacedBlock } from "./spacing.ts";
import { toolElementWithoutApiMessage } from "../../view/element/index.ts";
import { ToolExecutionComponent } from "./tool-execution.ts";
import { UserCommandComponent } from "./user-command.ts";
import { UserMessageComponent } from "./user-message.ts";

// The TUI hints read clauctl's keybindings (runInteractive installs them).
setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));

// The caching contract: repeat renders at the same width return the SAME
// array (reference identity — the per-frame tree walk must not recompute),
// while width changes, declared-input changes, and invalidate() recompute.

/** Repeat renders are identity-stable; a width change recomputes. */
function assertCachedRendering(component: Component, width: number): void {
  const first = component.render(width);
  assert.equal(component.render(width), first);
  assert.notEqual(component.render(width + 1), first);
}

class FakeCached extends CachedLinesComponent {
  key: readonly unknown[] = [];
  computeCount = 0;

  protected cacheKey(): readonly unknown[] {
    return this.key;
  }

  protected computeLines(width: number): string[] {
    this.computeCount += 1;
    return [`compute ${this.computeCount} at ${width}`];
  }
}

test("base: recomputes only on width, key, or invalidate", () => {
  const component = new FakeCached();
  assertCachedRendering(component, 80);
  assert.equal(component.computeCount, 2); // widths 80 and 81

  component.key = ["changed"];
  component.render(81);
  assert.equal(component.computeCount, 3);
  component.render(81);
  assert.equal(component.computeCount, 3);

  component.invalidate();
  component.render(81);
  assert.equal(component.computeCount, 4);
});

test("base: key elements compare with Object.is, not deep equality", () => {
  const component = new FakeCached();
  component.key = [{ value: 1 }];
  component.render(80);
  component.key = [{ value: 1 }];
  component.render(80);
  assert.equal(component.computeCount, 2);
});

test("UserMessageComponent caches", () => {
  assertCachedRendering(
    new UserMessageComponent(
      {
        kind: "userTurnPart",
        part: { kind: "prompt", text: "hello there" },
        textKind: "prompt",
      },
      () => "expanded",
    ),
    80,
  );
});

test("UserCommandComponent caches; setOutput and setLevelOf recompute", () => {
  const component = new UserCommandComponent(
    {
      kind: "userTurnPart",
      part: { kind: "slashCommand", command: "/compact", args: "" },
      textKind: "prompt",
    },
    () => "collapsed",
  );
  assertCachedRendering(component, 80);
  const before = component.render(80);
  component.setOutput([
    {
      kind: "userTurnPart",
      part: {
        kind: "slashCommandOutput",
        text: "line 1\nline 2\nline 3\nline 4\nline 5",
      },
      textKind: "prompt",
    },
  ]);
  const withOutput = component.render(80);
  assert.notEqual(withOutput, before);
  component.setLevelOf(() => "expanded");
  const expanded = component.render(80);
  assert.notEqual(expanded, withOutput);
  assert.ok(expanded.length > withOutput.length);
});

test("ToolExecutionComponent caches; updateResult recomputes", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "t",
      { name: "Bash", input: { command: "ls" } },
      "/repo",
    ),
    () => "collapsed",
  );
  assertCachedRendering(component, 80);
  const before = component.render(80);
  component.updateResult({
    toolUseId: "tool-1",
    content: "a\nb\nc\nd",
    isError: false,
    toolUseResult: undefined,
  });
  const after = component.render(80);
  assert.notEqual(after, before);
  assert.equal(component.render(80), after);
});

/** A subagent transcript showing the prompt "child". */
function nestedPrompt(): Component {
  const prompt = new UserMessageComponent(
    {
      kind: "userTurnPart",
      part: { kind: "prompt", text: "child" },
      textKind: "prompt",
    },
    () => "expanded",
  );
  return {
    render: (width) => spacedBlock(prompt.render(width)),
    invalidate: () => prompt.invalidate(),
  };
}

test("ToolExecutionComponent with a subagent transcript draws it live at expanded", () => {
  const component = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "t",
      { name: "Agent", input: { prompt: "go" } },
      "/",
    ),
    () => "collapsed",
  );
  component.setSubagentTranscript(nestedPrompt());
  const collapsed = component.render(80);
  assert.match(collapsed.join("\n"), /ctrl\+o to expand/);
  assert.doesNotMatch(collapsed.join("\n"), /child/);
  component.setLevelOf(() => "expanded");
  const expanded = component.render(80);
  assert.ok(expanded.join("\n").includes("child"));
});

test("cached local-command and subagent hints follow a rebinding", () => {
  const command = new UserCommandComponent(
    {
      kind: "userTurnPart",
      part: { kind: "slashCommand", command: "/compact", args: "" },
      textKind: "prompt",
    },
    () => "collapsed",
  );
  command.setOutput([
    {
      kind: "userTurnPart",
      part: { kind: "slashCommandOutput", text: "line 1\nline 2" },
      textKind: "prompt",
    },
  ]);
  const agent = new ToolExecutionComponent(
    toolElementWithoutApiMessage(
      "t",
      { name: "Agent", input: { prompt: "go" } },
      "/",
    ),
    () => "collapsed",
  );
  agent.setSubagentTranscript(nestedPrompt());
  assert.match(command.render(80).join("\n"), /ctrl\+o to expand/);
  assert.match(agent.render(80).join("\n"), /ctrl\+o to expand/);
  try {
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, {
        "app.tools.expand": "ctrl+e",
      }),
    );
    assert.match(command.render(80).join("\n"), /ctrl\+e to expand/);
    assert.match(agent.render(80).join("\n"), /ctrl\+e to expand/);
    setKeybindings(
      new KeybindingsManager(CLAUCTL_KEYBINDINGS, { "app.tools.expand": [] }),
    );
    assert.doesNotMatch(command.render(80).join("\n"), /to expand/);
    assert.doesNotMatch(agent.render(80).join("\n"), /to expand/);
  } finally {
    setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));
  }
});
