// Custom, claude-style local-command block:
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
  type LinesLevel,
  placedUserTurnPart,
  type PresentationContext,
  type ShownLevel,
  userTurnPartView,
} from "../../view/element-view/index.ts";
import type { UserTextKind } from "../../core/session/entry-predicates.ts";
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

/** The parts a command block shows as its output. */
export type OutputPart = Extract<UserTurnPart, { kind: OutputKind }>;

/** A level per command and output kind. */
export type CommandExpansionLevels = Readonly<
  Record<CommandPart["kind"] | OutputKind, ExpansionLevel>
>;

export class UserCommandComponent extends CachedLinesComponent {
  private readonly commandPart: CommandPart | undefined;
  readonly outputKind: OutputKind;
  /** Empty until output arrives. */
  private outputParts: readonly OutputPart[] = [];
  /** Who wrote the turn the command belongs to. */
  private readonly textKind: UserTextKind;
  private expansionLevels: CommandExpansionLevels = {
    slashCommand: "collapsed",
    slashCommandOutput: "collapsed",
    bashInput: "collapsed",
    bashOutput: "collapsed",
  };

  /** Given an output kind instead of a command, renders a standalone
   *  output block. */
  constructor(
    commandOrOutputKind: CommandPart | OutputKind,
    textKind: UserTextKind,
  ) {
    super();
    this.textKind = textKind;
    if (typeof commandOrOutputKind === "string") {
      this.commandPart = undefined;
      this.outputKind = commandOrOutputKind;
    } else {
      this.commandPart = commandOrOutputKind;
      this.outputKind = outputKindOf(commandOrOutputKind);
    }
  }

  setOutput(outputParts: readonly OutputPart[]): void {
    this.outputParts = outputParts;
  }

  setExpansionLevels(levels: CommandExpansionLevels): void {
    this.expansionLevels = levels;
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.outputParts,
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
      lines.push(
        ...bandLines(
          userTurnPartView.render(
            this.commandPart,
            atLeastOneLine(commandLevel),
            context(width - USER_GUTTER_WIDTH),
          ),
        ),
      );
    }
    if (outputLevel !== "hidden") {
      for (const outputPart of this.outputParts) {
        lines.push(
          ...placedUserTurnPart(
            { kind: "userTurnPart", part: outputPart, textKind: this.textKind },
            atLeastOneLine(outputLevel),
            context(width - USER_GUTTER_WIDTH),
          ).map((line) => `${" ".repeat(USER_GUTTER_WIDTH)}${line}`),
        );
      }
    }
    return lines;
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

/** A command part gives no clause, so coalesced shows it at one-line. */
function atLeastOneLine(level: ShownLevel): LinesLevel {
  return level === "coalesced" ? "one-line" : level;
}
