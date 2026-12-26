import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/index.ts';
import { demoParticipants, demoCenter } from '../server/demo.ts';
import { createRoom, joinRoom, planRoom, resetRoomsForTests, updatePeople } from '../server/rooms.ts';
import { planMeeting } from '../server/planner.ts';

test('rooms: create, join, claim, own-row edits, plan, vote, limits', async t => {
  resetRoomsForTests(); process.env.ENABLE_LIVE_APIS = 'false';
  const server = createApp(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  t.after(() => new Promise<void>(r => { server.closeAllConnections(); server.close(() => r()); }));
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Room-Token': token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json() };
  };

  const created = await call('POST', '/api/rooms', { people: demoParticipants });
  assert.equal(created.status, 201);
  const { room, token: owner, me } = created.data;
  const initialPoll = await fetch(base + '/api/rooms/' + room.id);
  const etag = initialPoll.headers.get('ETag')!;
  await initialPoll.json();
  assert.ok(etag);
  const unchanged = await fetch(base + '/api/rooms/' + room.id, {headers:{'If-None-Match':etag}});
  assert.equal(unchanged.status, 304); assert.equal(await unchanged.text(), '');
  assert.equal(me, 'p1'); assert.ok(!JSON.stringify(room).includes(owner), 'token never appears in the room view');

  // A friend claims the name the organizer added; a second claim is refused.
  const masha = await call('POST', `/api/rooms/${room.id}/join`, { claim: 'p2' });
  assert.equal(masha.status, 200); assert.equal(masha.data.me, 'p2');
  const changed = await fetch(base + '/api/rooms/' + room.id, {headers:{'If-None-Match':etag}});
  assert.equal(changed.status, 200); assert.notEqual(changed.headers.get('etag'), etag);
  assert.ok((await changed.json()).claimed.includes('p2'));
  assert.equal((await call('POST', `/api/rooms/${room.id}/join`, { claim: 'p2' })).status, 409);

  // A new friend joins with their own point.
  const lena = await call('POST', `/api/rooms/${room.id}/join`, { person: { name: 'Lena', point: [121.47, 31.23], mode: 'walking' } });
  assert.equal(lena.status, 200); assert.equal(lena.data.room.people.length, 4);

  // Masha can move only herself; her attempt to move Arthur is ignored.
  const moved = lena.data.room.people.map((p: any) => p.id === 'p2' ? { ...p, point: [121.5, 31.25] } : p.id === 'p1' ? { ...p, point: [121.3, 31.1] } : p);
  const afterMasha = await call('PUT', `/api/rooms/${room.id}/people`, { people: moved }, masha.data.token);
  assert.deepEqual(afterMasha.data.people.find((p: any) => p.id === 'p2').point, [121.5, 31.25]);
  assert.deepEqual(afterMasha.data.people.find((p: any) => p.id === 'p1').point, demoParticipants[0].point);
  assert.equal((await call('PUT', `/api/rooms/${room.id}/people`, { people: moved })).status, 401);

  // Anyone in the room can run the search; votes reset with each new plan.
  const planBody = { provider: 'demo', objective: 'fair', constraints: { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' }, center: demoCenter, radius: 500, areaMode: 'group', candidateLimit: 3 };
  const planned = await call('POST', `/api/rooms/${room.id}/plan`, planBody, lena.data.token);
  assert.equal(planned.status, 200); assert.ok(planned.data.plan.ranked.length > 0);
  const venueId = planned.data.plan.ranked[0].venue.id;
  assert.equal((await call('POST', `/api/rooms/${room.id}/vote`, { venueId }, masha.data.token)).status, 200);
  const voted = await call('POST', `/api/rooms/${room.id}/vote`, { venueId }, owner);
  assert.deepEqual(voted.data.votes, { p2: venueId, p1: venueId });
  assert.equal((await call('POST', `/api/rooms/${room.id}/vote`, { venueId: 'not-a-venue' }, owner)).status, 400);
  const note = await call('POST', `/api/rooms/${room.id}/react`, { venueId, reaction: 'far', comment: '  too far for me <b>  ' }, masha.data.token);
  assert.equal(note.status, 200); assert.deepEqual(note.data.notes.p2[venueId], { r: 'far', c: 'too far for me b' });
  assert.equal((await call('POST', `/api/rooms/${room.id}/react`, { venueId: 'nope', reaction: 'like' }, owner)).status, 400);
  assert.equal((await call('POST', `/api/rooms/${room.id}/react`, { venueId, reaction: 'meh' }, owner)).status, 400);
  const cleared = await call('POST', `/api/rooms/${room.id}/react`, { venueId, reaction: null, comment: '' }, masha.data.token);
  assert.equal(Object.keys(cleared.data.notes.p2 ?? {}).length, 0);
  const replanned = await call('POST', `/api/rooms/${room.id}/plan`, planBody, owner);
  assert.deepEqual(replanned.data.votes, {});

  const limitEdit = replanned.data.people.map((p: any) => p.id === 'p1' ? {...p, maxMinutes:1} : p);
  const tighter = await call('PUT', `/api/rooms/${room.id}/people`, {people:limitEdit, version:replanned.data.version}, owner);
  assert.equal(tighter.status, 200);
  assert.equal(tighter.data.plan.generatedAt, replanned.data.plan.generatedAt);
  assert.ok(tighter.data.plan.ranked.every((r: any) => r.changes.some((c: any) => c.participantId === 'p1')));
  const oldEdit = await call('PUT', `/api/rooms/${room.id}/people`, {people:moved, version:replanned.data.version}, owner);
  assert.equal(oldEdit.status, 409);
  const newPoint = tighter.data.people.map((p: any) => p.id === 'p1' ? {...p, point:[121.46,31.26]} : p);
  const invalidated = await call('PUT', `/api/rooms/${room.id}/people`, {people:newPoint}, owner);
  assert.equal(invalidated.data.plan, null);
  assert.deepEqual(invalidated.data.votes, {});
  assert.equal((await call('POST', `/api/rooms/${room.id}/vote`, {venueId}, owner)).status, 400);

  // Fifth person fits, sixth does not.
  assert.equal((await call('POST', `/api/rooms/${room.id}/join`, { person: { name: 'Oleg', point: [121.45, 31.2], mode: 'transit' } })).status, 200);
  assert.equal((await call('POST', `/api/rooms/${room.id}/join`, { person: { name: 'Six', point: [121.45, 31.2], mode: 'transit' } })).status, 409);
  assert.equal((await call('GET', '/api/rooms/doesnotexist')).status, 404);
});

test('a name claim preserves an in-flight search and a changed limit invalidates it', async () => {
  resetRoomsForTests();
  const {room,token} = createRoom({people:demoParticipants});
  const request = {provider:'demo', objective:'fair', constraints:{}, center:demoCenter, radius:500};
  const planned = await planRoom(room.id, token, request, async input => {
    joinRoom(room.id, {claim:'p2'});
    return planMeeting(input);
  });
  assert.ok(planned.plan?.ranked.length);
  await assert.rejects(planRoom(room.id, token, request, async input => {
    updatePeople(room.id, token, {people:room.people.map(p => ({...p, maxMinutes:10}))});
    return planMeeting(input);
  }), {code:'ROOM_CHANGED'});
});
