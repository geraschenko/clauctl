// One user turn — prompt text, slash command, its output — as a single
// component, so a dequeue echo's provisional rendering is replaced in place
// by the entry's (Transcript.replaceItem). Composes
// UserMessageComponent (prompt, contextTag) and UserCommandComponent
// (slashCommand, bashInput; an output part attaches to the turn's command
// child while it holds none, else renders as a standalone ⤷ block).

import { Container } from "@earendil-works/pi-tui";
import {
  type ElementKind,
  type ExpansionLevel,
  outputText,
} from "../../view/element-view/index.ts";
import type { UserTurnPartElement } from "../../view/element/index.ts";
import {
  type OutputKind,
  type OutputPartElement,
  UserCommandComponent,
} from "./user-command.ts";
import { UserMessageComponent } from "./user-message.ts";
import { joinBlocks, spacedBlock } from "./spacing.ts";

/** A message's parts as a command's output: the output that shows
 *  (output with no text shows nothing), when every part is output;
 *  undefined when any part is not. */
export function commandOutputElements(
  partElements: readonly UserTurnPartElement[],
): readonly OutputPartElement[] | undefined {
  const outputElements: OutputPartElement[] = [];
  for (const element of partElements) {
    const { part } = element;
    switch (part.kind) {
      case "slashCommandOutput":
      case "bashOutput":
        if (outputText(part) !== undefined) {
          outputElements.push({ ...element, part });
        }
        break;
      case "prompt":
      case "contextTag":
      case "slashCommand":
      case "bashInput":
        return undefined;
    }
  }
  return outputElements;
}

interface CommandChild {
  component: UserCommandComponent;
  hasOutput: boolean;
}

export class UserTurnComponent extends Container {
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;
  /** Output attached after rendering (a later frame or entry); re-applied
   *  on every re-render. */
  private attachedOutput: readonly OutputPartElement[] | undefined;
  /** The turn's command child, the target of output parts. */
  private commandChild: CommandChild | undefined;

  constructor(
    elements: readonly UserTurnPartElement[],
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  ) {
    super();
    this.levelOf = levelOf;
    this.updateContent(elements);
  }

  /** Re-renders from `elements`; attached output and `levelOf` carry
   *  over. */
  updateContent(elements: readonly UserTurnPartElement[]): void {
    this.clear();
    this.commandChild = undefined;
    for (const element of elements) {
      const { part } = element;
      switch (part.kind) {
        case "prompt":
        case "contextTag":
          this.addChild(
            new UserMessageComponent({ ...element, part }, this.levelOf),
          );
          break;
        case "slashCommand":
        case "bashInput": {
          const component = new UserCommandComponent(
            { ...element, part },
            this.levelOf,
          );
          this.addChild(component);
          this.commandChild = { component, hasOutput: false };
          break;
        }
        case "slashCommandOutput":
        case "bashOutput":
          // Output with no text shows nothing.
          if (outputText(part) !== undefined) {
            this.addOutput([{ ...element, part }]);
          }
          break;
      }
    }
    if (this.attachedOutput !== undefined) {
      this.addOutput(this.attachedOutput);
    }
  }

  /** Output under the turn's command child. True when attached; false when
   *  the turn has no command, or its command already holds output (the
   *  caller places them standalone). */
  attachOutput(outputElements: readonly OutputPartElement[]): boolean {
    const isAttached = this.attachToCommand(outputElements);
    if (isAttached) {
      this.attachedOutput = outputElements;
    }
    return isAttached;
  }

  /** Each part is a spaced block, whatever its level. */
  override render(width: number): string[] {
    return joinBlocks(
      this.children.map((child) => spacedBlock(child.render(width))),
    );
  }

  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void {
    this.levelOf = levelOf;
    for (const child of this.children) {
      if (
        child instanceof UserCommandComponent ||
        child instanceof UserMessageComponent
      ) {
        child.setLevelOf(levelOf);
      }
    }
  }

  private attachToCommand(
    outputElements: readonly OutputPartElement[],
  ): boolean {
    if (this.commandChild === undefined || this.commandChild.hasOutput) {
      return false;
    }
    this.commandChild.hasOutput = true;
    this.commandChild.component.setOutput(outputElements);
    return true;
  }

  /** An output part inside the turn: attached like `attachOutput`, but a
   *  turn without a command to hold it shows the output as a bare block. */
  private addOutput(outputElements: readonly OutputPartElement[]): void {
    const [first] = outputElements;
    if (first === undefined || this.attachToCommand(outputElements)) {
      return;
    }
    const kind: OutputKind = first.part.kind;
    const component = new UserCommandComponent(kind, this.levelOf);
    component.setOutput(outputElements);
    this.addChild(component);
  }
}
