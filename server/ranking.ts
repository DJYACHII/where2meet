import { requiredChanges, compareVenues } from '../public/limits.js';
import { openStatus } from '../public/hours.js';
import type { Constraints, Participant, RankedVenue, Route, Venue } from './types.ts';

// `now`: when no departure date/time is given, opening hours are checked against this moment (live data only).
// Without it (demo, tests) an empty date/time leaves hours as unknown, so results never depend on the clock.
export function rankVenues(venues: Venue[], people: Participant[], routes: Route[], filters: Constraints, objective: 'fair' | 'total', now?: Date): RankedVenue[] {
  return venues.map(venue => {
    const matched = people.map(person => routes.find(r => r.venueId === venue.id && r.participantId === person.id) ?? {
      participantId: person.id, venueId: venue.id, status: 'unavailable' as const,
      durationSeconds: null, distanceMeters: null, legs: [], message: 'Route not received.',
    });
    const complete = matched.every(r => r.status === 'ok' && Number.isFinite(r.durationSeconds) && r.durationSeconds! > 0);
    const maxSeconds = complete ? Math.max(...matched.map(r => r.durationSeconds!)) : null;
    const totalSeconds = complete ? matched.reduce((s, r) => s + r.durationSeconds!, 0) : null;
    const violations: string[] = [];
    if (!complete) violations.push('Missing a route for some friends');
    const overBudget = filters.budget !== null && venue.cost !== null && venue.cost > filters.budget;
    if (overBudget) violations.push('Price exceeds budget');
    const changes = requiredChanges(people, matched, filters.maxMinutes);
    for (const change of changes) {
      const person = people.find(p => p.id === change.participantId)!;
      violations.push(`${person.name}: +${change.extraMinutes} min`);
    }
    // Opening hours at the moment the last friend arrives (only when a departure date and time are given).
    let open: { status: string; closesIn?: number } = { status: 'unknown' };
    const hasTime = Boolean(filters.date && filters.time);
    if (maxSeconds !== null && (hasTime || now)) {
      // No departure time given → "leaving now" in Beijing time, same as Gaode's transit default.
      const bj = new Date((now ?? new Date()).getTime() + 8 * 3600e3).toISOString();
      const date = filters.date || bj.slice(0, 10), time = filters.time || bj.slice(11, 16);
      const [h, m] = time.split(':').map(Number);
      const arrive = h * 60 + m + Math.ceil(maxSeconds / 60);
      // Arrival after midnight moves to the next day.
      const next = new Date(Date.parse(`${date}T00:00:00Z`) + Math.floor(arrive / 1440) * 864e5).toISOString().slice(0, 10);
      open = openStatus(venue.hours, next, arrive % 1440);
    }
    if (open.status === 'closed') violations.push('Closed when you arrive');
    const unknowns = ['Table availability unconfirmed'];
    if (open.status === 'unknown') unknowns.push('Opening at the chosen time unconfirmed');
    if (open.status === 'closing') unknowns.push(`Closes about ${open.closesIn} min after you arrive`);
    if (venue.cost === null) unknowns.push('Average price unknown');
    return { venue, routes: matched, changes, overBudget, open, eligible: violations.length === 0, violations, unknowns, maxSeconds, totalSeconds };
  }).sort((a, b) => compareVenues(a, b, objective));
}
