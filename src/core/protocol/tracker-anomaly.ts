export interface TrackerAnomaly {
  readonly kind:
    | "merge-error"
    | "head-mismatch"
    | "classification"
    | "awaiting-anchor"
    | "malformed-line"
    | "follower-failure"
    | "unknown-frame";
  /** Names the ids, streams and classes involved, the boundary (anchor),
   *  the line's byte range (malformed), the error (follower), or the frame's
   *  type, subtype, uuid and field names (unknown frame; never its
   *  contents). */
  readonly detail: string;
}
