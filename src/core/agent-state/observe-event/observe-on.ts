import type { UUID } from "node:crypto";
import type { Result } from "neverthrow";
import {
  excludeFrom,
  type MergeError,
  type MergeStep,
  observe,
} from "../../stream-merge.ts";
import {
  MERGE_STREAMS,
  type MergeStream,
  type SessionState,
  type TrackerAnomaly,
  type TwinExpectation,
} from "../../protocol/index.ts";

const otherStream = (stream: MergeStream): MergeStream =>
  stream === "query" ? "session" : "query";

export interface Observation {
  readonly session: SessionState;
  readonly anomalies: readonly TrackerAnomaly[];
}

/** Folds one merge call's result into `session`: a failing call leaves
 *  the merge as it was and is reported; resolutions clear `pendingLeaf`,
 *  leave `skipTolerated` and append to the session's `resolved`; a
 *  resolved node a stream skipped is a head-mismatch unless its skip was
 *  tolerated. */
function applyMergeStep(
  session: SessionState,
  result: Result<MergeStep<UUID, MergeStream>, MergeError>,
  className: string,
  uuid: UUID,
  stream: MergeStream,
): Observation {
  return result.match(
    (step) => {
      const skipped = step.resolved.flatMap((node) => {
        if (session.skipTolerated.includes(node.id)) return [];
        const missing = MERGE_STREAMS.filter(
          (name) =>
            !node.seenOn.includes(name) && !node.excludedFrom.includes(name),
        );
        return missing.length === 0
          ? []
          : [
              `${node.id} seen on ${node.seenOn.join(",")}, skipped by ${missing.join(",")}`,
            ];
      });
      const resolvedIds = new Set(step.resolved.map((node) => node.id));
      const pendingLeaf = step.resolved.some(
        (node) => node.id === session.pendingLeaf,
      )
        ? null
        : session.pendingLeaf;
      return {
        session: {
          ...session,
          merge: step.state,
          pendingLeaf,
          skipTolerated: session.skipTolerated.filter(
            (id) => !resolvedIds.has(id),
          ),
          resolved: [...session.resolved, ...step.resolved],
        },
        anomalies:
          skipped.length === 0
            ? []
            : [{ kind: "head-mismatch", detail: skipped.join("; ") }],
      };
    },
    (error) => ({
      session,
      anomalies: [
        {
          kind:
            error.kind === "excluded-observed"
              ? "classification"
              : "merge-error",
          detail: `${className} ${uuid} on ${stream}: ${error.message}`,
        },
      ],
    }),
  );
}

/** One merge observation on `stream`. `otherTwin` is the caller's
 *  classification of a FIRST observation (an existing node is evidence
 *  the other stream carries the id): `none` excludes the node from the
 *  other stream, `possible` tolerates the other stream skipping it. */
export function observeOn(
  session: SessionState,
  stream: MergeStream,
  uuid: UUID,
  className: string,
  twinExpectation: TwinExpectation,
): Observation {
  const exclusion = applyTwinExpectation(
    session,
    otherStream(stream),
    uuid,
    className,
    twinExpectation,
  );
  const observation = applyMergeStep(
    exclusion.session,
    observe(exclusion.session.merge, stream, uuid),
    className,
    uuid,
    stream,
  );
  return {
    session: observation.session,
    anomalies: [...exclusion.anomalies, ...observation.anomalies],
  };
}

/** Prepares `session` for a first observation of `uuid` by
 *  `twinExpectation`, its twin on `otherStream`: `none` excludes it from
 *  that stream, `possible` tolerates that stream skipping it. */
function applyTwinExpectation(
  session: SessionState,
  otherStream: MergeStream,
  uuid: UUID,
  className: string,
  twinExpectation: TwinExpectation,
): Observation {
  switch (twinExpectation) {
    case "none":
      return excludeOn(session, otherStream, uuid, className);
    case "possible":
      return {
        session: {
          ...session,
          skipTolerated: [...session.skipTolerated, uuid],
        },
        anomalies: [],
      };
    case "expected":
      return { session, anomalies: [] };
  }
}

/** Exclude `uuid` from `stream`; resolves it when that was the last
 *  stream it awaited. */
export function excludeOn(
  session: SessionState,
  stream: MergeStream,
  uuid: UUID,
  className: string,
): Observation {
  return applyMergeStep(
    session,
    excludeFrom(session.merge, [stream], uuid),
    className,
    uuid,
    stream,
  );
}
