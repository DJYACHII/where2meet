import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { claimCall, fetchPayload, findByName, homeTrip, routeMatrix, searchAround, suggestPlaces, usage, webReady } from './amap/client.ts';
import { photoUrl } from './amap/normalize.ts';
import { createAssets } from './assets.ts';
import { budgets, openBudget, reservePlan } from './budget.ts';
import { callSummary, openCalls } from './calls.ts';
import { demoCenter, demoParticipants, demoRoutes } from './demo.ts';
import { explain } from './explain.ts';
import { addFriend, answerRequest, deleteFriendAccount, dismissInvite, enterMeet, friendsView, inviteFriends, lookupCode, newInviteCode, newRecoveryCode, openFriends, recoverFriend, registerFriend, removeFriend, renameFriend, requestFriend, shareToFriends, stopShareToFriends } from './friends.ts';
import { dictionaryIntent, knownPlace, nearText, splitArea } from './intent.ts';
import { aiReady, parseWithQwen, placeNameToChinese, suggestForGroup } from './parser.ts';
import { chosenVenue, estimatePlanCalls, planMeeting, RETRY_ALLOWANCE } from './planner.ts';
import { mockProvider, qianyuGeometry, qianyuProvider } from './qianyu/provider.ts';
import { createReachService } from './qianyu/service.ts';
import { quickParse } from './quickparse.ts';
import { checkRequestRate, clientAddress, createRequestLimits, reserveClientCalls } from './request-limits.ts';
import { changeGoal, createRoom, getRoom, joinRoom, liveTag, openRooms, planRoom, react, reroute, say, shareLocation, stopSharing, suggestFromChat, updatePeople, vote } from './rooms.ts';
import { AppError, object, participant, planInput, point as parsePoint, text } from './validation.ts';
import type { Participant, Venue } from './types.ts';
import { diagnosticSpend, diagnosticZone } from '../scripts/qianyu-diagnostic.ts';

const NO_CONSTRAINTS = { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' };

const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const publicDir = join(dirname(fileURLToPath(import.meta.url)), '../public');
const staticFiles = new Set(['index.html', 'styles.css', 'app.js', 'map.js', 'i18n.js', 'limits.js', 'favicon.svg', 'family.css', 'avatars.js', 'pins.js', 'events.js', 'trip.js', 'qrcode.js']);
const asset = createAssets(publicDir, staticFiles);
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const proxyPaths = new Set(['/v3/place/text', '/v3/place/around', '/v3/place/detail', '/v5/place/text', '/v5/place/around', '/v5/place/detail', '/v3/direction/reachcircle', '/v3/direction/walking', '/v3/direction/driving', '/v3/direction/transit/integrated', '/v5/direction/walking', '/v5/direction/driving', '/v5/direction/transit/integrated']);

type ReachService = ReturnType<typeof createReachService>;
const EXAMPLES_DIR = fileURLToPath(new URL('./examples/qianyu/', import.meta.url));
/** A real Qianyu run saved with the release. Only exact bundled ids resolve; nothing is called or charged. */
function bundledExample(id: string) {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(id)) throw new AppError('Saved job not found.', 404);
  let job, plan = null;
  try { job = JSON.parse(readFileSync(`${EXAMPLES_DIR}${id}.json`, 'utf8')); } catch { throw new AppError('Saved job not found.', 404); }
  try { plan = JSON.parse(readFileSync(`${EXAMPLES_DIR}${id}-plan.json`, 'utf8')); } catch { /* no venue check saved */ }
  return { ...job, plan };
}
export function reachFromEnv(file?: string, diagnosticDir?: string): ReachService {
  const key = process.env.QIANYU_API_KEY;
  const on = process.env.QIANYU_LIVE === 'true';
  // Result geometry verified from the one-zone diagnostic (polygonFormat 'lnglat_semicolon').
  // Spending still needs QIANYU_LIVE=true, a key, and a pilot ceiling > 0 (default 0).
  const liveBlocked = !on ? 'DISABLED' : !key ? 'NOT_CONFIGURED' : null;
  let seed: NonNullable<Parameters<typeof createReachService>[0]['seed']> = [];
  try { const z = diagnosticDir ? diagnosticZone(diagnosticDir) : null; if (z) seed = [{ ...z.input, rings: z.rings, fetchedAt: z.capturedAt, providerTaskId: z.taskId }]; } catch { /* unreadable diagnostic: no seed */ }
  const num = (name: string, fallback: number) => { const v = Number(process.env[name] ?? fallback); if (!Number.isSafeInteger(v) || v < 0) throw new Error(`Invalid ${name}`); return v; };
  return createReachService({ mock: mockProvider(), live: on && key ? qianyuProvider({ key, extractGeometry: qianyuGeometry, timeoutMs: 600000 }) : null, liveBlocked, file, seed,
    rawDir: diagnosticDir ? join(diagnosticDir, '.meetpoint-qianyu-raw') : undefined, jobsDir: diagnosticDir ? join(diagnosticDir, '.meetpoint-qianyu-jobs') : undefined,
    pilotCredits: num('QIANYU_PILOT_CREDITS', 0), dailyCredits: num('QIANYU_DAILY_CREDITS', 1000), ipDailyZones: num('QIANYU_IP_DAILY_ZONES', 4),
    publicLive: process.env.QIANYU_PUBLIC_LIVE === 'true', cacheHours: num('QIANYU_CACHE_HOURS', 24),
    externalSpend: diagnosticDir ? () => diagnosticSpend(diagnosticDir) : undefined });
}
function caller(req: IncomingMessage) {
  const address = clientAddress(req);
  const local = ['127.0.0.1', '::1'].includes(address) && !req.headers['x-forwarded-for'];
  return { id: createHash('sha256').update(address).digest('hex').slice(0, 24), local };
}

function respond(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value));
}
async function body(req: IncomingMessage) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new AppError('Use application/json.', 415);
  let size = 0; const chunks: Buffer[] = [];
  for await (const chunk of req) { size += chunk.length; if (size > 24000) throw new AppError('Request too large.', 413); chunks.push(chunk); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new AppError('Invalid JSON.'); }
}
function guard(req: IncomingMessage) {
  if (req.headers.origin) {
    let origin: URL;
    try { origin = new URL(req.headers.origin); } catch { throw new AppError('Invalid request origin.', 403); }
    if (origin.host !== req.headers.host) throw new AppError('Requests are allowed only from this page.', 403);
  }
  checkRequestRate();
}
export function createApp(fetcher: typeof fetch = fetch, options: { reach?: ReachService; diagnosticDir?: string } = {}) {
  const diagnosticDirFor = options.diagnosticDir ?? null;
  const roomEpoch = randomUUID();
  const reach = options.reach ?? reachFromEnv();
  const limits = createRequestLimits();
  /** One person, one place, leaving now. */
  const routeNow = async (person: Participant, venue: Venue, demo: boolean) => {
    if (demo) return demoRoutes([person], [venue])[0];
    if (!webReady()) throw new AppError('Live Gaode data is off.', 503, 'NOT_CONFIGURED');
    return (await reserveClientCalls(1, () => reservePlan(1, () => routeMatrix([person], [venue], NO_CONSTRAINTS, fetcher, undefined, true))))[0];
  };
  return createServer(async (req, res) => {
    try { await limits.run(req, async () => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' https://*.amap.com https://*.autonavi.com https://*.alicdn.com 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.amap.com https://*.autonavi.com https://*.alicdn.com; connect-src 'self' https://*.amap.com https://*.autonavi.com https://*.alicdn.com; worker-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'");
    try {
      const host = new URL(`http://${req.headers.host ?? ''}`).hostname;
      const publicHost = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).hostname : null;
      if (!['localhost', '127.0.0.1', '[::1]', publicHost].includes(host)) throw new AppError('This host is not allowed for this server.', 403);
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (req.method === 'GET' && url.pathname === '/api/health') return respond(res, 200, { ok: true, app: 'Where2Meet', version: VERSION });
      if (req.method === 'GET' && url.pathname === '/api/calls') return respond(res, 200, callSummary());
      if (req.method === 'GET' && url.pathname === '/api/config') return respond(res, 200, {
        liveReady: webReady(), mapReady: Boolean(process.env.AMAP_JS_KEY && process.env.AMAP_JS_SECURITY_CODE),
        jsKey: process.env.AMAP_JS_KEY && process.env.AMAP_JS_SECURITY_CODE ? process.env.AMAP_JS_KEY : null,
        aiReady: aiReady(), aiModel: aiReady() ? process.env.QWEN_MODEL : null,
        demoCenter, demoParticipants, usage, budgets: budgets(), maxCalls: Number(process.env.MAX_PROVIDER_CALLS ?? 100),
        qianyu: reach.config(caller(req).local),
      });
      if (req.method === 'GET' && url.pathname === '/api/reach/diagnostic') {
        // Local-only: the one real Qianyu zone already paid for, for checking map rendering. No provider call.
        guard(req);
        if (!caller(req).local) throw new AppError('Not available.', 404);
        const z = diagnosticDirFor ? diagnosticZone(diagnosticDirFor) : null;
        if (!z) throw new AppError('No diagnostic zone captured.', 404, 'NO_DIAGNOSTIC');
        return respond(res, 200, { label: "People's Square · walking 15 min (real Qianyu result)", ...z, source: 'qianyu' });
      }
      const saved = url.pathname.match(/^\/api\/reach\/saved\/([A-Za-z0-9_-]{8,40})$/);
      if (saved && req.method === 'GET') {
        // Local-only replay of a finished live job saved on disk. No provider call.
        guard(req);
        // Visitors can open only the real runs bundled with the release (already paid for, no provider call).
        if (!caller(req).local) return respond(res, 200, bundledExample(saved[1]));
        try { return respond(res, 200, reach.savedJob(saved[1])); } catch { return respond(res, 200, bundledExample(saved[1])); }
      }
      if (req.method === 'POST' && url.pathname === '/api/reach/estimate') {
        guard(req); const who = caller(req);
        return respond(res, 200, reach.estimate(await body(req), who.id, who.local));
      }
      if (req.method === 'POST' && url.pathname === '/api/reach/jobs') {
        guard(req); const who = caller(req);
        const started = reach.start(await body(req), who.id, who.local);
        return respond(res, started.reused ? 200 : 202, started);
      }
      const reachJob = url.pathname.match(/^\/api\/reach\/jobs\/([A-Za-z0-9_-]{8,40})$/);
      if (reachJob && req.method === 'GET') { guard(req); return respond(res, 200, reach.get(reachJob[1], caller(req).id)); }
      if (url.pathname.startsWith('/_AMapService/')) {
        if (req.method !== 'GET') throw new AppError('Method not supported.', 405);
        guard(req);
        if (!process.env.AMAP_JS_KEY || !process.env.AMAP_JS_SECURITY_CODE) throw new AppError('Map is not configured yet.', 503);
        if (!webReady()) throw new AppError('Live APIs are off.', 503);
        const path = url.pathname.slice('/_AMapService'.length);
        if (!proxyPaths.has(path) && path !== '/v4/map/styles') throw new AppError('Unknown map service.', 404);
        const safeKey = process.env.AMAP_JS_KEY;
        if (url.searchParams.get('key') !== safeKey) throw new AppError('Invalid map key.', 403);
        const callback = url.searchParams.get('callback');
        if (callback && !/^[a-zA-Z_$][\w.$]{0,120}$/.test(callback)) throw new AppError('Invalid callback.', 400);
        // Map rendering proxy does not expose arbitrary upstream URLs or Web Service credentials.
        const upstream = new URL(path, path === '/v4/map/styles' ? 'https://webapi.amap.com' : 'https://restapi.amap.com');
        upstream.search = url.search;
        upstream.searchParams.set('key', safeKey);
        upstream.searchParams.set('jscode', process.env.AMAP_JS_SECURITY_CODE);
        claimCall('mapProxy');
        const result = await fetchPayload(upstream, {}, fetcher);
        // JSONP answers arrive labelled as JSON; with nosniff the browser would refuse to run them.
        const contentType = callback || /javascript/i.test(result.contentType) ? 'application/javascript; charset=utf-8' : 'application/json; charset=utf-8';
        res.writeHead(200, { 'Content-Type': contentType }); return res.end(result.body);
      }
      if (req.method === 'GET' && url.pathname === '/api/places/suggest') {
        guard(req);
        const query = text(url.searchParams.get('q') ?? '', 80);
        if (url.searchParams.get('city') && url.searchParams.get('city') !== '021') throw new AppError('This version supports Shanghai only.');
        if (query.length < 2) return respond(res, 200, []);
        const cancel = new AbortController();
        res.once('close', () => cancel.abort());
        const byName = url.searchParams.get('kind') === 'venue';
        const nearRaw = (url.searchParams.get('near') ?? '').split(',').map(Number);
        const near = nearRaw.length === 2 && nearRaw.every(Number.isFinite) && nearRaw[0] > 120.8 && nearRaw[0] < 122 && nearRaw[1] > 30.7 && nearRaw[1] < 31.9 ? [nearRaw[0], nearRaw[1]] as [number, number] : undefined;
        if (byName) return respond(res, 200, (await reserveClientCalls(1, () => reservePlan(1, () => findByName(query, near, fetcher, cancel.signal)))).map(v => ({ id: v.id, name: v.name, address: v.address, point: v.point, type: v.type, rating: v.rating ?? null, cost: v.cost, photo: v.photo ?? null })));
        return respond(res, 200, await reserveClientCalls(3, async () => {
          const foreign = !/[\u4e00-\u9fff]/.test(query), known = foreign ? knownPlace(query) : null;
          let found = await reservePlan(1, () => suggestPlaces(known ?? query, fetcher, cancel.signal, near));
          // Other English or Russian names ("Shanghai Library"): the model gives the Chinese name once; pinyin already works in Gaode.
          if (foreign && !known && (found.length < 2 || /\p{L}{3,}\s+\p{L}{3,}/u.test(query))) {
            const zh = await placeNameToChinese(query, fetcher);
            if (zh) { const more = await reservePlan(1, () => suggestPlaces(zh, fetcher, cancel.signal, near)), names = new Set(more.map(x => x.name)); found = [...more, ...found.filter(x => !names.has(x.name))].slice(0, 8); }
          }
          return found;
        }, 2));
      }
      if (req.method === 'POST' && url.pathname === '/api/parse') {
        guard(req); const input = object(await body(req));
        // Most sentences ("Korean, under ¥100, 30 min") are read instantly by rules; the model reads the rest, and the rules catch its failures.
        const { rest, guessed, ...rules } = quickParse(text(input.text, 1000)), area = splitArea(rest).area, other = area ? null : nearText(rest), { sure, intent } = dictionaryIntent(other ? other.rest : rest);
        const where = area ? ` ${area.zh}附近` : !other ? '' : /[\u4e00-\u9fff]/.test(other.place) ? ` ${other.place}附近` : ` near ${other.place}`; // the model returns the food only; the place must not get lost
        if (guessed && rules.time === '18:30') rules.time = intent.codes?.some(c => /^(?:14|11)/.test(c)) ? '14:00' : /咖啡|茶|早午餐|甜品|蛋糕/.test(intent.keyword) ? '15:00' : rules.time; // museums and coffee are not evening plans
        if (sure || !aiReady()) return respond(res, 200, { constraints: rules, source: 'rules', model: null });
        try {
          const read = await parseWithQwen(input.text, fetcher), c = read.constraints;
          return respond(res, 200, { ...read, constraints: { cuisine: c.cuisine ? `${c.cuisine}${where}`.slice(0, 80) : rules.cuisine, budget: c.budget ?? rules.budget, maxMinutes: c.maxMinutes ?? rules.maxMinutes, ...(c.date && c.time ? { date: c.date, time: c.time } : { date: rules.date, time: rules.time }) } });
        } catch { return respond(res, 200, { constraints: rules, source: 'rules', model: null }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/explain') {
        guard(req); return respond(res, 200, await explain(await body(req), fetcher));
      }
      if (req.method === 'POST' && url.pathname === '/api/home') {
        // Route home: Gaode's suggested transit route for each rider at the chosen time. Gaode's open API does not know
        // last-train times reliably (it can suggest metro at 01:30), so the UI never claims a train is still running.
        guard(req); const input = object(await body(req));
        const from = parsePoint(input.from);
        const date = typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : '';
        const time = typeof input.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input.time) ? input.time : '';
        if (!date || !time) throw new AppError('Give a date and time to leave.');
        const people = Array.isArray(input.people) ? input.people.slice(0, 5) : [];
        if (!people.length) throw new AppError('No friends to check.');
        const demo = input.provider === 'demo';
        if (!demo && !webReady()) throw new AppError('Live Gaode data is off.', 503, 'NOT_CONFIGURED');
        const hour = Number(time.slice(0, 2));
        const out = [];
        for (const p of people) {
          const id = text(p?.id ?? '', 20), mode = p?.mode;
          if (mode !== 'transit') { out.push({ id, status: 'own' }); continue; }
          if (demo) { out.push(hour >= 1 && hour < 5 ? { id, status: 'none', taxiFee: null } : { id, status: 'transit', minutes: 31, lines: ['Demo Line 2'], taxiFee: null }); continue; }
          try { out.push({ id, ...(await homeTrip(from, parsePoint(p.point), date, time, fetcher)) }); }
          catch { out.push({ id, status: 'error' }); }
        }
        return respond(res, 200, { date, time, people: out, demo });
      }
      if (req.method === 'POST' && url.pathname === '/api/after') {
        // After the meal: dessert/coffee, bar/KTV and parks within ~1 km of the chosen restaurant.
        guard(req); const input = object(await body(req));
        const at = parsePoint(input.point);
        if (input.provider === 'demo') {
          const near = (dx: number, dy: number) => [Number((at[0] + dx).toFixed(6)), Number((at[1] + dy).toFixed(6))];
          const demo = (kind: string, name: string, type: string, dx: number, dy: number, cost: number | null) => ({ kind, places: [{ id: `demo-${kind}`, name, type, point: near(dx, dy), distance: Math.round(Math.hypot(dx * 95000, dy * 111000)), cost, photo: null }] });
          return respond(res, 200, { at, demo: true, groups: [demo('sweet', '演示甜品站', '甜品店', .002, .001, 35), demo('night', '演示小酒馆', '酒吧', -.003, .002, 90), demo('walk', '演示滨江步道', '公园', .004, -.003, null)] });
        }
        if (!webReady()) throw new AppError('Live Gaode data is off.', 503, 'NOT_CONFIGURED');
        // Gaode tags some places with several categories (a salon can also be "购物"); keep only places whose main category fits.
        const kinds = [['sweet', '050500|050700|050900', '餐饮服务'], ['night', '080302|080304', '体育休闲服务'], ['walk', '110100', '风景名胜']] as const;
        const groups = [];
        for (const [kind, types, main] of kinds) groups.push({ kind, places: (await searchAround(at, types, 1000, 10, fetcher)).filter(v => v.type.startsWith(main)).slice(0, 4).map(v => ({ id: v.id, name: v.name, type: v.type, point: v.point, distance: v.distance, cost: v.cost, photo: v.photo ?? null })) });
        return respond(res, 200, { at, groups });
      }
      if (req.method === 'POST' && url.pathname === '/api/plan') {
        guard(req); const raw = await body(req); const input = planInput(raw);
        let filter = null;
        if (raw.reachJobId !== undefined && raw.reachJobId !== null) {
          const checked = reach.forPlan(text(raw.reachJobId, 40), caller(req).id, input.participants, input.constraints.maxMinutes, input.provider);
          filter = { jobId: checked.job.id, overlap: checked.job.overlap.status as 'ok' | 'empty' | 'inconclusive', anchors: checked.job.overlap.anchors ?? [],
            insideAll: checked.insideAll, insideOf: checked.insideOf };
        }
        const cancellation = new AbortController();
        res.once('close', () => cancellation.abort());
        const planned = await reserveClientCalls(estimatePlanCalls(input, filter), () => planMeeting(input, cancellation.signal, fetcher, filter), RETRY_ALLOWANCE);
        if (filter) reach.savePlan(filter.jobId, planned);
        return respond(res, 200, planned);
      }
      if (req.method === 'GET' && url.pathname === '/api/photo') {
        // A picture can only be drawn into the share card when it comes from our own address. Gaode listing photos only.
        guard(req); const src = photoUrl([{ url: url.searchParams.get('u') ?? '' }]);
        if (!src) throw new AppError('Unknown photo.', 400);
        const { body: bytes, contentType } = await fetchPayload(src, {}, fetcher, 8000, 6_000_000);
        if (!/^image\/(?:jpeg|png|webp)/i.test(contentType)) throw new AppError('Not a photo.', 502);
        res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': bytes.length, 'Cache-Control': 'public, max-age=86400' }); return res.end(bytes);
      }
      // "Update the route" on a trip without a group: one Gaode route, only when the person taps it.
      if (req.method === 'POST' && url.pathname === '/api/trip/route') {
        guard(req); const input = object(await body(req)), person = participant(input.participant), v = object(input.venue);
        const venue: Venue = { id: text(v.id, 80), name: '', type: '', point: parsePoint(v.point), entrance: v.entrance == null ? null : parsePoint(v.entrance), address: '', phone: null, cost: null, hours: null, distance: null, source: 'amap' };
        if ([person.point, venue.point].some(([x, y]) => x < 120.8 || x > 122.2 || y < 30.6 || y > 31.9)) throw new AppError('This version supports Shanghai only.');
        const route = await routeNow(person, venue, input.provider === 'demo');
        if (!route || route.status !== 'ok') throw new AppError('Gaode found no route from here.', 502, 'NO_ROUTE');
        return respond(res, 200, { route });
      }
      const roomPath = url.pathname.match(/^\/api\/rooms(?:\/([A-Za-z0-9_-]{1,32})(?:\/(join|people|plan|vote|react|live|route|goal|say|ai))?)?$/);
      if (roomPath) {
        const [, roomId, action] = roomPath;
        const token = typeof req.headers['x-room-token'] === 'string' ? req.headers['x-room-token'] : undefined;
        if (!roomId && req.method === 'POST') { guard(req); return respond(res, 201, createRoom(await body(req))); }
        if (roomId && !action && req.method === 'GET') {
          const room = getRoom(roomId);
          const tag = `"${roomEpoch}-${room.id}-${room.version}-${liveTag(room.id)}"`;
          res.setHeader('ETag', tag);
          if (req.headers['if-none-match'] === tag) { res.writeHead(304); return res.end(); }
          return respond(res, 200, room);
        }
        if (roomId && action === 'join' && req.method === 'POST') { guard(req); return respond(res, 200, joinRoom(roomId, await body(req))); }
        if (roomId && action === 'people' && req.method === 'PUT') { guard(req); return respond(res, 200, updatePeople(roomId, token, await body(req))); }
        if (roomId && action === 'live' && req.method === 'POST') { guard(req); return respond(res, 200, shareLocation(roomId, token, await body(req))); }
        if (roomId && action === 'route' && req.method === 'POST') { guard(req); return respond(res, 200, await reroute(roomId, token, await body(req), (person, venue) => routeNow(person, venue, venue.source === 'synthetic'))); }
        if (roomId && action === 'live' && req.method === 'DELETE') { guard(req); return respond(res, 200, stopSharing(roomId, token)); }
        if (roomId && action === 'react' && req.method === 'POST') { guard(req); return respond(res, 200, react(roomId, token, await body(req))); }
        if (roomId && action === 'say' && req.method === 'POST') { guard(req); return respond(res, 200, say(roomId, token, await body(req))); }
        if (roomId && action === 'goal' && req.method === 'POST') { guard(req); return respond(res, 200, await changeGoal(roomId, token, await body(req), want => webReady() ? reserveClientCalls(1, () => reservePlan(1, () => chosenVenue(want, true, fetcher))) : chosenVenue(want, false))); }
        if (roomId && action === 'ai' && req.method === 'POST') { guard(req); return respond(res, 200, await suggestFromChat(roomId, token, await body(req), (lines, lang) => suggestForGroup(lines, lang, fetcher))); }
        if (roomId && action === 'vote' && req.method === 'POST') { guard(req); return respond(res, 200, vote(roomId, token, await body(req))); }
        if (roomId && action === 'plan' && req.method === 'POST') {
          guard(req); const input = await body(req);
          const cancellation = new AbortController(); res.once('close', () => cancellation.abort());
          return respond(res, 200, await planRoom(roomId, token, input, plan => reserveClientCalls(estimatePlanCalls(plan), () => planMeeting(plan, cancellation.signal, fetcher), RETRY_ALLOWANCE)));
        }
        throw new AppError('Method not supported.', 405);
      }
      const friendPath = url.pathname.match(/^\/api\/friends(?:\/([a-z]+)(?:\/([A-Za-z0-9_-]{1,40}))?)?$/);
      if (friendPath) {
        const [, action, arg] = friendPath;
        const fid = typeof req.headers['x-friend-id'] === 'string' ? req.headers['x-friend-id'] : undefined;
        const ftoken = typeof req.headers['x-friend-token'] === 'string' ? req.headers['x-friend-token'] : undefined;
        guard(req);
        if (!action && req.method === 'POST') return respond(res, 201, registerFriend(await body(req)));
        if (action === 'recover' && req.method === 'POST') return respond(res, 200, recoverFriend(await body(req)));
        if (action === 'recovery' && req.method === 'POST') return respond(res, 200, newRecoveryCode(fid, ftoken));
        if (action === 'me' && req.method === 'GET') return respond(res, 200, friendsView(fid, ftoken));
        if (action === 'me' && req.method === 'PUT') return respond(res, 200, renameFriend(fid, ftoken, await body(req)));
        if (action === 'me' && req.method === 'DELETE') return respond(res, 200, deleteFriendAccount(fid, ftoken));
        if (action === 'lookup' && arg && req.method === 'GET') return respond(res, 200, lookupCode(arg));
        if (action === 'add' && req.method === 'POST') return respond(res, 200, addFriend(fid, ftoken, await body(req)));
        if (action === 'meet' && req.method === 'POST') return respond(res, 200, enterMeet(fid, ftoken, await body(req)));
        if (action === 'request' && req.method === 'POST') return respond(res, 200, requestFriend(fid, ftoken, await body(req)));
        if (action === 'answer' && req.method === 'POST') return respond(res, 200, answerRequest(fid, ftoken, await body(req)));
        if (action === 'remove' && arg && req.method === 'DELETE') return respond(res, 200, removeFriend(fid, ftoken, arg));
        if (action === 'code' && req.method === 'POST') return respond(res, 200, newInviteCode(fid, ftoken));
        if (action === 'invite' && !arg && req.method === 'POST') return respond(res, 200, inviteFriends(fid, ftoken, await body(req), roomId => { try { getRoom(roomId); return true; } catch { return false; } }));
        if (action === 'invite' && arg === 'dismiss' && req.method === 'POST') return respond(res, 200, dismissInvite(fid, ftoken, await body(req)));
        if (action === 'route' && req.method === 'POST') {
          // Route to a friend who is sharing their location with you, from where you are. One Gaode route.
          const input = object(await body(req));
          const f = friendsView(fid, ftoken).friends.find(x => x.id === text(input.friendId, 40));
          if (!f?.live) throw new AppError('This friend is not sharing a location right now.', 409, 'FRIEND_NOT_LIVE');
          if (!webReady()) throw new AppError('Live routes are not set up on this server.', 503, 'NOT_CONFIGURED');
          const from = parsePoint(input.from), mode = (['walking', 'transit', 'bicycling', 'driving', 'moped'] as const).find(m => m === input.mode) ?? 'transit';
          if ([from, f.live.point].some(([x, y]) => x < 120.8 || x > 122.2 || y < 30.6 || y > 31.9)) throw new AppError('Routes work inside Shanghai only for now.', 400, 'ROUTE_OUTSIDE');
          const person = { id: 'me', name: 'Me', point: from, mode } as Participant;
          const venue = { id: 'friend', name: f.name, type: '', point: f.live.point, address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source: 'amap' } as Venue;
          const [route] = await reserveClientCalls(1, () => reservePlan(1, () => routeMatrix([person], [venue], NO_CONSTRAINTS, fetcher)));
          if (!route || route.status !== 'ok') throw new AppError('No route found between you right now.', 404, 'NO_ROUTE');
          return respond(res, 200, { friendId: f.id, name: f.name, from, to: f.live.point, mode, minutes: route.durationSeconds === null ? null : Math.ceil(route.durationSeconds / 60), metres: route.distanceMeters, legs: route.legs });
        }
        if (action === 'live' && req.method === 'POST') return respond(res, 200, shareToFriends(fid, ftoken, await body(req)));
        if (action === 'live' && req.method === 'DELETE') return respond(res, 200, stopShareToFriends(fid, ftoken));
        throw new AppError('Method not supported.', 405);
      }
      if (url.pathname.startsWith('/api/')) throw new AppError('No such action.', 404);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new AppError('Method not supported.', 405);
      const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      if (!staticFiles.has(file)) throw new AppError('Page not found.', 404);
      const sent = await asset(file, url.searchParams.get('v'), String(req.headers['accept-encoding'] ?? ''));
      if (sent.keep) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream', Vary: 'Accept-Encoding', 'Content-Length': sent.body.length, ...(sent.encoding ? { 'Content-Encoding': sent.encoding } : {}) });
      res.end(req.method === 'HEAD' ? undefined : sent.body);
    } catch (error) {
      if (res.destroyed) return;
      const known = error instanceof AppError;
      respond(res, known ? error.status : 500, { error: known ? error.message : 'Request failed. Please try again.', code: known ? error.code : 'SERVER_ERROR' });
    }
    }); } catch (error) {
      if (!res.destroyed && !res.headersSent) {
        const known = error instanceof AppError;
        respond(res, known ? error.status : 500, {error: known ? error.message : 'Request failed.', code: known ? error.code : 'SERVER_ERROR'});
      }
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // One failed request must never take the site down for everyone. Only the kind of error is written, never its content.
  process.on('unhandledRejection', error => console.error('A background step failed:', error instanceof AppError ? error.code : error instanceof Error ? error.name : 'unknown'));
  const host = process.env.HOST || '127.0.0.1'; const port = Number(process.env.PORT || 4173);
  openBudget(fileURLToPath(new URL('../.meetpoint-usage.json', import.meta.url)));
  openCalls(fileURLToPath(new URL('../.meetpoint-calls.jsonl', import.meta.url)));
  openRooms(fileURLToPath(new URL('../.meetpoint-rooms.json', import.meta.url)));
  openFriends(fileURLToPath(new URL('../.meetpoint-friends.json', import.meta.url)));
  const root = fileURLToPath(new URL('..', import.meta.url));
  const server = createApp(fetch, { diagnosticDir: root, reach: reachFromEnv(fileURLToPath(new URL('../.meetpoint-qianyu.json', import.meta.url)), root) });
  server.on('error', () => { console.error('Could not start Where2Meet. Check that PORT in .env is free.'); process.exitCode = 1; });
  server.listen(port, host, () => console.log(`Where2Meet 约在哪: http://${host}:${port}\nDemo available. Live APIs: ${webReady() ? 'on' : 'off'}.`));
}
