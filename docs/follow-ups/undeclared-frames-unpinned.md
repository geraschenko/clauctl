# Pin the undeclared frames that can arrive and have no test

`docs/derisk/undeclared-system-frames/FINDINGS.md` ("Can arrive, not
pinned") lists `system` subtypes that the 2.1.337 binary can send to a
session clauctl hosts, and that no SDK test has provoked. AGENTS.md wants
every assumption about the CLI pinned by a test, so no shape is declared
for them; accepting nine by subtype alone is an exception Anton approved
(2026-12-10). Nine are
unpinned frames (`UnpinnedSystemFrame`, src/core/protocol/sdk-frame.ts):
accepted by subtype and ignored. Two stay unknown and raise an
`unknown-frame` anomaly, as marked below.

To do, per subtype: provoke it in `tests/sdk/` (the harness fails a test
that receives an unpinned frame, and prints it), move it from
`UNPINNED_SYSTEM_SUBTYPES` to `UndeclaredSdkFrame` with its fields, naming
the test, and decide what to show. Have the test assert whether the
session file holds an entry with the frame's uuid, and set the frame's
twin expectation to match (`systemTwinExpectation`,
src/core/agent-state/stream-classification.ts): `model_fallback` has such
a twin, which only a review caught.

- **The mod-driven `ui_*` frames** (`ui_log`, `ui_toast`, `ui_status`,
  `ui_placed`, `ui_panes`, perhaps `ui_scroll` and `ui_focus`): the most
  likely to reach a user, since any installed mod that calls `$.ui.*`
  sends them. Needs a test mod; do it with the derisk of
  `docs/follow-ups/mods-ui-engine.md`. `ui_log` may also come from the
  engine itself with no mod.
- **`peer_message_hold`** (unknown, raises the anomaly: a held message is
  otherwise invisible): two sessions, the receiver with setting
  `crossSessionInbound: "hold"`. A host answers a hold with the
  undeclared `decideHeldPeerMessage`, so there is something to design.
- **`session_metadata`** (key `artifacts`): needs an artifact upload that
  succeeds against a fake server.
- **`model_consent_fallback`** (unknown, raises the anomaly: the session
  changed model): gated by account state, so a shim cannot provoke it.
  Wait for one to arrive, then declare it from the anomaly bundle.
- **`feedback_draft_queued`**: gated by a server-side flag, default off.
  Nothing reports its arrival; pin it if the flag's tool (`SendFeedback`)
  shows up in a session's tool roster.
