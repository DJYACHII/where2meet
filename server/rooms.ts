// Group rooms: a shareable link where each friend sets their own starting point and votes.
// Rooms live 24 hours. Only manually chosen points are stored. Tokens are kept as hashes.
// Being on the way ("出发") is kept ONLY in memory (never written to disk). The position is opt-in on top of it: just the
// latest point, dropped on arrival, on "stop", after 2 hours, or after 30 minutes without updates.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { compareVenues } from '../public/limits.js';
import { AppError, MODES, object, participants, placeInput, planInput, point, text } from './validation.ts';
import { rankVenues } from './ranking.ts';
import type { Constraints, Participant, Point, Route, Venue } from './types.ts';
import type { planMeeting } from './planner.ts';

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ROOMS = 200;
type Settings = Omit<ReturnType<typeof planInput>, 'participants'>;
type Plan = Awaited<ReturnType<typeof planMeeting>>;
export type Note = { r?: 'like' | 'far' | 'no'; c?: string };
/** `person` is null for the AI's summary, which carries the search it suggests. */
export type ChatMessage = { id: number; person: string | null; text: string; at: number; suggest?: Constraints; goal?: boolean };
type Room = {
  id: string; created: number; expires: number; version: number;
  ownerHash: string; ownerPerson: string | null;
  claims: Record<string, string>;          // personId -> token hash
  people: Participant[]; settings: Settings | null;
  plan: Plan | null; votes: Record<string, string>; // personId -> venueId
  goal?: { venue: Venue; by: string | null; at: number } | null; // where everybody is heading once someone set off; memory only
  chat?: ChatMessage[]; aiAt?: number; // memory only, never written to disk
  notes?: Record<string, Record<string, Note>>; // personId -> venueId -> reaction / one-line comment
};

const rooms = new Map<string, Room>();

// ---------- live location (memory only) ----------
export const LIVE_MAX_MS = 2 * 60 * 60 * 1000;      // sharing ends 2 h after it started
export const LIVE_STALE_MS = 30 * 60 * 1000;        // dropped after 30 min without an update
export const ARRIVE_METRES = 80;
const LIVE_MIN_GAP_MS = 5000;                       // ignore updates closer than 5 s apart
const REROUTE_GAP_MS = 30_000, REROUTE_MAX = 10;     // each new route is one Gaode request: only when the person asks
type LiveEntry = { point: Point | null; accuracy: number | null; at: number; started: number; arrived: boolean; there: string | null; left: number | null;
  route: Route | null; routeAt: number; reroutes: number; routing?: boolean };
const live = new Map<string, { rev: number; people: Map<string, LiveEntry> }>();
export type RouteFn = (person: Participant, venue: Venue) => Promise<Route | undefined>;
export function metresBetween(a: Point, b: Point) {
  const r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos((a[1] + b[1]) / 2 * r), y = (b[1] - a[1]) * r;
  return Math.round(Math.hypot(x, y) * 6371000);
}
function liveRoom(id: string) {
  let entry = live.get(id); if (!entry) { entry = { rev: 0, people: new Map() }; live.set(id, entry); }
  return entry;
}
function prune(id: string, room: Room, now = Date.now()) {
  const entry = live.get(id); if (!entry) return;
  for (const [personId, e] of entry.people) {
    const stale = now - e.at > LIVE_STALE_MS;
    // Someone on the way without news (a long metro ride) stays "on the way", but the old position is forgotten.
    if (now - e.started > LIVE_MAX_MS || (stale && !e.left && !e.arrived) || !room.people.some(p => p.id === personId)) { entry.people.delete(personId); entry.rev++; }
    else if (stale && e.point) { e.point = null; entry.rev++; }
  }
}
const moving = (id: string) => [...(live.get(id)?.people.values() ?? [])].filter(e => e.left || e.arrived);
/** The meeting place everyone travels to. Once somebody set off it is fixed: a new search, a new friend or changed settings do
 *  not take it away from people on the way; only choosing another place does. Before that: the most votes (ties: better ranked). */
export function meetingPlace(room: Room): Venue | null {
  if (room.goal && (moving(room.id).length || Date.now() - room.goal.at < LIVE_STALE_MS)) return room.goal.venue;
  room.goal = null;
  if (!room.plan) return null;
  const counts = new Map<string, number>(); for (const v of Object.values(room.votes)) counts.set(v, (counts.get(v) || 0) + 1);
  let best: Venue | null = null, bestCount = 0;
  for (const r of room.plan.ranked) { const n = counts.get(r.venue.id) || 0; if (n > bestCount) { best = r.venue; bestCount = n; } }
  // The group came with a place in mind: there is nothing to vote on.
  return best ?? (('place' in room.plan && room.plan.place) || ('eventId' in room.plan && room.plan.eventId) ? room.plan.ranked[0]?.venue ?? null : null);
}
function liveView(room: Room) {
  prune(room.id, room);
  const entry = live.get(room.id), place = meetingPlace(room), now = Date.now();
  // Being at one place does not count for the next one the group chooses.
  if (place) for (const e of entry?.people.values() ?? []) if (e.arrived && e.there !== place.id) { Object.assign(e, { arrived: false, there: null, left: null, route: null }); entry!.rev++; }
  return { rev: entry?.rev ?? 0, destination: place ? { id: place.id, name: place.name, point: place.point, ...(room.goal ? { venue: place, by: room.goal.by, secondsAgo: Math.round((now - room.goal.at) / 1000) } : {}) } : null,
    people: [...(entry?.people ?? [])].map(([personId, e]) => ({ personId, point: e.point, accuracy: e.accuracy,
      secondsAgo: Math.max(0, Math.round((now - e.at) / 1000)), endsInMinutes: Math.max(0, Math.round((e.started + LIVE_MAX_MS - now) / 60000)),
      arrived: e.arrived, leftSecondsAgo: e.left ? Math.round((now - e.left) / 1000) : null,
      ...(e.route && e.route.venueId === place?.id ? { route: e.route, routeSecondsAgo: Math.round((now - e.routeAt) / 1000) } : {}),
      metresLeft: place && e.point && !e.arrived ? metresBetween(e.point, place.point) : null })) };
}
export function liveTag(id: string) { return live.get(id)?.rev ?? 0; }
function traveller(room: Room, token: string | undefined) {
  const who = caller(room, token);
  if (!who.person || !room.people.some(p => p.id === who.person)) throw new AppError('Add yourself to the room to share your location.', 400);
  return who.person;
}
function entryOf(id: string, personId: string, now: number) {
  const people = liveRoom(id).people; let e = people.get(personId);
  if (!e) people.set(personId, e = { point: null, accuracy: null, at: now, started: now, arrived: false, there: null, left: null, route: null, routeAt: 0, reroutes: 0 });
  return e;
}
/** `point`: where I am (opt-in). `left`: I set off (works without a position). `arrived`: I say I am there. */
export function shareLocation(id: string, token: string | undefined, raw: unknown) {
  const room = find(id), personId = traveller(room, token), v = object(raw), now = Date.now();
  const pt = v.point === undefined && (v.left === true || v.arrived === true) ? null : point(v.point);
  if (pt && (pt[0] < 73 || pt[0] > 136 || pt[1] < 3 || pt[1] > 54)) throw new AppError('Location sharing works inside China only.', 400, 'LIVE_OUTSIDE');
  const accuracy = typeof v.accuracy === 'number' && Number.isFinite(v.accuracy) && v.accuracy >= 0 ? Math.min(5000, Math.round(v.accuracy)) : null;
  prune(id, room, now);
  const place = meetingPlace(room), before = liveRoom(id).people.has(personId), e = entryOf(id, personId, now);
  // Setting off again (another place, a new start) begins a clean trip.
  if (v.left === true && place && !room.goal) room.goal = { venue: place, by: null, at: now };
  if (v.left === true) Object.assign(e, { left: now, started: now, at: now, arrived: false, there: null, route: null, routeAt: 0, point: null });
  if (v.arrived === true && place) Object.assign(e, { arrived: true, there: place.id, point: null, at: now });
  if (pt && !e.arrived && !(before && e.point && now - e.at < LIVE_MIN_GAP_MS)) {
    Object.assign(e, { point: pt, accuracy, at: now });
    // Once there, the exact position is no longer needed by anyone.
    if (place && metresBetween(pt, place.point) <= ARRIVE_METRES + Math.min(accuracy ?? 0, 70)) Object.assign(e, { arrived: true, there: place.id, point: null });
  } else if (pt) return liveView(room);
  liveRoom(id).rev++;
  return liveView(room);
}
/** A new route from where I am now. Only on request, at most one in 30 seconds and ten a trip. Friends see the new line too. */
export async function reroute(id: string, token: string | undefined, raw: unknown, run: RouteFn) {
  const room = find(id), personId = traveller(room, token), from = point(object(raw).point), now = Date.now(), place = meetingPlace(room);
  if (!place) throw new AppError('Choose the place first.', 400, 'NO_PLACE');
  const e = entryOf(id, personId, now), asked = object(raw).mode, saved = room.people.find(p => p.id === personId)!;
  // Another way of travelling for this trip only (metro -> moped): the group's plan and votes stay as they are.
  const person = MODES.includes(asked) ? { ...saved, mode: asked as Participant['mode'] } : saved;
  if (e.routing || now - e.routeAt < REROUTE_GAP_MS) throw new AppError('The route was updated a moment ago.', 429, 'REROUTE_SOON');
  if (e.reroutes >= REROUTE_MAX) throw new AppError('The route cannot be updated more often on this trip.', 429, 'REROUTE_LIMIT');
  e.routing = true;
  try {
    const route = await run({ ...person, point: from }, place);
    if (!route || route.status !== 'ok') throw new AppError('Gaode found no route from here.', 502, 'NO_ROUTE');
    // Kept for friends only while a position is shared or the trip is on; memory only, like the position.
    e.route = route; e.routeAt = Date.now(); e.reroutes++; e.left ??= now; room.goal ??= { venue: place, by: null, at: now }; liveRoom(id).rev++;
    return { route, live: liveView(room) };
  } finally { e.routing = false; }
}
/** "Let's go somewhere else": one tap changes the place for the whole group, also on the way. Everybody is told and gets a new way there. */
export async function changeGoal(id: string, token: string | undefined, raw: unknown, look: (place: { id: string; name: string; point: Point }) => Promise<Venue>) {
  const room = find(id), v = object(raw), personId = traveller(room, token);
  let venue = room.plan?.ranked.find(r => r.venue.id === v.venueId)?.venue ?? null;
  if (!venue && v.place !== undefined) venue = await look(placeInput(v.place));
  if (!venue) throw new AppError('Choose the place from the list.', 400, 'NO_PLACE');
  if (meetingPlace(room)?.id === venue.id && room.goal) return view(room);
  room.goal = { venue, by: personId, at: Date.now() };
  // The old way there is over for everyone; positions people share stay visible.
  const entry = liveRoom(id); for (const e of entry.people.values()) Object.assign(e, { arrived: false, there: null, left: null, route: null, routeAt: 0 }); entry.rev++;
  push(room, { person: personId, text: venue.name, goal: true });
  return touch(room);
}
export function stopSharing(id: string, token: string | undefined) {
  const room = find(id); const who = caller(room, token);
  const entry = live.get(id);
  if (who.person && entry?.people.delete(who.person)) entry.rev++;
  return liveView(room);
}
let file: string | undefined;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(24).toString('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function save() {
  if (!file) return;
  // Keep provider responses in memory. After a restart a live room can run a new search.
  const snapshots = [...rooms.values()].map(({ chat: _chat, aiAt: _aiAt, goal: _goal, ...room }) => room.plan?.provider === 'live'
    ? { ...room, plan: null, votes: {}, notes: {} } : room);
  writeFileSync(file + '.tmp', JSON.stringify(snapshots), { mode: 0o600 });
  renameSync(file + '.tmp', file);
}
function purge(now = Date.now()) {
  let changed = false;
  for (const [id, room] of rooms) if (room.expires <= now) { rooms.delete(id); live.delete(id); changed = true; }
  if (changed) save();
}
export function openRooms(path: string) {
  file = path;
  try { for (const room of JSON.parse(readFileSync(path, 'utf8')) as Room[]) rooms.set(room.id, room); }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  purge();
}
export function resetRoomsForTests() { rooms.clear(); live.clear(); file = undefined; }

function find(id: string) {
  purge();
  const room = /^[A-Za-z0-9_-]{8,24}$/.test(id) ? rooms.get(id) : undefined;
  if (!room) throw new AppError('This room does not exist or has expired.', 404, 'ROOM_NOT_FOUND');
  return room;
}
// Who is calling: the organizer (can edit everyone) or a friend (only their own entry).
function caller(room: Room, token: string | undefined) {
  if (!token || token.length > 64) throw new AppError('Join the room first.', 401, 'ROOM_TOKEN');
  const h = hash(token);
  if (same(h, room.ownerHash)) return { owner: true, person: room.ownerPerson };
  const person = Object.entries(room.claims).find(([, c]) => same(c, h))?.[0];
  if (!person) throw new AppError('Join the room first.', 401, 'ROOM_TOKEN');
  return { owner: false, person };
}
export function view(room: Room) {
  return { id: room.id, expires: new Date(room.expires).toISOString(), version: room.version,
    people: room.people, claimed: [...new Set(Object.keys(room.claims).concat(room.ownerPerson ? [room.ownerPerson] : []))],
    ownerPerson: room.ownerPerson, settings: room.settings, plan: room.plan, votes: room.votes, notes: room.notes ?? {}, chat: room.chat ?? [], live: liveView(room) };
}
function touch(room: Room) { room.version++; save(); return view(room); }

export function createRoom(raw: unknown) {
  purge();
  if (rooms.size >= MAX_ROOMS) throw new AppError('Too many open rooms. Try again later.', 429, 'ROOM_LIMIT');
  const v = object(raw);
  const people = participants(v.people);
  const token = newToken();
  const id = randomBytes(9).toString('base64url');
  const room: Room = { id, created: Date.now(), expires: Date.now() + TTL_MS, version: 1,
    ownerHash: hash(token), ownerPerson: people[0].id, claims: {}, people, settings: null, plan: null, votes: {}, notes: {} };
  rooms.set(id, room); save();
  return { room: view(room), token, me: room.ownerPerson };
}
export const roomOpen = (id: string) => { purge(); return rooms.has(id); };
export function lastMessage(id: string) { const m = rooms.get(id)?.chat?.at(-1); return m ? { id: m.id, person: m.person, text: m.text } : null; }
/** A friend we already know (checked in friends.ts) comes back without the room's key, for example in another browser: give them a new one. */
export function rejoinRoom(id: string, personId: string) {
  const room = find(id);
  if (!room.people.some(p => p.id === personId)) throw new AppError('You are no longer in this meetup.', 404, 'ROOM_NOT_FOUND');
  const token = newToken(), first = !room.claims[personId] && room.ownerPerson !== personId; room.claims[personId] = hash(token);
  if (first) touch(room); else save();
  return { room: view(room), token, me: personId };
}
export function getRoom(id: string) { return view(find(id)); }

// Join as a new friend, or claim a name the organizer already added.
export function joinRoom(id: string, raw: unknown) {
  const room = find(id); const v = object(raw);
  const token = newToken();
  if (v.claim !== undefined) {
    const personId = text(v.claim, 20);
    if (!room.people.some(p => p.id === personId)) throw new AppError('That name is no longer in the room.', 404);
    if (room.claims[personId] || room.ownerPerson === personId) throw new AppError('Someone already joined with that name.', 409, 'ROOM_CLAIMED');
    room.claims[personId] = hash(token);
    return { room: touch(room), token, me: personId };
  }
  if (room.people.length >= 5) throw new AppError('This room is full (5 people).', 409, 'ROOM_FULL');
  const personId = `m${randomBytes(4).toString('hex')}`;
  const [person] = participants([{ ...object(v.person), id: personId }, room.people[0]]);
  room.people.push(person); room.claims[personId] = hash(token);
  room.plan = null; room.votes = {}; room.notes = {};
  return { room: touch(room), token, me: personId };
}

// The organizer may replace the whole list; a friend may only change their own row.
export function updatePeople(id: string, token: string | undefined, raw: unknown) {
  const room = find(id); const who = caller(room, token);
  const payload = object(raw);
  const incoming = participants(payload.people);
  if (payload.version !== undefined && payload.version !== room.version && who.owner) {
    throw new AppError('Room changed. Review the latest participants and retry.', 409, 'ROOM_CHANGED');
  }
  const previous = room.people;
  if (who.owner) {
    const kept = new Set(incoming.map(p => p.id));
    for (const personId of Object.keys(room.claims)) if (!kept.has(personId)) delete room.claims[personId];
    for (const personId of Object.keys(room.votes)) if (!kept.has(personId)) { delete room.votes[personId]; if (room.notes) delete room.notes[personId]; }
    if (room.ownerPerson && !kept.has(room.ownerPerson)) room.ownerPerson = null;
    room.people = incoming;
  } else {
    const mine = incoming.find(p => p.id === who.person);
    if (!mine) throw new AppError('Your entry is missing.', 400);
    room.people = room.people.map(p => p.id === who.person ? mine : p);
  }
  if (JSON.stringify(previous) === JSON.stringify(room.people)) return view(room);
  // Limits and names can be updated without another provider call. Changing an
  // origin, a mode, or the set of people invalidates the shared route matrix.
  const sameTrips = previous.length === room.people.length && room.people.every(p => {
    const old = previous.find(other => other.id === p.id);
    return old && old.mode === p.mode &&
      old.point[0] === p.point[0] && old.point[1] === p.point[1];
  });
  if (sameTrips && room.plan) {
    const plan = room.plan;
    plan.people = room.people;
    plan.ranked = rankVenues(plan.ranked.map(r => r.venue), room.people,
      plan.ranked.flatMap(r => r.routes), plan.constraints, plan.objective, plan.provider === 'live' ? new Date() : undefined);
  } else {
    room.plan = null;
  }
  room.votes = {}; room.notes = {};
  return touch(room);
}

const previousPeople = (room: Room) => room.plan?.people as Participant[] | undefined;
export async function planRoom(id: string, token: string | undefined, raw: unknown, run: (input: ReturnType<typeof planInput>) => Promise<Plan>) {
  const room = find(id); caller(room, token);
  if (room.people.some(p => p.unset)) throw new AppError('Someone has not chosen a starting point yet.', 400, 'START_MISSING');
  // People already on the way are compared from where they are now, not from home. Only inside this plan, which is never written to disk.
  const entry = live.get(room.id), goal = meetingPlace(room), now = Date.now();
  const here = (p: Participant): Participant => { const e = entry?.people.get(p.id), at = e?.arrived && goal && e.there === goal.id ? goal.point : e?.point && now - e.at < 5 * 60_000 ? e.point : null; return at ? { ...p, point: at } : p; };
  const body = object(raw), add = body.add === true, input = planInput({ ...body, participants: add && previousPeople(room) || room.people.map(here) });
  const previousPlan = room.plan;
  const peopleAtStart = JSON.stringify(room.people);
  const result = await run(input);
  if (find(id).plan !== previousPlan || JSON.stringify(room.people) !== peopleAtStart) {
    throw new AppError('Room changed during the search. Try again.', 409, 'ROOM_CHANGED');
  }
  // One more place next to the ones already compared: the list and the votes stay.
  if (add && previousPlan && input.place && result.ranked[0]) {
    const old = previousPlan.ranked.filter(r => r.venue.id !== input.place!.id);
    room.plan = { ...previousPlan, ranked: [...old, result.ranked[0]].sort((a, b) => compareVenues(a, b, previousPlan.objective)), generatedAt: result.generatedAt, ...('more' in previousPlan ? { more: previousPlan.more.filter(m => m.id !== input.place!.id) } : {}) } as Plan;
    return touch(room);
  }
  const { participants: _omit, ...settings } = input;
  if (room.goal && ![...(live.get(room.id)?.people.values() ?? [])].some(e => e.left && !e.arrived)) room.goal = null; // nobody is on the way: choose freely again
  room.settings = settings; room.plan = result; room.votes = {}; room.notes = {};
  return touch(room);
}

export function vote(id: string, token: string | undefined, raw: unknown) {
  const room = find(id); const who = caller(room, token);
  if (!who.person) throw new AppError('Add yourself to the room to vote.', 400);
  const venueId = object(raw).venueId;
  if (venueId === null) delete room.votes[who.person];
  else {
    const ok = typeof venueId === 'string' && room.plan?.ranked?.some(r => r.venue.id === venueId);
    if (!ok) throw new AppError('Vote for a place from the current results.', 400);
    room.votes[who.person] = venueId;
  }
  return touch(room);
}

/** A quick reaction and/or one-line comment on a place (instead of a free chat). Empty reaction and empty comment remove the note. */
export function react(id: string, token: string | undefined, raw: unknown) {
  const room = find(id); const who = caller(room, token);
  if (!who.person) throw new AppError('Add yourself to the room to react.', 400);
  const v = object(raw), venueId = v.venueId;
  if (typeof venueId !== 'string' || !room.plan?.ranked?.some(r => r.venue.id === venueId)) throw new AppError('React to a place from the current results.', 400);
  const mine = (room.notes ??= {})[who.person] ??= {};
  const old = mine[venueId] ?? {}, next: Note = { ...old };
  if ('reaction' in v) { const r = v.reaction; if (r === null) delete next.r; else if (r === 'like' || r === 'far' || r === 'no') next.r = r; else throw new AppError('Unknown reaction.', 400); }
  if ('comment' in v) { const c = text(v.comment ?? '', 80).replace(/[\u0000-\u001f<>]/g, '').trim(); if (c) next.c = c; else delete next.c; }
  if (next.r || next.c) mine[venueId] = next; else delete mine[venueId];
  return touch(room);
}

// Group chat of one meetup. Chat does not change the room version (it must never undo someone's edit); it moves the live revision instead.
function push(room: Room, message: Omit<ChatMessage, 'id' | 'at'>) {
  const list = room.chat ??= [];
  list.push({ id: (list.at(-1)?.id ?? 0) + 1, at: Date.now(), ...message });
  if (list.length > 100) list.splice(0, list.length - 100);
  liveRoom(room.id).rev++;
}
export function say(id: string, token: string | undefined, raw: unknown) {
  const room = find(id), who = caller(room, token);
  if (!who.person) throw new AppError('Add yourself to the room to write.', 400);
  const message = text(object(raw).text, 200).replace(/[\u0000-\u001f<>]/g, ' ').trim();
  if (!message) throw new AppError('Write a message first.', 400);
  push(room, { person: who.person, text: message });
  return view(room);
}
export type SuggestFn = (lines: string[], lang: 'en' | 'zh') => Promise<{ constraints: Constraints; reason: string }>;
/** The AI reads the group's chat and proposes one search that suits everybody. People still press the button themselves. */
export async function suggestFromChat(id: string, token: string | undefined, raw: unknown, run: SuggestFn) {
  const room = find(id); caller(room, token);
  const lang = object(raw).lang === 'zh' ? 'zh' : 'en';
  const written = (room.chat ?? []).filter(m => m.person && !m.goal);
  if (!written.length) throw new AppError('Write what you feel like first, then ask the AI.', 400, 'CHAT_EMPTY');
  if (Date.now() - (room.aiAt ?? 0) < 4000) throw new AppError('The AI is already answering.', 429, 'AI_BUSY');
  room.aiAt = Date.now();
  const name = (p: string | null) => room.people.find(x => x.id === p)?.name ?? 'Friend';
  const { constraints, reason } = await run(written.slice(-40).map(m => `${name(m.person)}: ${m.text}`), lang);
  push(find(id), { person: null, text: reason, suggest: constraints });
  return view(find(id));
}
