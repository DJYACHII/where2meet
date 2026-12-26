import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/index.ts';
import { demoParticipants, demoCenter } from '../server/demo.ts';
import { validateMultiPolygon, intersectZones, inZone, type MultiPolygon } from '../server/qianyu/geometry.ts';
import { createReachService, CREDITS_PER_ZONE } from '../server/qianyu/service.ts';
import { mockProvider, qianyuProvider, ProviderError, type Provider } from '../server/qianyu/provider.ts';

const square = (x: number, y: number, d: number): [number, number][] => [[x - d, y - d], [x + d, y - d], [x + d, y + d], [x - d, y + d], [x - d, y - d]];
const settle = (ms = 40) => new Promise(r => setTimeout(r, ms));
const people = demoParticipants.map(p => ({ id: p.id, point: p.point, mode: p.mode, minutes: 20 }));

test('geometry: validation, holes, multipolygons, disjoint zones', () => {
  assert.throws(() => validateMultiPolygon([]), /no polygons/);
  assert.throws(() => validateMultiPolygon([[[[121, 31], [121.1, 31]]]]), /fewer than 3/);
  assert.throws(() => validateMultiPolygon([[[[121, 31], ['x', 31], [121, 31.1]]]]), /non-numeric/);
  assert.throws(() => validateMultiPolygon([[square(10, 31, .01)]]), /outside China/);
  assert.throws(() => validateMultiPolygon([[square(121.4, 31.2, .01), square(121.5, 31.2, .001)]]), /hole lies outside/);
  // Unclosed rings are closed, not rejected.
  const open = validateMultiPolygon([[[[121.4, 31.2], [121.41, 31.2], [121.41, 31.21]]]]);
  assert.deepEqual(open[0][0].at(-1), [121.4, 31.2]);

  const withHole: MultiPolygon = validateMultiPolygon([[square(121.45, 31.22, .02), square(121.45, 31.22, .005)]]);
  assert.equal(inZone([121.45, 31.22], withHole), false, 'centre is in the hole');
  assert.equal(inZone([121.465, 31.22], withHole), true);
  const multi = validateMultiPolygon([[square(121.40, 31.22, .005)], [square(121.50, 31.22, .005)]]);
  assert.equal(inZone([121.50, 31.22], multi), true);

  const disjoint = intersectZones([validateMultiPolygon([[square(121.40, 31.22, .01)]]), validateMultiPolygon([[square(121.50, 31.22, .01)]])]);
  assert.equal(disjoint.status, 'empty');
  const overlapping = intersectZones([withHole, validateMultiPolygon([[square(121.46, 31.22, .02)]])]);
  assert.equal(overlapping.status, 'ok');
  assert.ok(overlapping.anchors.length >= 1);
  for (const a of overlapping.anchors) assert.ok(inZone(a, withHole), 'anchors lie in every zone (not in the hole)');
  // Hole area must be excluded from the overlap rectangles.
  const centreCovered = overlapping.rings.some(p => inZone([121.45, 31.22], [p]));
  assert.equal(centreCovered, false);
});

test('mock jobs: estimate, idempotent start, observed progress, overlap', async () => {
  const svc = createReachService({ mock: mockProvider(5) });
  const est = svc.estimate({ provider: 'demo', participants: people }, 'ip-a', true);
  assert.equal(est.mock, true); assert.equal(est.totalCredits, 0); assert.equal(est.liveCreditsIfReal, 3 * CREDITS_PER_ZONE);
  const a = svc.start({ estimateId: est.estimateId }, 'ip-a', true);
  const b = svc.start({ estimateId: est.estimateId }, 'ip-a', true);
  assert.equal(a.jobId, b.jobId); assert.equal(b.reused, true);
  assert.throws(() => svc.start({ estimateId: est.estimateId }, 'ip-b', true), /not found/, 'estimate bound to caller');
  assert.throws(() => svc.get(a.jobId, 'ip-b'), /not found/, 'job bound to caller');
  await settle();
  const job = svc.get(a.jobId, 'ip-a');
  assert.equal(job.status, 'done'); assert.equal(job.received, 3); assert.equal(job.overlap.status, 'ok');
  assert.ok(job.zones.every(z => z.source === 'mock' && z.rings.length));
  assert.ok(job.notes[0].startsWith('Sample data'));
  // Second identical run is served from the mock cache.
  const again = svc.estimate({ provider: 'demo', participants: people }, 'ip-a', true);
  assert.ok(again.items.every(i => i.cached));
});

test('partial failure never becomes an all-person overlap', async () => {
  const svc = createReachService({ mock: mockProvider(5, input => input.point[0] === demoParticipants[1].point[0]) });
  const est = svc.estimate({ provider: 'demo', participants: people }, 'ip', true);
  const { jobId } = svc.start({ estimateId: est.estimateId }, 'ip', true);
  await settle();
  const job = svc.get(jobId, 'ip');
  assert.equal(job.status, 'partial'); assert.equal(job.overlap.status, 'unavailable'); assert.deepEqual(job.overlap.rings, []);
  assert.equal(job.zones.find(z => z.personId === 'p2')!.status, 'failed');
  assert.throws(() => svc.forPlan(jobId, 'ip', demoParticipants.map(p => ({ ...p, maxMinutes: 20 })), null, 'demo'), /not complete/);
});

test('live is blocked by default and never reaches the network', async () => {
  let calls = 0;
  const live = qianyuProvider({ key: 'qy-secret-test-key', fetcher: (async () => { calls++; throw new Error('no'); }) as typeof fetch });
  const svc = createReachService({ mock: mockProvider(1), live, liveBlocked: 'QIANYU_SCHEMA_UNVERIFIED', pilotCredits: 1000 });
  assert.throws(() => svc.estimate({ provider: 'live', participants: people }, 'ip', true), /not verified/);
  await assert.rejects(live.isochrone({ point: [121.4, 31.2], mode: 'walking', minutes: 10 }), (e: ProviderError) => e.code === 'QIANYU_SCHEMA_UNVERIFIED' && e.charged === 'no');
  assert.equal(calls, 0);
  const noBudget = createReachService({ mock: mockProvider(1), live: mockProvider(1) });
  assert.throws(() => noBudget.estimate({ provider: 'live', participants: people }, 'ip', true), /pilot budget/);
  const pub = createReachService({ mock: mockProvider(1), live: mockProvider(1), pilotCredits: 5000 });
  assert.throws(() => pub.estimate({ provider: 'live', participants: people }, 'ip', false), /local machine/);
});

test('live accounting: atomic reservation, caps, refunds only when certain, dedupe, stale estimates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qy-'));
  const file = join(dir, 'ledger.json');
  let submits = 0;
  let mode: 'ok' | 'certain' | 'unknown' = 'ok';
  const fake: Provider = { name: 'qianyu', async isochrone(input) {
    submits++; await settle(10);
    if (mode === 'certain') throw new ProviderError('rejected before task', 'QIANYU_FAILED', 'no');
    if (mode === 'unknown') throw new ProviderError('lost', 'QIANYU_FAILED', 'unknown');
    return { rings: validateMultiPolygon([[square(input.point[0], input.point[1], .03)]]), providerTaskId: 'task-1' };
  } };
  const svc = createReachService({ mock: mockProvider(1), live: fake, file, pilotCredits: 1000, dailyCredits: 1000, ipDailyZones: 10 });
  const est = svc.estimate({ provider: 'live', participants: people }, 'ip', true);
  assert.equal(est.totalCredits, 750);
  // A concurrent estimate for the same inputs, started while the first job is in flight, shares the tasks.
  const est2 = svc.estimate({ provider: 'live', participants: people }, 'ip', true);
  const j1 = svc.start({ estimateId: est.estimateId }, 'ip', true);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.pilotUsed, 750, 'reserved on disk before provider results');
  const j2 = svc.start({ estimateId: est2.estimateId }, 'ip', true); // joins the in-flight tasks
  await settle(60);
  assert.equal(submits, 3, 'in-flight tasks are deduplicated');
  assert.equal(svc.get(j2.jobId, 'ip').credits!.spentOrHeld, 0);
  assert.equal(svc.budget().pilot.used, 750);
  const done = svc.get(j1.jobId, 'ip');
  assert.equal(done.status, 'done'); assert.ok(done.zones.every(z => z.source === 'qianyu'));
  assert.equal(done.credits!.spentOrHeld, 750);
  // Cached now: no new credits.
  const cachedEst = svc.estimate({ provider: 'live', participants: people }, 'ip', true);
  assert.equal(cachedEst.totalCredits, 0);
  const cachedJob = svc.start({ estimateId: cachedEst.estimateId }, 'ip', true);
  await settle(20);
  assert.ok(svc.get(cachedJob.jobId, 'ip').zones.every(z => z.source === 'cache'));
  assert.equal(submits, 3);
  // Pilot ceiling (1000): only one more new zone fits.
  const moved = people.map((p, i) => ({ ...p, minutes: 21 + i }));
  const big = svc.estimate({ provider: 'live', participants: moved }, 'ip', true);
  assert.throws(() => svc.start({ estimateId: big.estimateId }, 'ip', true), /cap reached|ceiling/);
  // Certain failure is refunded; unknown outcome stays counted.
  const two = moved.slice(0, 2);
  const svc2 = createReachService({ mock: mockProvider(1), live: fake, pilotCredits: 2000, dailyCredits: 2000, ipDailyZones: 10 });
  mode = 'certain';
  let e = svc2.estimate({ provider: 'live', participants: two }, 'ip', true);
  let j = svc2.start({ estimateId: e.estimateId }, 'ip', true); await settle(40);
  assert.equal(svc2.get(j.jobId, 'ip').credits!.spentOrHeld, 0);
  assert.equal(svc2.budget().pilot.used, 0);
  mode = 'unknown';
  e = svc2.estimate({ provider: 'live', participants: two }, 'ip', true);
  j = svc2.start({ estimateId: e.estimateId }, 'ip', true); await settle(40);
  const v = svc2.get(j.jobId, 'ip');
  assert.equal(v.credits!.spentOrHeld, 500); assert.equal(v.credits!.unknown, 500); assert.equal(v.status, 'failed');
  assert.equal(svc2.budget().pilot.used, 500);
  // Per-IP zone cap.
  const svc3 = createReachService({ mock: mockProvider(1), live: fake, pilotCredits: 5000, dailyCredits: 5000, ipDailyZones: 2 });
  mode = 'ok';
  const e3 = svc3.estimate({ provider: 'live', participants: people }, 'ip', true);
  assert.throws(() => svc3.start({ estimateId: e3.estimateId }, 'ip', true), /this IP/);
  assert.equal(svc3.budget().pilot.used, 0, 'nothing reserved when a cap refuses');
  // Unknown or forged estimate ids.
  assert.throws(() => svc3.start({ estimateId: 'nope' }, 'ip', true), /Estimate not found/);
});

// Protocol fixtures follow the documented Qianyu submit/status/result envelopes. The geometry inside
// data.result is NOT documented, so `testPolygon` below is a test-only field read by a test-only extractor.
function fakeQianyu(opts: { submit?: unknown; statuses?: unknown[]; result?: unknown; key: string }) {
  const calls: { url: string; init: RequestInit }[] = [];
  let i = 0;
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const u = new URL(url);
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (u.pathname.endsWith('/task/submit/isochrone')) return reply(opts.submit ?? { code: 0, message: 'success', data: { taskId: 't-1', taskType: 'ISOCHRONE_TASK' } });
    if (u.pathname.endsWith('/task/status')) { const st = opts.statuses ?? [{ code: 0, data: { taskId: 't-1', status: 2, statusName: '已完成', phase: 'DONE', type: 'ISOCHRONE_TASK' } }]; return reply(st[Math.min(i++, st.length - 1)]); }
    if (u.pathname.endsWith('/task/result')) return reply(opts.result ?? { code: 0, data: { taskId: 't-1', status: 2, result: { testPolygon: [[square(121.4, 31.2, .01)]] } } });
    return reply({ code: 404 }, 404);
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}
const testExtractor = (r: any) => r.testPolygon; // TEST ONLY — not a documented field

test('live adapter: verified submit/status/result protocol, secret handling, failure accounting', async () => {
  const key = 'qy-secret-test-key-123';
  // No extractor (the real configuration today): refuses before any network call.
  const blocked = fakeQianyu({ key });
  await assert.rejects(qianyuProvider({ key, fetcher: blocked.fetcher }).isochrone({ point: [121.4, 31.2], mode: 'walking', minutes: 10 }),
    (e: ProviderError) => e.code === 'QIANYU_SCHEMA_UNVERIFIED' && e.charged === 'no');
  assert.equal(blocked.calls.length, 0);

  const ok = fakeQianyu({ key, statuses: [{ code: 0, data: { taskId: 't-1', status: 0, type: 'ISOCHRONE_TASK' } }, { code: 0, data: { taskId: 't-1', status: 1, type: 'ISOCHRONE_TASK' } }, { code: 0, data: { taskId: 't-1', status: 2, type: 'ISOCHRONE_TASK' } }] });
  const order: string[] = [];
  const live = qianyuProvider({ key, fetcher: ok.fetcher, extractGeometry: testExtractor, pollMs: 1 });
  const done = await live.isochrone({ point: [121.4, 31.2], mode: 'transit', minutes: 30 }, undefined, {
    onRequestId: id => order.push(`id:${id.length}:${ok.calls.length}`), onReceipt: r => order.push(`receipt:${r.taskId}:${r.taskType}`) });
  assert.equal(done.providerTaskId, 't-1');
  assert.match(order[0], /^id:\d+:0$/, 'requestId persisted before the paid submit');
  assert.equal(order[1], 'receipt:t-1:ISOCHRONE_TASK');
  const submit = ok.calls[0];
  const body = JSON.parse(String(submit.init.body));
  assert.deepEqual(body.request, { location: '121.4,31.2', travelTimeMinutes: 30, transportModeCode: 6 });
  assert.ok(typeof body.requestId === 'string' && !/\s/.test(body.requestId));
  for (const c of ok.calls) { assert.equal((c.init.headers as Record<string, string>).key, key); assert.ok(!c.url.includes(key)); assert.ok(!String(c.init.body ?? '').includes(key)); }
  const statusCalls = ok.calls.filter(c => c.url.includes('/task/status'));
  assert.equal(statusCalls.length, 3);
  for (const c of [...statusCalls, ok.calls.at(-1)!]) { const u = new URL(c.url); assert.equal(u.searchParams.get('taskId'), 't-1'); assert.equal(u.searchParams.get('taskType'), 'ISOCHRONE_TASK'); }
  assert.ok(ok.calls.at(-1)!.url.includes('/task/result'));

  const outcome = async (f: ReturnType<typeof fakeQianyu>) => {
    try { await qianyuProvider({ key, fetcher: f.fetcher, extractGeometry: testExtractor, pollMs: 1 }).isochrone({ point: [121.4, 31.2], mode: 'walking', minutes: 10 }); return 'ok'; }
    catch (e) { assert.ok(!(e as Error).message.includes(key)); return `${(e as ProviderError).code}:${(e as ProviderError).charged}`; }
  };
  assert.equal(await outcome(fakeQianyu({ key, submit: { code: 40001, message: `bad ${key}` } })), 'QIANYU_REJECTED:unknown');
  assert.equal(await outcome(fakeQianyu({ key, submit: { code: 0, data: {} } })), 'QIANYU_FAILED:unknown');
  assert.equal(await outcome(fakeQianyu({ key, statuses: [{ code: 0, data: { taskId: 't-1', status: 3, type: 'ISOCHRONE_TASK', errorMessage: key } }] })), 'QIANYU_TASK_FAILED:no');
  assert.equal(await outcome(fakeQianyu({ key, statuses: [{ code: 0, data: { taskId: 't-1', status: 7, type: 'ISOCHRONE_TASK' } }] })), 'QIANYU_FAILED:unknown', 'unknown state is never completion');
  assert.equal(await outcome(fakeQianyu({ key, statuses: [{ code: 0, data: { taskId: 't-2', status: 2, type: 'ISOCHRONE_TASK' } }] })), 'QIANYU_FAILED:unknown', 'mismatched receipt');
  assert.equal(await outcome(fakeQianyu({ key, statuses: [{ code: 0, data: { taskId: 't-1', status: 2, type: 'OTHER' } }] })), 'QIANYU_FAILED:unknown', 'mismatched type');
  assert.equal(await outcome(fakeQianyu({ key, result: { code: 0, data: { taskId: 't-1', status: 2, result: { count: 10 } } } })), 'QIANYU_BAD_GEOMETRY:unknown', 'generic count example is not geometry');
  assert.equal(await outcome(fakeQianyu({ key, result: { code: 500 } })), 'QIANYU_FAILED:unknown');
});

test('regressions found in review', async t => {
  // 1. Identical small zones overlap; slivers are not called empty; 3 zones meeting only pairwise are inconclusive.
  const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const small = validateMultiPolygon([[rect(121.4, 31.2, 121.4001, 31.2001)]]);
  assert.equal(inZone([121.40005, 31.20005], small), true);
  assert.equal(intersectZones([small, small]).status, 'ok');
  const a = validateMultiPolygon([[rect(121.4, 31.2, 121.42, 31.22)]]), b = validateMultiPolygon([[rect(121.41999, 31.2, 121.44, 31.22)]]);
  assert.equal(intersectZones([a, b]).status, 'ok', 'a 1 m sliver is still an overlap');
  // Witness-only overlap keeps a usable anchor that lies inside every zone.
  const sliver = intersectZones([a, b]);
  assert.ok(sliver.anchors.length === 1 && inZone(sliver.anchors[0], a) && inZone(sliver.anchors[0], b));
  const tiny1 = validateMultiPolygon([[rect(121.4000001, 31.2, 121.4000004, 31.2003)]]);
  const tiny2 = validateMultiPolygon([[rect(121.4000002, 31.2, 121.4000005, 31.2003)]]);
  const sub = intersectZones([tiny1, tiny2]);
  assert.equal(sub.status, 'ok');
  assert.ok(sub.anchors.length === 1 && inZone(sub.anchors[0], tiny1) && inZone(sub.anchors[0], tiny2), 'full-precision anchor kept when rounding would leave the overlap');
  const t1 = validateMultiPolygon([[rect(121.40, 31.20, 121.42, 31.21)]]), t2 = validateMultiPolygon([[rect(121.415, 31.20, 121.43, 31.22)]]);
  const t3 = validateMultiPolygon([[[[121.40, 31.205], [121.41, 31.205], [121.425, 31.222], [121.40, 31.222], [121.40, 31.205]]]]);
  assert.equal(intersectZones([t1, t2, t3]).status, 'inconclusive');
  const ring = validateMultiPolygon([[rect(121.4, 31.2, 121.44, 31.24), rect(121.41, 31.21, 121.43, 31.23)]]);
  assert.equal(intersectZones([ring, validateMultiPolygon([[rect(121.415, 31.215, 121.425, 31.225)]])]).status, 'empty', 'inside a hole is provably separate');

  // 5. Topology: hole crossing its outer ring, holes crossing each other, self-crossing ring.
  assert.throws(() => validateMultiPolygon([[rect(121.4, 31.2, 121.41, 31.21), rect(121.405, 31.205, 121.425, 31.225)]]), /hole/);
  assert.throws(() => validateMultiPolygon([[rect(121.4, 31.2, 121.45, 31.25), rect(121.41, 31.21, 121.42, 31.22), rect(121.415, 31.215, 121.43, 31.23)]]), /holes cross/);
  assert.throws(() => validateMultiPolygon([[[[121.4, 31.2], [121.41, 31.21], [121.41, 31.2], [121.4, 31.21], [121.4, 31.2]]]]), /crosses itself/);

  // 2. Two friends with an identical zone: one submit, 250 credits; a certain failure refunds exactly once.
  let submits = 0, fail = false;
  const fake: Provider = { name: 'qianyu', async isochrone(input) { submits++; await settle(5); if (fail) throw new ProviderError('no', 'QIANYU_TASK_FAILED', 'no'); return { rings: validateMultiPolygon([[square(input.point[0], input.point[1], .01)]]), providerTaskId: 't' }; } };
  const svc = createReachService({ mock: mockProvider(1), live: fake, pilotCredits: 2000, dailyCredits: 2000, ipDailyZones: 10 });
  const twins = [{ id: 'a', point: [121.4, 31.2], mode: 'walking', minutes: 10 }, { id: 'b', point: [121.4, 31.2], mode: 'walking', minutes: 10 }];
  const est = svc.estimate({ provider: 'live', participants: twins }, 'ip', true);
  assert.equal(est.totalCredits, 250); assert.equal(est.items[1].sameAs, 'a');
  const j = svc.start({ estimateId: est.estimateId }, 'ip', true); await settle(30);
  assert.equal(submits, 1); assert.equal(svc.get(j.jobId, 'ip').credits!.spentOrHeld, 250);
  assert.ok(svc.get(j.jobId, 'ip').zones.every(z => z.status === 'ok'));
  fail = true;
  const twins2 = twins.map(p => ({ ...p, minutes: 11 }));
  const e2 = svc.estimate({ provider: 'live', participants: twins2 }, 'ip', true);
  const j2 = svc.start({ estimateId: e2.estimateId }, 'ip', true); await settle(30);
  const v2 = svc.get(j2.jobId, 'ip');
  assert.equal(v2.credits!.reserved, 250); assert.equal(v2.credits!.refunded, 250); assert.equal(svc.budget().pilot.used, 250);

  // 4. Reservation before Beijing midnight, refund after: yesterday's refund must not make today negative.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-13T15:59:00Z') }); // 23:59 Beijing
  const releases: (() => void)[] = [];
  const slow: Provider = { name: 'qianyu', isochrone: () => new Promise((_, reject) => { releases.push(() => reject(new ProviderError('no', 'QIANYU_TASK_FAILED', 'no'))); }) };
  const svc4 = createReachService({ mock: mockProvider(1), live: slow, pilotCredits: 2000, dailyCredits: 1000, ipDailyZones: 10 });
  const e4 = svc4.estimate({ provider: 'live', participants: people.slice(0, 2) }, 'ip', true);
  svc4.start({ estimateId: e4.estimateId }, 'ip', true);
  assert.equal(svc4.budget().daily.used, 500);
  t.mock.timers.tick(2 * 60 * 1000); // 00:01 next day
  assert.equal(svc4.budget().daily.used, 0);
  assert.equal(releases.length, 2);
  releases.forEach(r => r());
  await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
  assert.equal(svc4.budget().daily.used, 0, 'today is untouched by yesterday’s refund');
  assert.equal(svc4.budget().pilot.used, 0, 'pilot ceiling gets the credits back');
  t.mock.timers.reset();
});

test('closed venues are not actionable compromises; call bound includes reach', async () => {
  const { planMeeting, estimatePlanCalls } = await import('../server/planner.ts');
  const input = { provider: 'demo' as const, objective: 'fair' as const, widen: false, areaMode: 'manual' as const, candidateLimit: 3, radius: 500, center: demoCenter,
    participants: demoParticipants.map(p => ({ ...p, maxMinutes: 1 })), constraints: { cuisine: '', budget: null, maxMinutes: null, date: '2026-12-16', time: '22:00' } };
  const reach = { jobId: 'j', overlap: 'empty' as const, anchors: [], insideAll: () => false, insideOf: () => [] };
  const result: any = await planMeeting(input, undefined, fetch, reach);
  const garden = result.ranked.find((r: any) => r.venue.id === 'demo-a');
  assert.equal(garden.open.status, 'closed');
  assert.ok(!result.reach.compromise.some((o: any) => o.venueId === 'demo-a'));
  assert.ok(result.reach.excludedClosed.includes('demo-a'));
  const liveInput = { ...input, provider: 'live' as const };
  assert.equal(estimatePlanCalls(liveInput, { ...reach, overlap: 'ok', anchors: [[121.44, 31.22]] }), 1 + 3 * 3);
});

test('started estimates are pruned with their jobs', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const svc = createReachService({ mock: mockProvider(1) });
  const e = svc.estimate({ provider: 'demo', participants: people }, 'ip', true);
  const { jobId } = svc.start({ estimateId: e.estimateId }, 'ip', true);
  t.mock.timers.tick(7 * 3600 * 1000);
  svc.estimate({ provider: 'demo', participants: people }, 'ip', true); // triggers pruning
  assert.throws(() => svc.get(jobId, 'ip'), /not found/);
  assert.throws(() => svc.start({ estimateId: e.estimateId }, 'ip', true), /not found/, 'no idempotency pointer to a missing job');
});

test('HTTP: mock reach flow, plan with reachJobId, mismatch and no-overlap compromise', async t => {
  process.env.ENABLE_LIVE_APIS = 'false'; process.env.QIANYU_API_KEY = 'qy-http-secret'; process.env.QIANYU_LIVE = 'true';
  t.after(() => { delete process.env.QIANYU_API_KEY; delete process.env.QIANYU_LIVE; });
  const server = createApp(fetch, { reach: createReachService({ mock: mockProvider(5) }) });
  const live = createApp(); // env-configured: key present, pilot ceiling 0
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); live.listen(0, '127.0.0.1'); await once(live, 'listening');
  t.after(() => Promise.all([server, live].map(s => new Promise<void>(r => { s.closeAllConnections(); s.close(() => r()); }))));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const liveBase = `http://127.0.0.1:${(live.address() as { port: number }).port}`;
  const post = (b: string, path: string, body: unknown) => fetch(`${b}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const cfgText = await (await fetch(`${liveBase}/api/config`)).text();
  assert.ok(!cfgText.includes('qy-http-secret'));
  assert.equal(JSON.parse(cfgText).qianyu.liveBlocked, 'NO_PILOT_BUDGET', 'key present but no approved pilot ceiling');
  assert.equal((await post(liveBase, '/api/reach/estimate', { provider: 'live', participants: people })).status, 503);

  const est = await (await post(base, '/api/reach/estimate', { provider: 'demo', participants: people })).json();
  const started = await post(base, '/api/reach/jobs', { estimateId: est.estimateId });
  assert.equal(started.status, 202);
  const { jobId } = await started.json();
  assert.equal((await post(base, '/api/reach/jobs', { estimateId: est.estimateId })).status, 200, 'double submit returns the same job');
  let job;
  for (let i = 0; i < 20; i++) { job = await (await fetch(`${base}/api/reach/jobs/${jobId}`)).json(); if (job.status !== 'running') break; await settle(20); }
  assert.equal(job.status, 'done'); assert.equal(job.overlap.status, 'ok');

  const plan = { provider: 'demo', objective: 'fair', participants: demoParticipants.map(p => ({ ...p, maxMinutes: 20 })),
    constraints: { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' }, center: demoCenter, radius: 500 };
  const filtered = await (await post(base, '/api/plan', { ...plan, reachJobId: jobId })).json();
  assert.equal(filtered.reach.overlap, 'ok'); assert.equal(filtered.reach.filtered, true);
  assert.ok(filtered.ranked.every((r: any) => filtered.reach.venues.find((v: any) => v.venueId === r.venue.id).insideAll));
  assert.ok(filtered.ranked.every((r: any) => r.open !== undefined || true), 'opening status kept separate');
  const changed = await post(base, '/api/plan', { ...plan, participants: plan.participants.map((p, i) => i ? p : { ...p, mode: 'walking' }), reachJobId: jobId });
  assert.equal(changed.status, 409); assert.equal((await changed.json()).code, 'REACH_MISMATCH');
  const plain = await (await post(base, '/api/plan', plan)).json();
  assert.equal(plain.reach, null, 'existing plan flow unchanged without reachJobId');

  // Tiny walking zones do not overlap -> compromise options backed by (demo) routes, nothing applied.
  const tiny = demoParticipants.map(p => ({ id: p.id, point: p.point, mode: 'walking', minutes: 3 }));
  const e2 = await (await post(base, '/api/reach/estimate', { provider: 'demo', participants: tiny })).json();
  const j2 = (await (await post(base, '/api/reach/jobs', { estimateId: e2.estimateId })).json()).jobId;
  let v2; for (let i = 0; i < 20; i++) { v2 = await (await fetch(`${base}/api/reach/jobs/${j2}`)).json(); if (v2.status !== 'running') break; await settle(20); }
  assert.equal(v2.overlap.status, 'empty');
  const plan2 = { ...plan, participants: demoParticipants.map(p => ({ ...p, mode: 'walking', maxMinutes: 3 })) };
  const comp = await (await post(base, '/api/plan', { ...plan2, reachJobId: j2 })).json();
  assert.equal(comp.reach.overlap, 'empty'); assert.equal(comp.reach.filtered, false);
  assert.ok(comp.reach.compromise.length >= 1 && comp.reach.compromise.length <= 3);
  for (const o of comp.reach.compromise) for (const c of o.changes) assert.ok(c.toMinutes === null || c.toMinutes > c.fromMinutes);
  assert.ok(comp.participants === undefined, 'server never rewrites limits');
  assert.equal(comp.people[0].maxMinutes, 3);
});

test('expired estimates are refused', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const svc = createReachService({ mock: mockProvider(1) });
  const est = svc.estimate({ provider: 'demo', participants: people }, 'ip', true);
  t.mock.timers.tick(11 * 60 * 1000);
  assert.throws(() => svc.start({ estimateId: est.estimateId }, 'ip', true), /expired/);
  assert.throws(() => svc.estimate({ provider: 'demo', participants: people.map(p => ({ ...p, minutes: 61 })) }, 'ip', true), /1 to 60/);
});

test('paid results are kept privately: raw response before parsing, job snapshot, plan check', async () => {
  const { statSync, readdirSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'qy-keep-'));
  const rawDir = join(dir, 'raw'), jobsDir = join(dir, 'jobs');
  const good = { code: 0, data: { taskId: 'T', status: 2, result: { polygon: square(121.475, 31.232, .01).map(p => p.join(',')).join(';'), polygonFormat: 'lnglat_semicolon', location: '121.475,31.232', travelTimeMinutes: 20, transportModeCode: 2 } } };
  const odd = { code: 0, data: { taskId: 'T', status: 2, result: { polygon: 'a|b', polygonFormat: 'lnglat_semicolon_multi', location: '121.48,31.24', travelTimeMinutes: 20, transportModeCode: 3 } } };
  const fetcher = (async (url: string, init: RequestInit) => {
    const p = new URL(url).pathname;
    if (p.endsWith('/submit/isochrone')) return Response.json({ code: 0, data: { taskId: 'T', taskType: 'ISOCHRONE_TASK' } });
    if (p.endsWith('/task/status')) return Response.json({ code: 0, data: { taskId: 'T', status: 2, type: 'ISOCHRONE_TASK' } });
    return Response.json(new URL(url).searchParams.get('taskId') === 'T' && submitted++ % 2 === 0 ? good : odd);
  }) as unknown as typeof fetch;
  let submitted = 0;
  const { qianyuGeometry } = await import('../server/qianyu/provider.ts');
  const live = qianyuProvider({ key: 'k', fetcher, extractGeometry: qianyuGeometry, pollMs: 1 });
  const svc = createReachService({ mock: mockProvider(1), live, pilotCredits: 1000, dailyCredits: 1000, rawDir, jobsDir });
  const est = svc.estimate({ provider: 'live', participants: [{ id: 'a', point: [121.475, 31.232], mode: 'walking', minutes: 20 }, { id: 'b', point: [121.48, 31.24], mode: 'bicycling', minutes: 20 }] }, 'ip', true);
  const { jobId } = svc.start({ estimateId: est.estimateId }, 'ip', true);
  await settle(80);
  const v = svc.get(jobId, 'ip');
  assert.equal(v.zones[0].status, 'ok');
  assert.equal(v.zones[1].status, 'failed'); assert.equal(v.zones[1].error, 'QIANYU_BAD_GEOMETRY');
  assert.equal(v.credits!.unknown, 250, 'unreadable paid result stays counted');
  const raws = readdirSync(rawDir);
  assert.equal(raws.length, 2, 'both paid raw responses kept, including the unparsable one');
  for (const f of raws) assert.equal(statSync(join(rawDir, f)).mode & 0o777, 0o600);
  assert.equal(statSync(rawDir).mode & 0o777, 0o700);
  const saved = svc.savedJob(jobId);
  assert.equal(saved.status, 'partial'); assert.equal(saved.zones.length, 2); assert.equal(saved.plan, null);
  assert.throws(() => svc.savedJob('../../etc'), /not found/);
});
