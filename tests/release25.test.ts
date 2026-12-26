import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTrip, look, metres, placeAt, takeFix, traveller } from '../public/trip.js';
import { normalizeRoute } from '../server/amap/normalize.ts';
import { routeRequest } from '../server/amap/client.ts';
import { others, pick, smartPlan, wellKnown } from '../server/smart.ts';
import { participant } from '../server/validation.ts';

const raw = JSON.parse(readFileSync(new URL('./fixtures/gaode-trip-routes.json', import.meta.url), 'utf8')), metro = () => buildTrip(normalizeRoute(raw.transit, 'transit', 'a', 'v'))!;
test('a moped is its own way of travelling, with Gaode e-bike routes', () => {
  assert.equal(participant({ id: 'a', name: 'A', point: [121.44, 31.2], mode: 'moped' }).mode, 'moped');
  const filters = { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' };
  assert.equal(routeRequest({ id: 'a', name: 'A', point: [121.44, 31.23], mode: 'moped' }, { point: [121.45, 31.22], entrance: null } as any, filters).path, '/v5/direction/electrobike');
  const r = normalizeRoute({ route: { paths: [{ distance: '7831', duration: '2448', steps: [{ step_distance: 66, polyline: '121.44,31.23;121.45,31.22' }] }] } }, 'moped', 'a', 'v'); assert.equal(r.durationSeconds, 2448); assert.equal(r.legs[0]!.type, 'moped');
});
test('riding a moped beside a metro line is noticed and never shown as a metro ride', () => {
  const trip = metro(), who = traveller(trip, 0), at = placeAt(trip, trip.total / 2).point; // 200 m beside the line, sharp GPS, about 8 m a second
  for (let i = 1; i <= 8; i++) takeFix(who, [at[0] + .0021 + i * .0004, at[1] - i * .0001], 12, i * 5000);
  const v: any = look(who, 41_000); assert.equal(v.off, true); assert.equal(v.approx, false); assert.equal(v.moving, 'ride'); assert.ok(Math.abs(v.metres - metres(who.point, trip.end)) < 1); assert.ok(v.left > 60);
  const vague = traveller(trip, 0); for (let i = 1; i <= 8; i++) takeFix(vague, [at[0] + .0021, at[1]], 120, i * 5000); assert.ok(!(look(vague, 41_000) as any).off, 'a vague position near the line may well be the metro');
});
test('a phone that stands still stays a real position for a while; a moving one that goes silent does not', () => {
  const trip = metro(), p = placeAt(trip, 60).point, still = traveller(trip, 0); for (let i = 0; i < 4; i++) takeFix(still, p, 10, 10_000 + i * 5000);
  assert.equal(look(still, 25_000 + 100_000).approx, false); assert.equal(look(still, 25_000 + 160_000).approx, true);
  const walks = traveller(trip, 0); for (let i = 0; i < 4; i++) takeFix(walks, [p[0] + i * .00008, p[1]], 10, 10_000 + i * 5000); assert.equal(look(walks, 25_000 + 70_000).approx, true);
});
const people = [{ id: 'a', name: 'A', point: [121.44, 31.2], mode: 'transit' }, { id: 'b', name: 'B', point: [121.51, 31.29], mode: 'transit' }] as any, scored = (id: string, name: string, x: number, more = {}) => ({ v: { id, name, type: '餐饮服务;外国餐厅;日本料理', typecode: '050202', point: [x, 31.232], address: '', rating: 4.5, cost: 100, hours: '10:00-22:00', phone: null, entrance: null, distance: null, source: 'amap', ...more } as any, proof: 3 as const, dish: true, minutes: 30 });
test('one mall may give several places, a chain everybody knows is not lost, and the rest is listed', () => {
  assert.ok(wellKnown('寿司郎(上海来福士店)')); assert.ok(!wellKnown('小熊匠日本料理'));
  const mall = [scored('1', '小店A', 121.476), scored('2', '小店B', 121.4761), scored('3', '小店C', 121.4762), scored('4', '寿司郎(来福士店)', 121.4763, { rating: 4.4 })];
  const near = pick(mall, people, 3, 'fair', null, false, false, true); assert.equal(near.length, 3); assert.ok(near.some(v => v.name.startsWith('寿司郎')));
  const rest = others(mall, near, people, 'fair'); assert.equal(rest.length, 1); assert.ok(!near.some(v => v.id === rest[0]!.id));
});
test('a full first page is followed by a second one; a short page is not', async () => {
  process.env.ENABLE_LIVE_APIS = 'true'; process.env.AMAP_WEB_KEY = 'test'; process.env.MAX_PROVIDER_CALLS = '1000';
  const run = async (count: number, x: number) => { const pages: string[] = [], shift = people.map((p: any) => ({ ...p, point: [p.point[0] + x, p.point[1]] }));
    const plan: any = await smartPlan({ participants: shift, constraints: { cuisine: '日料', budget: null, maxMinutes: null, date: '2026-12-30', time: '18:30' }, objective: 'fair', candidateLimit: 3, areaMode: 'manual', center: [121.476 + x, 31.232], near: 'Mall', radius: 1500 }, (async (u: any) => { const url = new URL(String(u));
      if (url.pathname.includes('place')) { if (url.searchParams.get('keywords')) pages.push(url.searchParams.get('page_num')!); const n = url.searchParams.get('page_num') === '2' ? 3 : count; return Response.json({ status: '1', infocode: '10000', pois: Array.from({ length: n }, (_, i) => ({ id: `B${url.searchParams.get('page_num')}${i}${x}`, name: `寿司店${url.searchParams.get('page_num')}${i}`, type: '餐饮服务;外国餐厅;日本料理', typecode: '050202', location: `${121.476 + x},31.232`, business: { rating: '4.5', opentime_week: '10:00-22:00' } })) }); }
      return Response.json({ status: '1', infocode: '10000', route: { transits: [{ cost: { duration: '1500' }, segments: [] }] } }); }) as typeof fetch); return { pages, plan }; };
  const full = await run(25, .001), short = await run(10, .002); assert.deepEqual(full.pages, ['1', '2']); assert.ok(full.plan.more.length > 10); assert.ok(!short.pages.includes('2'));
});
test('in a group one more place joins the list without losing the votes', async () => {
  const { createRoom, joinRoom, planRoom, vote, resetRoomsForTests } = await import('../server/rooms.ts'), { planMeeting } = await import('../server/planner.ts'), { demoParticipants, demoCenter } = await import('../server/demo.ts');
  resetRoomsForTests(); const { room, token } = createRoom({ people: demoParticipants }), friend = joinRoom(room.id, { claim: 'p2' }), body = { provider: 'demo', objective: 'fair', center: demoCenter, radius: 800, candidateLimit: 3, areaMode: 'group', constraints: {} };
  const first = await planRoom(room.id, token, body, i => planMeeting(i)), id = first.plan!.ranked[0]!.venue.id; vote(room.id, token, { venueId: id });
  const out = await planRoom(room.id, friend.token, { ...body, place: { id: 'new-1', name: 'New', point: demoCenter }, add: true }, async i => { const p: any = await planMeeting({ ...i, place: null }); return { ...p, ranked: [{ ...p.ranked[0], venue: { ...p.ranked[0].venue, id: 'new-1', name: 'New' } }] }; });
  assert.equal(out.plan!.ranked.length, first.plan!.ranked.length + 1); assert.ok(out.plan!.ranked.some(r => r.venue.id === 'new-1')); assert.equal(Object.values(out.votes)[0], id); resetRoomsForTests();
});
