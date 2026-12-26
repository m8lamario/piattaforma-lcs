import { LCS_PASS_MASS_MIN, LCS_PASS_MASS_RATIO } from "../config";

export function massProtectionThreshold(activeCount: number) {
  return Math.max(LCS_PASS_MASS_MIN, Math.ceil(activeCount * LCS_PASS_MASS_RATIO));
}

export function shouldHaltMassDemotion(input: { implicitDemotions: number; activeCount: number }) {
  if (input.implicitDemotions <= 0) return false;
  return input.implicitDemotions > massProtectionThreshold(input.activeCount);
}
