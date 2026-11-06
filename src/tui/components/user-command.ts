// Custom, claude-2.1.211-style local-command block (parity spec, phase 5):
//
//   ❯ /login                       (or `❯ ! cmd` for bash passthrough)
//     ⤷  Login successful          captured output, collapsed like a tool
//                                  (one line, or "N lines (ctrl+o to expand)")
//
// The command line reuses the user prompt's ❯ band; the output block reuses
// the tool components' ⤷ formatting and the same ctrl+o expansion. A
// standalone output (no preceding command in the transcript) renders as a
// bare ⤷ block.

import {
  type ExpansionLevel,
  placedUserTurnPart,
  type PresentationContext,
  userTurnPartView,
} from "../../view/element-view/index.ts";
import type { UserTurnPart } from "../../view/element/index.ts";
import { keyHint } from "../keybindings.ts";
import { CachedLinesComponent } from "./cached-lines.ts";
import { ANSI_STYLE, MARKDOWN_THEME } from "../../view/style/index.ts";
import { bandLines, USER_GUTTER_WIDTH } from "./user-message.ts";

/** The parts a command line shows. */
export type CommandPart = Extract<
  UserTurnPart,
  { kind: "slashCommand" | "bashInput" }
>;

/** The kinds of output a command block shows. */
export type OutputKind = "slashCommandOutput" | "bashOutput";

/** A level per command and output kind. */
export type CommandExpansionLevels = Readonly<
  Record<CommandPart["kind"] | OutputKind, ExpansionLevel>
>;

export class UserCommandComponent extends CachedLinesComponent {
  private readonly commandPart: CommandPart | undefined;
  readonly outputKind: OutputKind;
  private output: string | undefined;
  private expansionLevels: CommandExpansionLevels = {
    slashCommand: "collapsed",
    slashCommandOutput: "collapsed",
    bashInput: "collapsed",
    bashOutput: "collapsed",
  };

  /** Given an output kind instead of a command, renders a standalone
   *  output block. */
  constructor(commandOrOutputKind: CommandPart | OutputKind) {
    super();
    if (typeof commandOrOutputKind === "string") {
      this.commandPart = undefined;
      this.outputKind = commandOrOutputKind;
    } else {
      this.commandPart = commandOrOutputKind;
      this.outputKind = outputKindOf(commandOrOutputKind);
    }
  }

  setOutput(text: string): void {
    this.output = text;
  }

  setExpansionLevels(levels: CommandExpansionLevels): void {
    this.expansionLevels = levels;
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.output,
      this.expansionLevels,
      keyHint("app.tools.expand", "to expand"),
    ];
  }

  protected computeLines(width: number): string[] {
    const outputLevel = this.expansionLevels[this.outputKind];
    const expandHint = keyHint("app.tools.expand", "to expand");
    const context = (viewWidth: number): PresentationContext => ({
      style: ANSI_STYLE,
      width: viewWidth,
      markdownTheme: MARKDOWN_THEME,
      hyperlinks: false,
      ...(expandHint !== undefined && { expandHint }),
    });
    const lines: string[] = [];
    const commandLevel =
      this.commandPart === undefined
        ? undefined
        : this.expansionLevels[this.commandPart.kind];
    if (
      this.commandPart !== undefined &&
      commandLevel !== undefined &&
      commandLevel !== "hidden"
    ) {
      const command = userTurnPartView.render(
        this.commandPart,
        commandLevel,
        context(width - USER_GUTTER_WIDTH),
      );
      if (command.level !== "coalesced") {
        lines.push(...bandLines(command.lines));
      }
    }
    if (this.output !== undefined && outputLevel !== "hidden") {
      const output = placedUserTurnPart(
        { kind: "slashCommandOutput", text: this.output.trim() },
        outputLevel,
        context(width - USER_GUTTER_WIDTH),
      );
      if (output.level !== "coalesced") {
        lines.push(
          ...output.lines.map(
            (line) => `${" ".repeat(USER_GUTTER_WIDTH)}${line}`,
          ),
        );
      }
    }
    return lines.length === 0 ? [] : ["", ...lines];
  }
}

function outputKindOf(commandPart: CommandPart): OutputKind {
  switch (commandPart.kind) {
    case "slashCommand":
      return "slashCommandOutput";
    case "bashInput":
      return "bashOutput";
  }
}
