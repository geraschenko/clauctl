/** `ResolutionBuffer` pairing events with the nodes the fold resolves, without a history. */

import { sessionStartNodeId } from "../../ids.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentEvent } from "../../protocol/index.ts";
import { entryIdN } from "../../id-fixtures.ts";
import { nextAgentState } from "../../agent-state/index.ts";
import { ResolutionBuffer } from "../resolution-buffer.ts";
import { resolvedNodeEntry } from "../resolved-node.ts";
import {
  announcedA,
  assistantQuery,
  boundaryMessage,
  contextChanged,
  entryEvent,
  fileChanged,
  fileOpenA,
  queryChanged,
  sdkMessage,
  rescan,
  scanComplete,
  sdkFrameEvent,
  SESSION_ID_A,
  SESSION_ID_B,
  SESSION_ID_C,
  streamEvent,
  stateAfter,
  SCAN_COMPLETE_NODE_ID,
} from "../../agent-state/agent-event-fixtures.ts";
import {
  fileOpenedA,
  Harness,
  pendingAtSeedNode,
  subscriptionNode,
} from "./harness.ts";
import { assistantEntry, boundaryEntry } from "../../session/entry-fixtures.ts";

test("ResolutionBuffer: nodes are reported under the session the fold observed them on across a rollover; a dropped session's pending events go with it", () => {
  const harness = new Harness(announcedA, []);
  const entry1 = entryEvent(assistantEntry({ uuid: entryIdN(1), text: "t1" }));
  harness.deliver(...fileOpenA, entry1);
  // Entry 1 awaits its query echo.
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [entry1]);

  const query2 = assistantQuery(2, SESSION_ID_B);
  harness.deliver(queryChanged(SESSION_ID_B), query2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_B), [
    queryChanged(SESSION_ID_B),
    query2,
  ]);
  harness.deliver(fileChanged(SESSION_ID_B), scanComplete);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_B), [query2]);
  const entry2 = entryEvent(assistantEntry({ uuid: entryIdN(2), text: "t2" }));
  const entry3 = entryEvent(
    assistantEntry({ uuid: entryIdN(3), text: "t3", parentUuid: entryIdN(2) }),
  );
  const query4 = assistantQuery(4, SESSION_ID_C);
  const entry5 = entryEvent(
    assistantEntry({ uuid: entryIdN(5), text: "t5", parentUuid: entryIdN(3) }),
  );
  harness.deliver(entry2, entry3, queryChanged(SESSION_ID_C), query4, entry5);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_B), [
    entry3,
    entry5,
  ]);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_C), [
    queryChanged(SESSION_ID_C),
    query4,
  ]);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(
      SESSION_ID_B,
      sessionStartNodeId(SESSION_ID_B),
      queryChanged(SESSION_ID_B),
      fileChanged(SESSION_ID_B),
    ),
    subscriptionNode(SESSION_ID_B, SCAN_COMPLETE_NODE_ID, scanComplete),
    subscriptionNode(SESSION_ID_B, entryIdN(2), query2, entry2),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a subscription node carries the state of the step that resolved it", () => {
  const harness = new Harness(announcedA, []);
  harness.deliver(fileChanged(SESSION_ID_A));
  const stateAtStart = harness.state;
  harness.deliver(scanComplete);
  assert.equal(
    harness.resolvedNode(sessionStartNodeId(SESSION_ID_A)).state,
    stateAtStart,
  );
  assert.equal(
    harness.resolvedNode(SCAN_COMPLETE_NODE_ID).state,
    harness.state,
  );
});

test("ResolutionBuffer: a same-file rescan keeps the pending events and re-reports each re-emitted entry", () => {
  const harness = new Harness(announcedA, []);
  const entry1 = entryEvent(
    assistantEntry({ uuid: entryIdN(1), text: "t1" }),
    "none",
  );
  const entry2 = entryEvent(
    assistantEntry({ uuid: entryIdN(2), text: "t2", parentUuid: entryIdN(1) }),
    "none",
  );
  const query3 = assistantQuery(3);
  const rescanA = rescan(SESSION_ID_A, 9);
  harness.deliver(...fileOpenA, entry1, entry2, query3, rescanA);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [query3]);
  harness.deliver(entry1, entry2, scanComplete);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [query3]);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(1), entry1),
    subscriptionNode(SESSION_ID_A, entryIdN(2), entry2),
    subscriptionNode(SESSION_ID_A, entryIdN(9), rescanA),
    subscriptionNode(SESSION_ID_A, entryIdN(1), entry1),
    subscriptionNode(SESSION_ID_A, entryIdN(2), entry2),
    subscriptionNode(SESSION_ID_A, SCAN_COMPLETE_NODE_ID, scanComplete),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a node pending in the seed is reported as pendingAtSeed, with the events delivered since: the entry for a frame that predates the subscribe, nothing for a stream event behind it", () => {
  // Attaching at this state: both frames were delivered before this
  // process subscribed.
  const seed = stateAfter(announcedA, [
    ...fileOpenA,
    assistantQuery(2),
    streamEvent(3),
  ]);
  const harness = new Harness(seed, []);
  assert.deepEqual(harness.reportedNodes, []);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  const entry2 = entryEvent(assistantEntry({ uuid: entryIdN(2), text: "t2" }));
  harness.deliver(entry2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    pendingAtSeedNode(SESSION_ID_A, entryIdN(2), undefined, entry2),
    pendingAtSeedNode(SESSION_ID_A, entryIdN(3), undefined),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a query frame is recorded while its node pends and reported with its entry, the entry's twin", () => {
  const harness = new Harness(announcedA, []);
  const query2 = assistantQuery(2);
  harness.deliver(...fileOpenA, query2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [query2]);
  const entry2 = entryEvent(assistantEntry({ uuid: entryIdN(2), text: "t2" }));
  harness.deliver(entry2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(2), query2, entry2),
  ]);
  assert.deepEqual(
    resolvedNodeEntry(harness.resolvedNode(entryIdN(2))),
    assistantEntry({ uuid: entryIdN(2), text: "t2" }),
  );
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: an entry awaiting its query echo pends, unreported, until the echo resolves it in its own step", () => {
  const harness = new Harness(announcedA, []);
  const entry2 = entryEvent(assistantEntry({ uuid: entryIdN(2), text: "t2" }));
  harness.deliver(...fileOpenA, entry2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [entry2]);
  assert.deepEqual(harness.reportedNodes, fileOpenedA);
  const query2 = assistantQuery(2);
  harness.deliver(query2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(2), query2, entry2),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: pendingEvents is in arrival order: a node's session event comes after another node's query event that arrived before it", () => {
  // A node holding both its events resolves in the step that brings the
  // second, so the two are pending together only while that step's nodes
  // are reported: the callback reads `pendingEvents` then.
  const seed = stateAfter(announcedA, fileOpenA);
  const pendingEventsAtReport: (readonly AgentEvent[])[] = [];
  const buffer: ResolutionBuffer = new ResolutionBuffer(
    seed,
    [],
    (sessionId) => {
      pendingEventsAtReport.push(buffer.pendingEvents(sessionId));
    },
    assert.fail,
  );
  const query2 = assistantQuery(2);
  const query3 = assistantQuery(3);
  const query4 = assistantQuery(4);
  const entry3 = entryEvent(assistantEntry({ uuid: entryIdN(3), text: "t3" }));
  let state = seed;
  for (const event of [query2, query3, query4, entry3]) {
    state = nextAgentState(state, event);
    buffer.observe(event, state);
  }
  // Entry 3 resolves node 2, then node 3; node 4 awaits its entry.
  assert.deepEqual(pendingEventsAtReport, [[query3, query4, entry3], [query4]]);
});

test("ResolutionBuffer: one step resolving several nodes reports each in resolution order", () => {
  const harness = new Harness(announcedA, []);
  const query2 = assistantQuery(2);
  const query3 = assistantQuery(3);
  harness.deliver(query2, query3, ...fileOpenA);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    query2,
    query3,
  ]);
  const entry3 = entryEvent(assistantEntry({ uuid: entryIdN(3), text: "t3" }));
  harness.deliver(entry3);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(2), query2),
    subscriptionNode(SESSION_ID_A, entryIdN(3), query3, entry3),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a stream_event stays recorded behind its unresolved query predecessor and is reported right after it", () => {
  const harness = new Harness(announcedA, []);
  const query7 = assistantQuery(7);
  const stream8 = streamEvent(8);
  harness.deliver(...fileOpenA, query7, stream8);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    query7,
    stream8,
  ]);
  const entry7 = entryEvent(assistantEntry({ uuid: entryIdN(7), text: "t7" }));
  harness.deliver(entry7);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(7), query7, entry7),
    subscriptionNode(SESSION_ID_A, entryIdN(8), stream8),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a query-only frame with nothing pending ahead is reported in its own step, holding the frame", () => {
  const harness = new Harness(announcedA, []);
  const stream8 = streamEvent(8);
  harness.deliver(...fileOpenA, stream8);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(8), stream8),
  ]);
  assert.equal(resolvedNodeEntry(harness.resolvedNode(entryIdN(8))), undefined);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a compact_boundary frame is recorded and reported with its boundary entry", () => {
  const harness = new Harness(announcedA, []);
  const query1 = assistantQuery(1);
  const boundary7: AgentEvent = {
    kind: "sdkFrame",
    frame: boundaryMessage(7),
  };
  harness.deliver(...fileOpenA, query1, boundary7);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    query1,
    boundary7,
  ]);
  const entry1 = entryEvent(assistantEntry({ uuid: entryIdN(1), text: "t1" }));
  const entry7 = entryEvent(
    boundaryEntry({ uuid: entryIdN(7), logicalParentUuid: entryIdN(1) }),
  );
  harness.deliver(entry1, entry7);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(1), query1, entry1),
    subscriptionNode(SESSION_ID_A, entryIdN(7), boundary7, entry7),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: a contextChanged behind a boundary awaiting its echo is reported when the boundary resolves, after it; behind a resolved entry it is reported at once", () => {
  const harness = new Harness(announcedA, []);
  const query1 = assistantQuery(1);
  const entry1 = entryEvent(assistantEntry({ uuid: entryIdN(1), text: "t1" }));
  harness.deliver(...fileOpenA, query1, entry1);
  const afterEntry1 = [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(1), query1, entry1),
  ];
  assert.deepEqual(harness.reportedNodes, afterEntry1);
  // The boundary entry precedes its frame: it pends, and the
  // contextChanged behind it.
  const entry7 = entryEvent(
    boundaryEntry({ uuid: entryIdN(7), logicalParentUuid: entryIdN(1) }),
  );
  const changed91 = contextChanged(7, 91);
  harness.deliver(entry7, changed91);
  assert.deepEqual(harness.reportedNodes, afterEntry1);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    entry7,
    changed91,
  ]);
  const boundary7: AgentEvent = {
    kind: "sdkFrame",
    frame: boundaryMessage(7),
  };
  harness.deliver(boundary7);
  const afterBoundary = [
    ...afterEntry1,
    subscriptionNode(SESSION_ID_A, entryIdN(7), boundary7, entry7),
    subscriptionNode(SESSION_ID_A, entryIdN(91), changed91),
  ];
  assert.deepEqual(harness.reportedNodes, afterBoundary);
  // Nothing pending on session: the contextChanged resolves in its own step.
  const changed92 = contextChanged(7, 92);
  harness.deliver(changed92);
  assert.deepEqual(harness.reportedNodes, [
    ...afterBoundary,
    subscriptionNode(SESSION_ID_A, entryIdN(92), changed92),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: sessionAppended messages are recorded like query-stream frames", () => {
  const harness = new Harness(announcedA, []);
  const query1 = assistantQuery(1);
  harness.deliver(...fileOpenA, query1);
  const appended6: AgentEvent = {
    kind: "sessionAppended",
    message: sdkMessage("user", {
      uuid: entryIdN(6),
      parent_tool_use_id: null,
      message: { role: "user", content: "summary" },
    }),
  };
  const appended7: AgentEvent = {
    kind: "sessionAppended",
    message: boundaryMessage(7),
  };
  harness.deliver(
    entryEvent(assistantEntry({ uuid: entryIdN(1), text: "t1" })),
    appended6,
    appended7,
  );
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    appended6,
    appended7,
  ]);
  // The daemon's drain delivers the entries in the order it appended them.
  const entry6 = entryEvent({
    type: "user",
    uuid: entryIdN(6),
    parentUuid: entryIdN(1),
    isCompactSummary: true,
    message: { role: "user", content: "summary" },
  });
  harness.deliver(entry6);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [appended7]);
  const entry7 = entryEvent(
    boundaryEntry({ uuid: entryIdN(7), logicalParentUuid: entryIdN(6) }),
  );
  harness.deliver(entry7);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes.slice(-2), [
    subscriptionNode(SESSION_ID_A, entryIdN(6), appended6, entry6),
    subscriptionNode(SESSION_ID_A, entryIdN(7), appended7, entry7),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: subagent traffic is recorded like any query-only frame and reported behind its query predecessor", () => {
  const harness = new Harness(announcedA, []);
  const query1 = assistantQuery(1);
  const subagentAssistant = sdkFrameEvent("assistant", {
    uuid: entryIdN(3),
    parent_tool_use_id: "tool-1",
  });
  const subagentStream = sdkFrameEvent("stream_event", {
    uuid: entryIdN(4),
    parent_tool_use_id: "tool-1",
  });
  harness.deliver(...fileOpenA, query1, subagentAssistant, subagentStream);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [
    query1,
    subagentAssistant,
    subagentStream,
  ]);
  const entry1 = entryEvent(assistantEntry({ uuid: entryIdN(1), text: "t1" }));
  harness.deliver(entry1);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(SESSION_ID_A, entryIdN(1), query1, entry1),
    subscriptionNode(SESSION_ID_A, entryIdN(3), subagentAssistant),
    subscriptionNode(SESSION_ID_A, entryIdN(4), subagentStream),
  ]);
  assert.deepEqual(harness.invalid, []);
});

test("ResolutionBuffer: sessions the state drops are pruned with their pending events", () => {
  const harness = new Harness(announcedA, []);
  const query2 = assistantQuery(2);
  harness.deliver(...fileOpenA, query2);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), [query2]);
  harness.deliver(queryChanged(SESSION_ID_B), fileChanged(SESSION_ID_B));
  assert.equal(SESSION_ID_A in harness.state.sessions, false);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_A), []);
  assert.deepEqual(harness.buffer.pendingEvents(SESSION_ID_C), []);
  // Node 2 went with its session: never reported.
  assert.deepEqual(harness.reportedNodes, [
    ...fileOpenedA,
    subscriptionNode(
      SESSION_ID_B,
      sessionStartNodeId(SESSION_ID_B),
      queryChanged(SESSION_ID_B),
      fileChanged(SESSION_ID_B),
    ),
  ]);
  assert.deepEqual(harness.invalid, []);
});
