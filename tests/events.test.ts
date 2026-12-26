import test from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, eventsFor, eventVenue, eventVisit, onDay } from '../public/events.js';
import { planMeeting } from '../server/planner.ts';
import { planInput } from '../server/validation.ts';
test('events: unique ids, sane dates, links and Shanghai coordinates', () => {
  assert.equal(new Set(EVENTS.map(e => e.id)).size, EVENTS.length);
  for (const e of EVENTS) {
    assert.ok(e.start <= e.end, e.id); assert.match(e.url, /^https:\/\//); assert.ok(e.point, e.id);
    assert.ok(e.point[0] > 121 && e.point[0] < 121.9 && e.point[1] > 30.9 && e.point[1] < 31.5, e.id);
  }
});
test('events: finished ones disappear, closed days and exact dates are respected', () => {
  assert.equal(eventsFor('all', '2026-12-28').some(e => e.id === 'christkindl'), false);
  assert.equal(eventVenue('christkindl', '2026-12-28'), null);
  const psa = EVENTS.find(e => e.id === 'liujiakun')!; // closed on Mondays
  assert.equal(onDay(psa, '2026-12-28'), false); assert.equal(onDay(psa, '2026-12-29'), true);
  const disney = EVENTS.find(e => e.id === 'disneymarket')!;
  assert.equal(onDay(disney, '2026-12-29'), false); assert.equal(onDay(disney, '2026-12-31'), true);
  assert.equal(eventsFor('today', '2026-12-22').some(e => e.id === 'met'), false); // closing day not confirmed: no claim
  assert.ok(eventsFor('free', '2026-12-28').every(e => e.free));
});
test('events: planning a trip to an event gives one place with a route per person', async () => {
  const id = EVENTS.at(0)!.id;
  const raw = { provider: 'demo', objective: 'fair', eventId: id, participants: [{ id: 'a', name: 'A', point: [121.44, 31.2], mode: 'transit' }, { id: 'b', name: 'B', point: [121.5, 31.3], mode: 'transit' }],
    constraints: { cuisine: '', budget: null, maxMinutes: null, date: '', time: '' }, center: [121.45, 31.22], radius: 500 };
  const plan = await planMeeting(planInput(raw));
  assert.equal(plan.ranked.length, 1); assert.equal(plan.ranked[0].venue.id, `event-${id}`); assert.equal(plan.ranked[0].routes.length, 2);
  assert.throws(() => planInput({ ...raw, eventId: 'nope' }), /no longer listed/);
});

test('events: trips are planned for a sensible time, never the middle of the night', () => {
  const at = (iso: string) => Date.parse(`${iso}:00+08:00`);
  assert.deepEqual(eventVisit('hirst', at('2026-12-22T23:15')), { date: '2026-12-23', time: '14:00' });
  assert.deepEqual(eventVisit('hirst', at('2026-12-23T10:00')), { date: '2026-12-23', time: '14:00' });
  assert.deepEqual(eventVisit('liujiakun', at('2026-12-27T20:00')), { date: '2026-12-29', time: '14:00' }); // closed on Monday
  assert.deepEqual(eventVisit('pahud', at('2026-12-22T23:15')), { date: '2027-01-07', time: '18:30' });
  assert.deepEqual(eventVisit('sharks', at('2027-01-03T18:00')), { date: '', time: '' });
});
