import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getRoom, openRooms, resetRoomsForTests, updatePeople, vote } from '../server/rooms.ts';

test('a group saved while family mode existed still opens, edits and votes', () => {
  const token = 'old-owner-token', route = (participantId: string) => ({ participantId, venueId: 'v', status: 'ok', durationSeconds: 1200, distanceMeters: 5000, legs: [], walkMeters: 700, transfers: 1 });
  const people = [{ id: 'a', name: 'Lin', point: [121.44, 31.2], mode: 'transit', maxMinutes: null, easyWalk: true }, { id: 'b', name: 'Mei', point: [121.47, 31.23], mode: 'transit', maxMinutes: null, easyWalk: false }];
  const constraints = { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' };
  const venue = { id: 'v', name: 'V', type: '', point: [121.45, 31.21], address: '', phone: null, cost: null, hours: null, entrance: null, distance: null, source: 'synthetic' };
  const room = { id: 'oldgroup123', created: Date.now(), expires: Date.now() + 3600e3, version: 7, ownerHash: createHash('sha256').update(token).digest('hex'), ownerPerson: 'a', claims: {}, people, settings: null, votes: {},
    plan: { provider: 'demo', objective: 'fair', constraints, people, ranked: [{ venue, routes: [route('a'), route('b')], changes: [], overBudget: false, eligible: true, violations: [], unknowns: [], maxSeconds: 1200, totalSeconds: 2400, feltMax: 1680, feltTotal: 2880 }] } };
  const file = join(mkdtempSync(join(tmpdir(), 'rooms-old-')), 'rooms.json'); writeFileSync(file, JSON.stringify([room]));
  openRooms(file);
  assert.equal(getRoom('oldgroup123').people.length, 2);
  // An old page that is still open keeps sending the old field: it is accepted and dropped.
  const saved = updatePeople('oldgroup123', token, { version: 7, people: people.map(p => ({ ...p, name: p.name + '!' })) });
  assert.equal(saved.people[0]!.name, 'Lin!'); assert.ok(!('easyWalk' in saved.people[0]!)); assert.ok(saved.plan);
  assert.equal(vote('oldgroup123', token, { venueId: 'v' }).votes.a, 'v');
  resetRoomsForTests();
});

test('a group keeps the chosen avatars and drops anything that is not one', async () => {
  const { createRoom } = await import('../server/rooms.ts');
  const { room } = createRoom({ people: [{ id: 'a', name: 'A', point: [121.44, 31.2], mode: 'transit', avatar: 'a4' }, { id: 'b', name: 'B', point: [121.45, 31.2], mode: 'transit', avatar: '<img>' }] });
  assert.equal(room.people[0]!.avatar, 'a4'); assert.ok(!('avatar' in room.people[1]!)); resetRoomsForTests();
});

test('a person cannot take a name of JavaScript itself as an id and write into shared objects', async () => {
  const { createRoom, joinRoom, react } = await import('../server/rooms.ts');
  const other = { id: 'b', name: 'B', point: [121.45, 31.2], mode: 'transit' };
  for (const id of ['__proto__', 'constructor', 'prototype']) assert.throws(() => createRoom({ people: [{ id, name: 'A', point: [121.44, 31.2], mode: 'transit' }, other] }), /ID/);
  const { room, token } = createRoom({ people: [{ id: 'a', name: 'A', point: [121.44, 31.2], mode: 'transit' }, other] });
  assert.throws(() => joinRoom(room.id, { claim: '__proto__' })); assert.throws(() => react(room.id, token, { venueId: '__proto__', reaction: 'like' }));
  assert.equal(({} as any).r, undefined); resetRoomsForTests();
});
