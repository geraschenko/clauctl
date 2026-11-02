# SDK test rules

- **A `ShimReply` sees the CLI's own non-streaming requests too:**
  `setModel`'s model check and auto mode's classifier. A reply that
  scripts the main agent returns `undefined` for a request without
  `stream: true`, leaving it to the shim's default.
