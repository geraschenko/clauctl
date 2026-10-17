/** The `--show` flag of the commands that render through the presentation
 *  policy (docs/specs/presentation-policy/stage-3-policy.md). */

import { variadicParsedFlag } from "../core/generated/cli.ts";
import {
  parseShow,
  SHOW_FLAG_HELP,
  type PolicySource,
  type PresentationPolicy,
} from "../view/presentation-policy/index.ts";

/** Each --show argument is its own policy source (one rule, or a preset's
 *  rules), so a later --show wins over an earlier one whatever their
 *  specificity. A malformed argument fails at parse (UsageError). */
export const showFlags = {
  show: variadicParsedFlag(SHOW_FLAG_HELP, parseShow, "kind=level"),
};

export function policyFromFlags(
  base: PolicySource,
  flags: { readonly show: readonly PolicySource[] },
): PresentationPolicy {
  return [base, ...flags.show];
}
