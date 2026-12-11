import assert from "node:assert/strict";
import { test } from "node:test";
import { UsageError } from "../core/generated/util.ts";
import { turnTextFrom } from "./prompt.ts";

async function* chunks(...texts: string[]): AsyncIterable<string> {
  yield* texts;
}

test("turn text: an argument other than - is the text, and stdin is not read", async () => {
  const unreadableStdin: AsyncIterable<string> = {
    [Symbol.asyncIterator]: () => {
      throw new Error("stdin was read");
    },
  };
  assert.equal(await turnTextFrom("hello", unreadableStdin), "hello");
});

test("turn text: - reads all of stdin without the shell's trailing newline", async () => {
  assert.equal(
    await turnTextFrom("-", chunks("first line\n", "second line\n")),
    "first line\nsecond line",
  );
});

test("turn text: - with an empty stdin is a usage error", async () => {
  await assert.rejects(turnTextFrom("-", chunks("\n")), UsageError);
  await assert.rejects(turnTextFrom("-", chunks()), UsageError);
});
