import { describe, expect, it } from "vitest";
import { buildDisplayName, isMaskedDisplayName } from "./displayName";

describe("display name mascherato", () => {
  it("accetta nome + iniziale", () => {
    expect(buildDisplayName("Marco", "Rossi")).toBe("Marco R.");
    expect(isMaskedDisplayName("Maria Luisa R.")).toBe(true);
  });

  it("rifiuta un nome con punto (non mascherabile)", () => {
    expect(buildDisplayName("M. Marco", "Rossi")).toBeNull();
    expect(isMaskedDisplayName("M. Marco R.")).toBe(false);
  });
});
