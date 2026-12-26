// Is a place open during the meal? Reads Gaode's free-text opening hours conservatively:
// anything we cannot parse with confidence is "unknown", never guessed.
const DAY = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, 七: 0 };
const toMin = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };

function dayRange(text) {
  // Returns a Set of weekdays (0=Sun) the time ranges apply to, or null = every day.
  if (!text || !text.replace(/营业时间|营业|全年|[:\s]/g, '') || /每天|每日|全天|周一至周日|周一到周日|周一-周日|周一~周日/.test(text)) return null;
  const set = new Set();
  const re = /(?:周|星期)([一二三四五六日天七])(?:\s*(?:至|到|-|~|—|－)\s*(?:周|星期)?([一二三四五六日天七]))?/g;
  let m, found = false;
  while ((m = re.exec(text))) {
    found = true;
    const a = DAY[m[1]], b = m[2] ? DAY[m[2]] : a;
    for (let d = a, n = 0; n < 7; d = (d + 1) % 7, n++) { set.add(d); if (d === b) break; }
  }
  return found ? set : undefined; // undefined = text present but not understood
}
export function parseHours(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const text = raw.replace(/：/g, ':').replace(/\s+/g, ' ').trim();
  // Holiday schedules ("10-01至10-07 …") follow the regular hours; keep only the regular part.
  const regular = text.split(/\d{1,2}[-月]\d{1,2}日?\s*(?:至|到)\s*\d{1,2}[-月]\d{1,2}/)[0].trim();
  if (!regular) return null;
  if (/24小时|24 小时|全天营业/.test(regular)) return [{ days: null, from: 0, to: 1440 }];
  const rules = [];
  // Split into clauses like "周一至周五 10:00-22:00" ; "周六 09:00-23:00"
  let waiting = ''; // days named before their hours: "周一至周四,周日 08:00-23:00"
  for (const part of regular.split(/[;；,，、|\n]/)) {
    const clause = waiting + part;
    const ranges = [...clause.matchAll(/([01]?\d|2[0-4]):([0-5]\d)\s*(?:-|~|—|－|至|到)\s*(次日)?\s*([01]?\d|2[0-4]):([0-5]\d)/g)];
    if (!ranges.length) { waiting = /(?:周|星期)[一二三四五六日天七]/.test(part) ? `${clause} ` : ''; continue; }
    waiting = '';
    const prefix = clause.slice(0, ranges[0].index);
    const days = dayRange(prefix);
    if (days === undefined) return null;
    for (const r of ranges) {
      const from = toMin(`${r[1]}:${r[2]}`);
      let to = toMin(`${r[4]}:${r[5]}`);
      if (to <= from || r[3]) to += 1440; // past midnight
      rules.push({ days, from, to });
    }
  }
  return rules.length ? rules : null;
}
// date "YYYY-MM-DD", arrive = minutes after midnight, stay = minutes.
export function openStatus(raw, date, arrive, stay = 90) {
  const rules = parseHours(raw);
  if (!rules || !date || !Number.isFinite(arrive)) return { status: 'unknown' };
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  const prev = (day + 6) % 7;
  const applies = (r, d) => r.days === null || r.days.has(d);
  const windows = [];
  for (const r of rules) {
    if (applies(r, day)) windows.push([r.from, r.to]);
    if (applies(r, prev) && r.to > 1440) windows.push([r.from - 1440, r.to - 1440]); // late opening from yesterday
  }
  const inside = windows.find(([a, b]) => arrive >= a && arrive < b);
  if (!inside) return { status: 'closed' };
  const left = inside[1] - arrive;
  return left >= stay ? { status: 'open', closesIn: left } : { status: 'closing', closesIn: left };
}
