// One user turn — prompt text, slash command, its output — as a single
// component, so a dequeue echo's provisional rendering is replaced in place
// by the entry's (Transcript.replaceItem). Composes
// UserMessageComponent (prompt, contextTag) and UserCommandComponent
// (slashCommand, bashInput; an output part attaches to the turn's command
// child while it holds none, else renders as a standalone ⤷ block).

import { Container } from "@earendil-works/pi-tui";
import {
  outputText,
  type ExpansionLevel,
} from "../../view/element-view/index.ts";
import type { UserTurnPart } from "../../view/element/index.ts";
import {
  type CommandExpansionLevels,
  type CommandPart,
  type OutputKind,
  type OutputPart,
  UserCommandComponent,
} from "./user-command.ts";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import { UserMessageComponent } from "./user-message.ts";
import { joinBlocks, spacedBlock } from "./spacing.ts";

export const isOutputPart = (part: UserTurnPart): part is OutputPart =>
  part.kind === "slashCommandOutput" || part.kind === "bashOutput";

export interface UserTurnExpansionLevels extends CommandExpansionLevels {
  readonly prompt: ExpansionLevel;
  readonly injected: ExpansionLevel;
}

interface CommandChild {
  component: UserCommandComponent;
  /** The slash command (e.g. "/compact"); undefined for bash passthrough. */
  command: string | undefined;
  hasOutput: boolean;
}

export class UserTurnComponent extends Container {
  private userTurnExpansionLevels: UserTurnExpansionLevels;
  /** Who wrote the turn's text: it takes that kind's level. */
  private readonly textKind: UserTextKind;
  /** Output attached after rendering (a later frame or entry); re-applied
   *  on every re-render. */
  private attachedOutput:
    | { readonly outputParts: readonly OutputPart[]; readonly kind: OutputKind }
    | undefined;
  /** The turn's command child, the target of output parts. */
  private commandChild: CommandChild | undefined;

  constructor(
    parts: readonly UserTurnPart[],
    textKind: UserTextKind,
    expansionLevels: UserTurnExpansionLevels,
  ) {
    super();
    this.textKind = textKind;
    this.userTurnExpansionLevels = expansionLevels;
    this.updateContent(parts);
  }

  /** Re-renders from `parts`; attached output and levels carry over. */
  updateContent(parts: readonly UserTurnPart[]): void {
    this.clear();
    this.commandChild = undefined;
    for (const part of parts) {
      switch (part.kind) {
        case "prompt":
        case "contextTag":
          this.addChild(
            new UserMessageComponent(
              part,
              this.textLevel(this.userTurnExpansionLevels),
            ),
          );
          break;
        case "slashCommand":
          this.addCommand(part, part.command);
          break;
        case "bashInput":
          this.addCommand(part, undefined);
          break;
        case "slashCommandOutput":
        case "bashOutput": {
          if (outputText(part) !== undefined) {
            this.addOutput([part], part.kind);
          }
          break;
        }
      }
    }
    if (this.attachedOutput !== undefined) {
      this.addOutput(this.attachedOutput.outputParts, this.attachedOutput.kind);
    }
  }

  /** Output under the turn's command child. True when attached; false when
   *  the turn has no command child or it already holds output — the caller
   *  renders the output standalone. */
  attachOutput(outputParts: readonly OutputPart[]): boolean {
    const outputKind = this.attachToCommand(outputParts);
    if (outputKind !== undefined) {
      this.attachedOutput = { outputParts, kind: outputKind };
    }
    return outputKind !== undefined;
  }

  /** Each part is a spaced block, whatever its level. */
  override render(width: number): string[] {
    return joinBlocks(
      this.children.map((child) => spacedBlock(child.render(width))),
    );
  }

  setExpansionLevels(expansionLevels: UserTurnExpansionLevels): void {
    this.userTurnExpansionLevels = expansionLevels;
    for (const child of this.children) {
      if (child instanceof UserCommandComponent) {
        child.setExpansionLevels(expansionLevels);
      } else if (child instanceof UserMessageComponent) {
        child.setExpansionLevel(this.textLevel(expansionLevels));
      }
    }
  }

  private textLevel(expansionLevels: UserTurnExpansionLevels): ExpansionLevel {
    switch (this.textKind) {
      case "prompt":
        return expansionLevels.prompt;
      case "injected":
        return expansionLevels.injected;
    }
  }

  private addCommand(part: CommandPart, command: string | undefined): void {
    const component = new UserCommandComponent(part, this.textKind);
    component.setExpansionLevels(this.userTurnExpansionLevels);
    this.addChild(component);
    this.commandChild = { component, command, hasOutput: false };
  }

  /** The kind the output takes from its command; undefined when it
   *  found no command to hold it. */
  private attachToCommand(
    outputParts: readonly OutputPart[],
  ): OutputKind | undefined {
    if (this.commandChild === undefined || this.commandChild.hasOutput) {
      return undefined;
    }
    this.commandChild.hasOutput = true;
    this.commandChild.component.setOutput(outputParts);
    return this.commandChild.component.outputKind;
  }

  /** An output part inside the turn: attached like `attachOutput`, but a
   *  turn without a command to hold it shows the output as a bare block. */
  private addOutput(
    outputParts: readonly OutputPart[],
    kind: OutputKind,
  ): void {
    if (this.attachToCommand(outputParts) !== undefined) {
      return;
    }
    const component = new UserCommandComponent(kind, this.textKind);
    component.setOutput(outputParts);
    component.setExpansionLevels(this.userTurnExpansionLevels);
    this.addChild(component);
  }
}
