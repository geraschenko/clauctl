/**
 * How the daemon describes a query-stream frame outside `SdkFrame`
 * (`knownSdkFrame` rejected it): by what identifies it, never by its
 * contents, since the description goes into a shareable anomaly bundle.
 */

import { stringField } from "../generated/util.ts";
import { type TrackerAnomaly, unknownFrameClass } from "../protocol/index.ts";

/** The `unknown-frame` anomaly for `frame`. Its detail holds the frame's
 *  type, subtype, uuid and top-level field names, and no field's value. */
export function unknownFrameAnomaly(frame: unknown): TrackerAnomaly {
  const uuid = stringField(frame, "uuid") ?? "none";
  const fields =
    typeof frame === "object" && frame !== null
      ? Object.keys(frame).join(", ")
      : `not an object (${typeof frame})`;
  return {
    kind: "unknown-frame",
    detail: `${unknownFrameClass(frame)} on query, uuid ${uuid}, fields: ${fields}`,
  };
}
