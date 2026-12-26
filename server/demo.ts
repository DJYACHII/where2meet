import type { Participant, Point, Route, Venue } from './types.ts';

export const demoCenter: Point = [121.446533, 31.223231];
export const demoParticipants: Participant[] = [
  { id: 'p1', name: 'Arthur', point: [121.436, 31.2315], mode: 'transit' },
  { id: 'p2', name: 'Masha', point: [121.462, 31.2302], mode: 'transit' },
  { id: 'p3', name: 'Dima', point: [121.449, 31.212], mode: 'transit' },
];
export const demoVenues: Venue[] = [
  { id: 'demo-a', name: 'Garden Table', typecode: '050100', type: 'Chinese · sample restaurant', point: [121.4437, 31.2246], address: 'Fictional place for demonstration', phone: null, cost: 120, hours: '10:00-21:30', entrance: null, distance: 310, source: 'synthetic' },
  { id: 'demo-b', name: 'Together Hotpot', typecode: '050117', type: 'Hotpot · sample restaurant', point: [121.4482, 31.2227], address: 'Fictional place for demonstration', phone: null, cost: 150, hours: '11:00-次日02:00', entrance: null, distance: 170, source: 'synthetic' },
  { id: 'demo-c', name: 'Little Shanghai', typecode: '050107', type: 'Shanghainese · sample restaurant', point: [121.4501, 31.2252], address: 'Fictional place for demonstration', phone: null, cost: null, hours: null, entrance: null, distance: 400, source: 'synthetic' },
];
const fixtureMinutes = [[14, 20, 26], [25, 18, 12], [17, 19, 15]];

export function demoRoutes(people: Participant[], venues: Venue[]): Route[] {
  return people.flatMap(p => venues.map(v => {
    const vi = demoVenues.findIndex(x => x.id === v.id);
    const pi = demoParticipants.findIndex(person => person.id === p.id);
    const original = demoParticipants[pi];
    const unchanged = original && p.point.every((n, i) => n === original.point[i]) && p.mode === original.mode;
    // Every number here is synthetic. Changed inputs use a deterministic toy model,
    // never an estimate advertised as a real journey time.
    const dx = (p.point[0] - v.point[0]) * 95000;
    const dy = (p.point[1] - v.point[1]) * 111000;
    const distance = Math.hypot(dx, dy);
    const speed = p.mode === 'walking' ? 70 : p.mode === 'driving' ? 240 : 150;
    const minutes = unchanged && vi >= 0 ? fixtureMinutes[pi][vi] : Math.max(3, Math.round(distance / speed + (p.mode === 'transit' ? 7 : 2)));
    const elbow: Point = [v.point[0], p.point[1]];
    return { participantId: p.id, venueId: v.id, status: 'ok' as const, durationSeconds: minutes * 60,
      distanceMeters: Math.round(distance * 1.3),
      legs: p.mode === 'transit'
        ? [{ type: 'walking' as const, path: [p.point, p.point], metres: 260 },
           { type: 'transit' as const, path: [p.point, elbow, v.point], line: 'Demo Line 2', from: 'Demo Station A', to: 'Demo Station B', stops: 3, entrance: 'Exit 1', exit: 'Exit 4' },
           { type: 'walking' as const, path: [v.point, v.point], metres: 180 }]
        : [{ type: p.mode, path: [p.point, elbow, v.point] }],
      walkMeters: p.mode === 'transit' ? 440 : p.mode === 'walking' ? Math.round(distance * 1.3) : 0, transfers: 0,
      message: 'Synthetic route; not for real travel.' };
  }));
}
