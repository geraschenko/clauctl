// P23: a `last-prompt` checkpoint on another branch than the last row
// (difference D9 of ../loader-oracle/FINDINGS.md).
//
// The file reader's leaf choice starts from the checkpoint (the
// `leafUuid` of the last `last-prompt` row) unless the last row descends
// from it. The oracle (src/loader-oracle/loaded-context.ts) always starts
// from the last row. One real file has the shape, written by CLI 2.1.258:
// the checkpoint names a `local_command` system row, and the next reply
// parents on that row's parent. This probe rebuilds the shape on the p1
// fixture:
//
//   red → command prompt → local_command row   ← checkpoint
//                        ↘ reply one → prompt → reply two   ← last row
//
// Variant "branch" is that shape. Predictions: source → the context ends
// at the command prompt, so reply one, the prompt and reply two are
// absent; oracle → all present. Variant "control" parents reply one on
// the local_command row, so the last row descends from the checkpoint:
// both predict all present.
//
// Variant "trailing" ends the file at the local_command row, with no
// checkpoint: the command prompt is the leaf and the row trails it (D1).
// It separates two explanations of what "branch" showed, where the row's
// text did not reach the request: the checkpoint path, or any
// local_command row that trails an unanswered prompt. `stdoutPresent`
// records the row's text per variant.

import { randomUUID } from "node:crypto";
import {
  P1_CONTENT, SESSION_ID, asLines, U, userEntry, assistantEntry, resumeProbe, finishReport, sdkVersion,
} from "./round2.mjs";

const MARKERS = ["P23-COMMAND", "P23-REPLY-ONE", "P23-PROMPT", "P23-REPLY-TWO"];

const STDOUT_MARKER = "P23-STDOUT";

function fixtureRows(variant) {
  const replyOneUnderCommandRow = variant === "control";
  const command = userEntry({ uuid: randomUUID(), parent: U.red, content: "Note this tag: P23-COMMAND" });
  const { message: _message, ...common } = userEntry({ uuid: randomUUID(), parent: command.uuid, content: "" });
  const commandRow = {
    ...common, type: "system", subtype: "local_command",
    content: `<local-command-stdout>${STDOUT_MARKER}</local-command-stdout>`, level: "info", isMeta: false,
  };
  if (variant === "trailing") return [command, commandRow];
  const checkpoint = { type: "last-prompt", leafUuid: commandRow.uuid, sessionId: SESSION_ID };
  const reply = (parent, text) => {
    const entry = assistantEntry({
      uuid: randomUUID(), parent, messageId: `msg_synth_${randomUUID().slice(0, 8)}`, content: [{ type: "text", text }],
    });
    entry.message.stop_reason = "end_turn";
    return entry;
  };
  const replyOne = reply(replyOneUnderCommandRow ? commandRow.uuid : command.uuid, "Noted. P23-REPLY-ONE");
  const prompt = userEntry({ uuid: randomUUID(), parent: replyOne.uuid, content: "Name any fruit. (tag: P23-PROMPT)" });
  const replyTwo = reply(prompt.uuid, "Apple. P23-REPLY-TWO");
  return [command, commandRow, checkpoint, replyOne, prompt, replyTwo];
}

const report = { sdkVersion };
const violations = [];
for (const [name, nonce] of [["branch", "NONCE-P23A"], ["control", "NONCE-P23B"], ["trailing", "NONCE-P23C"]]) {
  const r = await resumeProbe(`p23-${name}`, P1_CONTENT + asLines(...fixtureRows(name)), nonce);
  if (r.error) violations.push(`${name}: error ${r.error}`);
  if (!r.probeReq) violations.push(`${name}: no probe request captured`);
  report[name] = {
    resultSubtype: r.resultSubtype, stderr: r.stderr,
    requestTail: r.requestMessages?.slice(9) ?? null,
    stdoutPresent: r.reqStr.includes(STDOUT_MARKER),
    markersPresent: Object.fromEntries(MARKERS.map((marker) => [marker, r.reqStr.includes(marker)])),
  };
}
finishReport("p23", report, violations);
