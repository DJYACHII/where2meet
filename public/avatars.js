// Friendly cartoon avatars (drawn as vector faces, no emoji). A person picks one; friends see it on the map.
const SPEC = {
  a1:  { bg: '#fde68a', skin: '#f5c9a0', hair: '#3b2a20', style: 'short' },
  a2:  { bg: '#fecdd3', skin: '#e8b48a', hair: '#1f1a17', style: 'long' },
  a3:  { bg: '#bfdbfe', skin: '#f5c9a0', hair: '#b45309', style: 'bun' },
  a4:  { bg: '#bbf7d0', skin: '#c68b5e', hair: '#111827', style: 'curly' },
  a5:  { bg: '#ddd6fe', skin: '#f5c9a0', hair: '#475569', style: 'cap', acc: '#7c3aed' },
  a6:  { bg: '#fed7aa', skin: '#e8b48a', hair: '#7c2d12', style: 'ponytail' },
  a7:  { bg: '#a5f3fc', skin: '#8d5a3b', hair: '#111827', style: 'spiky' },
  a8:  { bg: '#fbcfe8', skin: '#f5c9a0', hair: '#111827', style: 'bob', glasses: true },
  a9:  { bg: '#d9f99d', skin: '#e8b48a', hair: '#374151', style: 'beanie', acc: '#ea580c' },
  a10: { bg: '#e2e8f0', skin: '#f5c9a0', hair: '#9ca3af', style: 'bald', glasses: true },
  a11: { bg: '#fca5a5', skin: '#c68b5e', hair: '#1f1a17', style: 'long', glasses: true },
  a12: { bg: '#c7d2fe', skin: '#f5c9a0', hair: '#92400e', style: 'short', acc: '#0ea5e9' },
};
export const AVATAR_IDS = Object.keys(SPEC);
/** A face put together by its owner: 'x' + one digit for each row below. */
export const FACE = {
  skin: ['#fde0c5', '#f5c9a0', '#e8b48a', '#c68b5e', '#8d5a3b', '#5f3a24'],
  style: ['short', 'long', 'bun', 'curly', 'ponytail', 'spiky', 'bob', 'cap', 'beanie', 'bald'],
  hair: ['#1f1a17', '#4a2f20', '#92400e', '#d8a24a', '#9ca3af', '#e5e7eb', '#d9402f', '#5b3df5', '#0f8a7e', '#e0559a'],
  extra: ['', 'glasses', 'sun', 'blush'],
  mood: ['smile', 'laugh', 'calm', 'wink'],
  shirt: ['#ffffff', '#4f46e5', '#ff6b5a', '#1f2937', '#16a34a', '#f59e0b', '#0ea5e9', '#ec4899'],
  bg: ['#fde68a', '#fecdd3', '#bfdbfe', '#bbf7d0', '#ddd6fe', '#fed7aa', '#a5f3fc', '#e2e8f0'],
};
const ROWS = Object.keys(FACE);
export const faceId = pick => 'x' + ROWS.map(k => Math.min(FACE[k].length - 1, pick[k] || 0)).join('');
export const facePick = id => /^x\d{7}$/.test(id || '') ? Object.fromEntries(ROWS.map((k, i) => [k, Math.min(FACE[k].length - 1, Number(id[i + 1]))])) : null;
function spec(id) {
  const p = facePick(id); if (!p) return SPEC[id];
  const v = k => FACE[k][p[k]], extra = v('extra');
  return { bg: v('bg'), skin: v('skin'), hair: v('hair'), style: v('style'), acc: v('hair'), glasses: extra === 'glasses', sun: extra === 'sun', blush: extra === 'blush', mood: v('mood'), shirt: v('shirt') };
}
const HAIR = {
  short: h => `<path d="M13 24c-1-9 5-14 11-14s12 5 11 14c-3-4-7-6-11-6s-8 2-11 6Z" fill="${h}"/>`,
  long: h => `<path d="M12 27c-2-11 4-17 12-17s14 6 12 17l1 11h-5V27c-3-3-6-5-8-5s-5 2-8 5v11h-5l1-11Z" fill="${h}"/>`,
  bun: h => `<circle cx="24" cy="9" r="5" fill="${h}"/><path d="M13 24c-1-9 5-14 11-14s12 5 11 14c-3-4-7-6-11-6s-8 2-11 6Z" fill="${h}"/>`,
  curly: h => `<g fill="${h}"><circle cx="14" cy="19" r="5"/><circle cx="20" cy="13" r="5.5"/><circle cx="28" cy="13" r="5.5"/><circle cx="34" cy="19" r="5"/><circle cx="24" cy="16" r="5"/></g>`,
  cap: (h, a) => `<path d="M13 23c0-8 5-13 11-13s11 5 11 13Z" fill="${a}"/><path d="M12 23h28c-1 2-5 2-8 2h-20Z" fill="${a}"/>`,
  ponytail: h => `<path d="M13 24c-1-9 5-14 11-14s12 5 11 14c-3-4-7-6-11-6s-8 2-11 6Z" fill="${h}"/><path d="M35 17c6 2 6 10 2 15-1-5-2-9-4-11Z" fill="${h}"/>`,
  spiky: h => `<path d="M13 24l1-9 4 3 2-9 4 7 4-7 2 9 4-3 1 9c-3-4-7-6-11-6s-8 2-11 6Z" fill="${h}"/>`,
  bob: h => `<path d="M12 31c-3-13 3-21 12-21s15 8 12 21h-4V23c-3-2-5-3-8-3s-5 1-8 3v8h-4Z" fill="${h}"/>`,
  beanie: (h, a) => `<path d="M13 23c0-9 5-14 11-14s11 5 11 14Z" fill="${a}"/><rect x="12" y="21" width="24" height="4" rx="2" fill="${h}"/><circle cx="24" cy="8" r="2.4" fill="${h}"/>`,
  bald: () => '',
};
/** A circular avatar as inline SVG. Unknown ids return an empty string so callers fall back to initials. */
export function avatarSvg(id) {
  const s = spec(id); if (!s) return '';
  const hair = (HAIR[s.style] || HAIR.short)(s.hair, s.acc || s.hair);
  const glasses = s.glasses ? `<g fill="none" stroke="#1f2937" stroke-width="1.4"><circle cx="19.5" cy="27" r="3.2"/><circle cx="28.5" cy="27" r="3.2"/><path d="M22.7 27h2.6"/></g>` : '';
  const ink = '#1f2937', line = `fill="none" stroke="${ink}" stroke-width="1.5" stroke-linecap="round"`;
  const sun = s.sun ? `<g fill="${ink}"><rect x="15.6" y="24.6" width="7.4" height="5.2" rx="2.4"/><rect x="25" y="24.6" width="7.4" height="5.2" rx="2.4"/></g><path d="M23 26.2h2" stroke="${ink}" stroke-width="1.4"/>` : '';
  const blush = s.blush ? '<g fill="#ff6b5a" fill-opacity=".4"><circle cx="16.8" cy="30.6" r="2"/><circle cx="31.2" cy="30.6" r="2"/></g>' : '';
  const eyes = `<circle cx="19.5" cy="27" r="1.4" fill="${ink}"/>${s.mood === 'wink' ? `<path d="M26.6 27.300c1-1.100 2.800-1.100 3.800 0" ${line}/>` : `<circle cx="28.5" cy="27" r="1.4" fill="${ink}"/>`}`;
  const mouth = s.mood === 'laugh' ? `<path d="M20 31.300h8c0 5-8 5-8 0Z" fill="#fff" stroke="${ink}" stroke-width="1.2" stroke-linejoin="round"/>` : s.mood === 'calm' ? `<path d="M21.500 32.600h5" ${line}/>` : `<path d="M20.500 32c2 2 5 2 7 0" ${line}/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="${s.bg}"/><clipPath id="c${id}"><circle cx="24" cy="24" r="24"/></clipPath><g clip-path="url(#c${id})"><path d="M8 48c1-9 7-12 16-12s15 3 16 12Z" fill="${s.shirt || '#fff'}" fill-opacity="${s.shirt ? 1 : .85}"/><circle cx="24" cy="27" r="11" fill="${s.skin}"/>${hair}${blush}${eyes}${mouth}${glasses}${sun}</g></svg>`;
}
