import { placeDetail, searchAround, searchPlaces, routeMatrix, usage, webReady } from './amap/client.ts';
import { eventVenue } from '../public/events.js';
import { fieldCoverage } from './amap/normalize.ts';
import { reservePlan } from './budget.ts';
import { demoRoutes, demoVenues } from './demo.ts';
import { foodQuery, isMealPlace, matchesCuisine, mentionsWords, searchAreas, transportAreas, shortlist } from './discovery.ts';
import { rankVenues } from './ranking.ts';
import { smartCalls, smartPlan } from './smart.ts';
import { AppError, planInput } from './validation.ts';
import type { Point, RankedVenue, Venue } from './types.ts';

export type ReachFilter = {
  jobId: string; overlap: 'ok' | 'empty' | 'inconclusive'; anchors: Point[];
  insideAll(point: Point): boolean; insideOf(point: Point): string[];
};

export function estimatePlanCalls(input: ReturnType<typeof planInput>, reach?: ReachFilter | null) {
  if (input.provider === 'demo') return 0;
  if (input.eventId) return input.participants.length;
  if (input.place) return input.participants.length + 1;
  if (input.smart && !reach) return smartCalls(input);
  if (reach?.overlap === 'ok' && reach.anchors.length) return reach.anchors.length + input.participants.length * input.candidateLimit;
  const areas = input.areaMode === 'group' ? searchAreas(input.participants, input.radius) : [input.center];
  const hubs = input.areaMode === 'group' && areas.length > 1 && input.participants.some(p => p.mode === 'transit');
  return areas.length + (hubs ? 1 : 0) + input.participants.length * input.candidateLimit;
}

/** The place itself with hours, price and photos when Gaode has them; a point on the map stays just a point. */
export async function chosenVenue(want: { id: string; name: string; point: Point }, live: boolean, fetcher = fetch, signal?: AbortSignal): Promise<Venue> {
  if (live && (want.point[0] < 120.8 || want.point[0] > 122 || want.point[1] < 30.7 || want.point[1] > 31.9)) throw new AppError('This version supports Shanghai only.');
  const bare: Venue = { id: want.id, name: want.name, type: '', point: want.point, address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source: live ? 'amap' : 'synthetic' };
  if (live && !want.id.startsWith('pin-')) try { return await placeDetail(want.id, fetcher, signal) ?? bare; } catch (error) { if (signal?.aborted || (error instanceof AppError && /LIMIT|QUOTA/.test(error.code))) throw error; }
  return bare;
}

/** Extra calls held (when the budget has room) so a slow Gaode request can be retried once. */
export const RETRY_ALLOWANCE = 2;

export async function planMeeting(input: ReturnType<typeof planInput>, signal?: AbortSignal, fetcher = fetch, reach: ReachFilter | null = null) {
  const { provider, participants: people, constraints, radius, objective, areaMode, candidateLimit, widen } = input;
  const query = foodQuery(constraints.cuisine, widen);
  // With a shared reach area, search around points inside it instead of around the friends.
  const filtering = reach?.overlap === 'ok';
  let areas = filtering && reach!.anchors.length ? reach!.anchors : areaMode === 'group' ? searchAreas(people, radius) : [input.center];
  const live = provider === 'live';
  if (live && !webReady()) throw new AppError('Gaode Web Service is off.', 503, 'NOT_CONFIGURED');
  if (live && [...areas, ...people.map(p => p.point)].some(([x,y]) => x < 120.8 || x > 122 || y < 30.7 || y > 31.9)) {
    throw new AppError('This version supports Shanghai only.');
  }
  // An event: one fixed place, no search. The result has the same shape, so routes, votes and sharing work as usual.
  if (input.eventId) {
    const venue = eventVenue(input.eventId) as Venue | null;
    if (!venue) throw new AppError('This event is over or no longer listed.', 404, 'EVENT_GONE');
    const go = async () => {
      const routes = live ? await routeMatrix(people, [venue], constraints, fetcher, signal) : demoRoutes(people, [venue]);
      const ranked = rankVenues([venue], people, routes, constraints, objective, live ? new Date() : undefined);
      return { query: { kind: query.kind, domain: 'activity' as const, label: '', exact: true }, code: ranked.every(r => r.maxSeconds === null) ? 'NO_ROUTES' : ranked.every(r => !r.eligible) ? 'NO_ELIGIBLE_PLACE' : null,
        selection: { method: 'event', transitAreas: 0, maxProviderCalls: estimatePlanCalls(input) }, provider, generatedAt: new Date().toISOString(), people, center: venue.point, areas: [], radius, constraints, objective, areaMode,
        ranked, coverage: fieldCoverage([venue]), found: 1, evaluated: 1, keywordMiss: false, excludedByCuisine: 0, excludedByKnownBudget: 0, usage: { ...usage },
        notes: ['Event details come from the linked page. Check the time and price there before you go.'], reach: null, eventId: input.eventId };
    };
    return live ? reservePlan(estimatePlanCalls(input), go, RETRY_ALLOWANCE) : go();
  }
  // A place the group already chose: its details, then everybody's route. Food, budget and "fair" do not matter here, hours do.
  if (input.place) {
    const want = input.place, asked = { ...constraints, cuisine: '', budget: null };
    if (live && (want.point[0] < 120.8 || want.point[0] > 122 || want.point[1] < 30.7 || want.point[1] > 31.9)) throw new AppError('This version supports Shanghai only.');
    const go = async () => {
      const venue = await chosenVenue(want, live, fetcher, signal);
      const routes = live ? await routeMatrix(people, [venue], asked, fetcher, signal, true) : demoRoutes(people, [venue]);
      const ranked = rankVenues([venue], people, routes, asked, objective, live ? new Date() : undefined);
      return { query: { kind: query.kind, domain: 'food' as const, label: venue.name, exact: true }, code: ranked.every(r => r.maxSeconds === null) ? 'NO_ROUTES' : null, place: { id: venue.id, name: venue.name, point: venue.point },
        selection: { method: 'chosen', transitAreas: 0, maxProviderCalls: estimatePlanCalls(input) }, provider, generatedAt: new Date().toISOString(), people, center: venue.point, areas: [], radius, constraints: asked, objective, areaMode,
        ranked, coverage: fieldCoverage([venue]), found: 1, evaluated: 1, keywordMiss: false, excludedByCuisine: 0, excludedByKnownBudget: 0, usage: { ...usage },
        notes: ['The group chose this place itself. Where2Meet only shows how everybody gets there.', 'Price, rating and hours come from Gaode listings. Table availability needs confirmation.'], reach: null };
    };
    return live ? reservePlan(estimatePlanCalls(input), go, RETRY_ALLOWANCE) : go();
  }
  if (live && input.smart && !reach) return reservePlan(estimatePlanCalls(input), () => smartPlan(input, fetcher, signal), RETRY_ALLOWANCE);
  async function run() {
    const pages: Venue[][] = [];
    let partialSearch = false;
    let transitAreas = 0;
    if (live && !filtering && areaMode === 'group' && areas.length > 1 && people.some(p => p.mode === 'transit')) {
      // Station-aware areas are an improvement, not a requirement: if Gaode is slow here, keep the plain areas.
      try {
        const stations = await searchAround(areas[0], '150500', 5000, 20, fetcher, signal);
        const nextAreas = transportAreas(areas, stations, people, radius);
        transitAreas = nextAreas === areas ? 0 : 1;
        areas = nextAreas;
      } catch (error) { if (signal?.aborted || (error instanceof AppError && error.code === 'CALL_LIMIT')) throw error; }
    }
    if (live) {
      // One slow search area must not sink the whole plan; fail only if every area failed.
      let lastError: unknown = null;
      for (const area of areas) {
        try { pages.push(await searchPlaces(area, radius, constraints, fetcher, signal, widen)); }
        catch (error) { if (signal?.aborted || (error instanceof AppError && error.code === 'CALL_LIMIT')) throw error; lastError = error; }
      }
      if (!pages.length && lastError) throw lastError;
      if (lastError) partialSearch = true;
    } else {
      pages.push(demoVenues);
    }
    const byId = new Map(pages.flat().map(v => [v.id, v]));
    const unique = [...byId.values()];
    // Safety net: "somewhere to eat" never means a coffee shop, tea house, bakery or ice-cream shop, unless the
    // request is about one of those (then it has a category code and is matched below).
    const mealOnly = (v: Venue) => v.source !== 'amap' || isMealPlace(v);
    const categoryMatches = unique.filter(v => matchesCuisine(v, constraints.cuisine) && (query.codes || query.domain === 'activity' || mealOnly(v)));
    const exactMatches = categoryMatches.filter(v => mentionsWords(v, foodQuery(constraints.cuisine).keyword));
    const keywordMiss = Boolean(constraints.cuisine && !exactMatches.length);
    // Broadening keeps the category when it is known; for unknown wording it widens to meal places only.
    const cuisineMatches = widen ? (query.codes ? categoryMatches : query.domain === 'activity' ? categoryMatches.filter(v => v.source !== 'amap' || !/^05/.test(v.typecode ?? '')) : unique.filter(mealOnly)) : exactMatches;
    const affordable = cuisineMatches.filter(v => constraints.budget === null || v.cost === null || v.cost <= constraints.budget);
    const inside = filtering ? affordable.filter(v => reach!.insideAll(v.point)) : affordable;
    const allowed = new Set(inside.map(v => v.id));
    const candidates = shortlist(pages.map(page => page.filter(v => allowed.has(v.id)).map(v => byId.get(v.id)!)), people, candidateLimit, objective);
    const routes = live ? await routeMatrix(people, candidates, constraints, fetcher, signal) : demoRoutes(people, candidates);
    const notes = live ? [
      'Up to 20 places per area. Transit stations and mode-aware geometry guide discovery; Gaode route times decide the final order.',
      'Price and hours come from place listings. Table availability needs confirmation.',
    ] : ['Places and routes are fictional. The search radius does not apply in the demo.'];
    if (constraints.cuisine) notes.push(query.domain === 'activity' ? 'Activities use Gaode leisure categories. Other requests use keyword matching.' : 'Recognized cuisines use Gaode categories. Other requests use keyword matching.');
    if (keywordMiss) notes.unshift('No verified matches for the original food request in the searched listings.');
    if (partialSearch) notes.unshift('Gaode did not answer for one search area, so fewer places were compared this time.');
    if (live && constraints.date) notes.push('Departure date and time are sent for transit. Future accuracy is unverified.');
    const ranked = rankVenues(candidates, people, routes, constraints, objective, live ? new Date() : undefined);
    const code = !cuisineMatches.length ? 'NO_FOOD_MATCH' : !affordable.length ? 'OVER_BUDGET' : !allowed.size ? 'NONE_IN_REACH_AREA'
      : ranked.every(r => r.maxSeconds === null) ? 'NO_ROUTES'
      : ranked.every(r => !r.eligible) ? 'NO_ELIGIBLE_PLACE' : null;
    return { query: {kind: query.kind, domain: query.domain, label: query.label, exact: query.exact}, code,
      selection: {method: 'transport-and-mode-diversity', transitAreas, maxProviderCalls: estimatePlanCalls(input, reach)}, provider, generatedAt: new Date().toISOString(), people, center: areas[0], areas: live ? areas : [], radius, constraints, objective,
      ranked, coverage: fieldCoverage(unique),
      found: unique.length, evaluated: candidates.length, keywordMiss, excludedByCuisine: unique.length - cuisineMatches.length,
      excludedByKnownBudget: cuisineMatches.length - affordable.length, usage: {...usage}, notes,
      reach: reach ? reachSummary(reach, ranked, people, constraints.maxMinutes, affordable.length - inside.length) : null };
  }
  return live ? reservePlan(estimatePlanCalls(input, reach), run, RETRY_ALLOWANCE) : run();
}

type Person = ReturnType<typeof planInput>['participants'][number];
/** Separates three facts per venue: inside the estimated zones, real route time vs limit, opening status. */
function reachSummary(reach: ReachFilter, ranked: RankedVenue[], people: Person[], groupLimit: number | null, excludedOutside: number) {
  const venues = ranked.map(r => ({ venueId: r.venue.id, insideAll: reach.insideAll(r.venue.point), insideOf: reach.insideOf(r.venue.point) }));
  if (reach.overlap === 'ok') return { jobId: reach.jobId, overlap: 'ok', filtered: true, excludedOutside, venues, compromise: [], excludedClosed: [],
    notes: ['Search was limited to places inside everyone\'s estimated zone. Only a limited shortlist was checked, so other places inside the area may exist.'] };
  // Venues known to be closed (or otherwise infeasible apart from time) are not offered as time compromises.
  const closed = ranked.filter(r => r.open?.status === 'closed').map(r => r.venue.id);
  const options = ranked.filter(r => r.open?.status !== 'closed').map(r => {
    const inZones = reach.insideOf(r.venue.point);
    const evidence = people.map(p => {
      const route = r.routes.find(x => x.participantId === p.id);
      const minutes = route?.status === 'ok' && route.durationSeconds != null ? Math.ceil(route.durationSeconds / 60) : null;
      return { personId: p.id, insideZone: inZones.includes(p.id), routeMinutes: minutes, limit: p.maxMinutes ?? groupLimit };
    });
    const changes = evidence.filter(e => e.routeMinutes === null || (e.limit != null && e.routeMinutes > e.limit))
      .map(e => ({ personId: e.personId, fromMinutes: e.limit, toMinutes: e.routeMinutes }));
    const known = changes.every(c => c.toMinutes !== null);
    const extra = known ? changes.reduce((s, c) => s + (c.toMinutes! - (c.fromMinutes ?? c.toMinutes!)), 0) : null;
    return { venueId: r.venue.id, name: r.venue.name, changes, extraMinutesTotal: extra, complete: known,
      zoneDisagrees: evidence.filter(e => !e.insideZone && e.routeMinutes !== null && (e.limit == null || e.routeMinutes <= e.limit)).map(e => e.personId),
      evidence, open: r.open ?? null };
  }).filter(o => o.changes.length || o.zoneDisagrees.length)
    .sort((a, b) => Number(!a.complete) - Number(!b.complete) || (a.extraMinutesTotal ?? 0) - (b.extraMinutesTotal ?? 0) || a.changes.length - b.changes.length)
    .slice(0, 3);
  return { jobId: reach.jobId, overlap: reach.overlap, filtered: false, excludedOutside: 0, venues, compromise: options, excludedClosed: closed,
    notes: [reach.overlap === 'empty' ? 'The estimated zones do not overlap. Options below use real routes to the places we checked; nothing changes until you accept one.'
      : 'No shared point was found in the estimated zones, but they could not be proven separate. Options below use real routes; nothing changes until you accept one.',
      'Only a limited shortlist was checked; this is not a global optimum.', ...(closed.length ? ['Places known to be closed at arrival are not offered as compromises.'] : [])] };
}
