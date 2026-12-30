import { appOrigin } from "@/shared/config/app";
import { it } from "@/shared/i18n/it";
import { EMAIL_TEMPLATE_KEYS, isEmailTemplateKey, type EmailTemplateKey } from "./catalog";
import { buildEmailHtml } from "./content";
import { interpolateTemplate, pickEmailVariables } from "./variables";

export type EmailTemplateSource = {
  key: string;
  subject: string;
  textBody: string;
};

function collapse(text: string) {
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function defaultEmailTemplates(): Record<EmailTemplateKey, EmailTemplateSource> {
  return {
    "player-invite": { key: "player-invite", subject: it.emailPlayerInviteSubject, textBody: it.emailPlayerInviteText },
    "staff-invite": { key: "staff-invite", subject: it.emailStaffInviteSubject, textBody: it.emailStaffInviteText },
    "password-reset": {
      key: "password-reset",
      subject: it.emailPasswordResetSubject,
      textBody: it.emailPasswordResetText,
    },
    EMAIL_VERIFY: {
      key: "EMAIL_VERIFY",
      subject: it.emailVerifySubject,
      textBody: it.emailVerifyText,
    },
    GUARDIAN_AUTHORIZE: {
      key: "GUARDIAN_AUTHORIZE",
      subject: it.emailGuardianAuthorizeSubject,
      textBody: it.emailGuardianAuthorizeText,
    },
    GUARDIAN_AUTHORIZED: {
      key: "GUARDIAN_AUTHORIZED",
      subject: it.emailGuardianAuthorizedSubject,
      textBody: it.emailGuardianAuthorizedText,
    },
    GUARDIAN_REFUSED: {
      key: "GUARDIAN_REFUSED",
      subject: it.emailGuardianRefusedSubject,
      textBody: it.emailGuardianRefusedText,
    },
    MEDIA_REVOKE_INTERNAL: {
      key: "MEDIA_REVOKE_INTERNAL",
      subject: it.emailMediaRevokeSubject,
      textBody: it.emailMediaRevokeText,
    },
    REGISTRATION_RECEIVED: {
      key: "REGISTRATION_RECEIVED",
      subject: it.emailRegistrationReceivedSubject,
      textBody: `${it.emailRegistrationReceivedIntro}\n\n{{documents}}\n\n${it.emailRegistrationReceivedOutro}\n\n{{link}}`,
    },
    REGISTRATION_APPROVED: {
      key: "REGISTRATION_APPROVED",
      subject: it.emailRegistrationApprovedSubject,
      textBody: `${it.emailRegistrationApprovedText}\n\n{{link}}`,
    },
    DOCUMENT_APPROVED: {
      key: "DOCUMENT_APPROVED",
      subject: it.emailDocumentApprovedSubject,
      textBody: `${it.emailDocumentApprovedText}\n\n{{link}}`,
    },
    DOCUMENT_REJECTED: {
      key: "DOCUMENT_REJECTED",
      subject: it.emailDocumentRejectedSubject,
      textBody: `${it.emailDocumentRejectedText}\n\n{{link}}`,
    },
    CONSENT_C1: {
      key: "CONSENT_C1",
      subject: it.emailC1Subject,
      textBody: `${it.confirmC1Help}\n\n{{playerName}}\n\n{{summary}}\n\n{{link}}`,
    },
    CONSENT_MARKETING_OPTIN: {
      key: "CONSENT_MARKETING_OPTIN",
      subject: it.emailMarketingOptInSubject,
      textBody: `${it.confirmMarketingHelp}\n\n{{link}}`,
    },
    REGISTRATION_REMINDER: {
      key: "REGISTRATION_REMINDER",
      subject: it.emailReminderSubject,
      textBody: it.emailReminderText,
    },
    MEDICAL_DEADLINE: {
      key: "MEDICAL_DEADLINE",
      subject: it.emailMedicalDeadlineSubject,
      textBody: it.emailMedicalDeadlineText,
    },
    MAJORITY_NOTICE: {
      key: "MAJORITY_NOTICE",
      subject: it.emailMajorityNoticeSubject,
      textBody: it.emailMajorityNoticeText,
    },
    PAYMENT_SUCCEEDED: {
      key: "PAYMENT_SUCCEEDED",
      subject: it.emailPaymentSucceededSubject,
      textBody: it.emailPaymentSucceededText,
    },
    TEAM_PAYMENT_BATCH_SUCCEEDED: {
      key: "TEAM_PAYMENT_BATCH_SUCCEEDED",
      subject: it.emailTeamBatchSucceededSubject,
      textBody: it.emailTeamBatchSucceededText,
    },
    REGISTRATION_WITHDRAWN: {
      key: "REGISTRATION_WITHDRAWN",
      subject: it.emailWithdrawnSubject,
      textBody: it.emailWithdrawnText,
    },
    LEGAL_VERSION_NOTICE: {
      key: "LEGAL_VERSION_NOTICE",
      subject: it.emailLegalVersionSubject,
      textBody: it.emailLegalVersionText,
    },
    SCHOOL_ACCESS_APPROVED: {
      key: "SCHOOL_ACCESS_APPROVED",
      subject: it.emailSchoolAccessApprovedSubject,
      textBody: it.emailSchoolAccessApprovedText,
    },
    SCHOOL_ACCESS_REJECTED: {
      key: "SCHOOL_ACCESS_REJECTED",
      subject: it.emailSchoolAccessRejectedSubject,
      textBody: it.emailSchoolAccessRejectedText,
    },
    SCHOOL_ACCESS_INTERNAL: {
      key: "SCHOOL_ACCESS_INTERNAL",
      subject: it.emailSchoolAccessInternalSubject,
      textBody: it.emailSchoolAccessInternalText,
    },
    MEDIA_PARTNER_ACTIVATE: {
      key: "MEDIA_PARTNER_ACTIVATE",
      subject: it.emailMediaPartnerActivateSubject,
      textBody: it.emailMediaPartnerActivateText,
    },
    LEAGUE_SUPERVISOR_ACTIVATE: {
      key: "LEAGUE_SUPERVISOR_ACTIVATE",
      subject: it.emailLeagueActivateSubject,
      textBody: it.emailLeagueActivateText,
    },
    CERTIFICATO_SEGNALATO: {
      key: "CERTIFICATO_SEGNALATO",
      subject: it.emailCertificatoSegnalatoSubject,
      textBody: it.emailCertificatoSegnalatoText,
    },
    CERTIFICATO_MANCANTE: {
      key: "CERTIFICATO_MANCANTE",
      subject: it.emailCertificatoMancanteSubject,
      textBody: it.emailCertificatoMancanteText,
    },
    CERTIFICATO_IN_SCADENZA: {
      key: "CERTIFICATO_IN_SCADENZA",
      subject: it.emailCertificatoInScadenzaSubject,
      textBody: it.emailCertificatoInScadenzaText,
    },
    LIBERATORIA_MANCANTE: {
      key: "LIBERATORIA_MANCANTE",
      subject: it.emailLiberatoriaMancanteSubject,
      textBody: it.emailLiberatoriaMancanteText,
    },
    LIBERATORIE_AGGIORNATE: {
      key: "LIBERATORIE_AGGIORNATE",
      subject: it.emailLiberatorieAggiornateSubject,
      textBody: it.emailLiberatorieAggiornateText,
    },
    COMUNICAZIONE_GENERALE: {
      key: "COMUNICAZIONE_GENERALE",
      subject: it.emailComunicazioneGeneraleSubject,
      textBody: it.emailComunicazioneGeneraleText,
    },
    MANUAL: {
      key: "MANUAL",
      subject: it.emailManualSubject,
      textBody: it.emailManualText,
    },
    LEAGUE_LINK_OTP: {
      key: "LEAGUE_LINK_OTP",
      subject: it.emailLeagueLinkOtpSubject,
      textBody: it.emailLeagueLinkOtpText,
    },
    LEONESSA_LINK_OTP: {
      key: "LEONESSA_LINK_OTP",
      subject: it.emailLeonessaLinkOtpSubject,
      textBody: it.emailLeonessaLinkOtpText,
    },
  };
}

export function templateSource(key: string): EmailTemplateSource {
  const defaults = defaultEmailTemplates();
  if (isEmailTemplateKey(key)) return defaults[key];
  return defaults.MANUAL;
}

export function renderEmailContent(input: {
  template: EmailTemplateSource;
  variables: Record<string, string>;
  customSubject?: string;
  customText?: string;
  origin?: string;
}) {
  const subjectSource = input.customSubject?.trim() || input.template.subject;
  const bodySource = input.customText?.trim() || input.template.textBody;
  const variables = pickEmailVariables(input.variables);
  const subject = collapse(interpolateTemplate(subjectSource, variables));
  const text = collapse(interpolateTemplate(bodySource, variables));
  const origin = (input.origin ?? appOrigin()).replace(/\/$/, "");
  const html = buildEmailHtml({
    key: input.template.key,
    subject,
    text,
    variables,
    origin,
    customized: Boolean(input.customText?.trim()),
  });
  return {
    subject,
    text,
    html,
    variables,
  };
}

export { EMAIL_TEMPLATE_KEYS, isEmailTemplateKey };
export type { EmailTemplateKey };
