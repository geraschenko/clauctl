# Run the dialog capture's scenarios in parallel

`node scripts/tui-parity/capture-dialogs.ts --recapture-claude` takes more
than ten minutes: 23 scenarios run one after another, each on both sides
(native claude, then clauctl), about 25 seconds per scenario per side
(measured 2026-12-09 on 2.1.337). That is longer than an agent's
ten-minute command limit, so Anton has to run it by hand
(skills/update-claude-agent-sdk/SKILL.md, step 7).

## Decided (Anton, 2026-12-09)

- Run the scenarios in parallel, each in its own tmux session.
- Before starting, check when the OAuth access token in the capture's
  config dir expires. If it would expire during the run, stop and ask
  Anton to log in again; do not start.

## Why the expiry check

Each run copies `.credentials.json` into the capture's config dir. The
update skill records one "Not logged in" pane during the 0.3.332 bump while
two live runs overlapped. The unconfirmed hypothesis is that one run
refreshed the token and so invalidated the refresh token the other held.
Parallel scenarios share one config dir, and a refresh in the middle of a
run is when that could happen; a token that outlives the run never
refreshes.

## Open

- How many scenarios at once: the limit is the account's rate limit and
  the machine, not the harness.
- Whether the same change applies to `capture.ts --recapture-claude`
  (free, about a minute; probably not worth it).
- The settle loop (`awaitSettledScreen`, scripts/tui-parity/capture.ts)
  needs at least 2.4 seconds per screen and about 6 seconds once its
  backoff reaches 2 seconds. A lower backoff cap is a smaller, separate
  saving.
