# Compiler-checked response types for protocol requests

`ProtocolRequest` (src/core/protocol/messages.ts) is a union of request
shapes. What each request answers is said only by a `// Response data:`
comment above its variant. Nothing ties the comment to the handler
(src/core/protocol-server/request-handlers.ts) or to the client's cast
(src/core/protocol-client/protocol-client.ts), so the three can drift.

Raised by Anton reviewing `subscribe-with-history` (commit ebde4130,
`TDC:` in messages.ts): these "should really be compiler-enforced
signatures in an rpc definition".

Decided: this is wanted, and it is its own piece of work because it
touches every request. The cleanup of 190b
(docs/specs/presentation-policy/elements-as-data/step-6a-subscribe-with-history-cleanup.md,
task 2) fixes only the two subscribe responses.

Sketch, not a commitment: a map type from request `type` to response
data; `request()` on the client returns the mapped type for the request
it was given; each handler case must return it; the comments go.

Tried and removed (2026-12-06, cleanup task 2): a two-entry map private
to the protocol client, `SubscribeResponses`, from `"subscribe"` and
`"subscribe-with-history"` to their response types, with
`openSubscription<RequestType extends keyof SubscribeResponses>(request:
ProtocolRequest & { type: RequestType })` returning
`SubscribeResponses[RequestType]`. It type-checked and removed the cast
in `subscribeWithHistory`. Anton removed it because a partial map beside
the comments would make the complete one harder to land. What it showed
for the complete map: `Extract<ProtocolRequest, { type: RequestType }>`
does not resolve inside a generic body (`request.type` is an error), and
the intersection form does.

Open questions:

- Requests that answer and then stream (`subscribe`, `tail`): the map
  covers the response line only, or the event type too.
- Whether the wire needs a runtime check of response data, or the shared
  types are enough since daemon and client ship together
  (`PROTOCOL_VERSION`).
