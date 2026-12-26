import test from 'node:test';
import assert from 'node:assert/strict';
import { answerRequest, enterMeet, friendsView, inviteFriends, registerFriend, requestFriend, resetFriendsForTests } from '../server/friends.ts';
import { createRoom, getRoom, resetRoomsForTests, roomOpen, say } from '../server/rooms.ts';

const people = (friend: string) => [{ id: 'p1', name: 'Me', point: [121.47, 31.23], mode: 'transit' }, { id: 'f1', name: friend, point: [121.48, 31.24], mode: 'transit', unset: true }];
function pair() {
  resetFriendsForTests(); resetRoomsForTests();
  const a: any = registerFriend({ name: 'Arthur' }), b: any = registerFriend({ name: 'Lin' });
  requestFriend(a.me.id, a.token, { number: b.me.number }); answerRequest(b.me.id, b.token, { id: a.me.id, accept: true });
  return { a, b };
}
test('two friends who both tap Meet end up in one room and read each other', () => {
  const { a, b } = pair(), ra: any = createRoom({ people: people('Lin') }), rb: any = createRoom({ people: people('Arthur') });
  const first: any = inviteFriends(a.me.id, a.token, { roomId: ra.room.id, claims: { [b.me.id]: 'f1' }, me: ra.me }, roomOpen); assert.equal(first.join, undefined);
  const second: any = inviteFriends(b.me.id, b.token, { roomId: rb.room.id, claims: { [a.me.id]: 'f1' }, me: rb.me }, roomOpen); assert.equal(second.join.roomId, ra.room.id);
  const inB: any = enterMeet(b.me.id, b.token, { friendId: a.me.id }); assert.equal(inB.room.id, ra.room.id); assert.equal(inB.me, 'f1');
  say(ra.room.id, ra.token, { text: 'Hotpot?' }); say(ra.room.id, inB.token, { text: 'Yes' });
  assert.deepEqual(getRoom(ra.room.id).chat.map(m => m.text), ['Hotpot?', 'Yes']);
  const seen: any = friendsView(a.me.id, a.token).friends[0]; assert.deepEqual(seen.meet.last, { id: 2, text: 'Yes', mine: false });
});
test('a friend can come back from another browser, a stranger cannot, and a new meetup can be started', () => {
  const { a, b } = pair(), r: any = createRoom({ people: people('Lin') }); inviteFriends(a.me.id, a.token, { roomId: r.room.id, claims: { [b.me.id]: 'f1' }, me: r.me }, roomOpen);
  const back: any = enterMeet(a.me.id, a.token, { friendId: b.me.id }); assert.equal(back.me, 'p1'); say(r.room.id, back.token, { text: 'new phone' }); say(r.room.id, r.token, { text: 'old phone' });
  const c: any = registerFriend({ name: 'Stranger' }); assert.deepEqual(enterMeet(c.me.id, c.token, { friendId: a.me.id }), { room: null }); assert.throws(() => enterMeet(a.me.id, 'wrong', { friendId: b.me.id }));
  enterMeet(b.me.id, b.token, { end: r.room.id }); assert.deepEqual(enterMeet(a.me.id, a.token, { friendId: b.me.id }), { room: null });
});
