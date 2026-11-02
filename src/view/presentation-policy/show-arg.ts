/** `--show` arguments: kind strings and levels as the user types them
 *  (docs/specs/presentation-policy/stage-3-policy.md, Definitions). */

import { UsageError } from "../../core/generated/util.ts";
import {
  EXPANSION_LEVELS,
  type ElementKind,
  type ExpansionLevel,
} from "../element-view/index.ts";
import type { KindPattern, PolicySource } from "./policy.ts";
import { PRESETS } from "./presets.ts";

/** The exact kind a `--show` kind string names, for every kind outside the
 *  `tool:` and `attachment:` families. */
const KIND_BY_SHOW_STRING: ReadonlyMap<string, ElementKind> = new Map<
  string,
  ElementKind
>([
  ["prompt", { kind: "prompt" }],
  ["command", { kind: "command" }],
  ["assistant-text", { kind: "assistantText" }],
  ["thinking", { kind: "thinking" }],
  ["compact-summary", { kind: "compactSummary" }],
  ["compact-boundary", { kind: "compactBoundary" }],
  ["other", { kind: "other" }],
  ["injected", { kind: "injected" }],
  ["interrupt", { kind: "interrupt" }],
  ["control", { kind: "control" }],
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
];

/** The `--show` syntax: rules, presets, kinds and levels; a command's
 *  flag help adds what its output does with the levels. */
export const POLICY_SYNTAX_HELP = `Presentation level: <kind>=<level>, or a preset (${[...PRESETS.keys()].join(", ")}); repeatable, later wins. Kinds: ${SHOW_KIND_STRINGS.join(", ")}. Levels: ${EXPANSION_LEVELS.join(", ")}`;

function parsePattern(text: string): KindPattern {
  if (text === "*") {
    return { match: "any" };
  }
  const kind = KIND_BY_SHOW_STRING.get(text);
  if (kind !== undefined) {
    return { match: "exact", kind };
  }
  const colon = text.indexOf(":");
  const family = text.slice(0, colon);
  const name = text.slice(colon + 1);
  if (
    colon > 0 &&
    name !== "" &&
    (family === "tool" || family === "attachment")
  ) {
    if (name === "*") {
      return { match: "family", family };
    }
    return {
      match: "exact",
      kind:
        family === "tool"
          ? { kind: "tool", name }
          : { kind: "attachment", type: name },
    };
  }
  throw new UsageError(
    `--show: unknown kind "${text}" (expected one of ${SHOW_KIND_STRINGS.join(", ")})`,
  );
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
