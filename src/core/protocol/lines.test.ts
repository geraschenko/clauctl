import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { onEachLine } from "./lines.ts";

const LINE_SEPARATOR = String.fromCodePoint(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCodePoint(0x2029);

/** The lines `onEachLine` reports for `chunks` written in order. */
function linesOf(chunks: readonly Buffer[]): string[] {
  const input = new PassThrough();
  const lines: string[] = [];
  onEachLine(input, (line) => lines.push(line));
  for (const chunk of chunks) {
    input.write(chunk);
  }
  return lines;
}

test("splits on \\n only, keeping U+2028, U+2029 and a lone \\r inside the line", () => {
  const line = `a${LINE_SEPARATOR}b${PARAGRAPH_SEPARATOR}c\rd`;
  assert.deepEqual(linesOf([Buffer.from(`${line}\nnext\n`)]), [line, "next"]);
});

test("joins a line split across chunks, including inside a UTF-8 character", () => {
  const encoded = Buffer.from(`x${LINE_SEPARATOR}y\n`);
  // U+2028 is three bytes (e2 80 a8) starting at index 1; cut after its first.
  assert.deepEqual(linesOf([encoded.subarray(0, 2), encoded.subarray(2)]), [
    `x${LINE_SEPARATOR}y`,
  ]);
});

test("reports every line of a chunk that holds several, and holds back an unterminated tail", () => {
  assert.deepEqual(
    linesOf([Buffer.from("one\n\ntwo\nthr"), Buffer.from("ee")]),
    ["one", "", "two"],
  );
});
