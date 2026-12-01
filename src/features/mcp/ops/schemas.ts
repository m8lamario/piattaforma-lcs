import { z } from "zod";
import { AI_REVIEW_TEXT_MAX } from "@/features/mcp/ops/confirm";
import { AI_EMAIL_TEMPLATE_IDS } from "@/features/mcp/ops/email";
import { INCOMPLETE_PLAYER_TYPES } from "@/features/mcp/ops/schools";
import { PAYMENT_SHEET_METHODS, PAYMENT_SHEET_STATUSES } from "@/features/mcp/ops/payments";
import { OPS_LIST_MAX_LIMIT } from "@/features/mcp/ops/cursor";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const listSchoolsSchema = z.object({
  edizione: z.string().min(1).max(64).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(OPS_LIST_MAX_LIMIT).optional(),
});

export const getSchoolStatusSchema = z.object({
  school_id: z.string().min(1).max(64),
  edizione: z.string().min(1).max(64).optional(),
});

export const listIncompletePlayersSchema = z.object({
  school_id: z.string().min(1).max(64).optional(),
  tipo_mancanza: z.enum(INCOMPLETE_PLAYER_TYPES).optional(),
  days: z.number().int().min(1).max(365).optional(),
  edizione: z.string().min(1).max(64).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(OPS_LIST_MAX_LIMIT).optional(),
});

export const registrationStatsSchema = z.object({
  edizione: z.string().min(1).max(64).optional(),
});

export const listPaymentsSchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  updated_since: z.string().min(1).max(40).optional(),
  school_id: z.string().min(1).max(64).optional(),
  stato: z.enum(PAYMENT_SHEET_STATUSES).optional(),
  metodo: z.enum(PAYMENT_SHEET_METHODS).optional(),
  ruolo: z.enum(["Giocatore", "Staff tecnico"]).optional(),
  edizione: z.string().min(1).max(64).optional(),
  cursor: z.string().min(1).max(200).optional(),
  limit: z.number().int().min(1).max(OPS_LIST_MAX_LIMIT).optional(),
});

export const getPaymentSchema = z.object({
  payment_id: z.string().min(1).max(120),
});

export const paymentsSummarySchema = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  edizione: z.string().min(1).max(64).optional(),
});

export const prepareEmailSchema = z.object({
  destinatari: z.object({
    tipo: z.enum(["player", "school_referent", "segment", "all_players"]),
    ids: z.array(z.string().min(1).max(64)).max(2000).optional(),
    filtro: z
      .object({
        school_id: z.string().min(1).max(64).optional(),
        tipo_mancanza: z.enum(INCOMPLETE_PLAYER_TYPES).optional(),
        days: z.number().int().min(1).max(365).optional(),
        edizione: z.string().min(1).max(64).optional(),
      })
      .optional(),
  }),
  template_id: z.enum(AI_EMAIL_TEMPLATE_IDS).optional(),
  oggetto: z.string().min(1).max(180).optional(),
  corpo: z.string().min(1).max(4000).optional(),
  variabili: z.record(z.string(), z.string()).optional(),
  test_recipient_player_id: z.string().min(1).max(64).optional(),
});

export const findPlayerSchema = z.object({
  query: z.string().min(1).max(80),
});

export const sendEmailSchema = z.object({
  draft_id: z.string().min(1).max(64),
  confirmation_code: z.string().min(6).max(12),
});

export const draftIdSchema = z.object({
  draft_id: z.string().min(1).max(64),
});

export const proposePlayerFixSchema = z.object({
  player_id: z.string().min(1).max(64),
  fields: z.record(z.string(), z.unknown()),
  motivo: z.string().min(1).max(AI_REVIEW_TEXT_MAX),
});

export const applyPlayerFixSchema = z.object({
  proposal_id: z.string().min(1).max(64),
  confirmation_code: z.string().min(6).max(12),
});

export const proposalIdSchema = z.object({
  proposal_id: z.string().min(1).max(64),
});

export const emptyOpsSchema = z.object({});

export const prepareSchoolMergeSchema = z.object({
  source_school_id: z.string().min(1).max(64),
  target_school_id: z.string().min(1).max(64),
  edizione: z.string().min(1).max(64).optional(),
});

export const executeSchoolMergeSchema = z.object({
  merge_id: z.string().min(1).max(64),
  confirmation_code: z.string().min(6).max(12),
});

export const addSchoolReferentSchema = z.object({
  school_id: z.string().min(1).max(64),
  email: z.string().min(3).max(180),
  edizione: z.string().min(1).max(64).optional(),
});

export const executeAddSchoolReferentSchema = z.object({
  draft_id: z.string().min(1).max(64),
  confirmation_code: z.string().min(6).max(12),
});
