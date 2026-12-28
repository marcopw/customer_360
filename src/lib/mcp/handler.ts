import { createMcpHandler } from "mcp-handler";
import type { AgentSource } from "../agent/types";
import { MCP_INFO, MCP_INSTRUCTIONS, registerTools } from "./server";

/** A plan is a few hundred bytes; anything far larger is not a plan. */
export const MAX_BODY_BYTES = 32_000;

const tooLarge = () => Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, { status: 413 });

/** Stateless Streamable HTTP endpoint: no sessions, no stored state, no long-lived streams. */
export function mcpEndpoint(source: () => AgentSource): (req: Request) => Promise<Response> {
  const handler = createMcpHandler((server) => registerTools(server, source), {
    serverInfo: MCP_INFO,
    instructions: MCP_INSTRUCTIONS,
    maxSubscriptions: 0,
    telemetry: false,
  });
  return async (req) => {
    if (req.method !== "POST") return handler(req);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return tooLarge();
    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_BODY_BYTES) return tooLarge();
    return handler(new Request(req.url, { method: "POST", headers: req.headers, body, signal: req.signal }));
  };
}
