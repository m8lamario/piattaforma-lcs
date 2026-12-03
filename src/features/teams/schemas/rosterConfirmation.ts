import { z } from "zod";

export const confirmRosterSchema = z.object({
  teamId: z.string().min(1, "Squadra mancante."),
  fingerprint: z.string().min(1, "Controllo non valido."),
  reviewedIds: z.array(z.string().min(1)).min(1, "Conferma i dati di ogni giocatore."),
  lockConfirm: z.literal("on"),
});

export const revokeRosterConfirmationSchema = z.object({
  teamId: z.string().min(1, "Squadra mancante."),
  reason: z.string().trim().min(8, "Indica il motivo della riapertura, almeno otto caratteri.").max(500),
});
