import { describe, expect, it } from "vitest";
import { authorize } from "./authorize";
import type { Actor } from "./types";

const player: Actor = {
  userId: "player-1",
  roles: [{ role: "PLAYER" }],
  membershipTeamIds: ["team-1"],
};

const otherPlayer: Actor = {
  userId: "player-2",
  roles: [{ role: "PLAYER" }],
  membershipTeamIds: ["team-1"],
};

const rep: Actor = {
  userId: "rep-1",
  roles: [{ role: "TEAM_REPRESENTATIVE", teamId: "team-1" }],
  membershipTeamIds: ["team-1"],
};

const otherRep: Actor = {
  userId: "rep-2",
  roles: [{ role: "TEAM_REPRESENTATIVE", teamId: "team-2" }],
  membershipTeamIds: ["team-2"],
};

const orgAdmin: Actor = {
  userId: "admin-1",
  roles: [{ role: "ORGANIZATION_ADMIN" }],
  membershipTeamIds: [],
};

const superAdmin: Actor = {
  userId: "root-1",
  roles: [{ role: "SUPER_ADMIN" }],
  membershipTeamIds: [],
};

const ownDoc = { ownerUserId: "player-1", teamId: "team-1" };

describe("authorize deny-by-default", () => {
  it("nega di default un'azione admin al giocatore", () => {
    expect(authorize(player, "document:review", ownDoc).allow).toBe(false);
  });

  it("impedisce a un giocatore di leggere la registrazione di un altro", () => {
    const decision = authorize(otherPlayer, "registration:read", ownDoc);
    expect(decision.allow).toBe(false);
  });

  it("consente al giocatore di leggere il proprio file documento", () => {
    expect(authorize(player, "document:read_file", ownDoc).allow).toBe(true);
  });

  it("consente al rappresentante lo stato ma non il file medico", () => {
    expect(authorize(rep, "document:read_status", ownDoc).allow).toBe(true);
    expect(authorize(rep, "document:read_file", ownDoc).allow).toBe(false);
  });

  it("nega al rappresentante di un'altra squadra lo stato documento", () => {
    expect(authorize(otherRep, "document:read_status", ownDoc).allow).toBe(false);
  });

  it("nega al referente di un'altra squadra file medico, registrazione e rosa", () => {
    expect(authorize(otherRep, "document:read_file", ownDoc).allow).toBe(false);
    expect(authorize(otherRep, "registration:read", ownDoc).allow).toBe(false);
    expect(authorize(otherRep, "team:read", { teamId: "team-1" }).allow).toBe(false);
    expect(authorize(rep, "document:read_file", { ownerUserId: "player-2", teamId: "team-1" }).allow).toBe(false);
  });

  it("consente all'org admin la console ma non il file medico", () => {
    expect(authorize(orgAdmin, "admin:manage").allow).toBe(true);
    expect(authorize(orgAdmin, "document:review", ownDoc).allow).toBe(false);
    expect(authorize(orgAdmin, "document:read_file", ownDoc).allow).toBe(false);
    expect(authorize(orgAdmin, "document:read_status", ownDoc).allow).toBe(true);
    expect(authorize(orgAdmin, "platform:admin").allow).toBe(false);
  });

  it("consente al revisore certificati file e review, non la console", () => {
    const reviewer: Actor = {
      userId: "reviewer-1",
      roles: [{ role: "MEDICAL_REVIEWER" }],
      membershipTeamIds: [],
    };
    expect(authorize(reviewer, "document:review", ownDoc).allow).toBe(true);
    expect(authorize(reviewer, "document:read_file", ownDoc).allow).toBe(true);
    expect(authorize(reviewer, "admin:manage").allow).toBe(false);
    expect(authorize(reviewer, "school_access:review", { editionId: "edition-a" }).allow).toBe(false);
    expect(authorize(reviewer, "email:send").allow).toBe(false);
  });

  it("nega al giocatore di scrivere la registrazione di un altro", () => {
    expect(authorize(otherPlayer, "registration:write", ownDoc).allow).toBe(false);
    expect(authorize(player, "registration:write", ownDoc).allow).toBe(true);
  });

  it("nega al giocatore l'invito in squadra", () => {
    expect(authorize(player, "team:invite", { teamId: "team-1" }).allow).toBe(false);
  });

  it("nega al rappresentante di un'altra squadra l'invito", () => {
    expect(authorize(otherRep, "team:invite", { teamId: "team-1" }).allow).toBe(false);
  });

  it("nega al rappresentante l'accesso a una squadra di un'altra competition anche se indica la propria", () => {
    expect(
      authorize(rep, "team:read", { teamId: "team-2", competitionId: "competition-a" }).allow,
    ).toBe(false);
    expect(
      authorize(rep, "team:invite", { teamId: "team-2", competitionId: "competition-a" }).allow,
    ).toBe(false);
  });

  it("isola il competition organizer sulla propria coppa e non gli apre la console", () => {
    const organizerA: Actor = {
      userId: "organizer-a",
      roles: [{ role: "COMPETITION_ORGANIZER", competitionId: "competition-a" }],
      membershipTeamIds: [],
    };
    expect(
      authorize(organizerA, "team:read", { teamId: "team-a", competitionId: "competition-a" }).allow,
    ).toBe(true);
    expect(
      authorize(organizerA, "team:read", { teamId: "team-b", competitionId: "competition-b" }).allow,
    ).toBe(false);
    expect(authorize(organizerA, "team:read", { teamId: "team-a" }).allow).toBe(false);
    expect(authorize(organizerA, "team:invite", { teamId: "team-a", competitionId: "competition-a" }).allow).toBe(
      false,
    );
    expect(authorize(organizerA, "admin:manage").allow).toBe(false);
    expect(authorize(organizerA, "document:read_file", { ownerUserId: "player-1", competitionId: "competition-a" }).allow).toBe(
      false,
    );
  });

  it("consente al super admin ogni azione", () => {
    expect(authorize(superAdmin, "platform:admin").allow).toBe(true);
    expect(authorize(superAdmin, "fee:manage").allow).toBe(true);
    expect(authorize(orgAdmin, "fee:manage").allow).toBe(false);
    expect(authorize(superAdmin, "payment:record_transfer").allow).toBe(true);
    expect(authorize(orgAdmin, "payment:record_transfer").allow).toBe(false);
    expect(authorize(superAdmin, "document:read_file", ownDoc).allow).toBe(true);
  });

  it("riserva il caricamento certificato al posto del giocatore al super admin", () => {
    const reviewer: Actor = {
      userId: "reviewer-1",
      roles: [{ role: "MEDICAL_REVIEWER" }],
      membershipTeamIds: [],
    };
    expect(authorize(superAdmin, "document:upload_for_player", ownDoc).allow).toBe(true);
    expect(authorize(orgAdmin, "document:upload_for_player", ownDoc).allow).toBe(false);
    expect(authorize(reviewer, "document:upload_for_player", ownDoc).allow).toBe(false);
    expect(authorize(player, "document:upload_for_player", ownDoc).allow).toBe(false);
    expect(authorize(rep, "document:upload_for_player", ownDoc).allow).toBe(false);
  });

  it("nega al giocatore ritiro e maglia altrui, consente il proprio ritiro", () => {
    expect(authorize(player, "registration:withdraw", ownDoc).allow).toBe(true);
    expect(authorize(otherPlayer, "registration:withdraw", ownDoc).allow).toBe(false);
    expect(authorize(orgAdmin, "registration:withdraw", ownDoc).allow).toBe(true);
    expect(authorize(player, "team:update_roster", { teamId: "team-1" }).allow).toBe(false);
    expect(authorize(rep, "team:update_roster", { teamId: "team-1" }).allow).toBe(true);
    expect(authorize(player, "staff:invite", { teamId: "team-1" }).allow).toBe(false);
    expect(authorize(orgAdmin, "staff:invite", { teamId: "team-1" }).allow).toBe(true);
  });

  it("nega player e rappresentante sulla console organizzazione", () => {
    expect(authorize(player, "admin:manage").allow).toBe(false);
    expect(authorize(rep, "admin:manage").allow).toBe(false);
    expect(authorize(orgAdmin, "admin:manage").allow).toBe(true);
    expect(authorize(player, "staff:invite").allow).toBe(false);
    expect(authorize(rep, "staff:invite", { teamId: "team-1" }).allow).toBe(false);
  });

  it("consente al rappresentante di togliere un giocatore solo dalla propria squadra", () => {
    expect(authorize(rep, "team:remove_player", { teamId: "team-1" }).allow).toBe(true);
    expect(authorize(otherRep, "team:remove_player", { teamId: "team-1" }).allow).toBe(false);
    expect(authorize(player, "team:remove_player", { teamId: "team-1" }).allow).toBe(false);
    expect(authorize(orgAdmin, "team:remove_player", { teamId: "team-1" }).allow).toBe(true);
    expect(authorize(superAdmin, "team:remove_player", { teamId: "team-1" }).allow).toBe(true);
    expect(authorize(rep, "team:remove_player").allow).toBe(false);
  });

  it("riserva delete e anonymize al super admin e nega audit:delete a tutti", () => {
    expect(authorize(rep, "user:delete", { ownerUserId: "player-1" }).allow).toBe(false);
    expect(authorize(rep, "user:anonymize", { ownerUserId: "player-1" }).allow).toBe(false);
    expect(authorize(otherRep, "user:delete", { ownerUserId: "rep-1" }).allow).toBe(false);
    expect(authorize(orgAdmin, "user:delete").allow).toBe(false);
    expect(authorize(orgAdmin, "user:anonymize").allow).toBe(false);
    expect(authorize(orgAdmin, "platform:admin").allow).toBe(false);
    expect(authorize(superAdmin, "user:delete").allow).toBe(true);
    expect(authorize(superAdmin, "user:anonymize").allow).toBe(true);
    expect(authorize(player, "user:delete").allow).toBe(false);
    expect(authorize(player, "user:anonymize").allow).toBe(false);
    expect(authorize(player, "user:delete", { ownerUserId: "player-1" }).allow).toBe(false);
    expect(authorize(player, "audit:delete").allow).toBe(false);
    expect(authorize(rep, "audit:delete").allow).toBe(false);
    expect(authorize(orgAdmin, "audit:delete").allow).toBe(false);
    expect(authorize(superAdmin, "audit:delete").allow).toBe(false);
    expect(authorize(player, "email:read").allow).toBe(false);
    expect(authorize(rep, "email:send").allow).toBe(false);
    expect(authorize(orgAdmin, "email:read").allow).toBe(true);
    expect(authorize(orgAdmin, "email:send").allow).toBe(true);
    expect(authorize(orgAdmin, "email:compose").allow).toBe(false);
    expect(authorize(superAdmin, "email:compose").allow).toBe(true);
  });

  it("riserva media:manage al super admin e media:verify al partner sulla propria coppa", () => {
    const partner: Actor = {
      userId: "media-1",
      roles: [{ role: "MEDIA_PARTNER" }],
      membershipTeamIds: [],
      mediaPartner: {
        accountId: "mpa-1",
        organizationId: "org-1",
        organizationName: "Testata",
        accountStatus: "ACTIVE",
        organizationStatus: "ACTIVE",
        competitionIds: ["competition-a"],
      },
    };
    const suspended: Actor = {
      ...partner,
      userId: "media-suspended",
      mediaPartner: {
        ...partner.mediaPartner!,
        accountStatus: "SUSPENDED",
        competitionIds: [],
      },
    };
    const suspendedOrg: Actor = {
      ...partner,
      userId: "media-org-suspended",
      mediaPartner: {
        ...partner.mediaPartner!,
        organizationStatus: "SUSPENDED",
        competitionIds: [],
      },
    };

    expect(authorize(partner, "media:verify").allow).toBe(true);
    expect(authorize(partner, "media:verify", { competitionId: "competition-a" }).allow).toBe(true);
    expect(authorize(partner, "media:verify", { competitionId: "competition-b" }).allow).toBe(false);
    expect(authorize(partner, "media:manage").allow).toBe(false);
    expect(authorize(partner, "admin:manage").allow).toBe(false);
    expect(authorize(partner, "document:read_file", ownDoc).allow).toBe(false);
    expect(authorize(partner, "registration:read", ownDoc).allow).toBe(false);

    expect(authorize(suspended, "media:verify").allow).toBe(false);
    expect(authorize(suspended, "media:verify", { competitionId: "competition-a" }).allow).toBe(false);
    expect(authorize(suspendedOrg, "media:verify", { competitionId: "competition-a" }).allow).toBe(false);

    expect(authorize(orgAdmin, "media:manage").allow).toBe(false);
    expect(authorize(orgAdmin, "media:verify").allow).toBe(false);
    expect(authorize(orgAdmin, "media:verify", { competitionId: "competition-a" }).allow).toBe(false);
    expect(authorize(player, "media:verify", { competitionId: "competition-a" }).allow).toBe(false);
    expect(authorize(rep, "media:verify", { competitionId: "competition-a" }).allow).toBe(false);
    expect(authorize(superAdmin, "media:manage").allow).toBe(true);
    expect(authorize(superAdmin, "media:verify", { competitionId: "competition-b" }).allow).toBe(true);
  });

  it("isola il supervisore di lega sulla propria edizione", () => {
    const supervisor: Actor = {
      userId: "supervisor-1",
      roles: [{ role: "LEAGUE_SUPERVISOR" }],
      membershipTeamIds: [],
      leagueEditionId: "edition-a",
    };
    const otherEdition = { editionId: "edition-b", teamId: "team-b", ownerUserId: "player-1" };

    expect(authorize(supervisor, "league:read", { editionId: "edition-a" }).allow).toBe(true);
    expect(authorize(supervisor, "league:read").allow).toBe(false);
    expect(authorize(supervisor, "league:read", { editionId: "edition-b" }).allow).toBe(false);
    expect(authorize(supervisor, "league:manage").allow).toBe(false);
    expect(authorize(supervisor, "admin:manage").allow).toBe(false);
    expect(authorize(supervisor, "school_access:review", { editionId: "edition-a" }).allow).toBe(true);
    expect(authorize(supervisor, "school_access:review").allow).toBe(false);
    expect(authorize(supervisor, "school_access:review", { editionId: "edition-b" }).allow).toBe(false);
    expect(authorize(supervisor, "registration:read", ownDoc).allow).toBe(false);
    expect(authorize(supervisor, "registration:write", ownDoc).allow).toBe(false);
    expect(authorize(supervisor, "document:read_status", ownDoc).allow).toBe(false);
    expect(authorize(supervisor, "document:read_file", ownDoc).allow).toBe(false);
    expect(authorize(supervisor, "document:review", ownDoc).allow).toBe(false);
    expect(authorize(supervisor, "team:read", { teamId: "team-1", competitionId: "competition-a" }).allow).toBe(false);
    expect(authorize(supervisor, "team:invite", { teamId: "team-1" }).allow).toBe(false);
    expect(authorize(supervisor, "payment:create_player", ownDoc).allow).toBe(false);
    expect(authorize(supervisor, "payment:record_transfer").allow).toBe(false);
    expect(authorize(supervisor, "registration:read", otherEdition).allow).toBe(false);

    const suspended: Actor = { ...supervisor, leagueEditionId: null };
    expect(authorize(suspended, "league:read", { editionId: "edition-a" }).allow).toBe(false);
    expect(authorize(suspended, "school_access:review", { editionId: "edition-a" }).allow).toBe(false);

    expect(authorize(orgAdmin, "league:manage").allow).toBe(true);
    expect(authorize(orgAdmin, "school_access:review", { editionId: "edition-a" }).allow).toBe(true);
    expect(authorize(superAdmin, "school_access:review", { editionId: "edition-b" }).allow).toBe(true);
    expect(authorize(orgAdmin, "document:read_file", ownDoc).allow).toBe(false);
    expect(authorize(player, "league:read", { editionId: "edition-a" }).allow).toBe(false);
    expect(authorize(player, "school_access:review", { editionId: "edition-a" }).allow).toBe(false);
    expect(authorize(rep, "school_access:review", { editionId: "edition-a" }).allow).toBe(false);
    expect(authorize(rep, "league:manage").allow).toBe(false);
  });

  it("riserva la gestione email allo staff e il corpo libero al super admin", () => {
    expect(authorize(player, "email:read").allow).toBe(false);
    expect(authorize(rep, "email:send").allow).toBe(false);
    expect(authorize(orgAdmin, "email:read").allow).toBe(true);
    expect(authorize(orgAdmin, "email:send").allow).toBe(true);
    expect(authorize(orgAdmin, "email:compose").allow).toBe(false);
    expect(authorize(superAdmin, "email:compose").allow).toBe(true);
    expect(authorize(superAdmin, "email:send").allow).toBe(true);
  });
});
