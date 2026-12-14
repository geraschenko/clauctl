/**
 * The claude-style parts of a user turn's content: prompts, the CLI's
 * local-command tags, and context tags.
 */

import type { MessageParam } from "@anthropic-ai/sdk/resources";

/** A user turn's words as the user sent them: its text blocks, joined by
 *  newlines. Blocks of other types (image, document) give nothing, so the
 *  text can go back into an editor and be sent again. */
export function userText(content: MessageParam["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/** A user turn's text to show: `userText`, with each block that is
 *  neither text nor a tool result as `[<type>]` (`[image]`,
 *  `[document]`) at its place, as `toolResultContentText` marks a
 *  result's blocks. A tool result is drawn with its call, never here. */
function userTextWithBlockMarks(content: MessageParam["content"]): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .flatMap((block): string[] => {
      if (block.type === "text") {
        return [block.text];
      }
      return block.type === "tool_result" ? [] : [`[${block.type}]`];
    })
    .join("\n");
}

/**
 * The visible pieces of a user turn, claude-style: plain prompts, the CLI's
 * local-command tags (`<command-name>`, `<local-command-stdout>`,
 * `<bash-input>`/`<bash-stdout>`/`<bash-stderr>`), and context tags like
 * `<ide_selection>`. Tag shapes are empirical, from captured sessions.
 */
export type UserTurnPart =
  | { readonly kind: "prompt"; readonly text: string }
  | {
      readonly kind: "slashCommand";
      readonly command: string;
      readonly args: string;
    }
  | { readonly kind: "slashCommandOutput"; readonly text: string }
  | { readonly kind: "bashInput"; readonly command: string }
  | {
      readonly kind: "bashOutput";
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly kind: "contextTag";
      readonly tag: string;
      readonly text: string;
    };

/** The CLI escapes exactly `<` and `>` inside its local-command tags
 *  (empirical: raw `&` appears unescaped in captured sessions), so one
 *  unescaping pass over extracted tag contents restores the text. */
function unescapeTagContent(text: string): string {
  return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">");
}

const CONTEXT_TAGS = ["ide_selection"];

/** `<tag>inner</tag>` at the start of `source` (undefined when the opening
 *  tag is absent or unclosed — the caller treats that as malformed). */
function extractTag(
  source: string,
  tag: string,
): { inner: string; rest: string } | undefined {
  const open = `<${tag}>`;
  if (!source.startsWith(open)) {
    return undefined;
  }
  const close = `</${tag}>`;
  const end = source.indexOf(close, open.length);
  if (end === -1) {
    return undefined;
  }
  return {
    inner: source.slice(open.length, end),
    rest: source.slice(end + close.length),
  };
}

const COMMAND_TAGS = ["command-name", "command-message", "command-args"];

/**
 * Parse one user turn's text into parts. Command tags appear in any order
 * (both name-first and message-first occur in real sessions), whitespace-
 * separated; `<local-command-caveat>` renders nothing (its entries are
 * normally isMeta-filtered anyway); text outside known tags is a prompt.
 * A malformed known tag (unclosed) falls back to one verbatim prompt part.
 */
export function userTurnPartsFromText(text: string): UserTurnPart[] {
  const parts: UserTurnPart[] = [];
  let rest = text;
  let plain = "";
  const flushPlain = (): void => {
    if (plain.trim() !== "") {
      parts.push({ kind: "prompt", text: plain.trim() });
    }
    plain = "";
  };
  while (rest !== "") {
    if (COMMAND_TAGS.some((tag) => rest.startsWith(`<${tag}>`))) {
      let command: string | undefined;
      let args = "";
      let matched = extractCommandTag(rest);
      while (matched !== undefined) {
        if (matched.tag === "command-name") {
          command = unescapeTagContent(matched.inner);
        } else if (matched.tag === "command-args") {
          args = unescapeTagContent(matched.inner);
        }
        rest = matched.rest.replace(/^\s+/, "");
        matched = extractCommandTag(rest);
      }
      if (command === undefined) {
        return [{ kind: "prompt", text }];
      }
      flushPlain();
      parts.push({ kind: "slashCommand", command, args });
      continue;
    }
    const stdout = extractTag(rest, "local-command-stdout");
    if (stdout !== undefined) {
      flushPlain();
      parts.push({
        kind: "slashCommandOutput",
        text: unescapeTagContent(stdout.inner),
      });
      rest = stdout.rest.replace(/^\s+/, "");
      continue;
    }
    const caveat = extractTag(rest, "local-command-caveat");
    if (caveat !== undefined) {
      rest = caveat.rest.replace(/^\s+/, "");
      continue;
    }
    const bashInput = extractTag(rest, "bash-input");
    if (bashInput !== undefined) {
      flushPlain();
      parts.push({
        kind: "bashInput",
        command: unescapeTagContent(bashInput.inner),
      });
      rest = bashInput.rest.replace(/^\s+/, "");
      continue;
    }
    if (rest.startsWith("<bash-stdout>") || rest.startsWith("<bash-stderr>")) {
      const bashStdout = extractTag(rest, "bash-stdout");
      const afterStdout = bashStdout?.rest.replace(/^\s+/, "") ?? rest;
      const bashStderr = extractTag(afterStdout, "bash-stderr");
      if (bashStdout === undefined && bashStderr === undefined) {
        return [{ kind: "prompt", text }];
      }
      flushPlain();
      parts.push({
        kind: "bashOutput",
        stdout: unescapeTagContent(bashStdout?.inner ?? ""),
        stderr: unescapeTagContent(bashStderr?.inner ?? ""),
      });
      rest = (bashStderr?.rest ?? afterStdout).replace(/^\s+/, "");
      continue;
    }
    const contextTag = CONTEXT_TAGS.find((tag) => rest.startsWith(`<${tag}>`));
    if (contextTag !== undefined) {
      const extracted = extractTag(rest, contextTag);
      if (extracted === undefined) {
        return [{ kind: "prompt", text }];
      }
      flushPlain();
      // A blank tag (an empty `<ide_selection>`) has nothing to show.
      if (extracted.inner.trim() !== "") {
        parts.push({
          kind: "contextTag",
          tag: contextTag,
          text: extracted.inner,
        });
      }
      rest = extracted.rest.replace(/^\s+/, "");
      continue;
    }
    // An unclosed known tag start would loop forever; any known opener
    // reaching here is malformed → verbatim fallback.
    if (knownTagAt(rest)) {
      return [{ kind: "prompt", text }];
    }
    const next = nextKnownTagIndex(rest);
    plain += rest.slice(0, next);
    rest = rest.slice(next);
  }
  flushPlain();
  return parts;
}

function extractCommandTag(
  source: string,
): { tag: string; inner: string; rest: string } | undefined {
  for (const tag of COMMAND_TAGS) {
    const extracted = extractTag(source, tag);
    if (extracted !== undefined) {
      return { tag, ...extracted };
    }
  }
  return undefined;
}

const KNOWN_TAGS = [
  ...COMMAND_TAGS,
  "local-command-stdout",
  "local-command-caveat",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
  ...CONTEXT_TAGS,
];

function knownTagAt(source: string): boolean {
  return KNOWN_TAGS.some((tag) => source.startsWith(`<${tag}>`));
}

/** Offset of the next known tag opener (source length when none). */
function nextKnownTagIndex(source: string): number {
  let index = source.indexOf("<", 1);
  while (index !== -1) {
    if (knownTagAt(source.slice(index))) {
      return index;
    }
    index = source.indexOf("<", index + 1);
  }
  return source.length;
}

/** The claude-style parts of a user turn to show (empty for tool-result
 *  carriers). An image or document block shows as `[<type>]` in a prompt
 *  part's text. */
export function userTurnParts(
  content: MessageParam["content"],
): UserTurnPart[] {
  const text = userTextWithBlockMarks(content);
  return text === "" ? [] : userTurnPartsFromText(text);
}
