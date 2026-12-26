import { describe, expect, it } from "vitest";
import { passBlockedReasonLabel, passCategoryLabel, passDesiredStatusLabel, passErrorCodeLabel } from "./statusCopy";

describe("etichette admin LCS Pass", () => {
  it("traduce stati, blocchi, errori e categoria", () => {
    expect(passDesiredStatusLabel("ACTIVE")).toBe("Attivo");
    expect(passDesiredStatusLabel("REVOKED")).toBe("Revocato");
    expect(passBlockedReasonLabel("AUTH")).toBe("Autenticazione");
    expect(passBlockedReasonLabel("PASS_TOMBSTONED")).toBe("Pass non più utilizzabile");
    expect(passErrorCodeLabel("UNAUTHENTICATED")).toBe("Non autenticato");
    expect(passErrorCodeLabel("PRIVACY")).toBe("Privacy");
    expect(passCategoryLabel("STAFF")).toBe("Staff tecnico");
    expect(passCategoryLabel("PLAYER")).toBe("Giocatore");
  });
});
