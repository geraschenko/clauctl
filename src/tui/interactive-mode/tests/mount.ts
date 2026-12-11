/**
 * Mounts an `InteractiveMode` for a test to observe as a user would: keys
 * go in through a scripted terminal, assertions read the rendered screen,
 * and the protocol client answers when the test says so (the harness
 * docs/follow-ups/old/interactive-mode-test-harness.md asks for).
 *
 * Read `screen()` before sending a key to a component that has just
 * mounted: a component may lay itself out only when it renders (the tree
 * selector builds its rows there), and a key sent earlier does nothing.
 */

import assert from "node:assert/strict";
import {
  KeybindingsManager,
  setKeybindings,
  type Terminal,
  TuiMainScreen,
} from "@earendil-works/pi-tui";
import { stripAnsi } from "../../../core/generated/text.ts";
import type { ProtocolClient } from "../../../core/protocol-client/index.ts";
import type {
  AgentState,
  ProtocolRequest,
} from "../../../core/protocol/index.ts";
import type { SessionEntry } from "../../../core/session/file.ts";
import { CLAUCTL_KEYBINDINGS } from "../../keybindings.ts";
import { InteractiveMode } from "../interactive-mode.ts";

// The TUI's hints and key matching read clauctl's keybindings
// (runInteractive installs them).
setKeybindings(new KeybindingsManager(CLAUCTL_KEYBINDINGS, {}));

/**
 * A terminal that draws nowhere and lets the test type. Each `sendKeys`
 * call is one input chunk, which pi-tui treats as one key event (its key
 * matching runs on the whole chunk; only bracketed paste is split), so a
 * key like Enter must be sent on its own — as a raw-mode terminal does.
 */
class ScriptedTerminal implements Terminal {
  readonly columns = 100;
  readonly rows = 40;
  readonly kittyProtocolActive = false;
  private onInput: ((data: string) => void) | undefined;

  sendKeys(data: string): void {
    assert.ok(this.onInput, "the TUI has not started");
    this.onInput(data);
  }

  start(onInput: (data: string) => void): void {
    this.onInput = onInput;
  }
  stop(): void {}
  drainInput(): Promise<void> {
    return Promise.resolve();
  }
  write(): void {}
  moveBy(): void {}
  hideCursor(): void {}
  showCursor(): void {}
  clearLine(): void {}
  clearFromCursor(): void {}
  clearScreen(): void {}
  setTitle(): void {}
  setProgress(): void {}
  setProgramStatus(): void {}
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

export interface ScriptedClient {
  client: ProtocolClient;
  /** One deferred per `supported-models` request, in order. */
  modelFetches: Deferred<unknown>[];
  sent: ProtocolRequest[];
}

/** Each `supported-models` request settles when the test says so. */
function newScriptedClient(): ScriptedClient {
  const modelFetches: Deferred<unknown>[] = [];
  const sent: ProtocolRequest[] = [];
  const client = {
    request(request: ProtocolRequest): Promise<unknown> {
      sent.push(request);
      if (request.type === "initialization-result") {
        return Promise.resolve({ commands: [] });
      }
      if (request.type === "supported-models") {
        const modelFetch = deferred<unknown>();
        modelFetches.push(modelFetch);
        return modelFetch.promise;
      }
      return Promise.resolve(undefined);
    },
  } as unknown as ProtocolClient;
  return {
    client,
    modelFetches,
    sent,
  };
}

export interface MountedMode extends ScriptedClient {
  mode: InteractiveMode;
  ui: TuiMainScreen;
  /** The whole rendered screen as plain text. */
  screen: () => string;
  sendKeys: (data: string) => void;
}

/** An `InteractiveMode` attached at `seed` with its history entries. */
export function mount(
  seed: AgentState,
  historyEntries: readonly SessionEntry[],
  {
    showResolvedBoundary = false,
    startupWarnings = [],
  }: { showResolvedBoundary?: boolean; startupWarnings?: string[] } = {},
): MountedMode {
  const scriptedClient = newScriptedClient();
  const terminal = new ScriptedTerminal();
  const ui = new TuiMainScreen(terminal);
  const mode = new InteractiveMode(
    ui,
    scriptedClient.client,
    seed,
    historyEntries,
    startupWarnings,
    {
      tuiMode: "fullscreen",
      showResolvedBoundary,
      tree: { showSizes: true },
    },
  );
  ui.start();
  const screen = (): string =>
    ui.render(terminal.columns).map(stripAnsi).join("\n");
  return {
    mode,
    ui,
    screen,
    sendKeys: (data: string) => terminal.sendKeys(data),
    ...scriptedClient,
  };
}

/** Lets settled promises' continuations run (a selector after its
 *  fetch). */
export const settle = (): Promise<void> =>
  new Promise((resolve) => setImmediate(resolve));
