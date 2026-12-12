import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";

/**
 * Calls `onLine` with each `"\n"`-terminated line of `input`, decoded as
 * UTF-8, without its terminator; an unterminated tail at end of input is
 * dropped. This is the protocol's line framing, on both ends of the socket.
 *
 * It splits on `"\n"` only. JSON.stringify leaves U+2028 and U+2029 raw, so
 * a transcript that contains them puts them on the wire; node:readline
 * would split a line there and corrupt the JSON. Each chunk is scanned
 * once, so a multi-MB line (a long session's get-entries snapshot) splits
 * in linear time, and the decoder keeps a UTF-8 character split across
 * chunks intact.
 */
export function onEachLine(
  input: Readable,
  onLine: (line: string) => void,
): void {
  const decoder = new StringDecoder("utf8");
  let partialLine: string[] = [];
  input.on("data", (chunk: Buffer) => {
    const text = decoder.write(chunk);
    let lineStart = 0;
    let lineEnd = text.indexOf("\n");
    while (lineEnd !== -1) {
      partialLine.push(text.slice(lineStart, lineEnd));
      const line = partialLine.join("");
      partialLine = [];
      onLine(line);
      lineStart = lineEnd + 1;
      lineEnd = text.indexOf("\n", lineStart);
    }
    if (lineStart < text.length) {
      partialLine.push(text.slice(lineStart));
    }
  });
}
