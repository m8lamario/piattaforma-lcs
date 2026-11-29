import Link from "next/link";
import { adminHubStats } from "@/features/admin/data/catalog";
import { AdminFrame } from "@/features/admin/ui/AdminFrame";
import { authorize } from "@/shared/authz/authorize";
import { requireStaffOrReviewer } from "@/shared/authz/requireStaff";
import { PageHeader } from "@/shared/ui/PageHeader";
import { it } from "@/shared/i18n/it";
import styles from "@/features/admin/ui/admin.module.css";

const HUB_SECTIONS = [
  { href: "/admin/documenti", titleKey: "navAdminDocuments", descKey: "adminDocumentsHelp" },
  { href: "/admin/registrazioni", titleKey: "navAdminRegistrations", descKey: "adminRegistrationsHelp" },
  { href: "/admin/edizioni", titleKey: "navAdminEditions", descKey: "adminEditionsHelp" },
  { href: "/admin/squadre", titleKey: "navAdminTeams", descKey: "adminTeamsHelp" },
  { href: "/admin/richieste", titleKey: "navAdminSchoolRequests", descKey: "adminSchoolRequestsHelp" },
  { href: "/admin/pagamenti", titleKey: "navAdminPayments", descKey: "adminPaymentsHelp" },
  { href: "/admin/comunicazioni", titleKey: "navAdminEmails", descKey: "adminEmailsHelp" },
  { href: "/admin/audit", titleKey: "navAdminAudit", descKey: "adminAuditHelp" },
  { href: "/admin/informative", titleKey: "navAdminLegal", descKey: "adminLegalHelp" },
] as const;

const LEAGUE_SECTIONS = [
  { href: "/admin/supervisori", titleKey: "navAdminSupervisors", descKey: "adminSupervisorsHelp" },
] as const;

const AI_SECTIONS = [{ href: "/admin/assistente", titleKey: "navAdminAi", descKey: "adminAiHelp" }] as const;

const SUPER_SECTIONS = [
  { href: "/media", titleKey: "navMedia", descKey: "mediaDashboardLead" },
  { href: "/admin/media-partner", titleKey: "navAdminMediaPartners", descKey: "adminMediaPartnersHelp" },
] as const;

export default async function AdminHubPage() {
  const [{ actor }, stats] = await Promise.all([requireStaffOrReviewer("/admin"), adminHubStats()]);
  return (
    <AdminFrame path="/admin" allowReviewer actor={actor}>
      <PageHeader kicker={it.navAdmin} title={it.adminHubTitle} description={it.adminHubHelp} />
      <div className={styles.stats}>
        <p className={styles.stat}>
          <strong>{stats.pendingDocuments}</strong>
          <span>{it.adminStatPendingDocs}</span>
        </p>
        <p className={styles.stat}>
          <strong>{stats.registrations}</strong>
          <span>{it.adminStatRegistrations}</span>
        </p>
        <p className={styles.stat}>
          <strong>{stats.pendingSchoolRequests}</strong>
          <span>{it.adminStatPendingSchoolRequests}</span>
        </p>
        <p className={styles.stat}>
          <strong>{stats.byStatus.APPROVED ?? 0}</strong>
          <span>{it.statusAPPROVED}</span>
        </p>
        <p className={styles.stat}>
          <strong>{stats.byStatus.IN_PROGRESS ?? 0}</strong>
          <span>{it.statusIN_PROGRESS}</span>
        </p>
      </div>

      <nav className={styles.hubNavGrid} aria-label={it.adminHubTitle}>
        {[
          ...HUB_SECTIONS,
          ...(authorize(actor, "league:manage").allow ? LEAGUE_SECTIONS : []),
          ...(authorize(actor, "platform:admin").allow ? AI_SECTIONS : []),
          ...(authorize(actor, "media:manage").allow ? SUPER_SECTIONS : []),
        ].map((sec) => (
          <Link key={sec.href} href={sec.href} className={styles.hubTile}>
            <strong>{it[sec.titleKey]}</strong>
            <span>{it[sec.descKey]}</span>
          </Link>
        ))}
      </nav>
    </AdminFrame>
  );
}
