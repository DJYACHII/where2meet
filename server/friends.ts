// Friends: a saved friend list (like a map app's "friends" layer). Friends are added with a private invite link,
// and a friend sees your live position ONLY while you have switched sharing on (max 2 h, memory only, never written to disk).
// Only names, invite codes and the friend graph are saved (token hashes, no locations).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { lastMessage, rejoinRoom, roomOpen } from './rooms.ts';
import { AppError, isAvatar, object, point, text } from './validation.ts';
import type { Point } from './types.ts';

export const FRIEND_SHARE_MAX_MS = 2 * 60 * 60 * 1000;
export const FRIEND_STALE_MS = 30 * 60 * 1000;
const MIN_GAP_MS = 5000, MAX_USERS = 5000, MAX_FRIENDS = 30;
type User = { id: string; name: string; avatar?: string; tokenHash: string; recoveryHash?: string; code: string; number?: string; requests?: string[]; friends: string[]; created: number };
type Spot = { point: Point; accuracy: number | null; at: number; started: number };
type Invite = { id: string; fromId: string; fromName: string; roomId: string; personId: string; at: number };
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
// Two friends share ONE meetup and one chat, whoever taps first (memory only).
type Meet = { roomId: string; persons: Record<string, string> };
const meets = new Map<string, Meet>();
const pairKey = (a: string, b: string) => [a, b].sort().join('|');
function openMeet(a: string, b: string, exists: (roomId: string) => boolean = roomOpen) { const m = meets.get(pairKey(a, b)); if (m && !exists(m.roomId)) { meets.delete(pairKey(a, b)); return null; } return m ?? null; }
const invites = new Map<string, Invite[]>(); // recipient id -> invites (memory only; rooms expire after 24 h anyway)
const users = new Map<string, User>();
const spots = new Map<string, Spot>(); // memory only
let file: string | undefined;

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const newCode = () => randomBytes(8).toString('base64url').replace(/[-_]/g, 'x').slice(0, 10);
function same(a: string, b: string) { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); }
function save() {
  if (!file) return;
  try { const tmp = `${file}.tmp`; writeFileSync(tmp, JSON.stringify({ users: [...users.values()] }), { mode: 0o600 }); renameSync(tmp, file); } catch { /* best effort */ }
}
export function openFriends(path: string) {
  file = path;
  try { for (const u of (JSON.parse(readFileSync(path, 'utf8')).users ?? []) as User[]) users.set(u.id, u); } catch { /* first run */ }
}
export function resetFriendsForTests() { asks.clear(); meets.clear(); users.clear(); spots.clear(); invites.clear(); file = undefined; fails.length = 0; }

// Recovery code: shown to the person, only its hash is stored. It restores the profile on a new phone or after clearing the browser.
const RECOVERY_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newRecovery = () => { const b = randomBytes(12); let out = ''; for (let i = 0; i < 12; i++) out += RECOVERY_CHARS[b[i]! % RECOVERY_CHARS.length]; return out.replace(/(.{4})(?=.)/g, '$1-'); };
const normRecovery = (raw: unknown) => (typeof raw === 'string' ? raw : '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const fails: number[] = []; // recent failed recovery attempts (all clients together)

function cleanAvatar(raw: unknown): string | undefined { return isAvatar(raw) ? raw : undefined; }
function cleanName(raw: unknown) {
  const name = text(raw, 24).replace(/[\u0000-\u001f<>]/g, '').trim();
  if (!name) throw new AppError('Enter a name your friends will recognise.');
  return name;
}
function auth(id: string | undefined, token: string | undefined): User {
  const u = id ? users.get(id) : undefined;
  if (!u || !token || !same(u.tokenHash, hash(token))) throw new AppError('Friends session expired. Reopen Friends to start again.', 401, 'FRIEND_AUTH');
  return u;
}
function pruneSpot(id: string, now = Date.now()) {
  const s = spots.get(id);
  if (s && (now - s.started > FRIEND_SHARE_MAX_MS || now - s.at > FRIEND_STALE_MS)) { spots.delete(id); return undefined; }
  return s;
}
function myInvites(id: string, now = Date.now()) {
  const list = (invites.get(id) ?? []).filter(i => now - i.at < INVITE_TTL_MS && users.has(i.fromId));
  invites.set(id, list);
  return list.slice(-5).map(i => ({ id: i.id, from: i.fromName, roomId: i.roomId, personId: i.personId, minutesAgo: Math.round((now - i.at) / 60000) }));
}
// A 6-digit friend number that is easy to say out loud. Knowing it only lets someone ASK; the owner still has to accept.
function numberOf(u: User) {
  if (u.number) return u.number;
  const taken = new Set([...users.values()].map(x => x.number));
  let n = ''; do { n = String(100000 + randomBytes(4).readUInt32BE() % 900000); } while (taken.has(n));
  u.number = n; save(); return n;
}
const asks = new Map<string, number[]>(); // who asked, when (memory only): stops people from trying every number
function connect(a: User, b: User) {
  if (a.friends.length >= MAX_FRIENDS || b.friends.length >= MAX_FRIENDS) throw new AppError('The friend list is full (30).', 400);
  if (!a.friends.includes(b.id)) a.friends.push(b.id);
  if (!b.friends.includes(a.id)) b.friends.push(a.id);
  a.requests = (a.requests ?? []).filter(x => x !== b.id); b.requests = (b.requests ?? []).filter(x => x !== a.id);
}
/** Ask someone to be friends by their number. If they already asked you, you are connected at once. */
export function requestFriend(id: string | undefined, token: string | undefined, raw: unknown) {
  const me = auth(id, token), n = text(object(raw).number, 20).replace(/\D/g, ''), now = Date.now();
  const recent = (asks.get(me.id) ?? []).filter(t => now - t < 60 * 60 * 1000);
  if (recent.length >= 20) throw new AppError('Too many friend requests. Try again in an hour.', 429, 'FRIEND_ASKS');
  recent.push(now); asks.set(me.id, recent);
  const other = n.length === 6 ? [...users.values()].find(x => x.number === n) : undefined;
  if (!other) throw new AppError('No one has this number. Check it with your friend.', 404, 'FRIEND_NUMBER');
  if (other.id === me.id) throw new AppError('This is your own number.', 400, 'FRIEND_SELF');
  if (me.friends.includes(other.id)) return { result: 'already', ...view(me) };
  if (me.requests?.includes(other.id)) { connect(me, other); save(); return { result: 'connected', ...view(me) }; }
  other.requests = [...(other.requests ?? []).filter(x => x !== me.id), me.id].slice(-20); save();
  return { result: 'sent', ...view(me) };
}
export function answerRequest(id: string | undefined, token: string | undefined, raw: unknown) {
  const me = auth(id, token), v = object(raw), from = text(v.id, 40), other = users.get(from);
  if (!me.requests?.includes(from)) throw new AppError('This request is gone.', 404);
  if (v.accept === true && other) connect(me, other); else me.requests = me.requests.filter(x => x !== from);
  save(); return view(me);
}
function view(me: User) {
  const now = Date.now(), mine = pruneSpot(me.id, now);
  return {
    invites: myInvites(me.id, now),
    requests: (me.requests ?? []).map(x => users.get(x)).filter((u): u is User => !!u).map(u => ({ id: u.id, name: u.name, avatar: u.avatar ?? null })),
    me: { id: me.id, name: me.name, avatar: me.avatar ?? null, code: me.code, number: numberOf(me), sharing: mine ? { endsInMinutes: Math.max(0, Math.round((mine.started + FRIEND_SHARE_MAX_MS - now) / 60000)) } : null },
    friends: me.friends.map(fid => users.get(fid)).filter((f): f is User => !!f).map(f => {
      const s = pruneSpot(f.id, now), m = openMeet(me.id, f.id), last = m ? lastMessage(m.roomId) : null;
      return { id: f.id, name: f.name, avatar: f.avatar ?? null, meet: m ? { roomId: m.roomId, last: last ? { id: last.id, text: last.text, mine: last.person === null || last.person === m.persons[me.id] } : null } : null, live: s ? { point: s.point, accuracy: s.accuracy, secondsAgo: Math.max(0, Math.round((now - s.at) / 1000)) } : null };
    }),
  };
}
export function registerFriend(raw: unknown) {
  if (users.size >= MAX_USERS) throw new AppError('Friends is full right now. Try again later.', 503);
  const v = object(raw), token = randomBytes(24).toString('base64url'), id = randomBytes(9).toString('base64url');
  const recovery = newRecovery();
  const u: User = { id, name: cleanName(v.name), avatar: cleanAvatar(v.avatar), tokenHash: hash(token), recoveryHash: hash(normRecovery(recovery)), code: newCode(), friends: [], created: Date.now() };
  users.set(id, u); save();
  return { token, recovery, ...view(u) };
}
/** A new recovery code (the old one stops working). Also how older profiles without one get theirs. */
export function newRecoveryCode(id: string | undefined, token: string | undefined) {
  const u = auth(id, token), recovery = newRecovery();
  u.recoveryHash = hash(normRecovery(recovery)); save();
  return { recovery, ...view(u) };
}
/** Sign in on a new device with the recovery code: a fresh session token, the old one stops working. */
export function recoverFriend(raw: unknown) {
  const now = Date.now(); while (fails.length && now - fails[0]! > 60000) fails.shift();
  if (fails.length >= 20) throw new AppError('Too many wrong codes. Wait a minute and try again.', 429);
  const code = normRecovery(object(raw).code), h = hash(code);
  const u = code.length === 12 ? [...users.values()].find(x => x.recoveryHash && same(x.recoveryHash, h)) : undefined;
  if (!u) { fails.push(now); throw new AppError('That recovery code is not right.', 404, 'FRIEND_RECOVERY'); }
  const token = randomBytes(24).toString('base64url'); u.tokenHash = hash(token); save();
  return { token, ...view(u) };
}
export function friendsView(id: string | undefined, token: string | undefined) { return view(auth(id, token)); }
export function renameFriend(id: string | undefined, token: string | undefined, raw: unknown) {
  const u = auth(id, token), v = object(raw); if (v.name !== undefined) u.name = cleanName(v.name); if ('avatar' in v) u.avatar = cleanAvatar(v.avatar); save(); return view(u);
}
/** What the person sees before confirming: only the first name, never the account id. */
export function lookupCode(code: unknown) {
  const c = text(code, 20), u = [...users.values()].find(x => x.code === c);
  if (!u) throw new AppError('This invite link is not valid any more.', 404, 'FRIEND_CODE');
  return { name: u.name, avatar: u.avatar ?? null };
}
export function addFriend(id: string | undefined, token: string | undefined, raw: unknown) {
  const me = auth(id, token), c = text(object(raw).code, 20), other = [...users.values()].find(x => x.code === c);
  if (!other) throw new AppError('This invite link is not valid any more.', 404, 'FRIEND_CODE');
  if (other.id === me.id) throw new AppError('This is your own invite link.', 400);
  connect(me, other);
  save(); return view(me);
}
export function removeFriend(id: string | undefined, token: string | undefined, friendId: string) {
  const me = auth(id, token), other = users.get(friendId);
  me.friends = me.friends.filter(f => f !== friendId);
  if (other) other.friends = other.friends.filter(f => f !== me.id);
  save(); return view(me);
}
export function newInviteCode(id: string | undefined, token: string | undefined) { const u = auth(id, token); u.code = newCode(); save(); return view(u); }
export function shareToFriends(id: string | undefined, token: string | undefined, raw: unknown) {
  const me = auth(id, token), v = object(raw), pt = point(v.point);
  if (pt[0] < 73 || pt[0] > 136 || pt[1] < 3 || pt[1] > 54) throw new AppError('Location sharing works inside China only.', 400, 'LIVE_OUTSIDE');
  const accuracy = typeof v.accuracy === 'number' && Number.isFinite(v.accuracy) && v.accuracy >= 0 ? Math.min(5000, Math.round(v.accuracy)) : null;
  const now = Date.now(), old = pruneSpot(me.id, now);
  if (old && now - old.at < MIN_GAP_MS) return view(me);
  spots.set(me.id, { point: pt, accuracy, at: now, started: old?.started ?? now });
  return view(me);
}
export function stopShareToFriends(id: string | undefined, token: string | undefined) { const me = auth(id, token); spots.delete(me.id); return view(me); }
export function deleteFriendAccount(id: string | undefined, token: string | undefined) {
  const me = auth(id, token);
  for (const u of users.values()) if (u.requests?.includes(me.id)) u.requests = u.requests.filter(x => x !== me.id);
  for (const f of me.friends) { const o = users.get(f); if (o) o.friends = o.friends.filter(x => x !== me.id); }
  users.delete(me.id); spots.delete(me.id); save(); return { deleted: true };
}

/** "Plan together": tell friends which room to join and which name in it is theirs (they claim it with one tap). */
export function inviteFriends(id: string | undefined, token: string | undefined, raw: unknown, roomExists: (roomId: string) => boolean) {
  const me = auth(id, token), v = object(raw), roomId = text(v.roomId, 32), claims = object(v.claims);
  if (!roomExists(roomId)) throw new AppError('That meetup is no longer open.', 404);
  const mine = typeof v.me === 'string' && v.me.length <= 20 ? v.me : null, asked = Object.keys(claims);
  // Both tapped "Meet" at the same moment: the second one is sent to the first one's meetup instead of a separate, empty room.
  if (mine && asked.length === 1 && me.friends.includes(asked[0]!)) { const m = openMeet(me.id, asked[0]!, roomExists); if (m && m.roomId !== roomId && m.persons[me.id]) return { ...view(me), join: { roomId: m.roomId } }; }
  for (const [friendId, personId] of Object.entries(claims)) {
    if (!me.friends.includes(friendId) || typeof personId !== 'string' || personId.length > 20) continue;
    const list = (invites.get(friendId) ?? []).filter(i => !(i.fromId === me.id && i.roomId === roomId));
    list.push({ id: randomBytes(6).toString('base64url'), fromId: me.id, fromName: me.name, roomId, personId, at: Date.now() });
    invites.set(friendId, list.slice(-10));
    if (mine) meets.set(pairKey(me.id, friendId), { roomId, persons: { [me.id]: mine, [friendId]: personId } });
  }
  return view(me);
}
/** Open the meetup I already share with this friend, with a fresh key for this browser. */
export function enterMeet(id: string | undefined, token: string | undefined, raw: unknown) {
  const me = auth(id, token), v = object(raw);
  if (v.end !== undefined) { const end = text(v.end, 32); for (const [key, m] of meets) if (m.roomId === end && m.persons[me.id]) meets.delete(key); return { room: null }; } // "start a new meetup"
  const friendId = text(v.friendId, 40), m = me.friends.includes(friendId) ? openMeet(me.id, friendId) : null;
  if (!m) return { room: null };
  invites.set(me.id, (invites.get(me.id) ?? []).filter(i => i.roomId !== m.roomId));
  try { return rejoinRoom(m.roomId, m.persons[me.id]!); } catch { meets.delete(pairKey(me.id, friendId)); return { room: null }; }
}
export function dismissInvite(id: string | undefined, token: string | undefined, raw: unknown) {
  const me = auth(id, token), inviteId = text(object(raw).id, 20);
  invites.set(me.id, (invites.get(me.id) ?? []).filter(i => i.id !== inviteId));
  return view(me);
}
