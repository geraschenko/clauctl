/** `--show` arguments: kind strings and levels as the user types them
 *  (docs/specs/presentation-policy/stage-3-policy.md, Definitions). */

import { HOOK_EVENTS } from "@anthropic-ai/claude-agent-sdk";
import { UsageError } from "../../core/generated/util.ts";
import {
  CALL_HOOK_EVENTS,
  HOOK_OUTPUT_KINDS,
  type HookOutputKind,
} from "../../core/session/hook-output.ts";
import { NOTICE_NAMES, type NoticeElement } from "../element/index.ts";
import {
  EXPANSION_LEVELS,
  type ExpansionLevel,
} from "../element-view/index.ts";
import type { KindPattern, PlainElementKind, PolicySource } from "./policy.ts";
import { PRESETS } from "./presets.ts";

/** The kind a `--show` kind string names, for every kind outside the
 *  `tool:`, `attachment:`, `notice:` and `hook:` families. */
const KIND_BY_SHOW_STRING: ReadonlyMap<string, PlainElementKind> = new Map<
  string,
  PlainElementKind
>([
  ["prompt", { kind: "prompt" }],
  ["slash-command", { kind: "slashCommand" }],
  ["slash-command-output", { kind: "slashCommandOutput" }],
  ["bash-input", { kind: "bashInput" }],
  ["bash-output", { kind: "bashOutput" }],
  ["assistant-text", { kind: "assistantText" }],
  ["thinking", { kind: "thinking" }],
  ["thinking-redacted", { kind: "thinkingRedacted" }],
  ["compact-summary", { kind: "compactSummary" }],
  ["compact-boundary", { kind: "compactBoundary" }],
  ["other", { kind: "other" }],
  ["injected", { kind: "injected" }],
  ["interrupt", { kind: "interrupt" }],
  ["control", { kind: "control" }],
  ["allow-feedback", { kind: "allowFeedback" }],
]);

/** Every kind string `--show` accepts, `<Name>`/`<type>` standing for any
 *  name. */
const SHOW_KIND_STRINGS: readonly string[] = [
  "*",
  ...KIND_BY_SHOW_STRING.keys(),
  "tool:<Name>",
  "tool:*",
  "attachment:<type>",
  "attachment:*",
  "notice:<name>",
  "notice:*",
  "hook:<Event|*>:<output|*>",
];

/** The `--show` syntax: rules, presets, kinds and levels; a command's
 *  flag help adds what its output does with the levels. Lists are
 *  formatted in a fixed locale (en-GB), not the user's, so the help text is
 *  the same everywhere. */
export const POLICY_SYNTAX_HELP = [
  "--show sets the presentation level of a kind of element: <kind>=<level>, or a preset. Repeatable; a later --show wins.",
  `  Presets:      ${[...PRESETS.keys()].join(", ")}`,
  `  Levels:       ${EXPANSION_LEVELS.join(", ")}`,
  `  Kinds:        ${SHOW_KIND_STRINGS.join(", ")}`,
  `  Notices:      ${NOTICE_NAMES.join(", ")}`,
  `  Hook outputs: ${HOOK_OUTPUT_KINDS.join(", ")}`,
  `${new Intl.ListFormat("en-GB").format(CALL_HOOK_EVENTS)} output belongs to its call: it is hidden when the call is hidden.`,
].join("\n");

function parsePattern(text: string): KindPattern {
  if (text === "*") {
    return { match: "any" };
  }
  const elementKind = KIND_BY_SHOW_STRING.get(text);
  if (elementKind !== undefined) {
    return { match: "plain", elementKind };
  }
  if (text.startsWith("hook:")) {
    return hookPattern(text);
  }
  if (text.startsWith("notice:")) {
    return noticePattern(text);
  }
  const colon = text.indexOf(":");
  const family = text.slice(0, colon);
  const name = text.slice(colon + 1);
  if (
    colon > 0 &&
    name !== "" &&
    (family === "tool" || family === "attachment")
  ) {
    // Tool names and attachment types are open sets (MCP tools, a newer
    // CLI's attachments): any name is a rule.
    const patternName = name === "*" ? undefined : name;
    switch (family) {
      case "tool":
        return { match: "tool", name: patternName };
      case "attachment":
        return { match: "attachment", type: patternName };
    }
  }
  throw new UsageError(
    `--show: unknown kind "${text}" (expected one of ${SHOW_KIND_STRINGS.join(", ")})`,
  );
}

/** `notice:<name|*>`; a UsageError naming the notices otherwise (clauctl
 *  defines them all, so an unknown name is a typo). */
function noticePattern(text: string): KindPattern {
  const name = text.slice("notice:".length);
  if (name === "*") {
    return { match: "notice", notice: undefined };
  }
  const isNoticeName = (value: string): value is NoticeElement["notice"] =>
    (NOTICE_NAMES as readonly string[]).includes(value);
  if (!isNoticeName(name)) {
    throw new UsageError(
      `--show: unknown notice "${name}" (expected one of ${NOTICE_NAMES.join(", ")}, or *)`,
    );
  }
  return { match: "notice", notice: name };
}

/** `hook:<Event|*>:<output|*>`; a UsageError naming the accepted values
 *  otherwise (an unknown event is a typo, not a rule that never
 *  matches). */
function hookPattern(text: string): KindPattern {
  const [, event, output, ...rest] = text.split(":");
  const isEventOrAny = (value: string | undefined): value is string =>
    value === "*" || (HOOK_EVENTS as readonly string[]).includes(value ?? "");
  const isOutputOrAny = (
    value: string | undefined,
  ): value is HookOutputKind | "*" =>
    value === "*" ||
    (HOOK_OUTPUT_KINDS as readonly string[]).includes(value ?? "");
  if (rest.length > 0 || !isEventOrAny(event) || !isOutputOrAny(output)) {
    throw new UsageError(
      `--show: unknown hook kind "${text}" (expected hook:<Event|*>:<output|*>; events: ${HOOK_EVENTS.join(", ")}; outputs: ${HOOK_OUTPUT_KINDS.join(", ")})`,
    );
  }
  return {
    match: "hook",
    event: event === "*" ? undefined : event,
    output: output === "*" ? undefined : output,
  };
}

/** `<kind>=<level>` → one rule; a bare word → a preset. UsageError otherwise. */
export function parseShow(arg: string): PolicySource {
  const equals = arg.lastIndexOf("=");
  if (equals < 0) {
    const preset = PRESETS.get(arg);
    if (preset === undefined) {
      throw new UsageError(
        `--show: unknown preset "${arg}" (expected ${[...PRESETS.keys()].join(", ")}, or <kind>=<level>)`,
      );
    }
    return preset;
  }
  const level = arg.slice(equals + 1);
  if (!(EXPANSION_LEVELS as readonly string[]).includes(level)) {
    throw new UsageError(
      `--show: unknown level "${level}" (expected ${EXPANSION_LEVELS.join(", ")})`,
    );
  }
  return [
    {
      pattern: parsePattern(arg.slice(0, equals)),
      level: level as ExpansionLevel,
    },
  ];
}
