import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRoute } from '../server/amap/normalize.ts';
import { compromiseOptions } from '../public/limits.js';

const route = (seconds: number, walking: number) => ({cost: {duration: seconds}, walking_distance: walking,
  segments: [{walking: {distance: walking}, bus: {buslines: [{name: '地铁2号线', departure_stop: {name: 'A'}, arrival_stop: {name: 'B'}, via_num: 2}]}}]});

test('route facts survive missing geometry and distinguish unknown from zero', () => {
  const result = normalizeRoute({route: {transits: [route(4200, 603)]}}, 'transit', 'p', 'v');
  assert.equal(result.walkMeters, 603);
  assert.equal(result.legs.find(l => l.type === 'walking')?.metres, 603);
  assert.equal(result.legs.find(l => l.type === 'transit')?.from, 'A');
  assert.equal(result.legs.find(l => l.type === 'transit')?.path.length, 0);
  const sparse = normalizeRoute({route: {transits: [{cost: {duration: '600'}}]}}, 'transit', 'p', 'v');
  assert.equal(sparse.walkMeters, null);
  assert.equal(sparse.transfers, null);
  const alternatives = {route: {transits: [route(1200, 1000), route(4200, 603)]}};
  assert.equal(normalizeRoute(alternatives, 'transit', 'p', 'v').durationSeconds, 1200);
});

test('closed restaurants are never suggested as a zero-minute compromise', () => {
  const result = compromiseOptions([{venue: {id: 'closed'}, maxSeconds: 600, overBudget: false, changes: [], open: {status: 'closed'}}]);
  assert.deepEqual(result, []);
});
