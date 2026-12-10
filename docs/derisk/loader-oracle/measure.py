"""Counts, over recent session files, the shapes behind the audit's differences
(FINDINGS.md: D4, D5 and the leaf choice). Prints counts and file names only.
usage: python3 measure.py [<file count, default 400>]
The main chain here is the raw parent chain from the last conversation row; it
ignores compaction relinks, so the counts are estimates, not oracle output."""

import glob, json, os, sys
from collections import Counter


def blocks(row: dict, kind: str) -> list[dict]:
  content = (row.get("message") or {}).get("content")
  if not isinstance(content, list):
    return []
  return [b for b in content if isinstance(b, dict) and b.get("type") == kind]


def is_tail(row: dict) -> bool:
  if row.get("type") == "attachment":
    return True
  if row.get("type") == "system":
    return row.get("subtype") != "compact_boundary"
  return (
    row.get("type") == "user"
    and row.get("isMeta") is True
    and not blocks(row, "tool_result")
  )


def is_conversation(row: dict | None) -> bool:
  return row is not None and row.get("type") in ("user", "assistant")


def climb(rows: dict[str, dict], start: str | None) -> str | None:
  """The nearest user or assistant row at or above `start`."""
  seen: set[str] = set()
  current = start
  while current is not None and current in rows and current not in seen:
    if is_conversation(rows[current]):
      return current
    seen.add(current)
    current = rows[current].get("parentUuid")
  return None


def measure(path: str, counts: Counter, examples: dict[str, list[str]]) -> None:
  rows: dict[str, dict] = {}
  last_row: str | None = None
  checkpoint: str | None = None
  last_prompt_rows = 0
  with open(path, errors="replace") as file:
    for line in file:
      try:
        row = json.loads(line)
      except ValueError:
        continue
      if not isinstance(row, dict):
        continue
      if row.get("type") == "last-prompt":
        last_prompt_rows += 1
        for field in ("leafUuid", "explicit", "rewound"):
          if field in row:
            counts[f"last-prompt rows with {field}"] += 1
        if row.get("leafUuid"):
          checkpoint = row["leafUuid"]
        continue
      uuid = row.get("uuid")
      if not uuid or row.get("type") not in (
        "user",
        "assistant",
        "system",
        "attachment",
      ):
        continue
      rows[uuid] = row
      if row.get("subtype") == "compact_boundary":
        checkpoint = None
      if not row.get("isSidechain") and row.get("subtype") != "file_snapshot":
        last_row = uuid
  counts["files"] += 1
  if last_prompt_rows:
    counts["files with last-prompt rows"] += 1

  def note(key: str) -> None:
    counts[f"files: {key}"] += 1
    examples.setdefault(key, []).append(path)

  # Leaf choice: does a checkpoint name a different leaf than the last row?
  leaf = climb(rows, last_row)
  if checkpoint is not None and checkpoint in rows:
    counts["files with a checkpoint in the file"] += 1
    if climb(rows, checkpoint) != leaf:
      note("checkpoint leaf differs from the last row's leaf")

  chain: set[str] = set()
  current = leaf
  while current is not None and current in rows and current not in chain:
    chain.add(current)
    current = rows[current].get("parentUuid")

  children: dict[str, list[str]] = {}
  call_holders: dict[str, set[str]] = {}
  for uuid, row in rows.items():
    if row.get("parentUuid"):
      children.setdefault(row["parentUuid"], []).append(uuid)
    for block in blocks(row, "tool_use") if row.get("type") == "assistant" else []:
      call_holders.setdefault(block.get("id"), set()).add(uuid)

  # D4: a tool result whose parent does not hold all of its calls.
  file_has_d4 = False
  for uuid, row in rows.items():
    result_ids = [b.get("tool_use_id") for b in blocks(row, "tool_result")]
    if row.get("type") != "user" or not result_ids:
      continue
    counts["tool result rows"] += 1
    parent = rows.get(row.get("parentUuid") or "")
    parent_calls = {b.get("id") for b in blocks(parent or {}, "tool_use")}
    if all(result_id in parent_calls for result_id in result_ids):
      continue
    file_has_d4 = True
    holders = set().union(*(call_holders.get(i, set()) for i in result_ids))
    parent_message_id = ((parent or {}).get("message") or {}).get("id")
    same_response = any(
      (rows[h].get("message") or {}).get("id") == parent_message_id for h in holders
    )
    kind = (
      "no row holds the call"
      if not holders
      else "parent is another row of the call's response"
      if parent is not None and parent.get("type") == "assistant" and same_response
      else f"parent is a {(parent or {}).get('type', 'missing')} row"
    )
    counts[f"D4 result rows: {kind}"] += 1
    if uuid in chain:
      counts["D4 result rows on the main chain"] += 1
  if file_has_d4:
    note("D4: a result whose parent does not hold its call")

  # D5: an on-chain tail row with an off-chain child chain of tail rows.
  file_has_d5 = False
  for uuid in chain:
    row = rows[uuid]
    if not is_tail(row):
      continue
    for child in children.get(uuid, []):
      if child not in chain and is_tail(rows[child]):
        counts["D5 off-chain tail rows under an on-chain tail row"] += 1
        file_has_d5 = True
  if file_has_d5:
    note("D5: an off-chain tail row under an on-chain tail row")

  # D1: tail rows hanging under the leaf.
  if any(is_tail(rows[child]) for child in children.get(leaf or "", [])):
    note("D1: tail rows under the leaf")


def main(file_count: int) -> None:
  paths = sorted(
    glob.glob(os.path.expanduser("~/.claude/projects/*/*.jsonl")),
    key=os.path.getmtime,
    reverse=True,
  )[:file_count]
  counts: Counter = Counter()
  examples: dict[str, list[str]] = {}
  for path in paths:
    measure(path, counts, examples)
  for key, count in sorted(counts.items()):
    print(f"{count:7d}  {key}")
  for key, found in examples.items():
    print(f"\n{key} (first 3 of {len(found)}):")
    for path in found[:3]:
      print(f"  {path}")


if __name__ == "__main__":
  main(int(sys.argv[1]) if len(sys.argv) > 1 else 400)
