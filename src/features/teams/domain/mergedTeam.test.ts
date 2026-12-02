import { describe, expect, it } from "vitest";
import { liveTeamId, scopeTeamId, uniqueTeamIds } from "./mergedTeam";

describe("squadra unita", () => {
  it("risolve l’id della squadra tenuta", () => {
    expect(liveTeamId({ id: "source", mergedIntoTeamId: "target" })).toBe("target");
    expect(liveTeamId({ id: "target", mergedIntoTeamId: null })).toBe("target");
    expect(liveTeamId({ id: "loop", mergedIntoTeamId: "loop" })).toBe("loop");
    expect(liveTeamId(null)).toBeNull();
  });

  it("riaggancia il ruolo referente alla squadra tenuta", () => {
    expect(scopeTeamId("source", "target")).toBe("target");
    expect(scopeTeamId("target", null)).toBe("target");
    expect(scopeTeamId(null, "target")).toBeNull();
  });

  it("deduplica gli id dopo l’unione", () => {
    expect(uniqueTeamIds(["target", "source", "target", null])).toEqual(["target", "source"]);
  });
});
