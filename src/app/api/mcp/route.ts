import { mcpEndpoint } from "@/lib/mcp/handler";
import { getAgentDb } from "@/lib/server/db";

export const runtime = "nodejs";
export const maxDuration = 15;

/** Public, read-only MCP server over the semantic layer. Rate limited by a Vercel firewall rule on this path. */
const handler = mcpEndpoint(getAgentDb);

export { handler as GET, handler as POST, handler as DELETE };
