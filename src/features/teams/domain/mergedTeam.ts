export function liveTeamId(team: { id: string; mergedIntoTeamId: string | null } | null | undefined) {
  if (!team) return null;
  if (team.mergedIntoTeamId && team.mergedIntoTeamId !== team.id) return team.mergedIntoTeamId;
  return team.id;
}

export function scopeTeamId(teamId: string | null | undefined, mergedIntoTeamId?: string | null) {
  if (!teamId) return null;
  if (mergedIntoTeamId && mergedIntoTeamId !== teamId) return mergedIntoTeamId;
  return teamId;
}

export function uniqueTeamIds(ids: Array<string | null | undefined>) {
  return [...new Set(ids.filter((id): id is string => Boolean(id)))];
}
