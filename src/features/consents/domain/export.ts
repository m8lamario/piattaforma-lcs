import {
  boxesFor,
  isBoxActive,
  type ChoiceSnapshot,
  type ConsentActorKind,
  type ConsentBoxCode,
  type PublicationFlags,
} from "./boxes";
import type { MajorityConsentState } from "./majority";

const GUARDIAN_HISTORY_CODES = new Set([
  "G1",
  "G2",
  "G3",
  "G4",
  "G5",
  "G6",
  "G7",
  "G8",
  "G9",
  "G10",
  "G11",
  "G12",
  "G13",
  "G14",
  "C1",
]);

export type ConsentExportPayload = {
  generatedAt: string;
  player: { firstName: string; lastName: string; email: string };
  registration: { id: string; teamName: string; editionName: string; competitionName: string };
  documents: Array<{ slug: string; versionId: string; accepted: boolean; isCurrent: boolean }>;
  boxes: Array<{
    code: string;
    accepted: boolean;
    value?: string | null;
    createdAt: number;
    active: boolean;
  }>;
  publication: PublicationFlags;
  marketingOptIn: boolean;
  majorityReview: {
    state: MajorityConsentState;
    pending: boolean;
  };
  guardianHistory: Array<{
    code: string;
    accepted: boolean;
    value?: string | null;
    createdAt: number;
    actorKind?: ConsentActorKind;
  }>;
  adultChoices: Array<{
    code: string;
    accepted: boolean;
    active: boolean;
    createdAt: number;
  }>;
};

function reviewLabel(state: MajorityConsentState) {
  if (state === "majority_review_pending") return "in attesa";
  if (state === "majority_review_complete") return "completata";
  return "non applicabile";
}

export function buildConsentExport(input: {
  player: ConsentExportPayload["player"];
  registration: ConsentExportPayload["registration"];
  documents: ConsentExportPayload["documents"];
  isMinor: boolean;
  needsAgreement: boolean;
  partnersPublished: boolean;
  map: Map<string, ChoiceSnapshot>;
  publication: PublicationFlags;
  marketingOptIn: boolean;
  majorityState?: MajorityConsentState;
  history?: ChoiceSnapshot[];
}): ConsentExportPayload {
  const majorityState = input.majorityState ?? (input.isMinor ? "minor" : "adult_enrolled");
  const pendingReview = majorityState === "majority_review_pending";
  const boxes = boxesFor({ isMinor: input.isMinor, partnersPublished: input.partnersPublished }).map((box) => {
    const latest = input.map.get(box.code);
    return {
      code: box.code,
      accepted: latest?.accepted ?? false,
      value: latest?.value ?? null,
      createdAt: latest?.createdAt ?? 0,
      active: isBoxActive(box.code as ConsentBoxCode, {
        isMinor: input.isMinor,
        needsAgreement: input.needsAgreement,
        map: input.map,
        marketingOptIn: input.marketingOptIn,
        pendingReview,
      }),
    };
  });
  const history = input.history ?? [...input.map.values()];
  const guardianHistory = history
    .filter((row) => GUARDIAN_HISTORY_CODES.has(row.code))
    .map((row) => ({
      code: row.code,
      accepted: row.accepted,
      value: row.value ?? null,
      createdAt: row.createdAt,
      actorKind: row.actorKind,
    }));
  const adultChoices = boxes
    .filter((row) => row.code === "T1" || row.code.startsWith("M"))
    .map((row) => ({
      code: row.code,
      accepted: row.accepted,
      active: row.active,
      createdAt: row.createdAt,
    }));
  return {
    generatedAt: new Date().toISOString(),
    player: input.player,
    registration: input.registration,
    documents: input.documents,
    boxes,
    publication: input.publication,
    marketingOptIn: input.marketingOptIn,
    majorityReview: {
      state: majorityState,
      pending: pendingReview,
    },
    guardianHistory,
    adultChoices,
  };
}

export function consentExportText(payload: ConsentExportPayload) {
  const lines = [
    `Esportazione consensi ${payload.generatedAt}`,
    `${payload.player.firstName} ${payload.player.lastName} <${payload.player.email}>`,
    `${payload.registration.competitionName} · ${payload.registration.editionName} · ${payload.registration.teamName}`,
    "",
    "Documenti",
    ...payload.documents.map(
      (row) => `- ${row.slug} ${row.versionId} ${row.accepted ? "accettato" : "rifiutato"} ${row.isCurrent ? "corrente" : "non corrente"}`,
    ),
    "",
    "Storico genitore (G*)",
    ...(payload.guardianHistory.length > 0
      ? payload.guardianHistory.map(
          (row) =>
            `- ${row.code}: ${row.accepted ? "spuntata" : "non spuntata"}${row.value ? ` (${row.value})` : ""}`,
        )
      : ["- nessuna"]),
    "",
    "Scelte attuali (M*)",
    ...payload.adultChoices.map(
      (row) =>
        `- ${row.code}: ${row.accepted ? "spuntata" : "non spuntata"} · ${row.active ? "attiva" : "non attiva"}`,
    ),
    "",
    `Revisione 18 anni: ${reviewLabel(payload.majorityReview.state)}`,
    "",
    "Caselle",
    ...payload.boxes.map(
      (row) =>
        `- ${row.code}: ${row.accepted ? "spuntata" : "non spuntata"} · ${row.active ? "attiva" : "non attiva"}${row.value ? ` (${row.value})` : ""}`,
    ),
    "",
    `Pubblicabile: ${payload.publication.status}`,
    `Marketing confermato: ${payload.marketingOptIn ? "sì" : "no"}`,
  ];
  return lines.join("\n");
}
