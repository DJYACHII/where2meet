// Reach-zone jobs: free estimate -> explicit start (idempotent) -> poll.
// Budget rules (live only): credits are reserved and written to disk BEFORE a provider call, and are
// released only when we are certain nothing was charged. Unknown outcomes stay counted as spent.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Mode, Point } from '../types.ts';
import { AppError, object, point as parsePoint, text } from '../validation.ts';
import { intersectZones, inZone, type MultiPolygon, type Overlap } from './geometry.ts';
import { MODE_CODES, ProviderError, type Provider } from './provider.ts';

export const CREDITS_PER_ZONE = 250;
const ESTIMATE_TTL_MS = 10 * 60 * 1000;
const JOB_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_NEW_ZONES_PER_RUN = 5;
const dayKey = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());

export type Source = 'mock' | 'live';
type ZoneSpec = { personId: string; point: Point; mode: Mode; minutes: number };
type CacheEntry = { key: string; source: Source; input: { point: Point; mode: Mode; minutes: number; modeCode: number }; rings: MultiPolygon; fetchedAt: string; providerTaskId: string | null };
type Estimate = { id: string; caller: string; source: Source; hash: string; zones: ZoneSpec[]; expires: number; credits: number; jobId?: string };
export type ZoneState = { personId: string; mode: Mode; minutes: number; modeCode: number; caveat: string | null; source: 'qianyu' | 'cache' | 'mock';
  status: 'pending' | 'ok' | 'failed' | 'unsupported'; error?: string; fetchedAt?: string; rings: MultiPolygon };
export type Job = { id: string; caller: string; source: Source; estimateId: string; createdAt: number; zones: ZoneState[]; specs: ZoneSpec[];
  status: 'queued' | 'running' | 'done' | 'partial' | 'failed'; overlap: { status: 'pending' | 'ok' | 'empty' | 'inconclusive' | 'unavailable'; rings: MultiPolygon; cellMeters?: number; anchors?: Point[]; witness?: boolean };
  credits: { reserved: number; refunded: number; unknown: number }; reservedDay?: string };

export function zoneKey(source: Source, z: { point: Point; mode: Mode; minutes: number }) {
  return createHash('sha256').update(JSON.stringify([source, z.point[0], z.point[1], MODE_CODES[z.mode].code, z.minutes])).digest('hex').slice(0, 32);
}
function hashSpecs(source: Source, zones: ZoneSpec[]) {
  return createHash('sha256').update(JSON.stringify([source, zones.map(z => [z.personId, z.point, z.mode, z.minutes])])).digest('hex');
}

export type ReachOptions = {
  mock: Provider; live?: Provider | null; liveBlocked?: string | null; file?: string;
  dailyCredits?: number; pilotCredits?: number; ipDailyZones?: number; publicLive?: boolean; cacheHours?: number;
  /** Spend recorded outside this ledger (the one-zone diagnostic). Counted against both caps. */
  externalSpend?: () => { credits: number; day: string | null };
  /** Already-paid live zones to reuse (e.g. the diagnostic result). Subject to the same cache expiry. */
  /** Private folders (0700/0600) for raw paid results and finished live job snapshots. */
  rawDir?: string; jobsDir?: string;
  seed?: { point: Point; mode: Mode; minutes: number; rings: MultiPolygon; fetchedAt: string; providerTaskId: string | null }[];
};

export function createReachService(opts: ReachOptions) {
  const estimates = new Map<string, Estimate>();
  const jobs = new Map<string, Job>();
  const inflight = new Map<string, Promise<CacheEntry>>();
  const ipZones = new Map<string, { day: string; zones: number }>();
  type TaskRecord = { requestId: string; zoneKey: string; day: string; at: string; taskId?: string; taskType?: string; outcome?: 'ok' | 'failed-uncharged' | 'unknown' };
  let state = { day: dayKey(), dailyUsed: 0, pilotUsed: 0, unknownOutcomes: 0, cache: [] as CacheEntry[], tasks: [] as TaskRecord[] };
  if (opts.file) {
    try {
      const saved = JSON.parse(readFileSync(opts.file, 'utf8'));
      if (!Number.isSafeInteger(saved.pilotUsed) || !Number.isSafeInteger(saved.dailyUsed) || !Array.isArray(saved.cache)) throw new Error('Invalid Qianyu ledger');
      saved.tasks = Array.isArray(saved.tasks) ? saved.tasks : [];
      state = { ...state, ...saved };
      // Reservations that never settled (server stopped mid-task) were already counted as used: keep them.
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  }
  for (const z of opts.seed ?? []) {
    const key = zoneKey('live', z);
    if (!state.cache.some(c => c.key === key)) state.cache.push({ key, source: 'live', input: { point: z.point, mode: z.mode, minutes: z.minutes, modeCode: MODE_CODES[z.mode].code }, rings: z.rings, fetchedAt: z.fetchedAt, providerTaskId: z.providerTaskId });
  }
  const memoryCache = new Map<string, CacheEntry>(); // mock results are never persisted
  const persist = () => {
    if (!opts.file) return;
    writeFileSync(opts.file + '.tmp', JSON.stringify(state), { mode: 0o600 });
    renameSync(opts.file + '.tmp', opts.file);
  };
  const rollDay = () => { const d = dayKey(); if (d !== state.day) { state.day = d; state.dailyUsed = 0; persist(); } };
  const dailyCap = () => opts.dailyCredits ?? 1000;
  const pilotCap = () => opts.pilotCredits ?? 0;
  const cacheMs = () => (opts.cacheHours ?? 24) * 3600 * 1000;

  function cached(source: Source, key: string): CacheEntry | undefined {
    if (source === 'mock') return memoryCache.get(key);
    const hit = state.cache.find(c => c.key === key);
    if (hit && Date.now() - Date.parse(hit.fetchedAt) > cacheMs()) { state.cache = state.cache.filter(c => c !== hit); persist(); return undefined; }
    return hit;
  }
  function liveStatus(localCaller: boolean) {
    if (!opts.live) return opts.liveBlocked ?? 'NOT_CONFIGURED';
    if (opts.liveBlocked) return opts.liveBlocked;
    if (pilotCap() <= 0) return 'NO_PILOT_BUDGET';
    if (!localCaller && !opts.publicLive) return 'PUBLIC_CALLER';
    return null;
  }
  const external = () => { const x = opts.externalSpend?.() ?? { credits: 0, day: null }; return { pilot: x.credits, daily: x.day === state.day || x.day === null ? x.credits : 0 }; };
  const dailyUsed = () => state.dailyUsed + external().daily;
  const pilotUsed = () => state.pilotUsed + external().pilot;
  function budget() {
    rollDay();
    return { creditsPerZone: CREDITS_PER_ZONE, maxNewZonesPerRun: MAX_NEW_ZONES_PER_RUN,
      daily: { limit: dailyCap(), used: dailyUsed() }, pilot: { limit: pilotCap(), used: pilotUsed() }, unknownOutcomes: state.unknownOutcomes };
  }

  function parseSpecs(raw: unknown): ZoneSpec[] {
    if (!Array.isArray(raw) || raw.length < 2 || raw.length > 5) throw new AppError('Add 2 to 5 friends.');
    const zones = raw.map((r, i) => {
      const v = object(r);
      if (!Object.hasOwn(MODE_CODES, v.mode)) throw new AppError('Unknown travel mode.');
      if (!Number.isInteger(v.minutes) || v.minutes < 1 || v.minutes > 60) throw new AppError('Reach time must be 1 to 60 whole minutes.');
      const p = parsePoint(v.point);
      if (p[0] < 120.8 || p[0] > 122 || p[1] < 30.7 || p[1] > 31.9) throw new AppError('This version supports Shanghai only.');
      return { personId: text(v.id ?? `p${i}`, 20), point: p, mode: v.mode as Mode, minutes: v.minutes as number };
    });
    if (new Set(zones.map(z => z.personId)).size !== zones.length) throw new AppError('Friend IDs must be unique.');
    return zones;
  }

  function estimate(raw: unknown, caller: string, localCaller: boolean) {
    const v = object(raw);
    if (!['demo', 'live'].includes(v.provider)) throw new AppError('Unknown data source.');
    const source: Source = v.provider === 'live' ? 'live' : 'mock';
    const zones = parseSpecs(v.participants);
    if (source === 'live') { const blocked = liveStatus(localCaller); if (blocked) throw new AppError(liveMessage(blocked), 503, blocked); }
    prune();
    if (estimates.size > 2000) throw new AppError('Server is busy. Please retry later.', 429, 'RATE_LIMIT');
    const firstOf = new Map<string, string>();
    const items = zones.map(z => {
      const key = zoneKey(source, z);
      const hit = cached(source, key);
      const shared = !hit && inflight.has(key);
      const sameAs = firstOf.get(key) ?? null; // identical point/mode/minutes as an earlier friend: one task serves both
      if (!sameAs) firstOf.set(key, z.personId);
      const fresh = !hit && !shared && !sameAs;
      return { id: z.personId, mode: z.mode, minutes: z.minutes, modeCode: MODE_CODES[z.mode].code, caveat: MODE_CODES[z.mode].caveat,
        supported: true, cached: Boolean(hit), inProgress: shared, sameAs, credits: source === 'live' && fresh ? CREDITS_PER_ZONE : 0, fresh };
    });
    const newZones = items.filter(i => i.fresh).length;
    if (newZones > MAX_NEW_ZONES_PER_RUN) throw new AppError(`At most ${MAX_NEW_ZONES_PER_RUN} new zones per run.`, 400, 'QIANYU_RUN_CAP');
    const id = randomBytes(12).toString('base64url');
    const totalCredits = items.reduce((s, i) => s + i.credits, 0);
    const e: Estimate = { id, caller, source, hash: hashSpecs(source, zones), zones, expires: Date.now() + ESTIMATE_TTL_MS, credits: totalCredits };
    estimates.set(id, e);
    return { estimateId: id, expiresAt: new Date(e.expires).toISOString(), source, mock: source === 'mock', items: items.map(({ fresh, ...i }) => i), newZones, totalCredits,
      liveCreditsIfReal: newZones * CREDITS_PER_ZONE, budget: budget() };
  }

  function prune() {
    const now = Date.now();
    for (const [id, j] of jobs) if (now - j.createdAt > JOB_TTL_MS) jobs.delete(id);
    // An estimate keeps its idempotency pointer only while its job exists; expired ones go either way.
    for (const [id, e] of estimates) if (e.expires < now && (!e.jobId || !jobs.has(e.jobId))) estimates.delete(id);
  }
  function reserve(job: Job, caller: string, credits: number) {
    rollDay();
    if (dailyUsed() + credits > dailyCap()) throw new AppError('Daily Qianyu credit cap reached.', 429, 'QIANYU_BUDGET');
    if (pilotUsed() + credits > pilotCap()) throw new AppError('Pilot credit ceiling reached.', 429, 'QIANYU_BUDGET');
    const zones = credits / CREDITS_PER_ZONE;
    const ip = ipZones.get(caller);
    const used = ip && ip.day === state.day ? ip.zones : 0;
    if (used + zones > (opts.ipDailyZones ?? 4)) throw new AppError('Daily reach-zone limit for this IP reached.', 429, 'IP_CALL_LIMIT');
    state.dailyUsed += credits; state.pilotUsed += credits;
    persist(); // atomic on-disk reservation before any provider call
    ipZones.set(caller, { day: state.day, zones: used + zones });
    job.credits.reserved += credits; job.reservedDay = state.day;
  }
  /** Releases one zone's reservation; the daily counter is touched only if it is still the reservation's day. */
  function refund(job: Job) {
    rollDay();
    if (job.reservedDay === state.day) state.dailyUsed = Math.max(0, state.dailyUsed - CREDITS_PER_ZONE);
    state.pilotUsed = Math.max(0, state.pilotUsed - CREDITS_PER_ZONE); persist();
    job.credits.refunded += CREDITS_PER_ZONE;
  }

  function start(raw: unknown, caller: string, localCaller: boolean) {
    const v = object(raw);
    const e = estimates.get(text(v.estimateId ?? '', 40));
    if (!e || e.caller !== caller) throw new AppError('Estimate not found. Estimate again.', 404, 'ESTIMATE_STALE');
    if (e.jobId) return { jobId: e.jobId, reused: true }; // idempotent: double clicks get the same job
    if (e.expires < Date.now()) { estimates.delete(e.id); throw new AppError('Estimate expired. Estimate again.', 409, 'ESTIMATE_STALE'); }
    if (hashSpecs(e.source, e.zones) !== e.hash) throw new AppError('Estimate changed. Estimate again.', 409, 'ESTIMATE_STALE');
    if (e.source === 'live') { const blocked = liveStatus(localCaller); if (blocked) throw new AppError(liveMessage(blocked), 503, blocked); }
    const provider = e.source === 'live' ? opts.live! : opts.mock;
    const job: Job = { id: randomBytes(12).toString('base64url'), caller, source: e.source, estimateId: e.id, createdAt: Date.now(), specs: e.zones,
      zones: e.zones.map(z => ({ personId: z.personId, mode: z.mode, minutes: z.minutes, modeCode: MODE_CODES[z.mode].code, caveat: MODE_CODES[z.mode].caveat,
        source: e.source === 'mock' ? 'mock' : 'qianyu', status: 'pending', rings: [] })),
      status: 'queued', overlap: { status: 'pending', rings: [] }, credits: { reserved: 0, refunded: 0, unknown: 0 } };
    // One entry per unique zone key: cache hit, join an in-flight task, or ONE new paid task shared by every
    // friend with the same point/mode/minutes. New tasks are reserved up front, all or nothing.
    type Unit = { key: string; z: ZoneSpec; hit?: CacheEntry; shared?: Promise<CacheEntry>; fresh: boolean };
    const units = new Map<string, Unit>();
    for (const z of e.zones) {
      const key = zoneKey(e.source, z);
      if (units.has(key)) continue;
      const hit = cached(e.source, key), shared = hit ? undefined : inflight.get(key);
      units.set(key, { key, z, hit, shared, fresh: !hit && !shared });
    }
    const fresh = [...units.values()].filter(u => u.fresh);
    if (fresh.length > MAX_NEW_ZONES_PER_RUN) throw new AppError(`At most ${MAX_NEW_ZONES_PER_RUN} new zones per run.`, 400, 'QIANYU_RUN_CAP');
    // Never spend more than the user saw (e.g. a shared task failed since the estimate).
    if (e.source === 'live' && fresh.length * CREDITS_PER_ZONE > e.credits) { estimates.delete(e.id); throw new AppError('Cost changed since the estimate. Estimate again.', 409, 'ESTIMATE_STALE'); }
    if (e.source === 'live' && fresh.length) reserve(job, caller, fresh.length * CREDITS_PER_ZONE);
    e.jobId = job.id; jobs.set(job.id, job);
    prune();
    job.status = 'running';
    const results = new Map<string, Promise<CacheEntry>>();
    for (const u of units.values()) {
      if (u.hit) { results.set(u.key, Promise.resolve(u.hit)); continue; }
      if (u.shared) { results.set(u.key, u.shared); continue; }
      const { z, key } = u;
      // Live: requestId and receipt are written to the ledger so an unknown outcome can be reconciled by hand later.
      let record: TaskRecord | undefined;
      const hooks = e.source === 'live' ? {
        onRequestId(requestId: string) { record = { requestId, zoneKey: key, day: state.day, at: new Date().toISOString() }; state.tasks = [...state.tasks, record].slice(-500); persist(); },
        onReceipt(r: { taskId: string; taskType: string }) { if (record) { record.taskId = r.taskId; record.taskType = r.taskType; persist(); } },
        onRawResult(json: unknown) { if (opts.rawDir && record) privateWrite(opts.rawDir, `${record.requestId}.json`, { savedAt: new Date().toISOString(), input: { point: z.point, mode: z.mode, minutes: z.minutes }, receipt: { taskId: record.taskId, taskType: record.taskType }, response: json }); },
      } : undefined;
      const promise = provider.isochrone({ point: z.point, mode: z.mode, minutes: z.minutes }, undefined, hooks).then(r => {
        if (record) record.outcome = 'ok';
        const c: CacheEntry = { key, source: e.source, input: { point: z.point, mode: z.mode, minutes: z.minutes, modeCode: MODE_CODES[z.mode].code }, rings: r.rings, fetchedAt: new Date().toISOString(), providerTaskId: r.providerTaskId };
        if (e.source === 'mock') memoryCache.set(key, c); else { state.cache = [...state.cache.filter(x => x.key !== key), c].slice(-200); persist(); }
        return c;
      });
      inflight.set(key, promise);
      // Accounting happens once per unique task, never once per friend.
      promise.catch(error => {
        if (e.source !== 'live') return;
        if (error instanceof ProviderError && error.charged === 'no') { if (record) record.outcome = 'failed-uncharged'; refund(job); }
        else { if (record) record.outcome = 'unknown'; job.credits.unknown += CREDITS_PER_ZONE; state.unknownOutcomes++; persist(); }
      }).finally(() => inflight.delete(key));
      results.set(key, promise);
    }
    const tasks = e.zones.map(async (z, i) => {
      const zone = job.zones[i];
      const key = zoneKey(e.source, z), u = units.get(key)!;
      try {
        const entry = await results.get(key)!;
        if (e.source === 'live' && !u.fresh) zone.source = 'cache';
        zone.rings = entry.rings; zone.fetchedAt = entry.fetchedAt; zone.status = 'ok';
      } catch (error) {
        zone.status = 'failed';
        zone.error = error instanceof AppError && error.code ? error.code : 'QIANYU_FAILED';
      }
    });
    Promise.all(tasks).then(() => { finish(job); snapshot(job); });
    return { jobId: job.id, reused: false };
  }

  function snapshot(job: Job) {
    if (job.source !== 'live' || !opts.jobsDir) return;
    try { privateWrite(opts.jobsDir, `${job.id}.json`, { savedAt: new Date().toISOString(), ...view(job), specs: job.specs, reservedDay: job.reservedDay }); } catch { /* best effort */ }
  }
  function savedJob(id: string) {
    if (!opts.jobsDir || !/^[A-Za-z0-9_-]{8,40}$/.test(id)) throw new AppError('Saved job not found.', 404);
    let job, plan = null;
    try { job = JSON.parse(readFileSync(join(opts.jobsDir, `${id}.json`), 'utf8')); } catch { throw new AppError('Saved job not found.', 404); }
    try { plan = JSON.parse(readFileSync(join(opts.jobsDir, `${id}-plan.json`), 'utf8')); } catch { /* no venue check saved */ }
    return { ...job, plan };
  }
  /** Saves the venue/route check made with a live job, next to the job snapshot. */
  function savePlan(id: string, result: unknown) {
    const job = jobs.get(id);
    if (!job || job.source !== 'live' || !opts.jobsDir) return;
    try { privateWrite(opts.jobsDir, `${id}-plan.json`, { savedAt: new Date().toISOString(), result }); } catch { /* best effort */ }
  }
  function finish(job: Job) {
    const ok = job.zones.filter(z => z.status === 'ok');
    if (ok.length === job.zones.length) {
      let o: Overlap;
      try { o = intersectZones(ok.map(z => z.rings)); }
      catch { job.overlap = { status: 'unavailable', rings: [] }; job.status = 'failed'; return; }
      job.overlap = { status: o.status, rings: o.rings, cellMeters: o.cellMeters, anchors: o.anchors, witness: o.witness };
      job.status = 'done';
    } else {
      // Partial coverage never becomes an all-person overlap.
      job.overlap = { status: 'unavailable', rings: [] };
      job.status = ok.length ? 'partial' : 'failed';
    }
  }

  function get(id: string, caller: string) {
    const job = jobs.get(id);
    if (!job || job.caller !== caller) throw new AppError('Reach job not found.', 404, 'REACH_JOB_NOT_FOUND');
    return job;
  }
  function view(job: Job) {
    const done = job.zones.filter(z => z.status !== 'pending').length;
    return { jobId: job.id, status: job.status, source: job.source, mock: job.source === 'mock', received: done, total: job.zones.length,
      zones: job.zones.map(({ rings, ...z }) => ({ ...z, rings: z.status === 'ok' ? rings : [] })),
      overlap: job.overlap, credits: job.source === 'live' ? { ...job.credits, spentOrHeld: job.credits.reserved - job.credits.refunded } : null,
      notes: notesFor(job) };
  }

  /** Checks a finished job against the participants of a /api/plan request. */
  function forPlan(id: string, caller: string, people: { id: string; point: Point; mode: Mode; maxMinutes?: number | null }[], groupLimit: number | null, provider: 'demo' | 'live') {
    const job = get(id, caller);
    if ((provider === 'live') !== (job.source === 'live')) throw new AppError('This reach result is from a different data source.', 409, 'REACH_MISMATCH');
    if (job.status !== 'done') throw new AppError('Reach zones are not complete for everyone.', 409, 'REACH_INCOMPLETE');
    if (people.length !== job.specs.length) throw new AppError('Friends changed since the reach zones were calculated.', 409, 'REACH_MISMATCH');
    for (const p of people) {
      const s = job.specs.find(z => z.personId === p.id);
      const limit = p.maxMinutes ?? groupLimit;
      if (!s || s.point[0] !== p.point[0] || s.point[1] !== p.point[1] || s.mode !== p.mode || limit == null || Math.min(60, limit) !== s.minutes)
        throw new AppError('Friends, travel modes or time limits changed since the reach zones were calculated.', 409, 'REACH_MISMATCH');
    }
    return {
      job,
      insideAll: (pt: Point) => job.zones.every(z => inZone(pt, z.rings)),
      insideOf: (pt: Point) => job.zones.filter(z => inZone(pt, z.rings)).map(z => z.personId),
    };
  }

  return { estimate, start, get: (id: string, caller: string) => view(get(id, caller)), forPlan, budget, savedJob, savePlan,
    config: (localCaller: boolean) => ({ mock: true, live: liveStatus(localCaller) === null, liveBlocked: liveStatus(localCaller), ...budget() }) };
}

function privateWrite(dir: string, name: string, data: unknown) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, name);
  writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}
function notesFor(job: Job) {
  const notes = ['Zones are estimates for the chosen travel mode and time limit. They do not certify accessibility or a specific departure time.'];
  if (job.source === 'mock') notes.unshift('Sample data: synthetic shapes, Qianyu was not called and no credits were used.');
  if (job.zones.some(z => z.mode === 'driving')) notes.push(MODE_CODES.driving.caveat!);
  if (job.overlap.status === 'ok' && job.overlap.cellMeters) notes.push(`The shared area is drawn on a ~${job.overlap.cellMeters} m grid and is approximate; venue checks use the exact zones.`);
  if (job.overlap.status === 'ok' && job.overlap.witness) notes.push('The shared area is very small; it may not be visible on the map.');
  if (job.overlap.status === 'inconclusive') notes.push('No shared point was found, but the zones could not be proven separate either.');
  if (job.status === 'partial' || job.status === 'failed') notes.push('Some zones are missing, so no shared area is shown.');
  return notes;
}
export function liveMessage(code: string) {
  return ({ NOT_CONFIGURED: 'Qianyu is not configured on this server.', QIANYU_SCHEMA_UNVERIFIED: 'Qianyu result format is not verified yet; live zones are disabled.',
    NO_PILOT_BUDGET: 'No Qianyu pilot budget has been approved yet.', PUBLIC_CALLER: 'Live Qianyu zones are available only on the local machine for now.',
    DISABLED: 'Live Qianyu zones are turned off.' } as Record<string, string>)[code] ?? 'Live Qianyu zones are unavailable.';
}
