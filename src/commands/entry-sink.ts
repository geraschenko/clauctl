/**
 * Where canonical entries are rendered for the streaming commands (tail,
 * prompt): one push per entry, end() flushes (the cursor line for formatted
 * messages). Shared by every path that emits entries so they cannot diverge.
 * The messages legs run MessageProjector — the projectEntries streaming core;
 * the canonical filter has already been applied by whichever path feeds the
 * sink.
 */

import {
  DEFAULT_ENTRY_FORMAT_OPTIONS,
  formatEntryLine,
} from "../format/entries.ts";
import { MessageFormatter } from "../format/messages.ts";
import type { MessageFormatOptions } from "../format/types.ts";
import {
  type ToolCall,
  trackToolCalls,
} from "../core/session/track-tool-calls.ts";
import type { CommandContext } from "../core/generated/targets.ts";
import type { SessionEntry } from "../core/session/file.ts";
import { MessageProjector } from "../core/session/messages.ts";

export interface EntrySink {
  push(entry: SessionEntry): void;
  end(): void;
}

export function entrySink(
  context: CommandContext,
  type: "messages" | "entries",
  json: boolean,
  formatOptions: MessageFormatOptions,
): EntrySink {
  const write = (text: string): void => {
    if (text !== "") {
      context.process.stdout.write(text);
    }
  };
  if (type === "entries") {
    const toolCalls = new Map<string, ToolCall>();
    return {
      push: (entry) => {
        if (json) {
          write(`${JSON.stringify(entry)}\n`);
          return;
        }
        write(
          `${formatEntryLine(entry, DEFAULT_ENTRY_FORMAT_OPTIONS, toolCalls)}\n`,
        );
        trackToolCalls(entry, toolCalls);
      },
      end: () => {},
    };
  }
  const projector = new MessageProjector();
  if (json) {
    return {
      push: (entry) => {
        for (const record of projector.push(entry)) {
          write(`${JSON.stringify(record)}\n`);
        }
      },
      end: () => {},
    };
  }
  const formatter = new MessageFormatter(formatOptions);
  return {
    push: (entry) => {
      for (const record of projector.push(entry)) {
        write(formatter.push(record));
      }
    },
    end: () => write(formatter.end()),
  };
}
