import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeRoute } from '../server/amap/normalize.ts';
import { buildTrip, hint, locate, look, metres, placeAt, takeFix, traveller } from '../public/trip.js';

// Two real Gaode answers recorded on 23 Dec 2026: Xujiahui -> 一大会址 by metro line 1, and a 913 m walk.
const raw = JSON.parse(readFileSync(new URL('./fixtures/gaode-trip-routes.json', import.meta.url), 'utf8'));
const metro = normalizeRoute(raw.transit, 'transit', 'a', 'v'), walk = normalizeRoute(raw.walking, 'walking', 'a', 'v');
const en = (a: string, _b: string) => a, zh = (_a: string, b: string) => b, T0 = 1_800_000_000_000;

test('the timetable covers the whole trip and ends at the place', () => {
  const trip = buildTrip(metro)!;
  assert.deepEqual(trip.legs.map((l: any) => l.type), ['walking', 'transit', 'walking']); assert.equal(trip.total, 1573);
  assert.equal(Math.round(trip.legs.reduce((s: number, l: any) => s + l.wait + l.move, 0)), 1573);
  assert.ok(metres(placeAt(trip, 0).point, trip.legs[0].path[0]) < 1); assert.ok(metres(placeAt(trip, 9999).point, trip.end) < 1);
  let last = -1; for (let s = 0; s <= trip.total; s += 20) { const p = placeAt(trip, s), k = p.leg * 1e6 + p.metres; assert.ok(k >= last, 'never moves backwards'); last = k; }
  assert.equal(buildTrip({ status: 'error', durationSeconds: null, legs: [] } as any), null);
});
test('big hints: walk to the metro, line and stops left, get off, walk to the place', () => {
  const trip = buildTrip(metro)!, at = (s: number, t = zh) => hint(trip, s, '火锅店', t);
  assert.match(at(0).main, /^步行 7\d\d 米，到徐家汇站$|^步行 [67]\d\d 米，到徐家汇站$/); assert.match(at(0).sub, /17号口进站/); assert.equal(at(0).then, '然后坐1号线，4站');
  const ride = trip.legs[1], start = ride.start + ride.wait;
  assert.equal(at(ride.start + 1).main, '1号线，4 站'); assert.match(at(ride.start + 1).sub, /往富锦路方向 · 到一大会址·黄陂南路站下车 · 2号口出站/);
  assert.equal(at(ride.start + 1, en).main, 'Line 1, 4 stops');
  assert.equal(at(start + ride.move * .95).main, '下一站下车：一大会址·黄陂南路站'); assert.match(at(trip.legs[2].start + 1).main, /到火锅店$/);
  const w = buildTrip(walk)!; assert.equal(w.legs.length, 1); assert.match(hint(w, 0, 'X', zh).sub, /1\d\d 米后左转|120 米后左转/); assert.match(hint(w, 0, 'X', en).sub, /turn left/);
});
test('a fresh position is real; without one the timetable carries on and says so', () => {
  const trip = buildTrip(metro)!, who = traveller(trip, T0);
  let v = look(who, T0 + 300_000); assert.equal(v.approx, true); assert.equal(v.age, null); assert.equal(v.left, 1273);
  const spot = placeAt(trip, 400).point; takeFix(who, spot, 15, T0 + 500_000); v = look(who, T0 + 510_000);
  assert.equal(v.approx, false); assert.deepEqual(v.point, spot); assert.ok(Math.abs(v.sec - 400) < 25, String(v.sec));
  // Ten minutes underground: no new position. The avatar moves on from the last real spot, marked as approximate.
  v = look(who, T0 + 1_100_000); assert.equal(v.approx, true); assert.equal(v.age, 600); assert.ok(Math.abs(v.sec - 1000) < 25);
  // The timetable alone never says "arrived".
  v = look(who, T0 + 9_000_000); assert.equal(v.arrived, false); assert.equal(v.late, true); assert.ok(v.left >= 60);
});
test('leaving the route is noticed after several positions, not after one jump, and coming back clears it', () => {
  const trip = buildTrip(walk)!, who = traveller(trip, T0), on = placeAt(trip, 200).point, wrong: [number, number] = [on[0] + .004, on[1] - .003];
  takeFix(who, on, 10, T0 + 200_000); takeFix(who, wrong, 10, T0 + 210_000); assert.equal(who.off, false);
  takeFix(who, wrong, 10, T0 + 220_000); assert.equal(who.off, false); takeFix(who, wrong, 10, T0 + 232_000); assert.equal(who.off, true);
  takeFix(who, wrong, 900, T0 + 240_000); assert.equal(who.pointAt, T0 + 232_000, 'a very rough position is ignored');
  takeFix(who, placeAt(trip, 260).point, 10, T0 + 260_000); assert.equal(who.off, false);
  assert.ok(locate(trip, on, 200)!.off < 5);
});
