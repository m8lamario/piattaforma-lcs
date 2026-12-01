import type { McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/lib/prisma", () => ({
  prisma: {},
  unguardedPrisma: {},
}));
vi.mock("@/features/emails/data/dispatch", () => ({
  dispatchOutboundEmail: vi.fn(),
}));
vi.mock("@/shared/lib/audit", () => ({
  writeAuditLog: vi.fn(),
}));

import { registerCertificateReviewTools } from "@/features/mcp/tools";
import { registerOpsTools } from "./tools";

const CERTIFICATE_TOOLS = [
  "list_pending_certificates",
  "get_certificate_file",
  "approve_certificate",
  "flag_certificate",
] as const;

function collectToolNames(register: (server: McpServer) => void) {
  const names: string[] = [];
  const server = {
    registerTool: (name: string) => {
      names.push(name);
    },
  } as unknown as McpServer;
  register(server);
  return names;
}

describe("contratto tool MCP", () => {
  it("mantiene i quattro tool certificato e non registra reject o delete", () => {
    const names = collectToolNames((server) => registerCertificateReviewTools(server));
    expect(names).toEqual([...CERTIFICATE_TOOLS]);
    expect(names.some((name) => name.startsWith("reject_") || name.startsWith("delete_"))).toBe(false);
  });

  it("registra i tool ops solo se il flag è acceso", () => {
    const off = collectToolNames((server) => registerCertificateReviewTools(server));
    expect(off).toEqual([...CERTIFICATE_TOOLS]);
    expect(off).not.toContain("list_schools");
    const on = collectToolNames((server) => {
      registerCertificateReviewTools(server);
      registerOpsTools(server);
    });
    expect(on.slice(0, 4)).toEqual([...CERTIFICATE_TOOLS]);
    expect(on).toContain("list_schools");
    expect(on).toContain("get_school_status");
    expect(on).toContain("list_payments");
    expect(on).toContain("get_payments_summary");
    expect(on).toContain("prepare_email");
    expect(on).toContain("send_email");
    expect(on).toContain("find_player");
    expect(on).toContain("propose_player_fix");
    expect(on).toContain("apply_player_fix");
    expect(on).toContain("prepare_school_merge");
    expect(on).toContain("execute_school_merge");
    expect(on).toContain("add_school_referent");
    expect(on).toContain("execute_add_school_referent");
    expect(on.some((name) => name.startsWith("reject_") || name.startsWith("delete_"))).toBe(false);
  });
});
