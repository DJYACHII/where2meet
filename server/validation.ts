import { eventVenue } from '../public/events.js';
import type { Constraints, Participant, Point } from './types.ts';

export class AppError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = 'INVALID_INPUT') {
    super(message); this.status = status; this.code = code;
  }
}
export function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('Expected a JSON object.');
  return value as Record<string, any>;
}
export function point(value: unknown): Point {
  if (!Array.isArray(value) || value.length !== 2 || !value.every(n => typeof n === 'number' && Number.isFinite(n))) {
    throw new AppError('Provide coordinates: longitude, latitude.');
  }
  if (Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) throw new AppError('Coordinates out of range.');
  return [Number(value[0].toFixed(6)), Number(value[1].toFixed(6))];
}
export function text(value: unknown, max = 80): string {
  if (typeof value !== 'string' || value.length > max) throw new AppError('Invalid text or too long.');
  return value.trim();
}
function nullableNumber(value: unknown, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) throw new AppError('Check the numeric limits.');
  return value;
}
export function constraints(value: unknown): Constraints {
  const v = object(value);
  const date = v.date ? text(v.date, 10) : '';
  const time = v.time ? text(v.time, 5) : '';
  if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) {
    throw new AppError('Date must be a real date in YYYY-MM-DD format.');
  }
  if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new AppError('Time must be in HH:MM format.');
  if (Boolean(date) !== Boolean(time)) throw new AppError('Give both a departure date and time.');
  return { cuisine: text(v.cuisine ?? '', 80), budget: nullableNumber(v.budget, 10000), maxMinutes: nullableNumber(v.maxMinutes, 240), date, time };
}
/** a1-a12 are ready-made faces; x + 7 digits is a face someone put together (see public/avatars.js). */
export const isAvatar = (raw: unknown): raw is string => typeof raw === 'string' && /^(?:a(?:[1-9]|1[0-2])|x\d{7})$/.test(raw);
export const MODES: readonly string[] = ['transit', 'walking', 'driving', 'bicycling', 'moped'];
export function participant(raw: unknown, i = 0): Participant {
    const v = object(raw);
    if (!MODES.includes(v.mode)) throw new AppError('Unknown travel mode.');
    const maxMinutes = nullableNumber(v.maxMinutes, 240);
    if (maxMinutes !== null && !Number.isInteger(maxMinutes)) throw new AppError('Use whole minutes for a personal limit.');
    return { maxMinutes, ...(isAvatar(v.avatar) ? { avatar: v.avatar as string } : {}), id: text(v.id ?? `p${i}`, 20), name: text(v.name || `Friend ${i + 1}`, 30), point: point(v.point), mode: v.mode, ...(v.unset === true ? { unset: true } : {}) } as Participant;
}
export function participants(value: unknown): Participant[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 5) throw new AppError('Add 2 to 5 friends.');
  const result = value.map(participant);
  // Ids become keys of plain objects (votes, notes, claims): names that JavaScript uses itself are not allowed.
  if (result.some(p => ['__proto__', 'constructor', 'prototype'].includes(p.id))) throw new AppError('This friend ID cannot be used.');
  if (new Set(result.map(p => p.id)).size !== result.length) throw new AppError('Friend IDs must be unique.');
  return result;
}
/** A place chosen by name or on the map. */
export function placeInput(raw: unknown): { id: string; name: string; point: Point } {
  const p = object(raw), name = text(p.name, 80).replace(/[\u0000-\u001f<>]/g, '').trim(), id = text(p.id, 40);
  if (!name || !/^[A-Za-z0-9_-]+$/.test(id)) throw new AppError('Choose the place from the list.');
  return { id, name, point: point(p.point) };
}
export function planInput(raw: unknown) {
  const v = object(raw);
  if (!['demo', 'live'].includes(v.provider)) throw new AppError('Unknown data source.');
  if (!['fair', 'total'].includes(v.objective)) throw new AppError('Unknown ranking rule.');
  const radius = v.radius;
  if (typeof radius !== 'number' || !Number.isInteger(radius) || radius < 100 || radius > 3000) throw new AppError('Search radius must be 100 to 3000 m.');
  const areaMode = v.areaMode === undefined ? 'manual' : v.areaMode;
  const candidateLimit = v.candidateLimit === undefined ? 3 : v.candidateLimit;
  if (!['manual', 'group'].includes(areaMode)) throw new AppError('Unknown search-area mode.');
  if (![1, 3, 6].includes(candidateLimit)) throw new AppError('Compare 1, 3 or 6 places.');
  for (const flag of ['widen', 'smart', 'now']) if (v[flag] !== undefined && typeof v[flag] !== 'boolean') throw new AppError(`${flag} must be true or false.`);
  // A fixed destination (an event from our own list) instead of a search.
  const eventId = v.eventId === undefined || v.eventId === null ? null : text(v.eventId, 30);
  if (eventId !== null && !eventVenue(eventId)) throw new AppError('This event is over or no longer listed.', 404, 'EVENT_GONE');
  // The group already knows the place: no search, only everybody's way there.
  const place = v.place === undefined || v.place === null ? null : placeInput(v.place);
  // smart: the server understands the wish, picks the radius and widens by itself. now: keep the current moment even if most places are shut.
  // The name of the place people picked under "Where"; the point itself is `center`.
  const near = v.near === undefined || v.near === null ? null : text(v.near, 60).replace(/[\u0000-\u001f<>]/g, '').trim() || null;
  return { eventId, place, near, smart: v.smart === true, now: v.now === true, widen: v.widen === true, areaMode: areaMode as 'group' | 'manual', candidateLimit: candidateLimit as number, provider: v.provider as 'demo' | 'live', objective: v.objective as 'fair' | 'total', participants: participants(v.participants), constraints: constraints(v.constraints), center: point(v.center), radius };
}
export function parserOutput(raw: unknown): Constraints {
  const v = object(raw);
  const allowed = ['cuisine', 'budget', 'maxMinutes', 'date', 'time'];
  if (Object.keys(v).some(k => !allowed.includes(k))) throw new AppError('The model returned unsupported fields.', 502, 'INVALID_MODEL_OUTPUT');
  if (!allowed.every(k => Object.hasOwn(v, k))) throw new AppError('The model returned an incomplete form.', 502, 'INVALID_MODEL_OUTPUT');
  return constraints(v);
}
