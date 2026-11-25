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
  type ElementKind,
  elementLevel,
  elementView,
  type ExpansionLevel,
  type LinesShownElement,
  placedUserTurnPart,
  type PresentationContext,
  showAtLevel,
} from "../../view/element-view/index.ts";
import type {
  UserTurnPart,
  UserTurnPartElement,
} from "../../view/element/index.ts";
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

/** A command part as its element. */
export type CommandPartElement = UserTurnPartElement & {
  readonly part: CommandPart;
};

/** An output part as its element. */
export type OutputPartElement = UserTurnPartElement & {
  readonly part: OutputPart;
};

export class UserCommandComponent extends CachedLinesComponent {
  private readonly commandElement: CommandPartElement | undefined;
  readonly outputKind: OutputKind;
  /** Empty until output arrives. */
  private outputElements: readonly OutputPartElement[] = [];
  private levelOf: (elementKind: ElementKind) => ExpansionLevel;

  /** Given an output kind instead of a command, renders a standalone
   *  output block. */
  constructor(
    commandElementOrOutputKind: CommandPartElement | OutputKind,
    levelOf: (elementKind: ElementKind) => ExpansionLevel,
  ) {
    super();
    this.levelOf = levelOf;
    if (typeof commandElementOrOutputKind === "string") {
      this.commandElement = undefined;
      this.outputKind = commandElementOrOutputKind;
    } else {
      this.commandElement = commandElementOrOutputKind;
      this.outputKind = outputKindOf(commandElementOrOutputKind.part);
    }
  }

  setOutput(outputElements: readonly OutputPartElement[]): void {
    this.outputElements = outputElements;
  }

  setLevelOf(levelOf: (elementKind: ElementKind) => ExpansionLevel): void {
    this.levelOf = levelOf;
  }

  protected cacheKey(): readonly unknown[] {
    return [
      this.outputElements,
      this.levelOf,
      keyHint("app.tools.expand", "to expand"),
    ];
  }

  protected computeLines(width: number): string[] {
    const expandHint = keyHint("app.tools.expand", "to expand");
    const context: PresentationContext = {
      style: ANSI_STYLE,
      width: width - USER_GUTTER_WIDTH,
      markdownTheme: MARKDOWN_THEME,
      hyperlinks: false,
      ...(expandHint !== undefined && { expandHint }),
    };
    const lines: string[] = [];
    const shownCommand =
      this.commandElement === undefined
        ? undefined
        : this.linesShown(this.commandElement);
    if (shownCommand !== undefined) {
      lines.push(...bandLines(elementView.render(shownCommand, context)));
    }
    for (const outputElement of this.outputElements) {
      const shownOutput = this.linesShown(outputElement);
      if (shownOutput !== undefined) {
        lines.push(
          ...placedUserTurnPart(outputElement, shownOutput.level, context).map(
            (line) => `${" ".repeat(USER_GUTTER_WIDTH)}${line}`,
          ),
        );
      }
    }
    return lines;
  }

  /** The part at its level; a part gives no clause, so coalesced shows
   *  at one-line. Undefined when hidden. */
  private linesShown(
    element: UserTurnPartElement,
  ): LinesShownElement | undefined {
    const level = elementLevel(element, this.levelOf);
    if (level === "hidden") {
      return undefined;
    }
    const shown = showAtLevel(element, level);
    return shown.level === "coalesced" ? { element, level: "one-line" } : shown;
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
