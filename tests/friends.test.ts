import test from 'node:test';
import assert from 'node:assert/strict';
import { registerFriend, friendsView, addFriend, lookupCode, shareToFriends, stopShareToFriends, removeFriend, deleteFriendAccount, resetFriendsForTests } from '../server/friends.ts';

test('friends: add by code, share only while on, remove', () => {
  resetFriendsForTests();
  const a = registerFriend({ name: 'Arthur' }), b = registerFriend({ name: 'Masha' });
  assert.equal(lookupCode(a.me.code).name, 'Arthur');
  addFriend(b.me.id, b.token, { code: a.me.code });
  assert.equal(friendsView(a.me.id, a.token).friends[0].name, 'Masha');
  assert.equal(friendsView(b.me.id, b.token).friends[0].live, null);
  shareToFriends(a.me.id, a.token, { point: [121.43, 31.23], accuracy: 20 });
  assert.deepEqual(friendsView(b.me.id, b.token).friends[0].live?.point, [121.43, 31.23]);
  stopShareToFriends(a.me.id, a.token);
  assert.equal(friendsView(b.me.id, b.token).friends[0].live, null);
  removeFriend(b.me.id, b.token, a.me.id);
  assert.equal(friendsView(a.me.id, a.token).friends.length, 0);
});
test('friends: strangers never see a position and bad tokens fail', () => {
  resetFriendsForTests();
  const a = registerFriend({ name: 'A' }), c = registerFriend({ name: 'C' });
  shareToFriends(a.me.id, a.token, { point: [121.4, 31.2] });
  assert.equal(friendsView(c.me.id, c.token).friends.length, 0);
  assert.throws(() => friendsView(a.me.id, 'nope'), /expired/);
  assert.throws(() => shareToFriends(a.me.id, a.token, { point: [10, 10] }), /China/);
  assert.throws(() => addFriend(a.me.id, a.token, { code: a.me.code }), /own/);
  assert.throws(() => registerFriend({ name: '   ' }));
  deleteFriendAccount(a.me.id, a.token);
  assert.throws(() => friendsView(a.me.id, a.token));
});

import { walkDetour } from '../server/amap/client.ts';
test('walkDetour flags long walks only when much longer than the straight line', () => {
  assert.ok(walkDetour([121.43, 31.23], [121.433, 31.23], 700));   // ~285 m straight, 700 m route
  assert.equal(walkDetour([121.43, 31.23], [121.433, 31.23], 400), null);
  assert.equal(walkDetour([121.43, 31.23], [121.433, 31.23], 300), null);
});

import { inviteFriends, dismissInvite } from '../server/friends.ts';
test('friends: plan-together invites reach only friends and can be dismissed', () => {
  resetFriendsForTests();
  const a = registerFriend({ name: 'Arthur' }), b = registerFriend({ name: 'Masha' }), c = registerFriend({ name: 'Stranger' });
  addFriend(b.me.id, b.token, { code: a.me.code });
  inviteFriends(a.me.id, a.token, { roomId: 'room1', claims: { [b.me.id]: 'f1', [c.me.id]: 'f2' } }, () => true);
  const seen = friendsView(b.me.id, b.token).invites;
  assert.equal(seen.length, 1); assert.equal(seen[0].from, 'Arthur'); assert.equal(seen[0].personId, 'f1');
  assert.equal(friendsView(c.me.id, c.token).invites.length, 0);
  assert.throws(() => inviteFriends(a.me.id, a.token, { roomId: 'gone', claims: {} }, () => false), /no longer open/);
  dismissInvite(b.me.id, b.token, { id: seen[0].id });
  assert.equal(friendsView(b.me.id, b.token).invites.length, 0);
});

import { suggestPlaces } from '../server/amap/client.ts';
test('suggestPlaces falls back to keyword search and ranks by distance to the map centre', async () => {
  process.env.AMAP_WEB_KEY = 'test'; process.env.ENABLE_LIVE_APIS = 'true';
  const calls: string[] = [];
  const fetcher = (async (input: any) => {
    const u = new URL(String(input)); calls.push(u.pathname);
    const body = u.pathname.includes('inputtips') ? { status: '1', infocode: '10000', tips: [] }
      : { status: '1', infocode: '10000', pois: [
        { id: 'a', name: 'Far Cafe', location: '121.50,31.20', address: 'x', typecode: '050500', type: '餐饮服务;咖啡厅' },
        { id: 'b', name: 'Near Cafe', location: '121.44,31.22', address: 'y', typecode: '050500', type: '餐饮服务;咖啡厅' }] };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const out = await suggestPlaces('cafe', fetcher, undefined, [121.44, 31.22]);
  assert.deepEqual(calls.map(c => c.split('/').pop()), ['inputtips', 'text']);
  assert.equal(out[0].name, 'Near Cafe');
});

import { recoverFriend, newRecoveryCode } from '../server/friends.ts';
test('friends: recovery code restores the profile on a new device and rotates the token', () => {
  resetFriendsForTests();
  const a = registerFriend({ name: 'Arthur', avatar: 'a3' });
  assert.match(a.recovery, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const back = recoverFriend({ code: a.recovery.toLowerCase().replace(/-/g, ' ') });
  assert.equal(back.me.id, a.me.id); assert.equal(back.me.avatar, 'a3');
  assert.throws(() => friendsView(a.me.id, a.token), /expired/);
  assert.equal(friendsView(back.me.id, back.token).me.name, 'Arthur');
  assert.throws(() => recoverFriend({ code: 'AAAA-BBBB-CCCC' }), /not right/);
  const fresh = newRecoveryCode(back.me.id, back.token);
  assert.throws(() => recoverFriend({ code: a.recovery }), /not right/);
  assert.equal(recoverFriend({ code: fresh.recovery }).me.id, a.me.id);
});

test('suggestPlaces puts the named station first and station exits last', async () => {
  process.env.ENABLE_LIVE_APIS = 'true'; process.env.AMAP_WEB_KEY = 'k';
  const tip = (name: string, x: number) => ({ name, address: 'a', location: `${x},31.30`, typecode: '150500' });
  const fetcher = (async () => new Response(JSON.stringify({ status: '1', infocode: '10000', tips: [tip('五角场派出所', 121.50), tip('五角场地铁站3号口', 121.501), tip('五角场(地铁站)', 121.514)] }))) as unknown as typeof fetch;
  const out = await suggestPlaces('五角场', fetcher, undefined, [121.5, 31.3]);
  assert.equal(out[0].name, '五角场(地铁站)'); assert.equal(out.at(-1)!.name, '五角场地铁站3号口');
});
