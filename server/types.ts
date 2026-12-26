export type Point = [number, number];
export type Mode = 'transit' | 'walking' | 'driving' | 'bicycling' | 'moped';
export type Participant = { id: string; name: string; point: Point; mode: Mode; maxMinutes?: number | null; unset?: boolean; avatar?: string };
export type Constraints = {
  cuisine: string; budget: number | null; maxMinutes: number | null;
  date: string; time: string;
};
export type Venue = {
  id: string; name: string; type: string; typecode?: string | null; point: Point; address: string;
  phone: string | null; cost: number | null; hours: string | null;
  entrance: Point | null; distance: number | null; photo?: string | null; photos?: string[]; tags?: string | null; rating?: number | null;
  source: 'synthetic' | 'amap';
};
export type Leg = { type: 'walking' | 'transit' | 'driving' | 'bicycling' | 'moped'; path: Point[];
  // Transit details from Gaode (only what Gaode returned): line name, stops, station entrance/exit; walking metres.
  line?: string; from?: string; to?: string; stops?: number; entrance?: string; exit?: string; metres?: number | null;
  // For the way there: seconds of this piece, end station of the line, stops passed, and turn-by-turn words.
  seconds?: number | null; toward?: string; inAt?: Point; outAt?: Point; via?: { name: string; point: Point }[]; say?: string; turns?: { say: string; metres: number }[] };
export type Route = {
  participantId: string; venueId: string; status: 'ok' | 'unavailable' | 'error';
  durationSeconds: number | null; distanceMeters: number | null;
  legs: Leg[]; message?: string; mode?: Mode; autoWalk?: boolean; detour?: { straightMetres: number; routeMetres: number }; walkMeters?: number | null; transfers?: number | null;
};
export type RankedVenue = {
  venue: Venue; routes: Route[]; changes: { participantId: string; limit: number; extraMinutes: number; tripMinutes: number }[]; overBudget: boolean; eligible: boolean; violations: string[];
  unknowns: string[]; maxSeconds: number | null; totalSeconds: number | null; open?: { status: string; closesIn?: number };
};
