"""Does a request hit the prompt cache when it follows the previous one
within the cache lifetime that one's usage named?

Reads the most recently modified session files under ~/.claude/projects
(offline; no CLI run). Prints, per lifetime, a histogram of the gap
between consecutive main-thread requests against hit or miss, then how
severe the misses inside the lifetime were. FINDINGS.md explains the
method and its limits.

Usage: python3 -I docs/derisk/cache-lifetime/gap-histogram.py [FILE_COUNT]
"""

import collections
import glob
import json
import os
import sys
from datetime import datetime

FILE_COUNT = int(sys.argv[1]) if len(sys.argv) > 1 else 400
LIFETIMES = {3600: (2400, 4800, 120), 300: (0, 600, 30)}  # lo, hi, bin width


def epoch_seconds(timestamp: str) -> float:
  return datetime.fromisoformat(timestamp.replace("Z", "+00:00")).timestamp()


def lifetime_seconds(usage: dict) -> int | None:
  """The lifetime of the cache entries a request wrote, if it wrote any."""
  cache_creation = usage.get("cache_creation") or {}
  if cache_creation.get("ephemeral_1h_input_tokens", 0) > 0:
    return 3600
  if cache_creation.get("ephemeral_5m_input_tokens", 0) > 0:
    return 300
  return None


def severity(cache_read: int, input_total: int, previous_input_total: int) -> str:
  if cache_read == 0:
    return "zero"
  if cache_read < 0.5 * input_total:
    return "under-half"  # the footer's miss rule
  if cache_read < 0.8 * previous_input_total:
    return "small-vs-previous"
  return "hit"


histogram: collections.Counter = collections.Counter()
severities: collections.Counter = collections.Counter()
files = sorted(
  glob.glob(os.path.expanduser("~/.claude/projects/*/*.jsonl")),
  key=os.path.getmtime,
)[-FILE_COUNT:]
for path in files:
  # (first entry's time, lifetime, total input tokens, model) of the
  # previous request; None at the file's start and after a compaction.
  previous = None
  previous_message_id = None
  with open(path) as lines:
    for line in lines:
      try:
        entry = json.loads(line)
      except json.JSONDecodeError:
        continue
      if entry.get("type") == "system" and entry.get("subtype") == "compact_boundary":
        previous = None
        continue
      if entry.get("type") != "assistant" or entry.get("isSidechain"):
        continue
      message = entry.get("message", {})
      usage = message.get("usage")
      if (
        not usage or not entry.get("timestamp") or message.get("model") == "<synthetic>"
      ):
        continue
      # One response is several entries sharing a message id; the
      # first one's timestamp stands for the request.
      if message.get("id") == previous_message_id:
        continue
      previous_message_id = message.get("id")
      time = epoch_seconds(entry["timestamp"])
      cache_read = usage.get("cache_read_input_tokens", 0)
      input_total = (
        cache_read
        + usage.get("input_tokens", 0)
        + usage.get("cache_creation_input_tokens", 0)
      )
      if (
        previous
        and previous[1]
        and input_total > 0
        and previous[3] == message.get("model")
      ):
        lifetime = previous[1]
        gap = time - previous[0]
        kind = severity(cache_read, input_total, previous[2])
        outcome = "miss" if kind in ("zero", "under-half") else "hit"
        width = LIFETIMES[lifetime][2]
        histogram[(lifetime, int(gap // width) * width, outcome)] += 1
        severities[(lifetime, "inside" if gap < lifetime else "outside", kind)] += 1
      # A request that wrote nothing keeps the previous lifetime.
      lifetime = lifetime_seconds(usage) or (previous[1] if previous else None)
      previous = (time, lifetime, input_total, message.get("model"))

print(f"{len(files)} session files")
for lifetime, (low, high, width) in LIFETIMES.items():

  def total(outcome: str, keep) -> int:
    return sum(
      count
      for (life, start, out), count in histogram.items()
      if life == lifetime and out == outcome and keep(start)
    )

  print(f"\nlifetime {lifetime}s: gap (s)     hit  miss")
  print(
    f"  <  {low:5d}            {total('hit', lambda s: s < low):7d} {total('miss', lambda s: s < low):5d}"
  )
  for start in range(low, high, width):
    print(
      f"  {start:5d}-{start + width:5d}        "
      f"{histogram[(lifetime, start, 'hit')]:7d} {histogram[(lifetime, start, 'miss')]:5d}"
    )
  print(
    f"  >= {high:5d}            {total('hit', lambda s: s >= high):7d} {total('miss', lambda s: s >= high):5d}"
  )

print("\nseverity (lifetime, gap vs lifetime, kind): count")
for key in sorted(severities):
  print(f"  {key}: {severities[key]}")
