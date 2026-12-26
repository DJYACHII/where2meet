// The search behind "Find a meeting place". One request, answered in full, so the browser never has to search twice:
// understand the wish -> look around the fairest middle point (popular places first) -> widen only if too little fits
// -> drop what is closed, wrong or poorly rated BEFORE spending route calls -> compare real Gaode trips.
import { findPlaces, routeMatrix, suggestPlaces, usage } from './amap/client.ts';
import { fieldCoverage } from './amap/normalize.ts';
import { isMealPlace } from './discovery.ts';
import { evidence, hasDish, knownPlace, nearText, splitArea, understand } from './intent.ts';
import { placeNameToChinese } from './parser.ts';
import type { Intent } from './intent.ts';
import { rankVenues } from './ranking.ts';
import { AppError } from './validation.ts';
import { openStatus } from '../public/hours.js';
import { CLOSING_MINUTES } from '../public/limits.js';
import type { Constraints, Participant, Point, Venue } from './types.ts';

const KM_X = 95, KM_Y = 111;
const km = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * KM_X, (a[1] - b[1]) * KM_Y);
/** Rough minutes for choosing WHICH places get real routes; never shown to anyone. Fitted to Gaode transit times in Shanghai. */
export function roughMinutes(p: Participant, to: Point) {
  const d = km(p.point, to);
  if (p.mode === 'walking') return d * 1.3 * 13;
  if (p.mode === 'bicycling') return 3 + d * 1.3 * 4.5;
  if (p.mode === 'moped') return 3 + d * 1.3 * 3.6;
  if (p.mode === 'driving') return 8 + d * 2.3;
  return d < 1.2 ? d * 1.3 * 13 : 10 + d * 2.9;
}
const hardship = (p: Participant, to: Point) => { const t = roughMinutes(p, to); return t + (p.maxMinutes ? Math.max(0, t - p.maxMinutes) * 2 : 0); };
export function groupCost(people: Participant[], to: Point, objective: 'fair' | 'total') {
  const all = people.map(p => hardship(p, to)), max = Math.max(...all), mean = all.reduce((a, b) => a + b, 0) / all.length;
  return objective === 'fair' ? max + mean * .1 : mean + max * .1;
}
/** The point where the hardest trip is easiest (or the total is lowest): a coarse grid over the group, then finer around the best cell. */
export function fairCentre(people: Participant[], objective: 'fair' | 'total'): Point {
  const xs = people.map(p => p.point[0]), ys = people.map(p => p.point[1]);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], best: Point = [(x0 + x1) / 2, (y0 + y1) / 2];
  for (let round = 0; round < 4; round++) {
    let low = groupCost(people, best, objective);
    for (let i = 0; i <= 16; i++) for (let j = 0; j <= 16; j++) {
      const at: Point = [x0 + (x1 - x0) * i / 16, y0 + (y1 - y0) * j / 16], c = groupCost(people, at, objective);
      if (c < low - 1e-9) { low = c; best = at; }
    }
    const w = (x1 - x0) / 8, h = (y1 - y0) / 8; [x0, x1, y0, y1] = [best[0] - w, best[0] + w, best[1] - h, best[1] + h];
  }
  return [Number(best[0].toFixed(6)), Number(best[1].toFixed(6))];
}
/** How far to look: a little for neighbours, up to 3 km for a group spread over the city. */
export function autoRadius(people: Participant[], centre: Point) {
  const spread = Math.max(...people.map(p => km(p.point, centre))), walking = people.some(p => p.mode === 'walking');
  return Math.round(Math.min(walking ? 1500 : 3000, Math.max(1200, spread * 350)));
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const nextDay = (d: string, n = 1) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const beijing = (now: Date) => { const s = new Date(now.getTime() + 8 * 3600e3).toISOString(); return { date: s.slice(0, 10), time: s.slice(11, 16) }; };
export function statusAt(v: Venue, date: string, time: string, travel: number) {
  const arrive = minutesOf(time) + Math.round(travel);
  return openStatus(v.hours, nextDay(date, Math.floor(arrive / 1440)), arrive % 1440).status;
}
/** Sensible times to try when "now" does not work: tonight's dinner, then lunch, then the afternoon after. */
function laterTimes(now: Date) {
  const { date, time } = beijing(now), m = minutesOf(time);
  return [['18:30', 1110], ['12:00', 720], ['14:00', 840]].map(([t, at]) => ({ date: m < Number(at) - 20 ? date : nextDay(date), time: String(t) }))
    .sort((a, b) => m >= 300 && m < 650 ? `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`) : 0);
}
const MEALS: [RegExp, string, number, number][] = [[/brunch|早午餐|бранч/iu, '11:00', 540, 840], [/breakfast|早餐|早饭|早点|завтрак/iu, '08:30', 330, 630], [/lunch|午饭|午餐|中饭|обед/iu, '12:00', 630, 810], [/dinner|晚饭|晚餐|ужин/iu, '18:30', 990, 1260]];
const brandOf = (name: string) => name.replace(/[（(·].*$/u, '').trim().toLowerCase();

/** Chains most people in Shanghai know and look for. It only helps a place to be compared at all; the order is still decided by the trips, and nobody can pay for it. */
const KNOWN = /寿司郎|滨寿司|藏寿司|元气寿司|将太无二|争鲜|鸟贵族|一兰|一风堂|温野菜|和民|左庭右院|海底捞|凑凑|湊湊|巴奴|呷哺|珮姐|朱光玉|楠火锅|小龙坎|大龙燚|捞王|八合里|鼎泰丰|外婆家|绿茶餐厅|西贝|太二|九毛九|南京大牌档|点都德|陶陶居|唐宫|费大厨|徐记海鲜|胖哥俩|小杨生煎|老盛昌|南翔馒头|绿波廊|老正兴|上海老饭店|姜虎东|权金城|本家|北木南|萨莉亚|必胜客|shake ?shack|five guys|蓝蛙|blue ?frog|wagas|新元素|云海肴|很久以前|木屋烧烤|丰茂烤串|% ?arabica|manner|m stand|seesaw|星巴克|喜茶|奈雪|霸王茶姬|哈根达斯|鲍师傅/iu;
export const wellKnown = (name: string) => KNOWN.test(name);
type Scored = { v: Venue; proof: 0 | 2 | 3; dish: boolean; minutes: number; closing?: boolean };
/** Fair first, then quality: a badly rated place has to be several minutes closer to get in. */
export function pick(list: Scored[], people: Participant[], limit: number, objective: 'fair' | 'total', budget: number | null, sameBrandOk: boolean, anyMeal = false, together = false) {
  const score = (s: Scored) => {
    const r = s.v.rating ?? null;
    return groupCost(people, s.v.point, objective) + (r === null ? 4 : Math.min(12, Math.max(0, 4.6 - r) * 8)) + (s.proof === 3 ? 0 : 3) + (s.dish ? 0 : 6) + (budget !== null && s.v.cost === null ? 4 : 0) + (budget === null && s.v.cost !== null ? Math.min(12, Math.max(0, s.v.cost - 250) / 50) : 0) + (s.v.hours ? 0 : 1) - (wellKnown(s.v.name) ? 6 : 0) + (s.closing ? CLOSING_MINUTES : 0)
      + (anyMeal && /^0503/.test(s.v.typecode ?? '') ? 10 : 0); // no wish at all: friends rarely cross the city for a burger chain
  };
  const queue = list.map(s => ({ ...s, score: score(s) })).sort((a, b) => a.score - b.score || a.v.id.localeCompare(b.v.id)), out: typeof queue = [];
  // Different brands and different corners first; relax step by step if there are not enough.
  for (const [apart, brands] of [[.15, true], [0, true], [0, false]] as const) for (const s of queue) {
    if (out.length >= limit) break;
    if (out.includes(s) || out.some(o => (!together && km(o.v.point, s.v.point) < apart) || (brands && !sameBrandOk && brandOf(o.v.name) === brandOf(s.v.name)))) continue;
    if (out.length >= 3 && s.score > out[0]!.score + 25) continue; // far worse than the best: better five good places than six
    out.push(s);
  }
  return out.map(s => s.v);
}
/** What else fits, without routes: shown as a list, so nothing Gaode found is hidden. Known and well rated first. */
export function others(list: Scored[], taken: Venue[], people: Participant[], objective: 'fair' | 'total') {
  const worth = (s: Scored) => groupCost(people, s.v.point, objective) - (wellKnown(s.v.name) ? 15 : 0) - ((s.v.rating ?? 4) - 4) * 10 + (s.proof === 3 ? 0 : 8) + (s.dish ? 0 : 8);
  return list.filter(s => !taken.some(v => v.id === s.v.id)).sort((a, b) => worth(a) - worth(b) || a.v.id.localeCompare(b.v.id)).slice(0, 18)
    .map(({ v }) => ({ id: v.id, name: v.name, type: v.type, point: v.point, address: v.address, rating: v.rating ?? null, cost: v.cost, photo: v.photo ?? null }));
}

export type SmartInput = { participants: Participant[]; constraints: Constraints; objective: 'fair' | 'total'; candidateLimit: number; areaMode: 'group' | 'manual'; center: Point; radius: number; now?: boolean; near?: string | null };
export const SEARCH_CALLS = 9;
export const smartCalls = (input: { participants: unknown[]; candidateLimit: number }) => SEARCH_CALLS + input.participants.length * input.candidateLimit;

export async function smartPlan(input: SmartInput, fetcher: typeof fetch = fetch, signal?: AbortSignal, clock = new Date()) {
  const { participants: people, objective, candidateLimit } = input, asked = input.constraints;
  if (people.some(p => p.point[0] < 120.8 || p.point[0] > 122 || p.point[1] < 30.7 || p.point[1] > 31.9)) throw new AppError('This version supports Shanghai only.');
  // Where: a place named in the sentence wins, then the place picked in the form, then the fair middle.
  let wish = asked.cuisine, named: { zh: string; en: string; point: Point } | null = null, unknownPlace: string | null = null;
  const elsewhere = splitArea(wish).area ? null : nearText(wish);
  if (elsewhere) {
    const foreign = !/[\u4e00-\u9fff]/.test(elsewhere.place), name = foreign ? knownPlace(elsewhere.place) ?? await placeNameToChinese(elsewhere.place, fetcher) ?? elsewhere.place : elsewhere.place;
    let found: Venue[] = []; try { found = await suggestPlaces(name, fetcher, signal); } catch (error) { if (signal?.aborted || (error instanceof AppError && /LIMIT|QUOTA|NOT_CONFIGURED/.test(error.code))) throw error; }
    wish = elsewhere.rest; // the place is never part of the food, even when Gaode does not know it
    if (found[0]) named = { zh: found[0].name, en: foreign ? elsewhere.place : found[0].name, point: found[0].point }; else unknownPlace = elsewhere.place;
  }
  const intent = { ...await understand(wish, fetcher) }; // a copy: answers are cached
  if (named) intent.area = named;
  else if (!intent.area && input.areaMode === 'manual') intent.area = { zh: input.near || '地图上的位置', en: input.near || 'your point', point: input.center };
  const fixed = intent.area?.point ?? null;
  const centre = fixed ?? fairCentre(people, objective), radius = fixed ? 1200 : autoRadius(people, centre);

  // --- look ---
  const seen = new Map<string, Venue>(); let failures = 0, tries = 0, lastError: unknown = null, reached = radius;
  const look = async (at: Point, r: number, what: Parameters<typeof findPlaces>[2]) => {
    tries++;
    try {
      const page = await findPlaces(at, r, what, fetcher, signal); for (const v of page) if (!seen.has(v.id)) seen.set(v.id, v);
      // A full first page around the main point means there is more: a busy mall has over 25 matching places.
      if (page.length >= 25 && at === centre && r === radius && what.keyword && !what.nearest && !what.page) for (const v of await findPlaces(at, r, { ...what, page: 2 }, fetcher, signal)) if (!seen.has(v.id)) seen.set(v.id, v);
    }
    catch (error) { if (signal?.aborted || (error instanceof AppError && /LIMIT|QUOTA|NOT_CONFIGURED/.test(error.code))) throw error; failures++; lastError = error; }
  };
  // Every search that is started is also waited for: an answer nobody waits for would stop the server when it fails.
  const searches = (at: Point, r: number, nearest = false, most = 2) => [
    ...(intent.keyword ? [{ keyword: intent.keyword, types: intent.types, nearest }] : []),
    ...(intent.codes || !intent.keyword ? [{ types: intent.codes?.join('|') ?? intent.types, nearest }] : []),
  ].slice(0, most).map(what => look(at, r, what));
  const drinkOrSweet = intent.codes?.some(c => /^050[5-9]/.test(c)) ?? false;
  const matching = (): Scored[] => {
    const all = [...seen.values()].map(v => ({ v, proof: evidence(v, intent), dish: hasDish(v, intent), minutes: Math.max(...people.map(p => roughMinutes(p, v.point))) }));
    return all.filter(s => s.proof > 0 && (!intent.any || isMealPlace(s.v)) && !(intent.domain === 'food' && !drinkOrSweet && !intent.brand && s.proof < 3 && !isMealPlace(s.v)));
  };
  // The time everything is judged by. Without a chosen time that is "now"; it may move to a sensible later time (see below).
  let when = asked.date && asked.time ? { date: asked.date, time: asked.time } : beijing(clock), shift: { date: string; time: string; reason: 'closed' | 'night' | 'meal' } | null = null;
  // "lunch", "dinner", "brunch": the word itself says when.
  const meal = MEALS.find(([p]) => p.test(asked.cuisine));
  if (meal && !(asked.date && asked.time) && !input.now) {
    const m = minutesOf(when.time), [, time, from, to] = meal;
    if (m < from || m > to) { when = { date: m < minutesOf(time) ? when.date : nextDay(when.date), time }; shift = { ...when, reason: 'meal' }; }
  }
  // Bars, KTV, night snacks: at night people go by taxi. Everything else waits for the metro (see settleTime).
  const nightlife = intent.codes?.some(c => c.startsWith('0803')) || /夜宵|酒|烧烤|livehouse|爵士/.test(intent.keyword);
  const metroClosed = (t: string) => minutesOf(t) >= 23 * 60 || minutesOf(t) < 5 * 60 + 20;
  const affordable = (s: Scored) => asked.budget === null || s.v.cost === null || s.v.cost <= asked.budget;
  const good = (s: Scored, at = when) => affordable(s) && (s.v.rating ?? 4) >= 3.4 && statusAt(s.v, at.date, at.time, s.minutes) !== 'closed';

  const spread = !fixed && Math.max(...people.map(p => km(p.point, centre))) > 6;
  const other = spread ? fairCentre(people, objective === 'fair' ? 'total' : 'fair') : null;
  await Promise.all([...searches(centre, radius), ...(other && km(other, centre) * 1000 > radius ? searches(other, radius, false, 1) : [])]);
  if (failures && failures === tries) throw lastError;

  // --- when --- nothing chosen: if the metro is asleep, or most matches are shut, plan for the next sensible time instead.
  const settleTime = () => {
    if ((asked.date && asked.time) || input.now || shift) return;
    const list = matching().filter(affordable), open = list.filter(s => good(s)).length, m = minutesOf(when.time), night = (m >= 22 * 60 + 40 || m < 5 * 60 + 20) && !nightlife && people.some(p => p.mode === 'transit');
    if (!list.length || (!night && open >= Math.min(3, list.length))) return;
    const options = laterTimes(clock).map(t => ({ ...t, open: list.filter(s => good(s, t)).length })), best = options.find(o => o.open >= Math.min(4, list.length)) ?? [...options].sort((a, b) => b.open - a.open)[0]!;
    if (best.open > open || night) { when = { date: best.date, time: best.time }; shift = { ...when, reason: night && open > 0 ? 'night' : 'closed' }; }
  };
  settleTime();

  // --- widen --- only when too little fits; the farther ring looks for the word itself, nearest first in the last step.
  const enough = () => matching().filter(s => good(s)).length;
  if (enough() < Math.min(4, candidateLimit)) {
    reached = fixed ? 3000 : Math.min(9000, radius * 3); await Promise.all(searches(centre, reached)); settleTime();
    if (enough() < 1 && !intent.any) { reached = 30000; await Promise.all(searches(centre, reached, true)); settleTime(); }
  }

  // --- choose ---
  const matched = matching(), cheap = matched.filter(affordable), open = cheap.filter(s => good(s));
  let pool = open.length >= Math.min(3, candidateLimit) ? open : open.length ? [...open, ...cheap.filter(s => !open.includes(s) && statusAt(s.v, when.date, when.time, s.minutes) !== 'closed')] : cheap;
  // Nothing proves itself by name: show what Gaode itself puts first for the word, and say so.
  const loose = !matched.length && !intent.brand && !intent.strict && Boolean(intent.keyword);
  if (loose) pool = [...seen.values()].slice(0, 8).filter(v => intent.domain === 'activity' ? !/^05/.test(v.typecode ?? '') || intent.types.includes('050') : isMealPlace(v)).map(v => ({ v, proof: 2 as const, dish: true, minutes: Math.max(...people.map(p => roughMinutes(p, v.point))) })).filter(s => affordable(s) && good(s)).slice(0, 3);
  const venues = pick(pool.map(s => ({ ...s, closing: statusAt(s.v, when.date, when.time, s.minutes) === 'closing' })), people, candidateLimit, objective, asked.budget, intent.brand, intent.any, Boolean(fixed));
  const times: Constraints = { ...asked, date: asked.date || shift ? when.date : '', time: asked.time || shift ? when.time : '' };
  const taxi = metroClosed(when.time) && people.some(p => p.mode === 'transit');
  const riders = taxi ? people.map(p => p.mode === 'transit' ? { ...p, mode: 'driving' as const } : p) : people;
  const routes = venues.length ? await routeMatrix(riders, venues, times, fetcher, signal, true) : [];
  const ranked = rankVenues(venues, people, routes, times, objective, clock);
  const failedRoutes = routes.filter(r => r.status === 'error').length;
  const code = !matched.length && !venues.length ? 'NO_FOOD_MATCH' : !venues.length ? cheap.length ? 'NO_ELIGIBLE_PLACE' : 'OVER_BUDGET' : ranked.every(r => r.maxSeconds === null) ? 'NO_ROUTES' : ranked.every(r => !r.eligible) ? 'NO_ELIGIBLE_PLACE' : null;
  const far = venues.length ? Math.min(...venues.map(v => km(v.point, centre))) : null;
  return {
    query: { kind: intent.codes ? 'category' : 'keyword', domain: intent.domain, label: asked.cuisine, exact: true }, code,
    smart: { keyword: intent.keyword, source: intent.source, any: intent.any, area: intent.area ? { zh: intent.area.zh, en: intent.area.en } : null, related: intent.related.slice(0, 4), loose: loose && venues.length > 0, matched: matched.length,
      radius: reached, nearestKm: far === null ? null : Number(far.toFixed(1)), widened: reached > radius && far !== null && far * 1000 > radius, shift, taxi: taxi && venues.length > 0, instead: intent.instead, unknownPlace, checkedFor: when, failedRoutes },
    selection: { method: 'fair-centre', transitAreas: 0, maxProviderCalls: smartCalls(input) }, provider: 'live' as const, generatedAt: new Date().toISOString(), people, center: centre, areas: [centre], radius: reached, constraints: times, objective, areaMode: input.areaMode,
    ranked, more: loose ? [] : others(pool, venues, people, objective), coverage: fieldCoverage([...seen.values()]), found: seen.size, evaluated: venues.length, keywordMiss: false, excludedByCuisine: seen.size - matched.length, excludedByKnownBudget: matched.length - cheap.length, usage: { ...usage },
    notes: [...(failures ? ['Gaode did not answer for one part of the search, so fewer places were compared this time.'] : []), ...(failedRoutes ? ['Some routes could not be calculated just now.'] : []),
      'Places are chosen around the fairest middle point, popular and well-rated ones first; real Gaode trip times decide the order.', 'Price, rating and hours come from Gaode listings. Table availability needs confirmation.'], reach: null,
  };
}
export type { Intent };
