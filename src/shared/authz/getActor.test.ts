import { beforeEach, describe, expect, it, vi } from "vitest";

const userFindUnique = vi.hoisted(() => vi.fn());

vi.mock("@/shared/lib/prisma", () => ({
  prisma: { user: { findUnique: userFindUnique } },
}));

import { authorize } from "./authorize";
import { loadUserAccess, representativeTeamIds } from "./getActor";

describe("attore dopo unione scuole", () => {
  beforeEach(() => {
    userFindUnique.mockReset();
  });

  it("deduplica le squadre del rappresentante", () => {
    expect(
      representativeTeamIds({
        userId: "u",
        roles: [
          { role: "TEAM_REPRESENTATIVE", teamId: "target" },
          { role: "TEAM_REPRESENTATIVE", teamId: "target" },
        ],
        membershipTeamIds: ["target"],
      }),
    ).toEqual(["target"]);
  });

  it("riaggancia ruolo e membership alla squadra tenuta, con gli stessi permessi", async () => {
    userFindUnique.mockResolvedValue({
      id: "u_source_rep",
      emailVerified: new Date(),
      lifecycleStatus: "ACTIVE",
      roles: [
        {
          role: "TEAM_REPRESENTATIVE",
          teamId: "team_source",
          competitionId: null,
          team: { mergedIntoTeamId: "team_target" },
        },
      ],
      teamMemberships: [{ teamId: "team_source", team: { mergedIntoTeamId: "team_target" } }],
      leagueSupervisor: null,
      mediaPartnerAccount: null,
      playerProfile: null,
    });

    const access = await loadUserAccess("u_source_rep");
    expect(access?.actor.roles[0]?.teamId).toBe("team_target");
    expect(access?.actor.membershipTeamIds).toEqual(["team_target"]);
    expect(representativeTeamIds(access!.actor)).toEqual(["team_target"]);
    expect(authorize(access!.actor, "team:read", { teamId: "team_target" }).allow).toBe(true);
    expect(authorize(access!.actor, "team:invite", { teamId: "team_target" }).allow).toBe(true);
    expect(authorize(access!.actor, "team:update_roster", { teamId: "team_target" }).allow).toBe(true);
    expect(authorize(access!.actor, "team:remove_player", { teamId: "team_target" }).allow).toBe(true);
    expect(authorize(access!.actor, "payment:create_team", { teamId: "team_target" }).allow).toBe(true);
  });
});
