// DO NOT MODIFY — generated from pictl by scripts/sync-from-pictl.mjs.
// The canonical copy lives in pictl; edit it there and re-run the script.

/**
 * Format-agnostic input plumbing: read a file arg or stdin, parse JSON/JSONL
 * with useful errors.
 *
 * This file is synced verbatim into clauctl (its scripts/sync-from-clauctl.mjs
 * copies it with textual renames), so it must only import node builtins and
 * files in clauctl's shared core set (currently ./targets.ts and ./util.ts) —
 * no pi types, no format files.
 */

import { readFile } from "node:fs/promises";
import type { CommandContext } from "./targets.ts";
import { UsageError } from "./util.ts";

/** Returns stdin exactly as received; trailing-newline policy is the
 *  caller's (e.g. prompt text strips the shell's newline, documents don't). */
export async function readStdin(
  stdin: AsyncIterable<Buffer | string>,
): Promise<string> {
  let data = "";
  for await (const chunk of stdin) {
    data += chunk.toString();
  }
  return data;
}

/** The stdin streams a text argument has read: a second `-` would read
 *  nothing, so `argumentText` refuses it. */
const stdinsRead = new WeakSet<object>();

/**
 * The text a text argument stands for (`textArg`, `textFlag` in ./cli.ts):
 * `-` is all of stdin, `@path` (an `@` followed by no whitespace) is that
 * file's contents, and anything else is the text itself, so a prompt like
 * `@src/foo.ts explain this` is sent as typed. One trailing newline, the
 * shell's or the editor's, is not part of the text. Stdin or a file that
 * holds no text is a usage error, as is a second `-` in one command.
 */
export async function argumentText(
  textArgument: string,
  context: CommandContext,
): Promise<string> {
  let text: string;
  let source: string;
  if (textArgument === "-") {
    // Reading stdin is Node-specific; Stricli's process type models
    // portable stdio only.
    const stdin = (context.process as NodeJS.Process).stdin;
    if (stdinsRead.has(stdin)) {
      throw new UsageError("only one argument of a command may be - (stdin)");
    }
    stdinsRead.add(stdin);
    text = await readStdin(stdin);
    source = "stdin";
  } else if (/^@\S+$/u.test(textArgument)) {
    const path = textArgument.slice(1);
    try {
      text = await readFile(path, "utf8");
    } catch (error) {
      throw new UsageError(
        `cannot read ${path}, named by the argument ${textArgument}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    source = path;
  } else {
    return textArgument;
  }
  text = text.replace(/\r?\n$/u, "");
  if (text === "") {
    throw new UsageError(`${source} is empty, so the argument has no text`);
  }
  return text;
}

export async function readInputFile(
  context: CommandContext,
  file: string | undefined,
): Promise<string> {
  if (file === undefined || file === "-") {
    return await readStdin((context.process as NodeJS.Process).stdin);
  }
  return await readFile(file, "utf8");
}

export function parseJsonlInput(input: string): readonly unknown[] {
  const lines = input.split(/\r?\n/u).filter((line) => line.trim() !== "");
  return lines.map((line, index) => {
    try {
      return JSON.parse(line) as unknown;
    } catch (error) {
      throw new UsageError(
        `invalid JSONL line ${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  });
}
