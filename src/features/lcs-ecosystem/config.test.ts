import { afterEach, describe, expect, it, vi } from "vitest";

const loggerError = vi.fn();

vi.mock("@/shared/lib/logger", () => ({
  logger: { error: loggerError, warn: vi.fn() },
}));

describe("segreti Leonessa distinti", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    loggerError.mockClear();
  });

  it("rifiuta inbound/outbound se coincidono con Lega o lcs-pass, senza loggare il valore", async () => {
    vi.stubEnv("LCS_LEAGUE_INBOUND_HMAC_SECRET", "shared-secret-lega-32bytes!!!!");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", "shared-secret-pass-32bytes!!!!");
    vi.stubEnv("LCS_LEONESSA_INBOUND_HMAC_SECRET", "shared-secret-lega-32bytes!!!!");
    vi.stubEnv("LCS_LEONESSA_OUTBOUND_HMAC_SECRET", "shared-secret-pass-32bytes!!!!");
    vi.stubEnv("LCS_LEONESSA_BASE_URL", "https://leonessa.example");
    const { lcsLeonessaInboundSecrets, lcsLeonessaOutboundHmacSecret, lcsLeonessaOutboundConfigured } =
      await import("./config");
    expect(lcsLeonessaInboundSecrets()).toEqual([]);
    expect(lcsLeonessaOutboundHmacSecret()).toBe("");
    expect(lcsLeonessaOutboundConfigured()).toBe(false);
    expect(loggerError).toHaveBeenCalled();
    const serialized = JSON.stringify(loggerError.mock.calls);
    expect(serialized).not.toContain("shared-secret");
  });

  it("accetta segreti distinti", async () => {
    vi.stubEnv("LCS_LEAGUE_INBOUND_HMAC_SECRET", "lega-in-secret-32bytes-unique!!");
    vi.stubEnv("LCS_PASS_HMAC_SECRET", "pass-out-secret-32bytes-unique!");
    vi.stubEnv("LCS_LEAGUE_OTP_PEPPER", "lega-otp-pepper-32bytes-unique!!");
    vi.stubEnv("LCS_LEONESSA_INBOUND_HMAC_SECRET", "leonessa-in-secret-32bytes-ok!");
    vi.stubEnv("LCS_LEONESSA_OUTBOUND_HMAC_SECRET", "leonessa-out-secret-32bytes-ok");
    vi.stubEnv("LCS_LEONESSA_OTP_PEPPER", "leonessa-otp-pepper-32bytes-ok!");
    vi.stubEnv("LCS_LEONESSA_BASE_URL", "https://leonessa.example");
    const { lcsLeonessaInboundSecrets, lcsLeonessaOutboundConfigured, lcsLeonessaOtpPepper } =
      await import("./config");
    expect(lcsLeonessaInboundSecrets()).toEqual(["leonessa-in-secret-32bytes-ok!"]);
    expect(lcsLeonessaOutboundConfigured()).toBe(true);
    expect(lcsLeonessaOtpPepper()).toBe("leonessa-otp-pepper-32bytes-ok!");
  });

  it("rifiuta OTP pepper se coincide con pepper Lega o HMAC, senza loggare il valore", async () => {
    vi.stubEnv("LCS_LEAGUE_OTP_PEPPER", "shared-otp-pepper-32bytes-unique!");
    vi.stubEnv("LCS_LEONESSA_OTP_PEPPER", "shared-otp-pepper-32bytes-unique!");
    const { lcsLeonessaOtpPepper } = await import("./config");
    expect(lcsLeonessaOtpPepper()).toBe("");
    expect(loggerError).toHaveBeenCalled();
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain("shared-otp-pepper");

    loggerError.mockClear();
    vi.stubEnv("LCS_LEAGUE_OTP_PEPPER", "lega-otp-pepper-distinct-32bytes!");
    vi.stubEnv("LCS_LEAGUE_INBOUND_HMAC_SECRET", "shared-hmac-secret-32bytes!!!!");
    vi.stubEnv("LCS_LEONESSA_OTP_PEPPER", "shared-hmac-secret-32bytes!!!!");
    expect(lcsLeonessaOtpPepper()).toBe("");
    expect(loggerError).toHaveBeenCalled();
    expect(JSON.stringify(loggerError.mock.calls)).not.toContain("shared-hmac-secret");
  });
});
