import type { Constraints, Participant, Point, Route, Venue } from '../types.ts';
import { checkClientCall, debitClientCall } from '../request-limits.ts';
import { debit } from '../budget.ts';
import { record } from '../calls.ts';
import { foodQuery, keywordTypes, KEYWORD_TYPES } from '../discovery.ts';
import { AppError } from '../validation.ts';
import { numeric, normalizePlaces, normalizeRoute } from './normalize.ts';
import { setTimeout as delay } from 'node:timers/promises';

export function createRateGate(interval: number | (() => number)) {
  let nextStart = 0;
  return async (signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const now = Date.now(); const start = Math.max(now, nextStart);
    nextStart = start + (typeof interval === 'number' ? interval : interval());
    if (start > now) await delay(start - now, undefined, { signal });
    signal?.throwIfAborted();
  };
}
// Space the START of requests. The account allows 3 per second for each service (places, transit, walking ...), so every
// service has its own queue at 2.8 per second. If Gaode ever says "too fast", all queues slow down for a minute.
const FAST_MS = Number(process.env.AMAP_GAP_MS) || 355, SLOW_MS = 700;
let slowUntil = 0;
const gates = new Map<string, ReturnType<typeof createRateGate>>();
const waitForAmapSlot = (service: string, signal?: AbortSignal) => {
  let gate = gates.get(service);
  if (!gate) gates.set(service, gate = createRateGate(() => Date.now() < slowUntil ? SLOW_MS : FAST_MS));
  return gate(signal);
};
const TOO_FAST = new Set(['10014', '10015', '10016', '10019', '10020', '10021']); // rate or busy codes: worth one more try
/** Answers are reused for a few minutes: changing a filter or asking again costs no quota and no waiting. Memory only, per fetcher. */
const remembered = new WeakMap<typeof fetch, Map<string, { at: number; value: Promise<unknown> }>>();
function remember<T>(fetcher: typeof fetch, key: string, ttlMs: number, work: () => Promise<T>): Promise<T> {
  let store = remembered.get(fetcher); if (!store) remembered.set(fetcher, store = new Map());
  const old = store.get(key); if (old && Date.now() - old.at < ttlMs) return old.value as Promise<T>;
  if (store.size > 800) for (const [k, v] of store) if (Date.now() - v.at > ttlMs || store.size > 600) store.delete(k);
  const value = work(); store.set(key, { at: Date.now(), value }); value.catch(() => { if (store!.get(key)?.value === value) store!.delete(key); });
  return value;
}

export const usage = { total: 0, places: 0, suggest: 0, transit: 0, walking: 0, driving: 0, bicycling: 0, moped: 0, ai: 0, mapProxy: 0, failures: 0 };
export function claimCall(service: 'places' | 'suggest' | 'transit' | 'walking' | 'driving' | 'bicycling' | 'moped' | 'ai' | 'mapProxy') {
  checkClientCall();
  debit(service === 'ai' ? 'ai' : service === 'mapProxy' ? 'map' : 'plan');
  debitClientCall();
  usage.total++; usage[service]++;
}
const serviceOf = (host: string) => host === 'restapi.amap.com' || host === 'webapi.amap.com' ? 'gaode' : host.endsWith('aliyuncs.com') ? 'qwen' : 'photo';
/** Every outside request goes through here, so this is the one place where calls are logged. */
export async function fetchPayload(url: string | URL, init: RequestInit = {}, fetcher: typeof fetch = fetch, timeoutMs = 15000, maxBytes = 2_000_000) {
  const to = new URL(url), started = Date.now(), service = serviceOf(to.hostname), path = service === 'photo' ? to.hostname : to.pathname;
  try {
    const answer = await load(url, init, fetcher, timeoutMs, maxBytes);
    const code = service === 'gaode' ? /"infocode"\s*:\s*"?(\d+)/.exec(answer.body.subarray(0, 4000).toString('latin1'))?.[1] : null;
    record(service, path, started, code && code !== '10000' ? `code ${code}` : 'ok'); return answer;
  } catch (error) {
    record(service, path, started, error instanceof AppError ? error.code : init.signal?.aborted ? 'cancelled' : error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'no connection'); throw error;
  }
}
async function load(url: string | URL, init: RequestInit, fetcher: typeof fetch, timeoutMs: number, maxBytes: number) {
  const signal = init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  const response = await fetcher(url, { ...init, signal, redirect: 'error' });
  if (!response.ok) throw new AppError(`External service returned HTTP ${response.status}.`, 502, 'PROVIDER_HTTP');
  if (!response.body) throw new AppError('External service returned an empty response.', 502, 'EMPTY_RESPONSE');
  const reader = response.body.getReader(); let size = 0; const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read(); if (done) break;
    size += value.length; if (size > maxBytes) { await reader.cancel(); throw new AppError('Service response is too large.', 502); }
    chunks.push(value);
  }
  return { body: Buffer.concat(chunks), contentType: response.headers.get('content-type') ?? 'application/json; charset=utf-8' };
}
export async function fetchJson(url: string | URL, init: RequestInit = {}, fetcher: typeof fetch = fetch, timeoutMs = 15000) {
  const payload = await fetchPayload(url, init, fetcher, timeoutMs);
  try { return JSON.parse(payload.body.toString('utf8')); }
  catch { throw new AppError('External service returned invalid JSON.', 502, 'PROVIDER_JSON'); }
}
export function webReady() { return process.env.ENABLE_LIVE_APIS === 'true' && Boolean(process.env.AMAP_WEB_KEY?.trim()); }
async function amap(path: string, params: Record<string, string>, service: 'places' | 'suggest' | 'transit' | 'walking' | 'driving' | 'bicycling' | 'moped', fetcher: typeof fetch, signal?: AbortSignal) {
  if (!webReady()) throw new AppError('Live requests are off. Set the Web Service key and ENABLE_LIVE_APIS in .env.', 503, 'NOT_CONFIGURED');
  const url = new URL(path, 'https://restapi.amap.com');
  url.search = new URLSearchParams({ ...params, key: process.env.AMAP_WEB_KEY!, output: 'json' }).toString();
  const unreachable = () => new AppError('Gaode did not respond in time. Check the connection and try again.', 502, 'AMAP_UNREACHABLE');
  // A slow or dropped connection gets ONE more try (these are read-only GETs). A real rejection from Gaode is never retried.
  for (let attempt = 0; ; attempt++) {
    await waitForAmapSlot(service, signal);
    if (attempt === 0) claimCall(service);
    else { try { claimCall(service); } catch { throw unreachable(); } }   // no allowance left: report the original failure
    try {
      const result = await fetchJson(url, { signal }, fetcher, 12000);
      if (String(result.status) !== '1' || String(result.infocode) !== '10000') {
        const code = /^\d{5}$/.test(String(result.infocode)) ? String(result.infocode) : 'unknown';
        if (TOO_FAST.has(code) && attempt < 2) { slowUntil = Date.now() + 60_000; await delay(900 + attempt * 600, undefined, { signal }); usage.failures++; continue; }
        if (code === '10003' || code === '10044') throw new AppError(`Gaode's search quota for this account is used up for now (code ${code}).`, 503, 'AMAP_QUOTA');
        throw new AppError(`Gaode rejected the request (code ${code}). Check API access and quota in the console.`, 502, 'AMAP_REJECTED');
      }
      return result;
    } catch (error) {
      usage.failures++;
      if (error instanceof AppError && error.code !== 'PROVIDER_HTTP') throw error;
      if (attempt >= 1 || signal?.aborted) throw unreachable();
    }
  }
}
export async function searchPlaces(center: Point, radius: number, filters: Constraints, fetcher: typeof fetch = fetch, signal?: AbortSignal, widen = false): Promise<Venue[]> {
  const params: Record<string, string> = { location: center.join(','), radius: String(radius), types: '050000', sortrule: 'distance', page_size: '20', page_num: '1', show_fields: 'business,navi,photos' };
  const query = foodQuery(filters.cuisine, widen);
  // Broadening an unknown request still means MEAL places only: never coffee, tea, sweets or drinks.
  params.types = query.codes?.join('|') ?? query.types ?? (widen && query.domain === 'food' ? KEYWORD_TYPES : keywordTypes(filters.cuisine));
  if (query.keyword) params.keywords = query.keyword;
  return normalizePlaces(await amap('/v5/place/around', params, 'places', fetcher, signal));
}
/** One search for the smart planner: a word and/or categories around a point, the most popular places first. */
export async function findPlaces(center: Point, radius: number, what: { keyword?: string; types: string; nearest?: boolean; page?: number }, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Venue[]> {
  const params: Record<string, string> = { location: center.map(n => n.toFixed(4)).join(','), radius: String(Math.round(radius)), types: what.types, sortrule: what.nearest ? 'distance' : 'weight', page_size: '25', page_num: String(what.page ?? 1), show_fields: 'business,navi,photos' };
  if (what.keyword) params.keywords = what.keyword;
  return remember(fetcher, `places|${JSON.stringify(params)}`, 10 * 60_000, async () => normalizePlaces(await amap('/v5/place/around', params, 'places', fetcher, signal)));
}
// Nearby places of given Gaode categories around one point (used for "after the meal").
export async function searchAround(center: Point, types: string, radius: number, size: number, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Venue[]> {
  const params: Record<string, string> = { location: center.join(','), radius: String(radius), types, sortrule: 'distance', page_size: String(size), page_num: '1', show_fields: 'business,photos' };
  return normalizePlaces(await amap('/v5/place/around', params, 'places', fetcher, signal));
}
/** Any place by its name: a restaurant, park, museum, mall, station, office ("海底捞 外滩"): the group already knows where it wants to go. Branches closest to the group first. */
export async function findByName(name: string, near: Point | undefined, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Venue[]> {
  const data = await amap('/v5/place/text', { keywords: name, region: '上海市', city_limit: 'true', page_size: '20', page_num: '1', show_fields: 'business,navi,photos' }, 'places', fetcher, signal);
  // The name itself first (外滩), then names that begin with it (all branches of 海底捞), then the rest; the nearest first within each.
  const bare = (s: string) => s.replace(/[(（].*$/, '').trim(), fits = (v: Venue) => v.name === name ? 2 : bare(v.name).startsWith(name) || name.startsWith(bare(v.name)) ? 1 : 0;
  const away = (v: Venue) => near ? Math.hypot((v.point[0] - near[0]) * 95, (v.point[1] - near[1]) * 111) : 0;
  return normalizePlaces(data, '').filter(v => inShanghai(v.point) && !/停车场|出入口|\d+号口|卫生间|\d号门$/.test(v.name)).sort((a, b) => fits(b) - fits(a) || away(a) - away(b)).slice(0, 8);
}
/** One place with its hours, price and photos. Null when Gaode no longer knows it. */
export async function placeDetail(id: string, fetcher: typeof fetch = fetch, signal?: AbortSignal): Promise<Venue | null> {
  return normalizePlaces(await amap('/v5/place/detail', { id, show_fields: 'business,navi,photos' }, 'places', fetcher, signal), '')[0] ?? null;
}
export function routeRequest(person: Participant, venue: Venue, filters: Constraints) {
  const params: Record<string, string> = { origin: person.point.join(','), destination: (venue.entrance ?? venue.point).join(','), show_fields: 'cost,polyline' };
  let path: string;
  if (person.mode === 'transit') {
    path = '/v5/direction/transit/integrated';
    Object.assign(params, { city1: '021', city2: '021', strategy: '8', AlternativeRoute: '1', nightflag: '0' });
    if (filters.date && filters.time) { params.date = filters.date; params.time = filters.time.replace(':', '-'); }
  } else if (person.mode === 'walking') {
    path = '/v5/direction/walking'; Object.assign(params, { alternative_route: '3', isindoor: '0' });
  } else if (person.mode === 'bicycling') {
    path = '/v5/direction/bicycling'; params.alternative_route = '1';
  } else if (person.mode === 'moped') {
    path = '/v5/direction/electrobike'; params.alternative_route = '1';
  } else { path = '/v5/direction/driving'; params.strategy = '32'; }
  return { path, params };
}
// After the meal: is there still public transport home at this time? (no night buses, like the planner)
export async function homeTrip(from: Point, home: Point, date: string, time: string, fetcher: typeof fetch = fetch, signal?: AbortSignal) {
  const data = await amap('/v5/direction/transit/integrated', { origin: from.join(','), destination: home.join(','), city1: '021', city2: '021',
    strategy: '0', AlternativeRoute: '3', nightflag: '0', date, time: time.replace(':', '-'), show_fields: 'cost' }, 'transit', fetcher, signal);
  const transits = Array.isArray(data?.route?.transits) ? data.route.transits : [];
  const taxi = numeric(data?.route?.taxi_cost) ?? numeric(transits[0]?.cost?.taxi_fee);
  const best = transits.map((t: any) => ({ t, d: numeric(t.cost?.duration) })).filter((x: any) => x.d).sort((a: any, b: any) => a.d - b.d)[0];
  if (!best) return { status: 'none' as const, taxiFee: taxi };
  const lines: string[] = [];
  for (const seg of Array.isArray(best.t.segments) ? best.t.segments : []) {
    const bl = seg.bus?.buslines?.[0]; const n = typeof bl?.name === 'string' ? bl.name.replace(/\(.*\)$/, '') : null;
    if (n && !lines.includes(n)) lines.push(n);
  }
  return { status: lines.length ? 'transit' as const : 'walk' as const, minutes: Math.ceil(best.d / 60), lines: lines.slice(0, 3), taxiFee: taxi };
}
// A transit rider who is close to the place just walks: within 1.2 km.
export const WALK_INSTEAD_METRES = 1200;
export function effectiveMode(person: Participant, venue: Venue) {
  if (person.mode !== 'transit') return person.mode;
  const dest = venue.entrance ?? venue.point;
  const metres = Math.hypot((person.point[0] - dest[0]) * 95000, (person.point[1] - dest[1]) * 111000);
  return metres <= WALK_INSTEAD_METRES ? 'walking' as const : person.mode;
}
/** Walk is at least 2.2x the straight line and over 400 m: Gaode probably has no shortcut here (river, fence, gated estate). */
export function walkDetour(a: Point, b: Point, routeMetres: number) {
  const straight = Math.round(Math.hypot((a[0] - b[0]) * 95000, (a[1] - b[1]) * 111000));
  return routeMetres >= 400 && routeMetres >= straight * 2.2 ? { straightMetres: straight, routeMetres: Math.round(routeMetres) } : null;
}
export async function routeMatrix(people: Participant[], venues: Venue[], filters: Constraints, fetcher: typeof fetch = fetch, signal?: AbortSignal, reuse = false): Promise<Route[]> {
  const jobs = people.flatMap(p => venues.map(v => ({ p, v })));
  const routes: Route[] = []; let index = 0;
  async function worker() {
    while (index < jobs.length) {
      if (signal?.aborted) break;
      const { p, v } = jobs[index++];
      try {
        const mode = effectiveMode(p, v);
        const trip = mode === p.mode ? p : { ...p, mode };
        const { path, params } = routeRequest(trip, v, filters);
        // Same trip within ten minutes (another cuisine tried, a friend added): reuse it.
        const answer = reuse ? await remember(fetcher, `route|${path}|${JSON.stringify(params)}|${params.date ? '' : Math.floor(Date.now() / 600_000)}`, 10 * 60_000, () => amap(path, params, mode, fetcher, signal)) : await amap(path, params, mode, fetcher, signal);
        let route = normalizeRoute(answer, mode, p.id, v.id);
        // A walk much longer than the straight line may mean the entrance point sits across a river or fence:
        // try the venue's own point once (one extra call, only in this case) and keep the faster walk.
        if (mode === 'walking' && route.status === 'ok' && route.distanceMeters !== null && v.entrance && walkDetour(p.point, v.entrance, route.distanceMeters)) {
          try {
            const alt = routeRequest(trip, { ...v, entrance: null }, filters);
            const second = normalizeRoute(await amap(alt.path, alt.params, mode, fetcher, signal), mode, p.id, v.id);
            if (second.status === 'ok' && second.durationSeconds !== null && route.durationSeconds !== null && second.durationSeconds < route.durationSeconds) route = second;
          } catch { /* keep the first route */ }
        }
        const d = mode === 'walking' && route.status === 'ok' && route.distanceMeters !== null ? walkDetour(p.point, v.entrance ?? v.point, route.distanceMeters) : null;
        routes.push({ ...route, mode, autoWalk: mode !== p.mode, ...(d ? { detour: d } : {}) });
      } catch (error) {
        routes.push({ participantId: p.id, venueId: v.id, status: 'error', durationSeconds: null, distanceMeters: null, legs: [], message: error instanceof AppError ? error.message : 'Route could not be calculated.' });
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker(), worker()]); return routes;
}
const inShanghai = (pt: Point) => pt[0] >= 120.8 && pt[0] <= 122 && pt[1] >= 30.7 && pt[1] <= 31.9;
/** Type-ahead for starting points. Results near `near` (the map centre) rank first; when the type-ahead service finds
 *  little, a keyword search of Shanghai fills in (it knows shop and building names much better). */
export async function suggestPlaces(query: string, fetcher: typeof fetch = fetch, signal?: AbortSignal, near?: Point) {
  const tipParams: Record<string, string> = { keywords: query, city: '021', citylimit: 'true', datatype: 'all' };
  if (near) tipParams.location = near.join(',');
  const data = await amap('/v3/assistant/inputtips', tipParams, 'suggest', fetcher, signal);
  let found = normalizePlaces({ pois: (Array.isArray(data.tips) ? data.tips : []).map((tip: any, i: number) => ({ ...tip, id: `suggest-${i}`, type: tip.typecode || '' })) }, '').filter(p => inShanghai(p.point));
  if (found.length < 3) {
    const more = await amap('/v5/place/text', { keywords: query, region: '上海市', city_limit: 'true', page_size: '8', page_num: '1', ...(near ? { location: near.join(',') } : {}) }, 'places', fetcher, signal)
      .then(d => normalizePlaces(d, '').filter(p => inShanghai(p.point))).catch(() => [] as Venue[]);
    const seen = new Set(found.map(p => `${p.name}|${p.point.join(',')}`));
    found = [...found, ...more.filter(p => !seen.has(`${p.name}|${p.point.join(',')}`))];
  }
  // The station or place actually named comes first; station exits go last; otherwise the nearest first.
  const bare = (name: string) => name.replace(/[（(].*?[)）]/g, '').replace(/(地铁)?站$/u, '').trim();
  const wanted = bare(query.trim());
  const asksFor = /医院|诊所|口腔|银行|公司|酒店|宾馆|hospital|clinic|bank|hotel/iu.test(query);
  const rank = (p: Venue) => {
    const code = p.typecode ?? '', metro = code.startsWith('1505') || /[(（]地铁站/u.test(p.name), bus = code.startsWith('1507') || /[(（]公交站/u.test(p.name), same = bare(p.name) === wanted;
    if (/号口|出口|出入口|[东南西北]\d?门|停车场|售票/u.test(p.name)) return 6;                    // doors and car parks last
    if (bus) return 5;                                                                       // a bus stop is never what "地铁站" means
    if (same) return metro ? 0 : 1;
    if (!asksFor && /^(?:09|16|12|13|10)/.test(code)) return 4;                              // clinics, banks, offices, hotels only when asked for
    return metro || p.name.startsWith(wanted) || /^(?:1412|1101|1102|1907|1501|1502)/.test(code) ? 2 : 3;
  };
  const away = (p: { point: Point }) => near ? Math.hypot(p.point[0] - near[0], p.point[1] - near[1]) : 0;
  // "复旦" means the university and its station, not 复旦大学(枫林校区)-东区: among names that begin with the words typed, the shortest first.
  const extra = (p: Venue) => p.name.startsWith(wanted) ? bare(p.name).length : 99;
  found = found.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || (rank(a.p) === 2 ? extra(a.p) - extra(b.p) : rank(a.p) < 2 ? 0 : away(a.p) - away(b.p)) || a.i - b.i).map(x => x.p);
  return found.slice(0, 8).map(place => ({ name: place.name, address: place.address, point: place.point, type: place.type }));
}
