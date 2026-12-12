# Prompt cache lifetime: does the usage predict the next hit?

Goal: show in the TUI footer how long the prompt cache is expected to
stay alive (`docs/specs/cache-timer.md`). Measured on 2026-12-12 from
Anton's session files, offline. Nothing here is pinned by a test; the
numbers are one account's history.

## Where the lifetime and the time come from

- Each assistant entry's `message.usage.cache_creation` splits the
  tokens the request wrote to the cache into
  `ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens` (the API's
  `CacheCreation` type, `@anthropic-ai/sdk`).
- Over every assistant entry under `~/.claude/projects`: 520,740 wrote
  1-hour tokens only, 1,523 wrote 5-minute tokens only, 742 wrote
  neither, and none wrote both.
- Each session entry has an ISO `timestamp`. The SDK types also give an
  assistant frame an optional `timestamp` ("when this content block
  finished on the originating process"; "older emitters omit it"). We
  did not check whether the CLI sends it, because the entry's timestamp
  is enough and survives a daemon restart.

## The measurement (`gap-histogram.py`)

Run: `python3 -I docs/derisk/cache-lifetime/gap-histogram.py`.

The script reads the 400 most recently modified session files. It pairs
each main-thread request with the next one in the same file on the same
model. A request is the first entry of a response (entries of one
response share `message.id`). The lifetime is the one the earlier
request's usage names; a request that wrote nothing keeps the lifetime
before it. The gap runs between the two requests' first entries. A
"miss" is the footer's rule: the later request read under half of its
input from the cache.

```
lifetime 3600s: gap (s)     hit  miss
  <   2400             103543   401
   2400- 2520             54     0
   2520- 2640             46     1
   2640- 2760             72     0
   2760- 2880             56     0
   2880- 3000             80    19
   3000- 3120             43     2
   3120- 3240             13     1
   3240- 3360             14     2
   3360- 3480             27     0
   3480- 3600             48     3
   3600- 3720              1     7
   3720- 3840              0    17
   3840- 3960              0    37
   3960- 4080              0    16
   4080- 4200              0    22
   4200- 4320              0     8
   4320- 4440              0    15
   4440- 4560              0    30
   4560- 4680              0    11
   4680- 4800              0     9
  >=  4800                  8   999

lifetime 300s: gap (s)     hit  miss
      0-   30            626     1
     30-   60             52     0
     60-   90             13     0
     90-  120              8     0
    120-  150              5     1
    150-  180              3     0
    180-  210              2     0
    210-  240              1     0
    240-  270              2     0
    270-  300              4     0
    300-  330              0     1
    330-  360              0     1
    360-  390              0     1
    390-  420              0     2
    420-  450              0     1
    450-  480              0     2
    480-  600              0     2
  >=   600                  1    18
```

## What it shows

- **The estimate is good.** For both lifetimes the cut sits at the
  lifetime: nearly every request inside it hits and nearly every one
  outside it misses.
- **It is not a contract.** About 430 of 104,000 pairs inside the 1-hour
  lifetime missed (0.4%); 111 of them read nothing from the cache. Nine
  pairs hit after the lifetime had passed, one of them within two
  minutes of it. We did not trace the causes. So clauctl shows the
  estimate and does not report a request that contradicts it (Anton,
  2026-12-12).
- **Request start versus response end does not matter.** Measuring the
  gap from the earlier response's last entry moved two pairs across the
  boundary.

## Limits

- The script walks each file in file order, not along the context tree,
  and starts over at a compaction. Some misses inside the lifetime may
  be rewinds, or the cluster of 19 at 2880–3000s one event repeated.
- "Same model" compares the entries' `message.model`. A changed system
  prompt or tool list also loses the cache and is not detected.
