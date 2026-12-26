// The way to the meeting place, worked out from the route Gaode already gave us: no extra requests.
// Pure functions (no page, no network), so the tests can walk a whole trip.
const R = Math.PI / 180;
export const metres = (a, b) => { const x = (b[0] - a[0]) * R * Math.cos((a[1] + b[1]) / 2 * R), y = (b[1] - a[1]) * R; return Math.hypot(x, y) * 6371000; };
export const FRESH_MS = 60_000;          // an older position is no longer shown as the real one
const OFF = { walking: 70, bicycling: 90, moped: 120, driving: 150, transit: 350 };
const PACE = { walking: 1.2, bicycling: 3.5, moped: 5.5, driving: 6, transit: 6 }; // metres a second in the city, for a rough guess off the route // metres from the line that still count as "on the route"

/** Gaode's route as a line with time on it: legs = walk / ride pieces, each with metres, seconds and the wait before a ride. */
export function buildTrip(route) {
  const legs = [];
  for (const leg of route?.legs || []) {
    const last = legs.at(-1), turn = leg.say ? [{ say: leg.say, metres: leg.metres ?? 0 }] : [];
    // Walking, cycling and driving come as many small steps: one leg with a list of turns.
    if (leg.type !== 'transit' && last?.type === leg.type) { last.path = [...last.path, ...leg.path]; last.known = last.known !== null && leg.seconds != null ? last.known + leg.seconds : null; last.turns.push(...(leg.turns || turn)); continue; }
    legs.push({ type: leg.type, path: [...(leg.path || [])], known: leg.seconds ?? null, turns: [...(leg.turns || turn)], line: leg.line, toward: leg.toward, from: leg.from, to: leg.to, stops: leg.stops, via: leg.via || [], entrance: leg.entrance, exit: leg.exit, inAt: leg.inAt, outAt: leg.outAt });
  }
  legs.forEach((leg, i) => { if (leg.path.length < 2) { const a = legs[i - 1]?.path.at(-1) ?? leg.path[0], b = legs[i + 1]?.path[0] ?? leg.path[0]; leg.path = a && b ? [a, b] : a || b ? [a || b, a || b] : []; } });
  const real = legs.filter(l => l.path.length >= 2), total = route?.durationSeconds || 0;
  if (!real.length || !total) return null;
  for (const leg of real) {
    leg.at = [0]; for (let i = 1; i < leg.path.length; i++) leg.at.push(leg.at[i - 1] + metres(leg.path[i - 1], leg.path[i]));
    leg.metres = leg.at.at(-1); leg.move = leg.known ?? leg.metres / (leg.type === 'walking' ? 1.2 : leg.type === 'bicycling' ? 3.5 : leg.type === 'moped' ? 5.5 : 8); leg.wait = 0;
    const said = leg.turns.reduce((s, x) => s + x.metres, 0) || 1; let run = 0; for (const x of leg.turns) { run += x.metres; x.at = run / said * leg.metres; }
    for (const v of leg.via) v.at = nearest(leg, v.point).metres;
  }
  // Time Gaode counts but gives to no leg is waiting on the platform or at the stop.
  const sum = real.reduce((s, l) => s + l.move, 0), rides = real.filter(l => l.type === 'transit'), spare = total - sum;
  if (spare > 0 && rides.length && real.every(l => l.known !== null)) for (const l of rides) l.wait = spare / rides.length;
  else if (sum > 0) for (const l of real) l.move *= total / sum;
  let start = 0; for (const l of real) { l.start = start; start += l.wait + l.move; }
  return { legs: real, total, end: real.at(-1).path.at(-1) };
}
function nearest(leg, point) {
  const kx = Math.cos(point[1] * R) * 111195, ky = 111195; let best = { off: Infinity, metres: 0 };
  for (let i = 1; i < leg.path.length; i++) {
    const a = leg.path[i - 1], b = leg.path[i], ax = (a[0] - point[0]) * kx, ay = (a[1] - point[1]) * ky, dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky, len = dx * dx + dy * dy;
    const k = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0, off = Math.hypot(ax + k * dx, ay + k * dy);
    if (off < best.off) best = { off, metres: leg.at ? leg.at[i - 1] + (leg.at[i] - leg.at[i - 1]) * k : 0 };
  }
  return best;
}
/** Where the timetable puts someone after `sec` seconds. */
export function placeAt(trip, sec) {
  const s = Math.min(trip.total, Math.max(0, sec)); let i = trip.legs.findIndex(l => s < l.start + l.wait + l.move); if (i < 0) i = trip.legs.length - 1;
  const leg = trip.legs[i], done = leg.move ? Math.min(1, Math.max(0, (s - leg.start - leg.wait) / leg.move)) : 1, m = done * leg.metres;
  let j = leg.at.findIndex(x => x >= m); if (j < 1) j = 1;
  const span = leg.at[j] - leg.at[j - 1], k = span ? (m - leg.at[j - 1]) / span : 0, a = leg.path[j - 1], b = leg.path[j];
  return { leg: i, metres: m, waiting: s < leg.start + leg.wait, point: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] };
}
/** A real position on the route: how far along (seconds) and how far from the line. Where a route passes the same street twice, the part near the last position wins. */
export function locate(trip, point, lastSec = null) {
  let best = null;
  trip.legs.forEach((leg, i) => {
    const n = nearest(leg, point), sec = leg.start + (n.metres > 5 ? leg.wait : 0) + (leg.metres ? n.metres / leg.metres : 0) * leg.move, jump = lastSec === null ? 0 : Math.max(0, lastSec - sec - 60) * .5 + Math.max(0, sec - lastSec - 600) * .1;
    // Underground lines run beside the pavement: when walking and riding are equally near, stay with the earlier piece.
    const cost = n.off + jump + i * .5; if (!best || cost < best.cost) best = { cost, off: n.off, sec, leg: i };
  });
  return best;
}
/** One traveller. `fixes` come from GPS; without a fresh one the timetable carries on and `approx` says so. */
export function traveller(trip, startedAt) { return { trip, startedAt, sec: 0, secAt: startedAt, point: null, pointAt: null, away: 0, awaySince: null, off: false, arrived: false }; }
export function takeFix(who, point, accuracy, at) {
  if ((accuracy ?? 0) > 300 || (who.pointAt !== null && at <= who.pointAt)) return who; // a guess from a phone mast, or old news
  const before = who.point, beforeAt = who.pointAt, known = who.pointAt !== null, hit = locate(who.trip, point, known ? secondsNow(who, at) : null);
  who.point = point; who.pointAt = at;
  // Speed over the last fixes: tells walking from riding when somebody leaves the planned way.
  if (known && at - beforeAt >= 4000) who.speed = who.speed == null ? metres(before, point) / ((at - beforeAt) / 1000) : who.speed * .5 + metres(before, point) / ((at - beforeAt) / 1000) * .5;
  // A sharp position far beside the metro line is not a metro ride; a vague one may be.
  const type = who.trip.legs[hit.leg].type, limit = type === 'transit' && (accuracy ?? 999) <= 50 ? 130 : OFF[type];
  if (hit.off <= limit + Math.min(accuracy ?? 0, 150)) { who.sec = hit.sec; who.secAt = at; who.away = 0; who.awaySince = null; who.off = false; }
  else { who.away++; who.awaySince ??= at; if (who.away >= 3 && at - who.awaySince >= 20_000) who.off = true; } // one jumpy fix is not a wrong turn
  return who;
}
/** Phones report less often while they stand still: a position of someone who was not moving stays good a little longer. */
const freshFor = who => who.speed != null && who.speed < .5 ? 150_000 : FRESH_MS;
export function secondsNow(who, now) {
  const fresh = who.pointAt !== null && now - who.pointAt <= freshFor(who) && who.secAt === who.pointAt;
  return Math.min(who.trip.total - 30, Math.max(0, fresh ? who.sec : who.sec + (now - who.secAt) / 1000));
}
export function look(who, now) {
  if (who.arrived) return { arrived: true, approx: false, point: who.trip.end, left: 0, sec: who.trip.total, age: null, late: false };
  const real = who.pointAt !== null && now - who.pointAt <= freshFor(who), sec = secondsNow(who, now);
  // Off the planned way with a real position: a rough guess from the distance that is left, not the old timetable.
  if (real && who.off) { const far = metres(who.point, who.trip.end), pace = Math.max(1.1, who.speed ?? 0, who.speed > 2.5 ? PACE.moped : 0); return { arrived: false, approx: false, off: true, metres: far, moving: (who.speed ?? 0) > 2.5 ? 'ride' : 'walk', point: who.point, sec, left: Math.max(60, far * 1.35 / Math.min(pace, 9)), age: Math.round((now - who.pointAt) / 1000), late: false }; }
  return { arrived: false, approx: !real, point: real ? who.point : placeAt(who.trip, sec).point, sec, left: Math.max(60, who.trip.total - sec), age: who.pointAt === null ? null : Math.round((now - who.pointAt) / 1000), late: !real && sec >= who.trip.total - 31 };
}

// ---------- words ----------
export const far = (m, t) => m >= 950 ? t(`${(m / 1000).toFixed(1)} km`, `${(m / 1000).toFixed(1)} 公里`) : (n => t(`${n} m`, `${n} 米`))(m >= 200 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10));
export function lineName(line = '', t) {
  const metro = /(?:地铁|轨道交通)?\s*(\d+)号线/.exec(line), bus = /^(\S+?)路/.exec(line);
  return metro ? t(`Line ${metro[1]}`, `${metro[1]}号线`) : bus ? t(`Bus ${bus[1]}`, `${bus[1]}路`) : line;
}
const isMetro = line => /号线|地铁/.test(line || '');
const stop = (name, line, t) => isMetro(line) && !/站$/.test(name) ? t(name, `${name}站`) : name;
const gate = (g, way, t) => !g ? '' : way === 'in' ? t(`Entrance ${g.replace(/号?口$/, '')}`, `${g}进站`) : t(`Exit ${g.replace(/号?口$/, '')}`, `${g}出站`);
const TURNS = [[/左前方/, 'bear left', '左前方', 'left'], [/右前方/, 'bear right', '右前方', 'right'], [/左后方|左转掉头|掉头/, 'turn back', '掉头', 'left'], [/右后方/, 'turn back right', '右后方转弯', 'right'], [/左转/, 'turn left', '左转', 'left'], [/右转/, 'turn right', '右转', 'right'], [/天桥/, 'take the footbridge', '走天桥', 'ahead'], [/地下通道/, 'take the underpass', '走地下通道', 'ahead'], [/人行横道|过马路/, 'cross the street', '过马路', 'ahead']];
function nextTurn(leg, done, t) {
  const x = leg.turns.find(q => q.at > done + 3); if (!x) return null;
  const way = TURNS.find(q => q[0].test(x.say.split('米').pop())), road = /沿(.+?)(?:向[东南西北]|步行|骑行|行驶|直行)/.exec(x.say)?.[1] || '';
  return { road, act: way ? t(way[1], way[2]) : '', side: way?.[3], metres: x.at - done };
}
/** The next thing to do, in big letters. */
export function hint(trip, sec, placeName, t) {
  const now = placeAt(trip, sec), leg = trip.legs[now.leg], after = trip.legs.slice(now.leg + 1).find(l => l.type === 'transit' || l.metres > 30), left = leg.metres - now.metres;
  const change = after && after.type !== 'transit' ? trip.legs.slice(trip.legs.indexOf(after) + 1).find(l => l.type === 'transit') : null;
  const then = !after ? '' : change ? t(`Then walk ${far(after.metres, t)} and change to ${lineName(change.line, t)}`, `然后步行 ${far(after.metres, t)}，换乘${lineName(change.line, t)}`) : after.type === 'transit' ? t(`Then ${lineName(after.line, t)}${after.stops ? `, ${after.stops} stops` : ''}`, `然后坐${lineName(after.line, t)}${after.stops ? `，${after.stops}站` : ''}`) : t(`Then walk ${far(after.metres, t)}`, `然后步行 ${far(after.metres, t)}`);
  if (leg.type === 'transit') {
    const stops = leg.via.length ? leg.via.filter(v => v.at > now.metres + 60).length + 1 : leg.stops ? Math.max(1, Math.ceil(leg.stops * (left / (leg.metres || 1)))) : null, name = lineName(leg.line, t), to = stop(leg.to || '', leg.line, t), out = gate(leg.exit, 'out', t);
    if (stops === 1 && now.metres > 0) return { icon: 'ride', sign: lineSign(leg.line), main: t(`Get off at ${to}`, `下一站下车：${to}`), sub: [name, out].filter(Boolean).join(' · '), then };
    return { icon: isMetro(leg.line) ? 'train' : 'bus', sign: lineSign(leg.line), main: stops ? t(`${name}, ${stops} ${stops === 1 ? 'stop' : 'stops'}`, `${name}，${stops} 站`) : name, sub: [now.metres < 60 && leg.toward ? t(`towards ${leg.toward}`, `往${leg.toward}方向`) : '', to ? t(`get off at ${to}`, `到${to}下车`) : '', out].filter(Boolean).join(' · '), then };
  }
  const turn = nextTurn(leg, now.metres, t);
  if (leg.type === 'walking') {
    const goal = after?.type === 'transit' ? stop(after.from || '', after.line, t) : placeName;
    return { icon: 'walk', main: t(`Walk ${far(left, t)} to ${goal}`, `步行 ${far(left, t)}，到${goal}`), sub: [turn?.act ? t(`in ${far(turn.metres, t)} ${turn.act}`, `${far(turn.metres, t)}后${turn.act}`) : turn?.road ? t(`along ${turn.road}`, `沿${turn.road}`) : '', after?.type === 'transit' ? gate(after.entrance, 'in', t) : ''].filter(Boolean).join(' · '), then };
  }
  const word = leg.type === 'bicycling' || leg.type === 'moped' ? t('Ride', '骑行') : t('Drive', '驾车');
  return { icon: turn?.side || 'ahead', main: turn?.act ? t(`In ${far(turn.metres, t)}, ${turn.act}`, `${far(turn.metres, t)}后${turn.act}`) : t(`${word} ${far(turn?.metres ?? left, t)}`, `${word} ${far(turn?.metres ?? left, t)}`), sub: [turn?.road ? t(`on ${turn.road}`, `沿${turn.road}`) : '', t(`${far(left, t)} to ${placeName}`, `距${placeName} ${far(left, t)}`)].filter(Boolean).join(' · '), then };
}

// ---------- like a metro map: line colours, stations, entrances and exits ----------
const METRO = { 1: '#e4002b', 2: '#8cc220', 3: '#fcd600', 4: '#5f259f', 5: '#ac4fc6', 6: '#d9027d', 7: '#ff6900', 8: '#009fdf', 9: '#71c5e8', 10: '#c1a7e2', 11: '#76232f', 12: '#007b5f', 13: '#ef95cf', 14: '#827a04', 15: '#bba786', 16: '#77d0c7', 17: '#bc7970', 18: '#d6a461' };
const DARK = new Set([2, 3, 9, 10, 13, 15, 16, 18]); // light lines need dark letters
/** The sign of a line: number and colour as in the Shanghai metro; buses share one blue. */
export function lineSign(line = '') {
  const n = Number(/(\d+)号线/.exec(line)?.[1]);
  if (METRO[n]) return { text: String(n), color: METRO[n], dark: DARK.has(n), metro: true };
  return { text: /^(\S+?路)/.exec(line)?.[1] || line.replace(/^地铁/, '').slice(0, 6), color: isMetro(line) ? '#6b7280' : '#2f6fed', dark: false, metro: isMetro(line) };
}
/** Piece of the way between two moments, for the trail behind a face and for the part already done. */
export function piece(trip, from, to) {
  const a = placeAt(trip, from), b = placeAt(trip, to), out = [a.point];
  for (let i = a.leg; i <= b.leg; i++) { const l = trip.legs[i]; l.path.forEach((p, k) => { if ((i > a.leg || l.at[k] > a.metres) && (i < b.leg || l.at[k] < b.metres)) out.push(p); }); }
  out.push(b.point); return out;
}
/** What to write on the map: line signs, stations with the entrance or exit, changes, and dots for the stops passed. */
export function marks(trip, t) {
  const out = [], rides = trip.legs.filter(l => l.type === 'transit');
  rides.forEach((l, i) => {
    const sign = lineSign(l.line), a = l.path[0], b = l.path.at(-1), east = b[0] >= a[0], next = rides[i + 1], before = rides[i - 1];
    const change = next && metres(b, next.path[0]) < 700, changed = before && metres(before.path.at(-1), a) < 700;
    let j = l.at.findIndex(x => x >= l.metres / 2); if (j < 0) j = 0;
    out.push({ kind: 'line', point: l.path[j], sign, text: lineName(l.line, t) });
    for (const v of l.via) out.push({ kind: 'via', point: v.point, sign });
    out.push(changed ? { kind: 'via', point: a, sign } : { kind: 'stop', point: l.inAt || a, sign, side: east ? 'left' : 'right', name: stop(l.from || '', l.line, t), gate: gate(l.entrance, 'in', t) });
    out.push({ kind: 'stop', point: change ? b : l.outAt || b, sign, side: east ? 'right' : 'left', name: stop(l.to || '', l.line, t), gate: change ? t(`Change to ${lineName(next.line, t)}`, `换乘${lineName(next.line, t)}`) : gate(l.exit, 'out', t), change });
  });
  return out;
}
/** The whole way as a list. `from`/`to` are seconds, to show where I am now. */
export function steps(trip, placeName, t) {
  const out = [];
  trip.legs.forEach((l, i) => {
    const from = l.start, to = l.start + l.wait + l.move, next = trip.legs.slice(i + 1).find(x => x.type === 'transit');
    if (l.type === 'transit') { out.push({ from, to, sign: lineSign(l.line), main: `${lineName(l.line, t)}${l.toward ? t(` towards ${l.toward}`, ` 往${l.toward}方向`) : ''}`, sub: [l.from ? `${stop(l.from, l.line, t)}${l.entrance ? ` (${gate(l.entrance, 'in', t)})` : ''}` : '', l.stops ? t(`${l.stops} stops`, `${l.stops} 站`) : '', l.to ? `${stop(l.to, l.line, t)}${l.exit ? ` (${gate(l.exit, 'out', t)})` : ''}` : ''].filter(Boolean).join(' → '), minutes: Math.max(1, Math.round((to - from) / 60)) }); return; }
    if (l.metres < 15) return;
    const goal = next ? stop(next.from || '', next.line, t) : placeName, word = l.type === 'walking' ? t('Walk', '步行') : l.type === 'bicycling' || l.type === 'moped' ? t('Ride', '骑行') : t('Drive', '驾车');
    out.push({ from, to, icon: l.type, main: `${word} ${far(l.metres, t)}`, sub: t(`to ${goal}`, `到${goal}`), minutes: Math.max(1, Math.round((to - from) / 60)) });
  });
  return out;
}
