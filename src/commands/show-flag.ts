/** The `--show` flag of the commands that render through the presentation
 *  policy (docs/specs/presentation-policy/stage-3-policy.md). */

import { variadicParsedFlag } from "../core/generated/cli.ts";
import {
  parseShow,
  POLICY_SYNTAX_HELP,
  type PolicySource,
  type PresentationPolicy,
} from "../view/presentation-policy/index.ts";

/** Each --show argument is its own policy source (one rule, or a preset's
 *  rules), so a later --show wins over an earlier one whatever their
 *  specificity. A malformed argument fails at parse (UsageError). */
export const showFlags = {
  show: variadicParsedFlag(
    "Presentation level, or a preset (repeatable; the syntax is above)",
    parseShow,
    "kind=level",
  ),
};

/**
 * The docs of a command that takes `--show`: the syntax follows the brief
 * in the command's description. It cannot be the flag's own brief, because
 * Stricli pads every flag's brief to the longest one, and a terminal wraps
 * that padding into blank lines.
 */
export function docsWithShowSyntax(brief: string): {
  brief: string;
  fullDescription: string;
} {
  return {
    brief,
    fullDescription: `${brief}\n\n${POLICY_SYNTAX_HELP}\nEvents show hidden and coalesced elements at one-line.`,
  };
}

export function policyFromFlags(
  base: PolicySource,
  flags: { readonly show: readonly PolicySource[] },
): PresentationPolicy {
  return [base, ...flags.show];
}
