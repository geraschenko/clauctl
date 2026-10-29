import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTokens } from "./format-tokens.ts";

test("formatTokens compacts counts like pi", () => {
  assert.equal(formatTokens(999), "999");
  assert.equal(formatTokens(1_234), "1.2k");
  assert.equal(formatTokens(86_000), "86k");
  assert.equal(formatTokens(1_200_000), "1.2M");
});
