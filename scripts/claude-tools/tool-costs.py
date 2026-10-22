#!/usr/bin/env python3
"""Report per-tool context cost from a captured tool-schemas.json.

For each tool: name, whether the tool is deferred, and the token count of its
description and input_schema. Prints a table by default; --json prints the
same rows as a JSON object (consumed by the geraschenko.com blog's charts).

Tokens are counted with tiktoken's o200k_base encoding, the schema as compact
JSON. Claude's tokenizer differs, so counts approximate rather than match the
tokens the API bills.

Run with an interpreter that has tiktoken installed.
"""

import argparse
import json
from pathlib import Path
from typing import TypedDict

import tiktoken

DEFAULT_SCHEMAS_PATH = Path(__file__).parent / "tool-schemas.json"


class ToolCost(TypedDict):
  name: str
  isDeferred: bool
  descriptionTokens: int
  inputSchemaTokens: int
  totalTokens: int


def tool_cost(tool: dict, encoding: tiktoken.Encoding) -> ToolCost:
  description_tokens = len(encoding.encode(tool["description"]))
  input_schema_json = json.dumps(
    tool["input_schema"], separators=(",", ":"), ensure_ascii=False
  )
  input_schema_tokens = len(encoding.encode(input_schema_json))
  return {
    "name": tool["name"],
    # defer_loading is absent, not false, on eagerly loaded tools.
    "isDeferred": tool.get("defer_loading", False),
    "descriptionTokens": description_tokens,
    "inputSchemaTokens": input_schema_tokens,
    "totalTokens": description_tokens + input_schema_tokens,
  }


def format_table(tool_costs: list[ToolCost]) -> str:
  header = ["NAME", "DEFER", "DESC_T", "SCHEMA_T", "TOTAL_T"]
  rows = [header] + [
    [
      cost["name"],
      str(cost["isDeferred"]).lower(),
      str(cost["descriptionTokens"]),
      str(cost["inputSchemaTokens"]),
      str(cost["totalTokens"]),
    ]
    for cost in tool_costs
  ]
  column_widths = [max(len(row[i]) for row in rows) for i in range(len(header))]
  return "\n".join(
    "  ".join(cell.ljust(width) for cell, width in zip(row, column_widths)).rstrip()
    for row in rows
  )


def format_json(claude_version: str, tool_costs: list[ToolCost]) -> str:
  return json.dumps(
    {"claudeVersion": claude_version, "encoding": "o200k_base", "tools": tool_costs},
    indent=2,
  )


def main() -> None:
  parser = argparse.ArgumentParser(
    description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
  )
  parser.add_argument(
    "schemas_path",
    metavar="schemas.json",
    nargs="?",
    type=Path,
    default=DEFAULT_SCHEMAS_PATH,
    help="captured tool schemas (default: tool-schemas.json beside this script)",
  )
  parser.add_argument(
    "--json", action="store_true", help="print JSON instead of a table"
  )
  args = parser.parse_args()
  if not args.schemas_path.is_file():
    parser.error(f"no such file: {args.schemas_path}")

  tool_schemas = json.loads(args.schemas_path.read_text(encoding="utf-8"))
  encoding = tiktoken.get_encoding("o200k_base")
  tool_costs = [tool_cost(tool, encoding) for tool in tool_schemas["tools"]]
  if args.json:
    print(format_json(tool_schemas["claudeVersion"], tool_costs))
  else:
    print(format_table(tool_costs))


if __name__ == "__main__":
  main()
