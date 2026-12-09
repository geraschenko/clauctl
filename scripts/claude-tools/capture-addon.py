"""mitmdump addon that captures claude's tool schemas from /messages requests.

Records, per source, every tool definition the source's /messages POSTs
carried and the deferred-tool roster parsed from their messages. A source is
one capture phase (the PHASE_HEADER, which capture.ts sets on every run
through ANTHROPIC_CUSTOM_HEADERS) and thread (main, or a subagent): each
source sees its own copies of tools (the permission mode changes Bash's
description; Agent lists other agent types in a subagent), so copies are
compared only within a source. A tool whose definition (`defer_loading`
included) changes between requests of one source is schema drift, and so is
a built-in tool joining a source's roster after its first request; both set
`drift_detected` (capture.ts fails hard on it). Merging sources, picking the
stored copy, and the cross-mode and cross-thread checks live in tool-schemas.ts:
this addon records the raw capture faithfully.

Usage (spawned by capture.ts):
  mitmdump -s capture-addon.py --set output_path=/tmp/raw-tools.json
"""

import json
import re

import mitmproxy.addonmanager
from mitmproxy import ctx
from mitmproxy import http

# Mirrored by capture.ts's PHASE_HEADER.
PHASE_HEADER = "x-clauctl-capture-phase"
# claude sets it on a subagent's API requests, not the main thread's (the
# request-header set of claude 2.1.332).
AGENT_ID_HEADER = "x-claude-code-agent-id"

# Built-in tools the CLI adds once an MCP server that declares resources
# has connected (same names as roster-drift.ts's expected absences).
MCP_RESOURCE_TOOLS = frozenset(
  {"ListMcpResourcesTool", "ReadMcpResourceTool", "ReadMcpResourceDirTool"}
)


def parse_deferred_roster(text: str) -> list[str] | None:
  """Extract deferred tool names from claude's roster message.

  As of claude 2.1.211 the roster arrives in a role:"system" message (no
  <system-reminder> wrapper); since 2.1.280 that message also carries the
  environment block and other ":"-terminated intros ahead of it, so the
  anchor is the roster's own intro sentence (mentions "deferred tools",
  ends in ":"), then one tool per line, then a blank line before
  unrelated content. A line is a bare name or, since 2.1.332, a name
  followed by ": " and a usage hint (e.g. "McpTaskCheck: When the user
  asks how a background MCP task is going, ...").
  """
  if "ToolSearch" not in text:
    return None
  lines = text.splitlines()
  intro = next(
    (
      i
      for i, line in enumerate(lines)
      if "deferred tools" in line.lower() and line.rstrip().endswith(":")
    ),
    None,
  )
  if intro is None:
    return None
  names = []
  for line in lines[intro + 1 :]:
    entry = re.fullmatch(r"([A-Za-z0-9_-]+)(?:: .*)?", line.strip())
    if entry is None:
      break
    names.append(entry.group(1))
  return sorted(names) if names else None


class Source:
  """What one thread of one phase sent: each tool's definition as first
  sent, its deferred-tool roster as first sent, and the models of its
  requests that carried tools (side requests run on other models with an
  empty or absent tools array)."""

  def __init__(self):
    self.tools: dict[str, dict] = {}
    self.roster: list[str] | None = None
    self.models: set[str] = set()


class CaptureToolSchemas:
  def __init__(self):
    self.request_count = 0
    self.drift_detected = False
    # Keyed by (phase, thread): phase None for a request without the
    # PHASE_HEADER, thread "main" or "subagent".
    self.sources: dict[tuple[str | None, str], Source] = {}

  def load(self, loader: mitmproxy.addonmanager.Loader):
    loader.add_option(
      name="output_path",
      typespec=str,
      default="/tmp/tool_schemas.json",
      help="Path to write the raw captured tool schemas JSON",
    )

  def request(self, flow: http.HTTPFlow):
    if flow.request.method != "POST" or "/messages" not in flow.request.pretty_url:
      return
    try:
      body = json.loads(flow.request.get_text())
    except (json.JSONDecodeError, ValueError):
      return
    self.request_count += 1
    phase = flow.request.headers.get(PHASE_HEADER)
    thread = "subagent" if AGENT_ID_HEADER in flow.request.headers else "main"
    source = self.sources.setdefault((phase, thread), Source())
    label = f"({phase}, {thread})"
    self._scan_roster(body, source, label)
    self._accumulate_tools(body, source, label)
    self._write_output()

  def _scan_roster(self, body: dict, source: Source, label: str):
    for msg in body.get("messages", []):
      content = msg.get("content")
      if not isinstance(content, list):
        continue
      for block in content:
        if not isinstance(block, dict) or block.get("type") != "text":
          continue
        parsed = parse_deferred_roster(block.get("text", ""))
        if parsed is None:
          continue
        if source.roster is None:
          source.roster = parsed
          ctx.log.info(f"Deferred roster {label} ({len(parsed)}): {', '.join(parsed)}")
          continue
        gained = set(parsed) - set(source.roster)
        # Account-level mcp__ connectors load asynchronously and can
        # join the roster mid-capture; they are filtered from the
        # output, so their arrival is noise, not a missed capture. A
        # connector that declares resources brings the MCP resource
        # built-ins with it.
        gained_builtin = {
          n for n in gained if not n.startswith("mcp__") and n not in MCP_RESOURCE_TOOLS
        }
        if gained_builtin:
          # A grown built-in roster would mean the first request's
          # roster missed names; treat like drift so the run is redone,
          # not merged.
          ctx.log.error(
            f"FATAL: roster {label} gained built-in tools between requests: "
            f"{sorted(gained_builtin)}"
          )
          self.drift_detected = True
        elif gained:
          ctx.log.info(f"Ignoring connector roster growth {label}: {sorted(gained)}")

  def _accumulate_tools(self, body: dict, source: Source, label: str):
    tools = body.get("tools")
    if not isinstance(tools, list):
      return
    if tools and isinstance(body.get("model"), str):
      source.models.add(body["model"])
    new_count = 0
    for tool in tools:
      name = tool.get("name")
      if not name:
        continue
      known = source.tools.get(name)
      if known is None:
        source.tools[name] = tool
        new_count += 1
        continue
      existing = json.dumps(known, sort_keys=True)
      incoming = json.dumps(tool, sort_keys=True)
      if existing != incoming:
        ctx.log.error(
          f"SCHEMA DRIFT for '{name}' {label}!\n"
          f"  Existing: {existing[:300]}\n"
          f"  Incoming: {incoming[:300]}"
        )
        self.drift_detected = True
    ctx.log.info(
      f"Request {self.request_count} {label}: +{new_count} new "
      f"(total={len(source.tools)})"
    )

  def _write_output(self):
    output = {
      "drift_detected": self.drift_detected,
      "sources": [
        {
          "phase": phase,
          "thread": thread,
          "tools": [source.tools[name] for name in sorted(source.tools)],
          "deferred_tool_roster": source.roster,
          "models": sorted(source.models),
        }
        for (phase, thread), source in sorted(
          self.sources.items(), key=lambda item: (item[0][0] or "", item[0][1])
        )
      ],
    }
    with open(ctx.options.output_path, "w") as f:
      json.dump(output, f, indent=2)
      f.write("\n")

  def done(self):
    self._write_output()
    if self.drift_detected:
      ctx.log.error("FATAL: schema drift detected")


addons = [CaptureToolSchemas()]
