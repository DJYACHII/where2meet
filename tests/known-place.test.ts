import test from 'node:test';
import assert from 'node:assert/strict';
import { demoParticipants, demoVenues } from '../server/demo.ts';
import { planMeeting } from '../server/planner.ts';
import { createRoom, joinRoom, planRoom, reroute, resetRoomsForTests, shareLocation } from '../server/rooms.ts';
import { planInput } from '../server/validation.ts';

const base = { objective: 'fair', radius: 1500, candidateLimit: 6, areaMode: 'group', smart: true, center: [121.46, 31.22], participants: demoParticipants, constraints: { cuisine: '川菜', budget: 50 } };
const place = { id: 'B0FFTEST1', name: '海底捞火锅(外滩店)', point: [121.48, 31.236] };
const reply = (x: object) => Response.json({ status: '1', infocode: '10000', ...x });

test('a place the group already chose: its details once, one route each, no search and no filters', async () => {
  process.env.ENABLE_LIVE_APIS = 'true'; process.env.AMAP_WEB_KEY = 'test'; process.env.MAX_PROVIDER_CALLS = '1000';
  const paths: string[] = [];
  const answer = (async (u: any) => { const url = new URL(String(u)); paths.push(url.pathname);
    if (url.pathname.endsWith('/detail')) { assert.equal(url.searchParams.get('id'), place.id); return reply({ pois: [{ id: place.id, name: place.name, type: '餐饮服务;中餐厅;火锅店', typecode: '050117', location: '121.48,31.236', address: '外滩', business: { cost: '128', rating: '4.7', opentime_week: '10:00-23:00' } }] }); }
    return reply({ route: { transits: [{ cost: { duration: '1500' }, segments: [] }] } }); }) as typeof fetch;
  const plan: any = await planMeeting(planInput({ ...base, provider: 'live', place }), undefined, answer);
  assert.equal(plan.ranked.length, 1); assert.equal(plan.ranked[0].venue.cost, 128); assert.equal(plan.ranked[0].overBudget, false); assert.equal(plan.place.id, place.id);
  assert.equal(paths.length, 1 + demoParticipants.length); assert.ok(!paths.some(p => p.includes('around')));
});
test('it still works when Gaode has no details, and odd input is refused', async () => {
  const plan: any = await planMeeting(planInput({ ...base, provider: 'live', place: { ...place, id: 'B0FFTEST2' } }), undefined, (async (u: any) => String(u).includes('/detail') ? reply({ pois: [] }) : reply({ route: { transits: [{ cost: { duration: '900' }, segments: [] }] } })) as typeof fetch);
  assert.equal(plan.ranked[0].venue.name, place.name);
  for (const bad of [{ ...place, id: '../x' }, { ...place, name: '' }, { ...place, point: [1] }, 'x']) assert.throws(() => planInput({ ...base, provider: 'live', place: bad }));
  await assert.rejects(planMeeting(planInput({ ...base, provider: 'live', place: { ...place, point: [116.4, 39.9] } })), /Shanghai/);
});
test('in a group nobody has to vote for it: everyone can set off at once', async () => {
  resetRoomsForTests(); const { room, token } = createRoom({ people: demoParticipants }), friend = joinRoom(room.id, { claim: 'p2' });
  const v = demoVenues[0]!, body = { ...base, provider: 'demo', smart: false, place: { id: v.id, name: v.name, point: v.point } };
  const planned = await planRoom(room.id, token, body, input => planMeeting(input)); assert.equal(planned.live.destination?.id, v.id); assert.equal((planned.settings as any).place.name, v.name);
  assert.equal(shareLocation(room.id, friend.token, { left: true }).people.length, 1);
  assert.equal(shareLocation(room.id, friend.token, { arrived: true }).people[0]!.arrived, true);
  assert.ok((await reroute(room.id, token, { point: v.point }, async p => ({ participantId: p.id, venueId: v.id, status: 'ok', durationSeconds: 60, distanceMeters: 1, legs: [] }))).route); resetRoomsForTests();
});
