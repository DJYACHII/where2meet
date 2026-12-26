// Reads budgets, minutes, dates and times out of one line without a model: "Korean, under ¥100, 30 min, tomorrow 7pm".
// Used first (instant), and again as the safety net when the model is slow or unavailable.
import type { Constraints } from './types.ts';

const DAYS: [RegExp, number][] = [[/(?:周|星期|礼拜)[日天]|\bsun(?:day)?\b|воскресень\S*/iu, 0], [/(?:周|星期|礼拜)一|\bmon(?:day)?\b|понедельник\S*/iu, 1], [/(?:周|星期|礼拜)二|\btue(?:s|sday)?\b|вторник\S*/iu, 2],
  [/(?:周|星期|礼拜)三|\bwed(?:nesday)?\b|сред[ау]\b/iu, 3], [/(?:周|星期|礼拜)四|\bthu(?:rs|rsday)?\b|четверг\S*/iu, 4], [/(?:周|星期|礼拜)五|\bfri(?:day)?\b|пятниц\S*/iu, 5], [/(?:周|星期|礼拜)六|\bsat(?:urday)?\b|суббот\S*/iu, 6]];
const ZH_NUM: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
const day = (iso: string, plus: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + plus * 864e5).toISOString().slice(0, 10);

export function quickParse(request: string, now = new Date()): Constraints & { rest: string; guessed: boolean } {
  let text = ` ${request.trim()} `;
  const take = (pattern: RegExp) => { const m = text.match(pattern); if (m) text = text.replace(m[0], ' , '); return m; };
  const bj = new Date(now.getTime() + 8 * 3600e3).toISOString(), today = bj.slice(0, 10), clock = bj.slice(11, 16);

  // Travel limit first: "30 min" must not be read as money.
  const m = take(/(?:(?:within|under|max(?:imum)?|up to|at most|no more than|не больше|до|最多|不超过|路上|每人)\s*)*(\d{1,3})\s*(?:-?\s*min(?:ute)?s?\b|分钟|мин(?:ут\S*)?)(?:\s*(?:away|max|each|travel|以内|之内|内))?/iu)
    ?? take(/(?:within|under|in|до)\s*(half an hour|an hour|получаса|часа)/iu) ?? take(/(半小时|一小时|1小时)(?:以内|之内|内)?/u);
  const minutes = !m ? null : /half|半|получас/iu.test(m[1]!) ? 30 : /hour|小时|часа/iu.test(m[1]!) ? 60 : Number(m[1]);

  const cap = String.raw`(?:(?:under|below|less than|max(?:imum)?|up to|at most|no more than|within|budget(?: of)?|around|about|до|не дороже|бюджет|人均|预算|每人|不超过|最多|低于|大概)\s*)*`;
  const b = take(new RegExp(`${cap}(?:¥|￥|rmb|cny)\\s*(\\d{2,5})(?:\\s*(?:/|per|a|each|на)?\\s*(?:person|pp|each|head|человека))?(?:以内|以下|之内|内|左右)?`, 'iu'))
    ?? take(new RegExp(`${cap}(\\d{2,5})\\s*(?:¥|￥|元|块钱?|yuan|rmb|cny|kuai|юан\\S*)(?:\\s*(?:/|per|a|each|на)?\\s*(?:person|pp|each|head|人|человека))?(?:以内|以下|之内|内|左右)?`, 'iu'))
    ?? take(/(?:under|below|less than|up to|max|budget(?: of)?|人均|预算|дешевле|не дороже)\s*(\d{2,5})(?![\d:点])(?:以内|以下|内|左右)?/iu);
  const budget = b ? Number(b[1]) : null;

  // When?
  let date = '', time = '', meal = '', guessed = false; // guessed: a day was named, but no hour
  const iso = take(/(20\d\d)-(\d{1,2})-(\d{1,2})/u), md = iso ? null : take(/(\d{1,2})月(\d{1,2})[日号]/u);
  if (iso) date = `${iso[1]}-${pad(+iso[2]!)}-${pad(+iso[3]!)}`;
  else if (md) { date = `${today.slice(0, 4)}-${pad(+md[1]!)}-${pad(+md[2]!)}`; if (date < today) date = `${Number(today.slice(0, 4)) + 1}${date.slice(4)}`; }
  else if (take(/day after tomorrow|后天|послезавтра/iu)) date = day(today, 2);
  else if (take(/tomorrow|明天|明日|明(?=晚|早)|завтра/iu)) date = day(today, 1);
  else if (take(/(?:this )?weekend|周末|на выходных/iu)) { const wd = new Date(`${today}T00:00:00Z`).getUTCDay(); date = wd === 6 || wd === 0 ? today : day(today, 6 - wd); }
  else { const hit = DAYS.find(([p]) => p.test(text)); if (hit) { take(new RegExp(`(?:on |this |next |下|这|本|в |во )?(?:${hit[0].source})`, 'iu')); const wd = new Date(`${today}T00:00:00Z`).getUTCDay(); date = day(today, (hit[1] - wd + 7) % 7); } }
  const evening = /tonight|evening|今晚|晚上|傍晚|晚(?=[\d一二两三四五六七八九十])|вечер|сегодня вечером/iu.test(text), afternoon = /afternoon|下午|днём|днем/iu.test(text);
  if (take(/tonight|this evening|今晚|今天晚上|сегодня вечером/iu)) { date ||= today; meal ||= 'dinner'; }
  take(/(?:in the )?(?:evening|afternoon|morning)|晚上|傍晚|下午|早上|上午|中午|вечером|днём|днем|утром/iu);
  if (take(/today|今天|今日|сегодня/iu)) date ||= today;
  const at = take(/(?:at |в |около )?([01]?\d|2[0-3])[:：]([0-5]\d)\s*(am|pm)?/iu) ?? take(/(?:at |around )?(1[0-2]|[1-9])()\s*(am|pm)\b/iu)
    ?? take(/([01]?\d|2[0-3])点(?!点)(半|[0-5]?\d分?)?/u) ?? take(/(十[一二]?|[一二两三四五六七八九])点(半)?/u);
  if (at) {
    let h = ZH_NUM[at[1]!] ?? Number(at[1]); const min = at[2] === '半' ? 30 : Number(String(at[2] || '0').replace('分', '')) || 0, half = (at[3] || '').toLowerCase();
    if (half === 'pm' && h < 12) h += 12; if (half === 'am' && h === 12) h = 0;
    if (!half && h >= 1 && h <= 11 && (evening || afternoon || (h <= 9 && !/am|早|上午|утр/iu.test(request)))) h += 12;
    time = `${pad(h % 24)}:${pad(min)}`;
  }
  if (/\blunch\b|午饭|午餐|обед/iu.test(text)) meal ||= 'lunch'; if (/\bdinner\b|晚饭|晚餐|ужин/iu.test(text)) meal ||= 'dinner';
  if (time) { if (!date) date = time > clock ? today : day(today, 1); }
  else if (date) { guessed = !meal; time = meal === 'lunch' ? '12:00' : '18:30'; if (date === today && time <= clock) { const next = Math.min(23 * 60 + 30, Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3)) + 20); time = `${pad(Math.floor(next / 60))}:${pad(next % 60)}`; } }
  if (date && (Number.isNaN(Date.parse(date)) || date < today)) { date = ''; time = ''; }

  // What is left is the wish itself.
  const rest = text.replace(/(?:for|для)\s+(?:\d+|two|three|four|five|us)\s*(?:people|persons?|friends|человек)?|[\d一二两三四五六]+\s*(?:个人|人|位)|with (?:my )?friends|with (?:my )?(?:girlfriend|boyfriend|family)|和朋友们?|跟朋友们?|с друзьями|每个人|每人|per person|each/giu, ' ')
    .replace(/(?:\s*[,，、;；。]\s*)+/gu, ', ').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/gu, '').replace(/(?:^|\s)(?:and|at|on|in|by|for|или|и|в|на|的|吧)$/iu, '').trim();
  return { cuisine: rest.slice(0, 80), budget: budget && budget >= 10 && budget <= 10000 ? budget : null, maxMinutes: minutes && minutes <= 240 ? minutes : null, date, time, rest, guessed };
}
