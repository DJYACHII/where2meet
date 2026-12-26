import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { AVATAR_IDS, avatarSvg, FACE, faceId, facePick } from '../public/avatars.js';
import { buildTrip, lineSign, marks, metres, piece, steps } from '../public/trip.js';
import { normalizeRoute, photoList } from '../server/amap/normalize.ts';
import { isAvatar } from '../server/validation.ts';
import { createApp } from '../server/index.ts';

const zh = (_a: string, b: string) => b, raw = JSON.parse(readFileSync(new URL('./fixtures/gaode-trip-routes.json', import.meta.url), 'utf8'));
test('a face someone made: every choice draws, the id is safe to store, and the server accepts only such ids', () => {
  for (const k of Object.keys(FACE) as (keyof typeof FACE)[]) { assert.ok(FACE[k].length <= 10); for (let i = 0; i < FACE[k].length; i++) { const id = faceId({ [k]: i } as any); assert.ok(isAvatar(id)); assert.match(avatarSvg(id), /^<svg/); assert.ok(!/undefined|NaN/.test(avatarSvg(id)), id); assert.equal((facePick(id) as any)[k], i); } }
  for (const id of AVATAR_IDS) { assert.ok(isAvatar(id)); assert.match(avatarSvg(id), /^<svg/); }
  for (const bad of ['a13', 'a0', 'x123', 'x12345678', '<svg>', '', null, 7]) assert.equal(isAvatar(bad), false);
});
test('stations, entrances, exits and the line sign come from the real Gaode route', () => {
  const trip = buildTrip(normalizeRoute(raw.transit, 'transit', 'a', 'v'))!, m = marks(trip, zh), stops = m.filter((x: any) => x.kind === 'stop');
  assert.deepEqual(stops.map((x: any) => [x.name, x.gate]), [['徐家汇站', '17号口进站'], ['一大会址·黄陂南路站', '2号口出站']]);
  assert.deepEqual(stops[0].point, [121.436923, 31.195832], 'the sign stands at the entrance itself');
  assert.equal(m.filter((x: any) => x.kind === 'via').length, 3); assert.deepEqual(m.find((x: any) => x.kind === 'line').sign, { text: '1', color: '#e4002b', dark: false, metro: true });
  const list = steps(trip, '火锅店', zh); assert.equal(list.length, 3); assert.match(list[1].main, /^1号线 往富锦路方向$/); assert.match(list[1].sub, /徐家汇站 \(17号口进站\) → 4 站 → 一大会址·黄陂南路站 \(2号口出站\)/); assert.equal(list[2].sub, '到火锅店');
  assert.equal(lineSign('700路').text, '700路'); assert.equal(lineSign('700路').metro, false);
  const tail = piece(trip, 300, 900); assert.ok(tail.length > 3); assert.ok(metres(piece(trip, 0, trip.total).at(-1)!, trip.end) < 1);
});
test('photos: at most three, Gaode hosts only, and the photo address cannot be used for other sites', async t => {
  assert.equal(photoList([1, 2, 3, 4].map(i => ({ url: `http://store.is.autonavi.com/showpic/${i}` }))).length, 3);
  const asked: string[] = [], server = createApp(async u => { asked.push(String(u)); return String(u).endsWith('/html') ? new Response('<b>', { headers: { 'content-type': 'text/html' } }) : new Response(new Uint8Array([1, 2]), { headers: { 'content-type': 'image/jpeg' } }); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.closeAllConnections(); server.close(); });
  const get = (u: string) => fetch(`http://127.0.0.1:${(server.address() as any).port}/api/photo?u=${encodeURIComponent(u)}`);
  const ok = await get('https://store.is.autonavi.com/showpic/1'); assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  for (const bad of ['http://127.0.0.1:4173/', 'https://evil.example/a.jpg', 'https://amap.com.evil.example/a', 'file:///etc/passwd', '']) assert.equal((await get(bad)).status, 400);
  assert.equal(asked.length, 1); assert.equal((await get('https://store.is.autonavi.com/html')).status, 502);
});
