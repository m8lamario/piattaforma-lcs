import { cache } from "react";
import { authorize } from "@/shared/authz/authorize";
import {
  loadUserAccess,
  isStaff,
  isMedicalReviewer,
  isSuperAdmin,
  isLeagueSupervisorRole,
  representativeTeamIds,
} from "@/shared/authz/getActor";
import { countPendingSchoolAccessRequestsForEdition } from "@/features/school-access/data/requests";
import { countUnreadNotifications } from "@/features/notifications/data/notifications";
import { shellNavFlags } from "./shellNav";

export const loadAppShell = cache(async (userId: string) => {
  const access = await loadUserAccess(userId);
  const actor = access?.actor ?? null;
  const [unreadCount, leaguePendingCount] = await Promise.all([
    countUnreadNotifications(userId),
    actor?.leagueEditionId
      ? countPendingSchoolAccessRequestsForEdition(actor.leagueEditionId)
      : Promise.resolve(0),
  ]);
  const flags = shellNavFlags({
    isRepresentative: actor ? representativeTeamIds(actor).length > 0 : false,
    isStaffOrReviewer: actor ? isStaff(actor) || isMedicalReviewer(actor) : false,
    hasMembership: Boolean(actor && actor.membershipTeamIds.length > 0),
    hasPlayerRegistration: Boolean(access?.hasPlayerRegistration),
    canVerifyMedia: actor ? authorize(actor, "media:verify").allow : false,
    isSuperAdmin: actor ? isSuperAdmin(actor) : false,
    isLeagueSupervisor: actor ? isLeagueSupervisorRole(actor) : false,
  });

  return {
    actor,
    ...flags,
    unreadCount,
    leaguePendingCount,
    emailVerified: Boolean(access?.emailVerified),
  };
});
