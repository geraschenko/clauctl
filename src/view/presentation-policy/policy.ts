/** The presentation policy: which `ExpansionLevel` each element kind
 *  renders at (docs/specs/presentation-policy.md, Levels and the policy). */

import type { HookOutputKind } from "../../core/session/hook-output.ts";
import type { NoticeElement } from "../element/index.ts";
import {
  type ElementKind,
  sameElementKind,
  type ExpansionLevel,
} from "../element-view/index.ts";

/** The kinds without parameters (`prompt`, `thinking`, `allowFeedback`, …): a pattern
 *  names one exactly. */
export type PlainElementKind = Exclude<
  ElementKind,
  { readonly kind: "tool" | "attachment" | "notice" | "hook" }
>;

/** One variant per parameterized kind, each parameter undefined for `*`;
 *  plain kinds match exactly. A pattern only ever competes with patterns
 *  of the same kind, so specificity is 1 + the parameters it fixes. */
export type KindPattern =
  | { readonly match: "any" }
  | { readonly match: "plain"; readonly elementKind: PlainElementKind }
  /** `tool:<Name|*>` */
  | { readonly match: "tool"; readonly name: string | undefined }
  /** `attachment:<type|*>` */
  | { readonly match: "attachment"; readonly type: string | undefined }
  /** `notice:<name|*>` */
  | {
      readonly match: "notice";
      readonly notice: NoticeElement["notice"] | undefined;
    }
  /** `hook:<Event|*>:<output|*>` */
  | {
      readonly match: "hook";
      readonly event: string | undefined;
      readonly output: HookOutputKind | undefined;
    };

export interface PolicyRule {
  readonly pattern: KindPattern;
  readonly level: ExpansionLevel;
}

/** One source: the default, a preset, or one --show. */
export type PolicySource = readonly PolicyRule[];

/** Sources in application order; the first contains `*`. */
export type PresentationPolicy = readonly PolicySource[];

/** Higher is more specific; undefined when the pattern does not match.
 *  Equals: the last rule wins (policyLevel). */
function matchSpecificity(
  pattern: KindPattern,
  elementKind: ElementKind,
): number | undefined {
  switch (pattern.match) {
    case "any":
      return 0;
    case "plain":
      return sameElementKind(pattern.elementKind, elementKind) ? 1 : undefined;
    case "tool":
      return elementKind.kind === "tool"
        ? paramsSpecificity([[pattern.name, elementKind.name]])
        : undefined;
    case "attachment":
      return elementKind.kind === "attachment"
        ? paramsSpecificity([[pattern.type, elementKind.type]])
        : undefined;
    case "notice":
      return elementKind.kind === "notice"
        ? paramsSpecificity([[pattern.notice, elementKind.notice]])
        : undefined;
    case "hook":
      return elementKind.kind === "hook"
        ? paramsSpecificity([
            [pattern.event, elementKind.event],
            [pattern.output, elementKind.output],
          ])
        : undefined;
  }
}

/** 1 + the fixed parameters when every fixed one equals the kind's;
 *  undefined otherwise. */
function paramsSpecificity(
  params: readonly (readonly [string | undefined, string])[],
): number | undefined {
  let specificity = 1;
  for (const [patternValue, kindValue] of params) {
    if (patternValue !== undefined) {
      if (patternValue !== kindValue) {
        return undefined;
      }
      specificity += 1;
    }
  }
  return specificity;
}

/** The level of the most specific matching rule (the last among equals)
 *  in the last source with any match. */
export function policyLevel(
  presentationPolicy: PresentationPolicy,
  elementKind: ElementKind,
): ExpansionLevel {
  for (let i = presentationPolicy.length - 1; i >= 0; i -= 1) {
    let best: { specificity: number; level: ExpansionLevel } | undefined;
    for (const rule of presentationPolicy[i]!) {
      const specificity = matchSpecificity(rule.pattern, elementKind);
      if (
        specificity !== undefined &&
        (best === undefined || specificity >= best.specificity)
      ) {
        best = { specificity, level: rule.level };
      }
    }
    if (best !== undefined) {
      return best.level;
    }
  }
  throw new Error("policyLevel: the presentation policy has no `*` rule");
}

/** collapsed and expanded → one-line; other levels unchanged. */
export function atMostOneLine(level: ExpansionLevel): ExpansionLevel {
  return level === "collapsed" || level === "expanded" ? "one-line" : level;
}

/** The source's rules with their levels through atMostOneLine. */
export function atMostOneLineSource(policySource: PolicySource): PolicySource {
  return policySource.map((rule) => ({
    ...rule,
    level: atMostOneLine(rule.level),
  }));
}
