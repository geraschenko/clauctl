// P21: a native rewind past a compaction (FINDINGS "Rewind past a
// compaction"), in the shape of session 72283940 on 2.1.332: two up_to
// compactions, then a prompt rewound to before the second, written with
// its pre-compaction parent (a turn_duration row the second boundary
// cuts) and no new boundary.
//
// Fixture: u1 → a1; boundary 1 [u1, a1] + summary 1; u2 → a2 → duration
// (system) → u3 → a3; boundary 2 [u3, a3] + summary 2; rewound (parent
// duration) → reply; a nil-leaf explicit last-prompt row after the rewound
// prompt, as the CLI writes it.
//
// Predictions (wire):
//   last-boundary-reattach (loader stage 1, src/core/tree/loader.ts):
//     summary 2, u3/a3, rewound, reply; summary 1 and u2/a2 absent.
//   raw-parent-chain (what the rewinding process sent live): summary 1,
//     u1/a1, u2/a2, rewound, reply; summary 2 and u3/a3 absent.

import { randomUUID } from "node:crypto";
import {
  userEntry, assistantEntry, boundaryPair, asLines,
  resumeProbe, judge, finishReport, sdkVersion,
} from "./round2.mjs";

const u = Object.fromEntries(
  ["u1", "a1", "u2", "a2", "duration", "u3", "a3", "rewound", "reply"].map((k) => [k, randomUUID()]));
const say = (uuid, parent, id, text) => assistantEntry({ uuid, parent, messageId: id,
  content: [{ type: "text", text }] });
const entries1 = [
  userEntry({ uuid: u.u1, parent: null, content: "First question. (tag: P21-U1)" }),
  say(u.a1, u.u1, "msg_synthp21a1", "First answer. P21-A1"),
];
const pair1 = boundaryPair({ logicalParent: u.a1, uuids: [u.u1, u.a1],
  summaryText: "Earlier: one exchange. (tag: SYNTH-P21-SUMMARY1)" });
const entries2 = [
  userEntry({ uuid: u.u2, parent: u.a1, content: "Second question. (tag: P21-U2)" }),
  say(u.a2, u.u2, "msg_synthp21a2", "Second answer. P21-A2"),
  { ...userEntry({ uuid: u.duration, parent: u.a2, content: "" }), type: "system",
    subtype: "turn_duration", message: undefined, durationMs: 1000, isMeta: false },
  userEntry({ uuid: u.u3, parent: u.duration, content: "Third question. (tag: P21-U3)" }),
  say(u.a3, u.u3, "msg_synthp21a3", "Third answer. P21-A3"),
];
const pair2 = boundaryPair({ logicalParent: u.a3, uuids: [u.u3, u.a3],
  summaryText: "Earlier: three exchanges. (tag: SYNTH-P21-SUMMARY2)" });
const rewound = [
  userEntry({ uuid: u.rewound, parent: u.duration, content: "Rewound question. (tag: P21-REWOUND)" }),
  { type: "last-prompt", leafUuid: "00000000-0000-0000-0000-000000000000", explicit: true,
    sessionId: entries1[0].sessionId },
  say(u.reply, u.rewound, "msg_synthp21reply", "Rewound answer. P21-REPLY"),
];
const content = asLines(...entries1, pair1.boundary, pair1.summary, ...entries2,
  pair2.boundary, pair2.summary, ...rewound);

const r = await resumeProbe("p21-rewind-past-compaction", content, "NONCE-P21");

const both = { "P21-REWOUND": true, "P21-REPLY": true };
const predictions = {
  "last-boundary-reattach": { ...both, "SYNTH-P21-SUMMARY2": true, "P21-U3": true, "P21-A3": true,
    "SYNTH-P21-SUMMARY1": false, "P21-U2": false, "P21-A2": false },
  "raw-parent-chain": { ...both, "SYNTH-P21-SUMMARY1": true, "P21-U1": true, "P21-U2": true,
    "P21-A2": true, "SYNTH-P21-SUMMARY2": false, "P21-U3": false },
};
const { verdicts, matching } = judge(r.reqStr, predictions);

const violations = [];
if (r.error) violations.push(`error: ${r.error}`);
if (r.resultSubtype !== "success") violations.push(`result subtype ${r.resultSubtype}`);
if (!r.probeReq) violations.push("no probe request captured");
if (r.probeReq && matching.length === 0) violations.push("NO pre-registered prediction matches");

finishReport("p21", {
  sdkVersion, resultSubtype: r.resultSubtype, error: r.error, stderr: r.stderr,
  requestMessages: r.requestMessages, verdicts, matching,
}, violations);
