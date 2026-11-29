import { describe, expect, it } from "vitest";
import { escapeHtml } from "@/features/emails/domain/html";
import { AI_EMAIL_MAX_RECIPIENTS } from "./confirm";
import {
  assembleAiEmail,
  defaultEmailBody,
  escapedPlaceholderValues,
  finalizeEmailRecipients,
  isPlatformEmailUser,
  substituteAiEmailPlaceholders,
} from "./email";

describe("destinatari email MCP", () => {
  it("esclude chi non ha un account in piattaforma", () => {
    expect(isPlatformEmailUser({ lifecycleStatus: "ACTIVE", email: "anna@example.test" })).toBe(true);
    expect(isPlatformEmailUser({ lifecycleStatus: "ACTIVE", email: null })).toBe(false);
    expect(isPlatformEmailUser({ lifecycleStatus: "DISABLED", email: "anna@example.test" })).toBe(false);
    expect(isPlatformEmailUser(null)).toBe(false);
  });

  it("deduplica e rispetta il tetto di 2000", () => {
    expect(finalizeEmailRecipients([])).toEqual({ ok: false, reason: "no_recipients" });
    expect(
      finalizeEmailRecipients([
        { userId: "u1" },
        { userId: "u1" },
        { userId: "u2" },
      ]),
    ).toEqual({ ok: true, recipients: [{ userId: "u1" }, { userId: "u2" }] });
    expect(AI_EMAIL_MAX_RECIPIENTS).toBe(2000);
    const allowed = Array.from({ length: 250 }, (_, index) => ({ userId: `u${index}` }));
    expect(finalizeEmailRecipients(allowed).ok).toBe(true);
    const tooMany = Array.from({ length: AI_EMAIL_MAX_RECIPIENTS + 1 }, (_, index) => ({ userId: `u${index}` }));
    expect(finalizeEmailRecipients(tooMany)).toEqual({ ok: false, reason: "too_many" });
  });
});

describe("segnaposto email MCP", () => {
  it("sostituisce {{nome}} {nome} e toglie lo spazio prima della punteggiatura se manca il valore", () => {
    expect(
      substituteAiEmailPlaceholders("Ciao {{nome}} {{cognome}}, scuola {{scuola}}.", {
        nome: "Anna",
        cognome: "Rossi",
        scuola: "Liceo Test",
      }),
    ).toBe("Ciao Anna Rossi, scuola Liceo Test.");
    expect(substituteAiEmailPlaceholders("Ciao {nome},", { nome: "Anna" })).toBe("Ciao Anna,");
    expect(substituteAiEmailPlaceholders("Ciao {{nome}},", {})).toBe("Ciao,");
    expect(substituteAiEmailPlaceholders("Link {{link_area}}", { link_area: "https://hub.test/area/consensi" })).toBe(
      "Link https://hub.test/area/consensi",
    );
  });

  it("escapa i valori in HTML", () => {
    expect(escapedPlaceholderValues({ nome: `<img src=x>` }).nome).toBe(escapeHtml(`<img src=x>`));
    const assembled = assembleAiEmail({
      templateId: "comunicazione_generale",
      oggetto: "Avviso",
      corpo: "Ciao {{nome}}",
      recipient: { firstName: `<script>alert(1)</script>`, lastName: "Rossi", schoolName: "Liceo" },
    });
    expect(assembled.html).toContain("&lt;script&gt;");
    expect(assembled.html).not.toContain("<script>alert(1)</script>");
  });

  it("se c’è corpo sostituisce il testo del template e tiene il link all’area", () => {
    const custom = assembleAiEmail({
      templateId: "certificato_mancante",
      corpo: "Solo questo per {{nome}}.",
      recipient: { firstName: "Anna", lastName: "Rossi", schoolName: "Liceo Test" },
    });
    expect(custom.text).toContain("Solo questo per Anna.");
    expect(custom.text).not.toMatch(/manca ancora il certificato/i);
    expect(custom.text).toContain("/area");
    expect(custom.html).not.toMatch(/manca ancora il certificato/i);
  });

  it("usa il default aggiornato di liberatorie_aggiornate e il link /area/consensi", () => {
    expect(defaultEmailBody("liberatorie_aggiornate")).toContain("liberatorie della Lega Calcio Studenti");
    const message = assembleAiEmail({
      templateId: "liberatorie_aggiornate",
      recipient: { firstName: "Anna", lastName: "Rossi", schoolName: "Liceo Test" },
    });
    expect(message.text).toContain("Ciao Anna, ti informiamo che le liberatorie della Lega Calcio Studenti");
    expect(message.text).toContain("/area/consensi");
    expect(message.html).toContain("/area/consensi");
    expect(message.html).toContain("Apri i consensi");
  });
});
