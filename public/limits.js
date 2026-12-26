// Both the server and the planner use Gaode's seconds before display rounding.
export function requiredChanges(people, routes, defaultMinutes) {
  const changes = [];
  for (const person of people) {
    const limit = person.maxMinutes ?? defaultMinutes;
    const route = routes.find(r => r.participantId === person.id);
    if (limit == null || route?.status !== 'ok' || !Number.isFinite(route.durationSeconds)) continue;
    const excess = route.durationSeconds - limit * 60;
    if (excess > 0) changes.push({participantId: person.id, limit, extraMinutes: Math.ceil(excess / 60), tripMinutes: Math.ceil(route.durationSeconds / 60)});
  }
  return changes;
}

// Nobody wants to be asked to leave: a place that shuts within 90 minutes of arriving counts as a trip this much longer.
export const CLOSING_MINUTES = 15;
export function compareVenues(a, b, objective) {
  if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
  if ((a.maxSeconds === null) !== (b.maxSeconds === null)) return a.maxSeconds === null ? 1 : -1;
  const byMax = a.maxSeconds - b.maxSeconds;
  const byTotal = a.totalSeconds - b.totalSeconds;
  // People see whole minutes. When those are equal, the better-rated place goes first; seconds decide only after that.
  const late = r => r.open?.status === 'closing' ? CLOSING_MINUTES : 0;
  const minutes = s => Math.ceil(s / 60), rating = r => r.venue.rating ?? 0;
  const shown = objective === 'fair' ? minutes(a.maxSeconds) + late(a) - minutes(b.maxSeconds) - late(b)
    : minutes(a.totalSeconds) + late(a) - minutes(b.totalSeconds) - late(b);
  return shown || rating(b) - rating(a) || (objective === 'fair' ? byMax || byTotal : byTotal || byMax) || a.venue.id.localeCompare(b.venue.id);
}

export function compromiseOptions(ranked) {
  return ranked.filter(r => r.maxSeconds !== null && !r.overBudget && r.open?.status !== 'closed').map(r => ({
    result: r,
    extra: r.changes.reduce((sum, c) => sum + c.extraMinutes, 0)
  })).sort((a,b) => a.extra - b.extra || a.result.changes.length - b.result.changes.length || a.result.maxSeconds - b.result.maxSeconds);
}
