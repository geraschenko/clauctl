import assert from "node:assert/strict";
import { test } from "node:test";
import { formatUsd } from "./format-usd.ts";

test("formatUsd rounds to the cent", () => {
  assert.equal(formatUsd(1.2345), "$1.23");
  assert.equal(formatUsd(168.619), "$168.62");
  assert.equal(formatUsd(0.004), "$0.00");
  assert.equal(formatUsd(0), "$0.00");
});
