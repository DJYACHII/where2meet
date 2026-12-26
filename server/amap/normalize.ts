import type { Leg, Mode, Point, Route, Venue } from '../types.ts';

export function stringValue(v: unknown): string | null { return typeof v === 'string' && v.trim() ? v.trim() : null; }
export function numeric(v: unknown): number | null {
  if (!(typeof v === 'string' && v.trim() || typeof v === 'number')) return null;
  const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null;
}
export function coordinate(v: unknown): Point | null {
  if (typeof v !== 'string') return null;
  const parts = v.split(',');
  if (parts.length !== 2 || parts.some(p => !p.trim())) return null;
  const nums = parts.map(Number);
  return nums.every(Number.isFinite) && Math.abs(nums[0]) <= 180 && Math.abs(nums[1]) <= 90 ? nums as Point : null;
}
export function polyline(v: unknown): Point[] {
  // Transit v5 wraps geometry as { polyline: "lng,lat;..." }, while
  // walking/driving responses can use the string directly.
  if (v && typeof v === 'object' && !Array.isArray(v)) v = (v as Record<string, unknown>).polyline;
  if (typeof v !== 'string') return [];
  if (v.includes(';')) { const points = v.split(';').map(coordinate); return points.some(p => p === null) ? [] : points as Point[]; }
  const nums = v.split(',').map(x => x.trim() ? Number(x) : NaN);
  if (nums.length % 2) return [];
  const points: Point[] = [];
  for (let i = 0; i < nums.length; i += 2) {
    const p = coordinate(`${nums[i]},${nums[i + 1]}`); if (p) points.push(p); else return [];
  }
  return points;
}
/** Gaode sometimes lists a hotpot dinner at 10 yuan. A price nobody could pay there is shown as unknown, never as a bargain. */
export function believableCost(cost: number | null, typecode: string | null): number | null {
  if (cost === null || cost <= 0) return null;
  const sitDown = /(?:^|\|)(?:050117|05020[1-7]|050209)/.test(typecode ?? ''); // hotpot and foreign restaurants
  return cost < (sitDown ? 25 : /(?:^|\|)05/.test(typecode ?? '') ? 5 : 0) ? null : cost;
}
export function normalizePlaces(data: any, missingAddress = 'Address unavailable'): Venue[] {
  const unique = new Map<string, Venue>();
  for (const p of Array.isArray(data?.pois) ? data.pois : []) {
    const location = coordinate(p.location);
    if (!location || !stringValue(p.id) || !stringValue(p.name)) continue;
    const business = p.business ?? {};
    const cost = numeric(business.cost), rating = numeric(business.rating);
    const tags = [business.tag, business.keytag, business.rectag].map(stringValue).filter(Boolean).join(',') || null;
    unique.set(p.id, { id: p.id, name: p.name, type: stringValue(p.type) ?? 'Restaurant', typecode: stringValue(p.typecode), point: location,
      address: stringValue(p.address) ?? missingAddress, phone: stringValue(business.tel), cost: believableCost(cost, stringValue(p.typecode)),
      hours: stringValue(business.opentime_week) ?? stringValue(business.opentime_today), entrance: coordinate(p.navi?.entr_location),
      distance: numeric(p.distance), photo: photoUrl(p.photos), ...(photoList(p.photos).length > 1 ? { photos: photoList(p.photos) } : {}), tags, ...(rating && rating <= 5 ? { rating } : {}), source: 'amap' });
  }
  return [...unique.values()];
}
// First Gaode listing photo, upgraded to https; only Gaode/Alibaba image hosts are allowed.
export function photoUrl(photos: unknown): string | null {
  return photoList(photos)[0] ?? null;
}
/** Up to three listing photos. */
export function photoList(photos: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(photos)) return out;
  for (const ph of photos) {
    if (out.length === 3) break;
    const raw = typeof ph?.url === 'string' ? ph.url.trim() : '';
    try {
      const u = new URL(raw.replace(/^http:/, 'https:'));
      if (u.protocol === 'https:' && /(^|\.)(amap\.com|autonavi\.com|alicdn\.com)$/.test(u.hostname)) out.push(u.href);
    } catch {}
  }
  return out;
}
export function fieldCoverage(venues: Venue[]) {
  const fields = { cost: 0, hours: 0, phone: 0, entrance: 0 };
  for (const v of venues) for (const k of Object.keys(fields) as (keyof typeof fields)[]) if (v[k] !== null) fields[k]++;
  return { count: venues.length, fields };
}
export function normalizeRoute(data: any, mode: Mode, participantId: string, venueId: string): Route {
  const base = { participantId, venueId, legs: [] as Leg[], durationSeconds: null, distanceMeters: null };
  const paths = mode === 'transit' ? data?.route?.transits : data?.route?.paths;
  const options = (Array.isArray(paths) ? paths : []).map((p: any) => ({ raw: p, duration: numeric(p.cost?.duration ?? (mode === 'bicycling' || mode === 'moped' ? p.duration : undefined)) }))
    .filter((p: any) => p.duration !== null && p.duration > 0).sort((a: any, b: any) => a.duration - b.duration);
  const selected = options[0];
  if (!selected) return { ...base, status: 'unavailable', message: 'Gaode returned no route with a valid duration.' };
  const p = selected.raw;
  const legs: Leg[] = [];
  if (mode === 'transit') {
    let walk = 0, rides = 0;
    const segments = Array.isArray(p.segments) ? p.segments : [];
    let walkKnown = segments.length > 0;
    for (const segment of segments) {
      const steps = Array.isArray(segment.walking?.steps) ? segment.walking.steps : [];
      const metres = numeric(segment.walking?.distance);
      if (metres === null) walkKnown = false;
      else walk += metres;
      if (segment.walking) {
        const path = steps.flatMap((step: any) => polyline(step.polyline));
        const turns = steps.map((step: any) => ({ say: stringValue(step.instruction) ?? '', metres: numeric(step.distance ?? step.step_distance) ?? 0 })).filter((x: any) => x.say);
        legs.push({ type: 'walking', path, metres, seconds: numeric(segment.walking.cost?.duration), ...(turns.length ? { turns } : {}) });
      }
      const buslines = segment.bus?.buslines ?? segment.bus?.steps ?? [];
      // Entries in buslines are alternatives, not consecutive legs.
      const bus = Array.isArray(buslines) ? buslines[0] : null;
      if (bus) {
        rides++;
        const path = polyline(bus.polyline);
        const name = (x: any) => stringValue(x?.name) ?? undefined;
        const detail = { line: stringValue(bus.name)?.replace(/\(.*?\)$/, '') ?? undefined, from: name(bus.departure_stop), to: name(bus.arrival_stop),
          stops: numeric(bus.via_num) !== null ? numeric(bus.via_num)! + 1 : undefined,
          seconds: numeric(bus.cost?.duration) ?? undefined, toward: /--(.+?)\)?$/.exec(stringValue(bus.name) ?? '')?.[1],
          via: Array.isArray(bus.via_stops) ? bus.via_stops.map((v: any) => ({ name: name(v) ?? '', point: coordinate(v.location) })).filter((v: any) => v.point) : undefined,
          inAt: coordinate(bus.departure_stop?.entrance?.location) ?? undefined, outAt: coordinate(bus.arrival_stop?.exit?.location) ?? undefined,
          entrance: name(bus.departure_stop?.entrance) ?? name(segment.entrance), exit: name(bus.arrival_stop?.exit) ?? name(segment.exit) };
        legs.push({ type: 'transit', path, ...Object.fromEntries(Object.entries(detail).filter(([, v]) => v !== undefined)) });
      }
    }
    const extra = { walkMeters: numeric(p.walking_distance) ?? (walkKnown ? walk : null), transfers: rides ? rides - 1 : null };
    return { participantId, venueId, status: 'ok', durationSeconds: selected.duration, distanceMeters: numeric(p.distance), legs, ...extra,
      ...(!legs.some(leg => leg.path.length >= 2) ? { message: 'Duration received, but route geometry is missing.' } : {}) };
  } else {
    for (const step of Array.isArray(p.steps) ? p.steps : []) {
      const path = polyline(step.polyline); if (path.length < 2) continue;
      const say = stringValue(step.instruction);
      legs.push({ type: mode, path, metres: numeric(step.step_distance ?? step.distance), seconds: numeric(step.cost?.duration), ...(say ? { say } : {}) });
    }
  }
  return { participantId, venueId, status: 'ok', durationSeconds: selected.duration, distanceMeters: numeric(p.distance), legs,
    ...(mode === 'walking' ? { walkMeters: numeric(p.distance), transfers: 0 } : {}),
    ...(!legs.some(leg => leg.path.length >= 2) ? { message: 'Duration received, but route geometry is missing.' } : {}) };
}
