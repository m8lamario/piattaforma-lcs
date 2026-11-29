import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { isMcpOpsEnabled } from "./auth";
import { registerOpsTools } from "./ops/tools";
import { registerCertificateReviewTools } from "./tools";

function requestTrace(request?: Request) {
  const forwarded = request?.headers.get("x-forwarded-for");
  return {
    ipAddress: forwarded?.split(",")[0]?.trim() ?? null,
    userAgent: request?.headers.get("user-agent") ?? null,
  };
}

export const mcpHandler = createMcpHandler(
  ({ requestInfo }) => {
    const server = new McpServer({
      name: "esl-certificate-review",
      version: "1.1.0",
    });
    const trace = requestTrace(requestInfo);
    registerCertificateReviewTools(server, trace);
    if (isMcpOpsEnabled()) registerOpsTools(server, trace);
    return server;
  },
  { responseMode: "json" },
);
