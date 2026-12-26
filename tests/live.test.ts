import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoParticipants, demoCenter } from '../server/demo.ts';
import { createRoom, joinRoom, planRoom, vote, shareLocation, changeGoal, reroute, updatePeople, stopSharing, getRoom, liveTag, resetRoomsForTests, openRooms, metresBetween } from '../server/rooms.ts';
import { planMeeting } from '../server/planner.ts';

async function setup() {
  resetRoomsForTests(); process.env.ENABLE_LIVE_APIS = 'false';
  const file = join(tmpdir(), `w2m-live-${process.pid}-${Date.now()}.json`); openRooms(file);
  const { room, token: owner } = createRoom({ people: demoParticipants });
  const friend = joinRoom(room.id, { claim: 'p2' });
  const planned = await planRoom(room.id, owner, { provider: 'demo', objective: 'fair', center: demoCenter, radius: 800, candidateLimit: 3, areaMode: 'group', constraints: {} }, input => planMeeting(input));
  return { id: room.id, owner, friend: friend.token, venue: planned.plan!.ranked[0].venue, file };
}

test('live location: opt-in, memory only, destination = most-voted place, arrival, stop', async () => {
  const { id, owner, friend, venue, file } = await setup();
  const far: [number, number] = [venue.point[0] + 0.03, venue.point[1]];
  // No votes yet: sharing works, but there is no destination.
  let view = shareLocation(id, friend, { point: far, accuracy: 20 });
  assert.equal(view.destination, null); assert.equal(view.people.length, 1);
  // Viewers without a token see positions via the room view (same audience as the room link).
  assert.equal(getRoom(id).live.people[0].personId, 'p2');
  vote(id, owner, { venueId: venue.id });
  const tagBefore = liveTag(id);
  await new Promise(r => setTimeout(r, 5100));
  view = shareLocation(id, friend, { point: far, accuracy: 20 });
  assert.equal(view.destination?.id, venue.id); assert.ok(view.people[0].metresLeft! > 2000);
  assert.ok(liveTag(id) > tagBefore, 'polling sees a new ETag');
  // Updates closer than 5 s apart are ignored.
  shareLocation(id, friend, { point: venue.point, accuracy: 10 }); assert.equal(getRoom(id).live.people[0].arrived, false);
  // Never persisted to disk.
  assert.ok(!existsSync(file) || !readFileSync(file, 'utf8').includes(String(far[0])));
  assert.ok(!readFileSync(file, 'utf8').includes('"live"'));
  // Arrival at the door: the exact position is dropped, friends only see "arrived".
  await new Promise(r => setTimeout(r, 5100));
  view = shareLocation(id, friend, { point: [venue.point[0] + 0.0005, venue.point[1]], accuracy: 10 });
  assert.equal(view.people[0].arrived, true); assert.equal(view.people[0].point, null);
  // Stop removes the entry.
  view = stopSharing(id, friend);
  assert.equal(view.people.length, 0);
});

test('live location: needs a room identity and rejects points outside China', async () => {
  const { id, friend } = await setup();
  assert.throws(() => shareLocation(id, undefined, { point: [121.4, 31.2] }), (e: any) => e.code === 'ROOM_TOKEN');
  assert.throws(() => shareLocation(id, friend, { point: [2.35, 48.85] }), (e: any) => e.code === 'LIVE_OUTSIDE');
  assert.throws(() => shareLocation(id, friend, {}));
  assert.ok(metresBetween([121.4, 31.2], [121.41, 31.2]) > 900 && metresBetween([121.4, 31.2], [121.41, 31.2]) < 1000);
});
test('setting off works without a position; a long metro ride keeps the trip but forgets the old position', async t => {
  const { id, owner, friend, venue } = await setup(); vote(id, owner, { venueId: venue.id });
  let view = shareLocation(id, friend, { left: true });
  assert.equal(view.people[0].point, null); assert.equal(view.people[0].leftSecondsAgo, 0); assert.equal(view.people[0].arrived, false);
  shareLocation(id, friend, { point: [121.40, 31.20], accuracy: 20 }); const real = Date.now; t.after(() => { Date.now = real; });
  Date.now = () => real() + 31 * 60_000; view = getRoom(id).live; assert.equal(view.people.length, 1); assert.equal(view.people[0].point, null);
  Date.now = () => real() + 121 * 60_000; assert.equal(getRoom(id).live.people.length, 0); Date.now = real;
  shareLocation(id, owner, { left: true }); assert.equal(shareLocation(id, owner, { arrived: true }).people.at(-1)!.arrived, true);
});
test('a new route: one request when the person asks, not again within 30 seconds, and friends see it', async t => {
  const { id, owner, friend, venue } = await setup(); let calls = 0;
  const run = async (p: any, v: any) => { calls++; return { participantId: p.id, venueId: v.id, status: 'ok', durationSeconds: 600, distanceMeters: 1, legs: [] } as any; };
  await assert.rejects(reroute(id, friend, { point: [121.4, 31.2] }, run), (e: any) => e.code === 'NO_PLACE');
  vote(id, owner, { venueId: venue.id }); await reroute(id, friend, { point: [121.4, 31.2] }, run);
  assert.equal(getRoom(id).live.people[0].route!.durationSeconds, 600);
  await assert.rejects(reroute(id, friend, { point: [121.4, 31.2] }, run), (e: any) => e.code === 'REROUTE_SOON'); assert.equal(calls, 1);
  const real = Date.now; let add = 0; t.after(() => { Date.now = real; }); Date.now = () => real() + add;
  for (let i = 0; i < 9; i++) { add += 31_000; await reroute(id, friend, { point: [121.4, 31.2] }, run); }
  add += 31_000; await assert.rejects(reroute(id, friend, { point: [121.4, 31.2] }, run), (e: any) => e.code === 'REROUTE_LIMIT'); assert.equal(calls, 10);
});
const noLook = async () => { throw new Error('no search needed'); };
test('one friend changes the place on the way: the whole group is told, and arriving at the old one does not count', async () => {
  const { id, owner, friend, venue } = await setup(); vote(id, owner, { venueId: venue.id });
  shareLocation(id, owner, { left: true }); shareLocation(id, owner, { point: [121.40, 31.20], accuracy: 20 });
  shareLocation(id, friend, { left: true }); shareLocation(id, friend, { arrived: true });
  const next = getRoom(id).plan!.ranked[1].venue, before = getRoom(id).version, out = await changeGoal(id, friend, { venueId: next.id }, noLook);
  assert.equal(out.live.destination!.id, next.id); assert.ok(out.live.destination!.by); assert.ok(out.version > before); assert.equal(out.live.destination!.venue!.name, next.name);
  assert.deepEqual(out.live.people.map(p => [p.arrived, p.leftSecondsAgo]), [[false, null], [false, null]]); assert.deepEqual(out.live.people[0].point, [121.40, 31.20], 'a shared position stays visible');
  assert.equal(out.chat.at(-1)!.goal, true); assert.equal(out.chat.at(-1)!.text, next.name);
  shareLocation(id, friend, { left: true }); assert.equal(shareLocation(id, friend, { arrived: true }).people.find(p => p.arrived)!.arrived, true);
});
test('on the way the place survives changed settings, a new friend and a new search; when everybody is there it is free again', async () => {
  const { id, owner, friend, venue } = await setup(); vote(id, owner, { venueId: venue.id }); shareLocation(id, friend, { left: true });
  const people = structuredClone(getRoom(id).people); people[0].mode = 'moped'; updatePeople(id, owner, { people });
  assert.equal(getRoom(id).plan, null); assert.equal(getRoom(id).live.destination!.id, venue.id, 'before release 25 the place vanished here for everyone');
  assert.equal(shareLocation(id, friend, { arrived: true }).people[0].arrived, true);
  const out = await changeGoal(id, owner, { place: { id: 'pin-1', name: 'Gate', point: [121.46, 31.23] } }, async p => ({ ...venue, ...p }));
  assert.equal(out.live.destination!.name, 'Gate'); await assert.rejects(changeGoal(id, owner, { venueId: 'nope' }, noLook), (e: any) => e.code === 'NO_PLACE');
  await assert.rejects(changeGoal(id, 'x', { venueId: venue.id }, noLook), (e: any) => e.code === 'ROOM_TOKEN');
});
test('changing to a moped on the way asks for one route and leaves the plan and votes alone', async () => {
  const { id, owner, friend, venue } = await setup(); vote(id, owner, { venueId: venue.id }); shareLocation(id, friend, { left: true }); let mode = '';
  await reroute(id, friend, { point: [121.4, 31.2], mode: 'moped' }, async (p, v) => { mode = p.mode; return { participantId: p.id, venueId: v.id, status: 'ok', durationSeconds: 600, distanceMeters: 1, legs: [] }; });
  assert.equal(mode, 'moped'); assert.ok(getRoom(id).plan); assert.equal(Object.keys(getRoom(id).votes).length, 1); assert.notEqual(getRoom(id).people.find(p => p.id === getRoom(id).live.people[0].personId)!.mode, 'moped');
});
