import {
  isPromptEntry,
  type UserTextKind,
} from "../../core/session/entry-predicates.ts";
import type { SessionEntry } from "../../core/session/file.ts";
import {
  apiMessageFactsOf,
  entryApiMessage,
  type EntryElement,
  UNKNOWN_TOOL_CALL,
} from "../element/index.ts";

/** The row element for an entry with no elements, so every entry has a
 *  row: an empty assistant text with its message's facts, an empty prompt
 *  part of the turn's text kind, an id-less UNKNOWN_TOOL_CALL result. It
 *  reads only the facts each default needs: an entry with no elements is
 *  an assistant message with no blocks, a user turn with nothing in it,
 *  or a user entry with no results. */
export function entryPlaceholder(entry: SessionEntry): EntryElement {
  const emptyPart = (textKind: UserTextKind): EntryElement => ({
    kind: "userTurnPart",
    part: { kind: "prompt", text: "" },
    textKind,
  });
  const emptyResult: EntryElement = {
    kind: "toolResult",
    call: UNKNOWN_TOOL_CALL,
    cwd: typeof entry.cwd === "string" ? entry.cwd : undefined,
    result: {
      toolUseId: "",
      content: "",
      isError: false,
      toolUseResult: undefined,
    },
  };
  switch (entry.type) {
    case "assistant": {
      const betaMessage = entryApiMessage(entry);
      return betaMessage === undefined
        ? emptyResult
        : {
            kind: "assistantText",
            text: "",
            apiMessageFacts: apiMessageFactsOf(betaMessage),
          };
    }
    case "user":
    case "attachment":
      return isPromptEntry(entry) ? emptyPart("prompt") : emptyResult;
    case "system":
      return entry.subtype === "local_command"
        ? emptyPart("injected")
        : emptyResult;
    case undefined:
    default:
      return emptyResult;
  }
}
