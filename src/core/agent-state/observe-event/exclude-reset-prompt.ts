import type { UUID } from "node:crypto";
import type { SessionState } from "../../protocol/index.ts";
import { excludeOn, type Observation } from "./observe-on.ts";

/** `conversation_reset`: the reset command's prompt `promptUuid`, filed
 *  under the next session, is excluded from this file's `session`.
 *  Identity unless the merge holds that prompt. The query stream observes
 *  a prompt when it is sent, before the CLI can reset, so a prompt the
 *  merge doesn't hold has already resolved (or was never sent through
 *  this agent). Excluding a resolved id would leave a stray node in the
 *  state forever (see `excludeFrom`). */
export function excludeResetPrompt(
  session: SessionState,
  promptUuid: UUID,
): Observation {
  return Object.hasOwn(session.merge.nodes, promptUuid)
    ? excludeOn(session, "session", promptUuid, "conversation_reset")
    : { session, anomalies: [] };
}
