// One user turn — prompt text, slash command, its output — as a single
// component, so a dequeue echo's provisional rendering is replaced in place
// by the entry's (Transcript.replaceItem). Composes
// UserMessageComponent (prompt, contextTag) and UserCommandComponent
// (slashCommand, bashInput; an output view attaches to the turn's command
// child while it holds none, else renders as a standalone ⤷ block).

import { Container } from "@earendil-works/pi-tui";
import {
  outputText,
  type ExpansionLevel,
} from "../../view/entry-view/index.ts";
import type { UserTurnView } from "../../view/sdk-render.ts";
import { type CommandView, UserCommandComponent } from "./user-command.ts";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
import { UserMessageComponent } from "./user-message.ts";

export const isOutputView = (view: UserTurnView): boolean =>
  view.kind === "commandOutput" || view.kind === "bashOutput";

export interface UserTurnExpansionLevels {
  readonly prompt: ExpansionLevel;
  readonly injected: ExpansionLevel;
  readonly command: ExpansionLevel;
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
  private attachedOutput: string | undefined;
  /** The turn's command child, the target of output views. */
  private commandChild: CommandChild | undefined;

  constructor(
    views: readonly UserTurnView[],
    textKind: UserTextKind,
    expansionLevels: UserTurnExpansionLevels,
  ) {
    super();
    this.textKind = textKind;
    this.userTurnExpansionLevels = expansionLevels;
    this.updateContent(views);
  }

  /** Re-renders from `views`; attached output and levels carry over. */
  updateContent(views: readonly UserTurnView[]): void {
    this.clear();
    this.commandChild = undefined;
    for (const view of views) {
      switch (view.kind) {
        case "prompt":
        case "contextTag":
          this.addChild(
            new UserMessageComponent(
              view,
              this.textLevel(this.userTurnExpansionLevels),
            ),
          );
          break;
        case "slashCommand":
          this.addCommand(view, view.command);
          break;
        case "bashInput":
          this.addCommand(view, undefined);
          break;
        case "commandOutput":
        case "bashOutput": {
          const text = outputText(view);
          if (text !== undefined) {
            this.addOutput(text);
          }
          break;
        }
      }
    }
    if (this.attachedOutput !== undefined) {
      this.addOutput(this.attachedOutput);
    }
  }

  /** Output under the turn's command child. True when attached; false when
   *  the turn has no command child or it already holds output — the caller
   *  renders the output standalone. */
  attachOutput(text: string): boolean {
    const attached = this.attachToCommand(text);
    if (attached) {
      this.attachedOutput = text;
    }
    return attached;
  }

  setExpansionLevels(expansionLevels: UserTurnExpansionLevels): void {
    this.userTurnExpansionLevels = expansionLevels;
    for (const child of this.children) {
      if (child instanceof UserCommandComponent) {
        child.setExpansionLevel(expansionLevels.command);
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

  private addCommand(view: CommandView, command: string | undefined): void {
    const component = new UserCommandComponent(view);
    component.setExpansionLevel(this.userTurnExpansionLevels.command);
    this.addChild(component);
    this.commandChild = { component, command, hasOutput: false };
  }

  private attachToCommand(text: string): boolean {
    if (this.commandChild === undefined || this.commandChild.hasOutput) {
      return false;
    }
    this.commandChild.hasOutput = true;
    this.commandChild.component.setOutput(text);
    return true;
  }

  /** An output view inside the turn: attached like `attachOutput`, but a
   *  turn without a command to hold it shows the output as a bare block. */
  private addOutput(text: string): void {
    if (this.attachToCommand(text)) {
      return;
    }
    const component = new UserCommandComponent(undefined);
    component.setOutput(text);
    component.setExpansionLevel(this.userTurnExpansionLevels.command);
    this.addChild(component);
  }
}
