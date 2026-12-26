import assert from 'node:assert/strict';
import test from 'node:test';
import { compareVenues } from '../public/limits.js';
import { believableCost } from '../server/amap/normalize.ts';

const place = (id: string, minutes: number, open: string, eligible = true) => ({ venue: { id, rating: 4.5 }, eligible, maxSeconds: minutes * 60, totalSeconds: minutes * 180, open: { status: open } });
const order = (list: any[], objective: string) => list.sort((a, b) => compareVenues(a, b, objective)).map(r => r.venue.id);

test('a place that closes soon after arriving is not the first pick, unless the others are much farther', () => {
  assert.deepEqual(order([place('soon', 38, 'closing'), place('open', 41, 'open'), place('soon2', 40, 'closing')], 'fair'), ['open', 'soon', 'soon2']);
  assert.deepEqual(order([place('far', 60, 'open'), place('soon', 38, 'closing')], 'fair'), ['soon', 'far']);
  assert.deepEqual(order([place('soon', 38, 'closing'), place('open', 41, 'open')], 'total'), ['open', 'soon']);
  assert.deepEqual(order([place('unknown', 41, 'unknown'), place('soon', 38, 'closing')], 'fair'), ['unknown', 'soon']);
  assert.deepEqual(order([place('late', 30, 'open', false), place('soon', 38, 'closing')], 'fair'), ['soon', 'late']);
});
test('a price nobody could pay there is unknown; cheap noodles stay cheap', () => {
  assert.equal(believableCost(10, '050117'), null); assert.equal(believableCost(10, '050000|050202'), null);
  assert.equal(believableCost(60, '050117'), 60); assert.equal(believableCost(12, '050100'), 12);
  assert.equal(believableCost(2, '050301'), null); assert.equal(believableCost(3, '110101'), 3);
  assert.equal(believableCost(0, '050100'), null); assert.equal(believableCost(null, '050117'), null);
});

import { createAssets } from '../server/assets.ts';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

test('page files: named by content, kept by the browser, compressed, and linked to the same release', async () => {
  const dir = fileURLToPath(new URL('../public/', import.meta.url)), send = createAssets(dir, ['index.html', 'app.js', 'map.js', 'i18n.js', 'avatars.js', 'pins.js', 'events.js', 'limits.js', 'trip.js', 'qrcode.js', 'styles.css', 'family.css', 'favicon.svg']);
  const html = (await send('index.html', null, '')).body.toString(), v = /app\.js\?v=([0-9a-f]{12})/.exec(html)![1]!;
  assert.match(html, new RegExp(`styles\\.css\\?v=${v}`)); assert.match(html, new RegExp(`modulepreload" href="/map\\.js\\?v=${v}`));
  assert.equal((await send('index.html', v, '')).keep, false); assert.equal((await send('app.js', v, '')).keep, true);
  assert.equal((await send('app.js', 'old', '')).keep, false); assert.equal((await send('app.js', null, '')).keep, false);
  const app = await send('app.js', v, ''), js = app.body.toString();
  assert.ok(!/(?:from\s+|import\()['"]\.\/[\w-]+\.js['"]/.test(js)); assert.ok(js.includes(`./qrcode.js?v=${v}`));
  assert.equal(brotliDecompressSync((await send('app.js', v, 'gzip, br')).body).toString(), js); assert.equal(gunzipSync((await send('app.js', v, 'gzip')).body).toString(), js);
});
