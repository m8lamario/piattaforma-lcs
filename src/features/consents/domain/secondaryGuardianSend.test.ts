import { describe, expect, it } from "vitest";
import { decideSecondaryGuardianSend } from "./secondaryGuardianSend";

describe("decideSecondaryGuardianSend", () => {
  it("aspetta se il primo genitore non ha ancora confermato", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: false,
        fieldEmail: "papa@test.it",
        lastSentEmail: null,
        lastDeliveryState: null,
        intent: "send_secondary",
      }),
    ).toBe("waiting");
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: false,
        fieldEmail: "papa@test.it",
        intent: "continue",
      }),
    ).toBe("waiting");
  });

  it("non invia se manca l’email", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "  ",
        intent: "send_secondary",
      }),
    ).toBe("save_only");
  });

  it("riemette il link se l’indirizzo è nuovo", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "nuovo@test.it",
        lastSentEmail: "vecchio@test.it",
        lastDeliveryState: "accepted",
        intent: "continue",
      }),
    ).toBe("reissue");
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "nuovo@test.it",
        lastSentEmail: "vecchio@test.it",
        lastDeliveryState: "undeliverable",
        intent: "send_secondary",
      }),
    ).toBe("reissue");
  });

  it("riemette il link al primo invio esplicito, anche se l’indirizzo è già salvato", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "papa@test.it",
        lastSentEmail: "papa@test.it",
        lastDeliveryState: "not_sent",
        intent: "send_secondary",
      }),
    ).toBe("reissue");
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "papa@test.it",
        lastSentEmail: null,
        lastDeliveryState: null,
        intent: "send_secondary",
      }),
    ).toBe("reissue");
  });

  it("salva senza un secondo messaggio se l’indirizzo non è cambiato", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "papa@test.it",
        lastSentEmail: "papa@test.it",
        lastDeliveryState: "accepted",
        intent: "continue",
      }),
    ).toBe("save_only");
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "papa@test.it",
        lastSentEmail: "papa@test.it",
        lastDeliveryState: "not_sent",
        intent: "exit",
      }),
    ).toBe("save_only");
  });

  it("reinvia lo stesso indirizzo solo con l’azione esplicita", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "papa@test.it",
        lastSentEmail: "papa@test.it",
        lastDeliveryState: "delivered",
        intent: "send_secondary",
      }),
    ).toBe("resend");
  });

  it("non reinvia allo stesso indirizzo se è irraggiungibile", () => {
    expect(
      decideSecondaryGuardianSend({
        publicationOpen: true,
        fieldEmail: "papa@test.it",
        lastSentEmail: "papa@test.it",
        lastDeliveryState: "undeliverable",
        intent: "send_secondary",
      }),
    ).toBe("save_only");
  });
});
