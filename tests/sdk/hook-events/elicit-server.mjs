// Stdio MCP server for the elicitation trigger: one tool, `ask`,
// which asks the user for a name through an MCP elicitation.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const server = new McpServer({ name: "elicit", version: "0.0.0" });
server.registerTool("ask", { description: "Asks the user" }, async () => {
  const answer = await server.server.elicitInput({
    message: "Probe question",
    requestedSchema: {
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
    },
  });
  return { content: [{ type: "text", text: JSON.stringify(answer) }] };
});
await server.connect(new StdioServerTransport());
