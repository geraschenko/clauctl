# Idle-notification hooks don't fire under clauctl

Users register Notification hooks to hear when Claude waits for their
input, for example a desktop notification. Under the SDK, the CLI fires
Notification for only two triggers:

- a permission prompt that waits more than 6000 ms
  (`notification_type: "permission_prompt"`);
- an MCP elicitation (`elicitation_response`).

The `idle_prompt` notification ("Claude is waiting for your input") lives
in the interactive terminal UI's idle tracking, so a session clauctl runs
never fires it. Sources: docs/derisk/hook-events/FINDINGS.md (round 2) and
the binary (`notificationType:"idle_prompt"` appears only in the terminal
UI component).

## Open

- **Should clauctl fire users' Notification hooks itself when a session
  goes idle?** clauctl knows when a session is idle. It would need:
  - to read the user's hook settings;
  - to run the hook commands with a `NotificationHookInput`;
  - to mirror the terminal UI's idle threshold. Verify what that
    threshold is.
- **Whether the CLI or the SDK offers a way to ask for the notification.**
  Check the control requests in sdk.d.ts.
