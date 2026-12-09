/**
 * The answering shim: a local HTTP stand-in for the Anthropic API that
 * records every request and answers /v1/messages with a synthetic end_turn
 * stream, so nothing reaches the real API
 * (docs/derisk/api-context-view/README.md). It warns on stderr, once per
 * process, about each /v1/messages body key or `anthropic-beta` value it
 * was not reviewed against (KNOWN_BODY_KEYS, KNOWN_BETAS).
 */

import http from "node:http";

export interface CapturedRequest {
  path: string;
  /** authorization / x-api-key / cookie redacted. */
  headers: Record<string, string>;
  /** Parsed JSON, or `{ unparsed }`. */
  body: unknown;
}

export interface AnsweringShim {
  port: number;
  /** In arrival order. */
  requests: CapturedRequest[];
  close(): void;
}

// What claude 2.1.337 sends to the shim, gathered from the shim-run SDK
// tests (hook-events, amend-allow and the other free tests). Keeper: after
// an SDK bump, skills/update-claude-agent-sdk/SKILL.md has the updater
// read the shim's warnings, decide whether the shim must answer each new
// entry, and add it here.
const KNOWN_BODY_KEYS: ReadonlySet<string> = new Set([
  "context_management",
  "max_tokens",
  "messages",
  "metadata",
  "model",
  "output_config",
  // The server-side auto-mode classifier; hook-events' scriptedReply
  // answers it.
  "safeguards",
  "stream",
  "system",
  "thinking",
  "tools",
]);
const KNOWN_BETAS: ReadonlySet<string> = new Set([
  "advanced-tool-use-2025-11-20",
  "afk-mode-2026-01-31",
  "claude-code-20250219",
  "context-management-2025-06-27",
  // With `safeguards`.
  "dangerous-tool-use-2026-09-03",
  "effort-2025-11-24",
  "extended-cache-ttl-2025-04-11",
  "fallback-credit-2026-06-01",
  "interleaved-thinking-2025-05-14",
  "mid-conversation-tool-changes-2026-07-01",
  "oauth-2025-04-20",
  "per-turn-control-2026-07-01",
  "thinking-display-updates-2026-08-18",
  "thinking-token-count-2026-05-13",
]);

/** Labels for the parts of a /v1/messages request outside the
 *  allowlists. A new body key or beta can announce behaviour the shim must
 *  answer: the server-side auto-mode classifier came as `safeguards` and a
 *  beta. */
function unknownRequestFeatures(
  headers: http.IncomingHttpHeaders,
  body: unknown,
): string[] {
  const betaHeader = headers["anthropic-beta"];
  const betas = (Array.isArray(betaHeader) ? betaHeader : [betaHeader ?? ""])
    .flatMap((value) => value.split(","))
    .map((beta) => beta.trim())
    .filter((beta) => beta !== "");
  const bodyKeys =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? Object.keys(body)
      : [];
  return [
    ...bodyKeys
      .filter((key) => !KNOWN_BODY_KEYS.has(key))
      .map((key) => `request body key "${key}"`),
    ...betas
      .filter((beta) => !KNOWN_BETAS.has(beta))
      .map((beta) => `anthropic-beta "${beta}"`),
  ];
}

/** Labels already warned about by any shim in this process. */
const warnedFeatureLabels = new Set<string>();

const REDACTED_HEADERS = new Set(["authorization", "x-api-key", "cookie"]);

const SYNTHETIC_MESSAGE_ID = "msg_answering_shim";

/** The SSE events of an assistant message with one content block. */
function singleBlockStream(
  model: string,
  contentBlock: object,
  delta: object,
  stopReason: "end_turn" | "tool_use",
): string {
  const events: [string, object][] = [
    [
      "message_start",
      {
        message: {
          id: SYNTHETIC_MESSAGE_ID,
          type: "message",
          role: "assistant",
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
    ],
    ["content_block_start", { index: 0, content_block: contentBlock }],
    ["content_block_delta", { index: 0, delta }],
    ["content_block_stop", { index: 0 }],
    [
      "message_delta",
      {
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: { output_tokens: 1 },
      },
    ],
    ["message_stop", {}],
  ];
  return events
    .map(
      ([type, data]) =>
        `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
    )
    .join("");
}

/** An end_turn reply with one text block, for a non-streaming request. */
function textMessage(model: string, text: string): object {
  return {
    id: SYNTHETIC_MESSAGE_ID,
    type: "message",
    role: "assistant",
    model,
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
}

/** An end_turn reply with one text block, streamed. */
function textStream(model: string, text: string): string {
  return singleBlockStream(
    model,
    { type: "text", text: "" },
    { type: "text_delta", text },
    "end_turn",
  );
}

/** An assistant reply calling `name` with `input`, verbatim and unvalidated. */
export function toolUseStream(
  model: string,
  toolUseId: string,
  name: string,
  input: unknown,
): string {
  return singleBlockStream(
    model,
    { type: "tool_use", id: toolUseId, name, input: {} },
    { type: "input_json_delta", partial_json: JSON.stringify(input) },
    "tool_use",
  );
}

/** An API error response: HTTP `status` with the API's error body. */
export interface ApiErrorReply {
  status: number;
  /** The API's `error.type`, such as `invalid_request_error`. */
  errorType: string;
  message: string;
}

/** An end_turn reply with one text block, streamed or whole as the
 *  request asks. */
export interface TextReply {
  text: string;
}

const SYNTHETIC_REPLY: TextReply = { text: "ok" };

/** Overrides the synthetic reply to one /v1/messages request: an SSE body
 *  (for a streaming request), a text reply, an API error, or undefined
 *  for the synthetic one-word reply. */
/** An SSE body whose `tail` arrives `pauseMs` after its `head`: a server
 *  that is slow partway through a response. */
export interface PausedStreamReply {
  head: string;
  pauseMs: number;
  tail: string;
}

/** No response at all: the request stays open until the CLI aborts it
 *  (a turn interrupted while it waits for the API). */
export interface HeldReply {
  held: true;
}

export type ShimReply = (
  body: unknown,
) =>
  | string
  | PausedStreamReply
  | HeldReply
  | TextReply
  | ApiErrorReply
  | undefined;

function recordedHeaders(
  headers: http.IncomingHttpHeaders,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([name]) => name !== "host")
      .map(([name, value]) => [
        name,
        REDACTED_HEADERS.has(name)
          ? "<redacted>"
          : Array.isArray(value)
            ? value.join(", ")
            : (value ?? ""),
      ]),
  );
}

/** Listens on 127.0.0.1; answers /v1/messages with `reply`'s answer or
 *  the synthetic one, everything else with an empty 200. */
export function startAnsweringShim(
  reply: ShimReply = () => undefined,
): Promise<AnsweringShim> {
  const requests: CapturedRequest[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: unknown = null;
      if (raw.length > 0) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = { unparsed: raw.slice(0, 2000) };
        }
      }
      const path = request.url ?? "";
      requests.push({ path, headers: recordedHeaders(request.headers), body });
      const isMessages =
        path.startsWith("/v1/messages") && !path.includes("count_tokens");
      if (isMessages) {
        for (const label of unknownRequestFeatures(request.headers, body)) {
          if (warnedFeatureLabels.has(label)) continue;
          warnedFeatureLabels.add(label);
          console.warn(
            `answering shim: the CLI sent an unknown ${label}; check whether ` +
              "the shim must answer it, then add it to the allowlist in " +
              "tests/sdk/answering-shim.ts " +
              "(skills/update-claude-agent-sdk/SKILL.md)",
          );
        }
      }
      const { model = "unknown", stream } = (body ?? {}) as {
        model?: string;
        stream?: boolean;
      };
      if (isMessages) {
        const replied = reply(body) ?? SYNTHETIC_REPLY;
        if (typeof replied === "string") {
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          });
          response.end(replied);
        } else if ("pauseMs" in replied) {
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          });
          response.write(replied.head);
          // The pause is what the reply simulates: server latency.
          setTimeout(() => response.end(replied.tail), replied.pauseMs);
        } else if ("held" in replied) {
          // Nothing is written: the CLI's abort closes the connection.
        } else if ("text" in replied && stream === true) {
          response.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          });
          response.end(textStream(model, replied.text));
        } else if ("text" in replied) {
          // Non-streaming requests: setModel's model validation.
          response.writeHead(200, { "content-type": "application/json" });
          response.end(JSON.stringify(textMessage(model, replied.text)));
        } else {
          response.writeHead(replied.status, {
            "content-type": "application/json",
          });
          response.end(
            JSON.stringify({
              type: "error",
              error: { type: replied.errorType, message: replied.message },
            }),
          );
        }
      } else {
        response.writeHead(200, { "content-type": "application/json" });
        response.end("{}");
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("answering shim: no TCP address"));
        return;
      }
      resolve({ port: address.port, requests, close: () => server.close() });
    });
  });
}
