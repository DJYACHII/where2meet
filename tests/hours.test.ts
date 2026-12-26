import test from 'node:test';
import assert from 'node:assert/strict';
import { openStatus, parseHours } from '../public/hours.js';

const wed = '2026-12-16', sat = '2026-12-19';
test('simple daily hours', () => {
  assert.equal(openStatus('10:00-22:00', wed, 18 * 60 + 40).status, 'open');
  assert.equal(openStatus('10:00-22:00', wed, 21 * 60).status, 'closing');
  assert.equal(openStatus('10:00-22:00', wed, 22 * 60 + 10).status, 'closed');
  assert.equal(openStatus('周一至周日 11:00-14:00,17:00-21:30', wed, 15 * 60).status, 'closed');
  assert.equal(openStatus('周一至周日 11:00-14:00,17:00-21:30', wed, 18 * 60).status, 'open');
});
test('past midnight and 24 hours', () => {
  assert.equal(openStatus('11:00-次日02:00', wed, 23 * 60 + 30).status, 'open');
  assert.equal(openStatus('17:00-03:00', wed, 60).status, 'open'); // 01:00, 120 min left
  assert.equal(openStatus('17:00-03:00', wed, 120).status, 'closing');
  assert.equal(openStatus('营业时间 10:00-22:00', wed, 600).status, 'open');
  assert.equal(openStatus('24小时营业', wed, 4 * 60).status, 'open');
});
test('weekday rules', () => {
  const h = '周一至周五 11:00-21:00；周六-周日 10:00-23:00';
  assert.equal(openStatus(h, wed, 21 * 60 + 30).status, 'closed');
  assert.equal(openStatus(h, sat, 21 * 60 + 45).status, 'closing');
  assert.equal(openStatus(h, sat, 20 * 60).status, 'open');
});
test('holiday schedule after regular hours is ignored', () => {
  const h = '周一至周日 11:00-14:00,17:00-01:00 10-01至10-07 周一至周日 10:00-14:00,17:00-22:00';
  assert.equal(openStatus(h, wed, 15 * 60).status, 'closed');
  assert.equal(openStatus(h, wed, 23 * 60).status, 'open');
});
test('unknown text stays unknown', () => {
  assert.equal(openStatus('节假日另行通知', wed, 600).status, 'unknown');
  assert.equal(openStatus(null, wed, 600).status, 'unknown');
  assert.equal(openStatus('10:00-22:00', '', 600).status, 'unknown');
  assert.equal(parseHours('春节 10:00-15:00'), null);
});

test('ranking checks hours against "now" only when asked (live data); demo and tests do not depend on the clock', async () => {
  const { rankVenues } = await import('../server/ranking.ts');
  const venue = { id: 'v', name: 'V', type: '', typecode: '050100', point: [121.47, 31.23], entrance: null, distance: 100, cost: 100, hours: '10:00-21:30', rating: null, address: '', tel: null, photo: null } as any;
  const people = [{ id: 'a', name: 'A', point: [121.4, 31.2], mode: 'transit', maxMinutes: null }, { id: 'b', name: 'B', point: [121.5, 31.25], mode: 'transit', maxMinutes: null }] as any;
  const routes = people.map((p: any) => ({ participantId: p.id, venueId: 'v', status: 'ok', durationSeconds: 1200, distanceMeters: 5000, legs: [] }));
  const filters = { cuisine: null, budget: null, maxMinutes: null, date: '', time: '' } as any;
  assert.equal(rankVenues([venue], people, routes, filters, 'fair')[0].open?.status, 'unknown');
  const late = new Date('2026-12-16T13:30:00Z'); // 21:30 Beijing
  assert.equal(rankVenues([venue], people, routes, filters, 'fair', late)[0].open?.status, 'closed');
  const noon = new Date('2026-12-16T04:00:00Z'); // 12:00 Beijing
  assert.equal(rankVenues([venue], people, routes, filters, 'fair', noon)[0].open?.status, 'open');
});
