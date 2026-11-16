import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_POLICY } from "../../view/presentation-policy/index.ts";
import { transcriptLevel } from "./transcript-levels.ts";

const toggles = {
  toolsExpanded: false,
  showThinking: false,
  compactSummaryExpanded: false,
};

test("redacted thinking is coalesced by default and expands with the thinking toggle", () => {
  const kind = { kind: "thinkingRedacted" } as const;
  assert.equal(transcriptLevel(kind, DEFAULT_POLICY, toggles), "coalesced");
  assert.equal(
    transcriptLevel(kind, DEFAULT_POLICY, { ...toggles, showThinking: true }),
    "expanded",
  );
});
