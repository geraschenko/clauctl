/** The presentation policy: which `ExpansionLevel` each element kind
 *  renders at (docs/specs/presentation-policy.md, Levels and the policy). */

import {
  type ElementKind,
  sameElementKind,
  type ExpansionLevel,
} from "../element-view/index.ts";

export type KindPattern =
  | { readonly match: "exact"; readonly kind: ElementKind }
  | { readonly match: "family"; readonly family: "tool" | "attachment" }
  | { readonly match: "any" };

export interface PolicyRule {
  readonly pattern: KindPattern;
  readonly level: ExpansionLevel;
}

/** One source: the default, a preset, or one --show. */
export type PolicySource = readonly PolicyRule[];

/** Sources in application order; the first contains `*`. */
export type PresentationPolicy = readonly PolicySource[];

/** Higher is more specific; undefined when the pattern does not match. */
function matchSpecificity(
  pattern: KindPattern,
  kind: ElementKind,
): number | undefined {
  switch (pattern.match) {
    case "any":
      return 0;
    case "family":
      return kind.kind === pattern.family ? 1 : undefined;
    case "exact":
      return sameElementKind(pattern.kind, kind) ? 2 : undefined;
  }
}

/** The level of the most specific matching rule (the last among equals)
 *  in the last source with any match. */
export function policyLevel(
  presentationPolicy: PresentationPolicy,
  kind: ElementKind,
): ExpansionLevel {
  for (let i = presentationPolicy.length - 1; i >= 0; i -= 1) {
    let best: { specificity: number; level: ExpansionLevel } | undefined;
    for (const rule of presentationPolicy[i]!) {
      const specificity = matchSpecificity(rule.pattern, kind);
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
