// P22: rows that trail the leaf (difference D1 of
// ../loader-oracle/FINDINGS.md).
//
// The loader source appends, after the root-to-leaf walk, the leaf's
// descendants that are not user or assistant rows. The oracle
// (src/loader-oracle/loaded-context.ts) drops them. This probe resumes
// the p1 fixture with such rows appended and records where their markers
// reach the request.
//
// Variant "prompt": an unanswered prompt, then a token_usage attachment
// under it. Variant "reply": under the fixture's last reply, a
// token_usage attachment and a queued_command attachment under that.
//
// Each attachment carries one marker in its payload and another in its
// stored `rendered` text, to show which of the two the CLI sends.
// Predictions: source → every row's marker reaches the request (payload
// or rendered); oracle → none does. The unanswered prompt's own marker is
// the control: it is the leaf, so both predict it present.

import { randomUUID } from "node:crypto";
import { P1_CONTENT, U, asLines, userEntry, resumeProbe, finishReport, sdkVersion } from "./round2.mjs";

const attachmentEntry = ({ parent, attachment, renderedMarker }) => {
  const { message: _message, ...common } = userEntry({ uuid: randomUUID(), parent, content: "" });
  return {
    ...common, type: "attachment", attachment,
    rendered: [{ content: `<system-reminder>\n${renderedMarker}\n</system-reminder>` }],
    renderedRole: "system",
  };
};
const tokenUsage = (parent, used, renderedMarker) => attachmentEntry({
  parent, renderedMarker, attachment: { type: "token_usage", used, total: 200000, remaining: 200000 - used },
});
const queuedCommand = (parent, prompt, renderedMarker) => attachmentEntry({
  parent, renderedMarker,
  attachment: {
    type: "queued_command", prompt, source_uuid: randomUUID(), delivery_id: randomUUID(),
    commandMode: "prompt", origin: { kind: "human" }, timestamp: new Date().toISOString(), humanTurn: true,
  },
});

/** Where each marker sits in the captured request: "system", or
 *  "messages[i] (role)" for every message that holds it. */
function markerPlaces(probeReq, markers) {
  return Object.fromEntries(markers.map((marker) => {
    if (!probeReq) return [marker, null];
    const places = [];
    if (JSON.stringify(probeReq.body.system ?? "").includes(marker)) places.push("system");
    probeReq.body.messages.forEach((message, index) => {
      if (JSON.stringify(message.content).includes(marker)) places.push(`messages[${index}] (${message.role})`);
    });
    return [marker, places];
  }));
}

const report = { sdkVersion };
const violations = [];

async function runVariant(name, appendedRows, markers, nonce) {
  const r = await resumeProbe(`p22-${name}`, P1_CONTENT + asLines(...appendedRows), nonce);
  if (r.error) violations.push(`${name}: error ${r.error}`);
  if (!r.probeReq) violations.push(`${name}: no probe request captured`);
  report[name] = {
    resultSubtype: r.resultSubtype, stderr: r.stderr, requestMessages: r.requestMessages,
    markerPlaces: markerPlaces(r.probeReq, markers),
  };
}

{
  const prompt = userEntry({ uuid: randomUUID(), parent: U.red, content: "Name any fruit, one word. (tag: P22A-PROMPT)" });
  const usage = tokenUsage(prompt.uuid, 71234, "P22A-USAGE-RENDERED");
  await runVariant("prompt", [prompt, usage], ["P22A-PROMPT", "71234", "P22A-USAGE-RENDERED"], "NONCE-P22A");
}
{
  const usage = tokenUsage(U.red, 82345, "P22B-USAGE-RENDERED");
  const queued = queuedCommand(usage.uuid, "Name any animal. (tag: P22B-QUEUED)", "P22B-QUEUED-RENDERED");
  await runVariant(
    "reply", [usage, queued],
    ["82345", "P22B-USAGE-RENDERED", "P22B-QUEUED", "P22B-QUEUED-RENDERED"], "NONCE-P22B",
  );
}

finishReport("p22", report, violations);
