// "Why this place?" — a short explanation written ONLY from numbers MeetPoint already computed.
// Qwen may phrase it; every number it writes must come from the facts, otherwise we use the template.
import { claimCall, fetchJson, usage } from './amap/client.ts';
import { aiReady } from './parser.ts';
import { AppError, object, text } from './validation.ts';

type Person = { name: string; mode: string; minutes: number; limit: number | null; walk: boolean };
type Facts = { lang: 'zh' | 'en'; venue: string; cuisine: string; cost: number | null; objective: 'fair' | 'total';
  longest: number; total: number; people: Person[]; runnerUp: { venue: string; longest: number; total: number } | null };

const int = (v: unknown, max: number) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new AppError('Invalid explanation input.');
  return Math.round(v);
};
export function explainInput(raw: unknown): Facts {
  const v = object(raw);
  const people = Array.isArray(v.people) ? v.people.slice(0, 5).map((p: any) => ({
    name: text(p?.name ?? '', 30), mode: ['transit', 'walking', 'bicycling', 'driving', 'moped'].includes(p?.mode) ? p.mode : 'transit',
    minutes: int(p?.minutes, 600), limit: p?.limit == null ? null : int(p.limit, 600), walk: p?.walk === true })) : [];
  if (people.length < 2) throw new AppError('Invalid explanation input.');
  const r = v.runnerUp && typeof v.runnerUp === 'object' ? { venue: text(v.runnerUp.venue ?? '', 80), longest: int(v.runnerUp.longest, 600), total: int(v.runnerUp.total, 3000) } : null;
  return { lang: v.lang === 'zh' ? 'zh' : 'en', venue: text(v.venue ?? '', 80), cuisine: text(v.cuisine ?? '', 80),
    cost: v.cost == null ? null : int(v.cost, 10000), objective: v.objective === 'total' ? 'total' : 'fair',
    longest: int(v.longest, 600), total: int(v.total, 3000), people, runnerUp: r };
}
const modeName = (m: string, zh: boolean) => zh ? ({ transit: '公交地铁', walking: '步行', bicycling: '骑行', driving: '驾车', moped: '电动车' } as any)[m] : ({ transit: 'transit', walking: 'walking', bicycling: 'cycling', driving: 'driving', moped: 'moped' } as any)[m];

export function templateExplanation(f: Facts): string {
  const zh = f.lang === 'zh';
  const slowest = [...f.people].sort((a, b) => b.minutes - a.minutes)[0];
  const fastest = [...f.people].sort((a, b) => a.minutes - b.minutes)[0];
  const over = f.people.filter(p => p.limit !== null && p.minutes > p.limit);
  const parts: string[] = [];
  if (zh) {
    parts.push(`选择${f.venue}：大家中路程最长的是${slowest.name}，约${f.longest}分钟（${modeName(slowest.mode, true)}），所有人合计${f.total}分钟。`);
    if (f.runnerUp) parts.push(`第二名${f.runnerUp.venue}的最长路程为${f.runnerUp.longest}分钟，合计${f.runnerUp.total}分钟。`);
    parts.push(over.length ? `需要让步的是：${over.map(p => `${p.name}（多${p.minutes - (p.limit as number)}分钟）`).join('、')}。`
                           : `每个人都在自己的时间上限内；${fastest.name}最近，约${fastest.minutes}分钟${fastest.walk ? '，步行即可' : ''}。`);
  } else {
    parts.push(`${f.venue}: the longest trip is ${slowest.name}'s, about ${f.longest} min (${modeName(slowest.mode, false)}); ${f.total} min for everyone together.`);
    if (f.runnerUp) parts.push(`Runner-up ${f.runnerUp.venue}: longest ${f.runnerUp.longest} min, total ${f.runnerUp.total} min.`);
    parts.push(over.length ? `Who gives ground: ${over.map(p => `${p.name} (+${p.minutes - (p.limit as number)} min)`).join(', ')}.`
                           : `Everyone is within their limit; ${fastest.name} is closest at about ${fastest.minutes} min${fastest.walk ? ' on foot' : ''}.`);
  }
  return parts.join(' ');
}
// Every number in the model's text must be one we gave it.
export function numbersAllowed(out: string, f: Facts) {
  const allowed = new Set<number>([f.longest, f.total, ...(f.cost == null ? [] : [f.cost]),
    ...f.people.flatMap(p => [p.minutes, ...(p.limit == null ? [] : [p.limit, p.minutes - p.limit])]),
    ...(f.runnerUp ? [f.runnerUp.longest, f.runnerUp.total, f.runnerUp.longest - f.longest, f.runnerUp.total - f.total] : [])]);
  return (out.match(/\d+/g) ?? []).every(n => allowed.has(Number(n)));
}
export async function explain(raw: unknown, fetcher: typeof fetch = fetch) {
  const f = explainInput(raw);
  const fallback = { text: templateExplanation(f), source: 'template' as const };
  if (!aiReady()) return fallback;
  const base = new URL(process.env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1');
  if (base.protocol !== 'https:' || !/(^|\.)aliyuncs\.com$/.test(base.hostname)) return fallback;
  try {
    claimCall('ai');
    const data = await fetchJson(`${base.href.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.DASHSCOPE_API_KEY}` },
      body: JSON.stringify({ model: process.env.QWEN_MODEL, temperature: 0.3, max_tokens: 260, enable_thinking: false, messages: [
        { role: 'system', content: `You explain a group meeting-place choice in ${f.lang === 'zh' ? 'simplified Chinese' : 'English'}, 2-3 short friendly sentences, max 110 ${f.lang === 'zh' ? 'characters' : 'words'}. Use ONLY the JSON facts. Mention the longest trip, who travels most, and anyone whose trip is over their own time limit (in Chinese say e.g. "比上限多3分钟"), or that everyone is within their limit. Use natural, everyday wording. When someone exceeds their limit, say by how many minutes (minutes minus limit). Describe only; do not give advice, do not suggest changing the place, do not judge. Do not invent anything: no opening hours, availability, taste, prices or numbers that are not in the facts. Write numbers as digits. Plain text only.` },
        { role: 'user', content: JSON.stringify(f) } ] }),
    }, fetcher);
    const out = data?.choices?.[0]?.message?.content;
    if (typeof out !== 'string') return fallback;
    const clean = out.replace(/[*#`>]/g, '').trim().slice(0, 400);
    if (!clean || !numbersAllowed(clean, f)) return fallback;
    return { text: clean, source: 'qwen' as const };
  } catch { usage.failures++; return fallback; }
}
