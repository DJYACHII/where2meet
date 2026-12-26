// Place pins and event dots: own line icons, one style everywhere (map, schematic, result cards).
const I = {
  food: '<path d="M7 4v6a2.5 2.5 0 0 0 5 0V4M9.5 4v16M17 20v-6.5h-2.2V8.5C14.8 6 15.8 4.4 17 4v9.5"/>',
  hotpot: '<path d="M4 11h16v2a7 7 0 0 1-7 7h-2a7 7 0 0 1-7-7zM2.5 11H4M20 11h1.500M9 8c0-1.5 1.5-1.5 1.5-3M13.5 8c0-1.5 1.5-1.5 1.5-3"/>',
  coffee: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.500h1.500a2.5 2.5 0 0 1 0 5H16M8.5 6V4.500M12 6V4.5"/>',
  sweet: '<path d="M7.5 11h9l-1.7 9H9.200zM6.5 11a5.5 5.5 0 0 1 11 0M12 5.500V3.5"/>',
  bar: '<path d="M5 5h14l-7 8zM12 13v6.500M8.5 19.500h7M8 8.500h8"/>',
  music: '<path d="M9 17.500V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  mic: '<rect x="9" y="3.5" width="6" height="10.5" rx="3"/><path d="M5.5 11.500a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
  film: '<rect x="4" y="6" width="16" height="12" rx="2"/><path d="m10.5 9.5 4 2.5-4 2.500z"/>',
  game: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  park: '<path d="M12 21v-7M12 14c-4 0-6-2.2-6-5a4 4 0 0 1 3-3.900A3.5 3.5 0 0 1 12 3a3.5 3.5 0 0 1 3 2.100A4 4 0 0 1 18 9c0 2.8-2 5-6 5z"/>',
  art: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="m4.5 16.5 4.5-4 3.5 3 3-2.5 4 3.5"/><circle cx="15.5" cy="9.5" r="1.3"/>',
  spa: '<path d="M12 20c-5 0-8-3-8-7 3 0 5 1 6 2.500C10 11 10.5 8 12 5c1.5 3 2 6 2 10.5 1-1.5 3-2.5 6-2.5 0 4-3 7-8 7z"/>',
  shop: '<path d="M5.5 8.500h13l-1 11h-11zM9 11V7.500a3 3 0 0 1 6 0V11"/>',
  market: '<path d="M4 9.5 5.5 5h13L20 9.500M4 9.500a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12.500V19h13v-6.5"/>',
  show: '<path d="M12 4.5 14.2 9.500l5.3.5-4 3.6 1.2 5.4-4.7-2.900L7.3 19l1.2-5.4-4-3.6 5.3-.500z"/>',
  sport: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4v16M6.5 6.500c3 3 3 8 0 11M17.5 6.500c-3 3-3 8 0 11"/>',
  sushi: '<path d="M4 15.5h16M5.5 15.5a6.5 5 0 0 1 13 0M4.5 15.5c0 2 1.5 3 3 3h9c1.5 0 3-1 3-3M9 11.500l1.5 3.500M13.5 11l1.5 4"/>',
  bowl: '<path d="M4 12h16a8 7 0 0 1-5 6.500V20H9v-1.500A8 7 0 0 1 4 12zM8 12l8.5-7.500M11 12l8-5.5"/>',
  pizza: '<path d="M4 7.500C9 4.5 15 4.5 20 7.500L12 20.500z"/><circle cx="10.5" cy="10.5" r="1"/><circle cx="13.5" cy="13" r="1"/>',
  chili: '<path d="M14.5 7.500C17 8 18.5 10 18 12.5 17 17.5 11 20.5 4.5 19c4.5-1 6-3.5 6.5-6.5.3-2.7 1.5-5 3.5-5zM14.5 7.500c0-2 1-3.5 3-4"/>',
  grill: '<path d="M6 4v16M6 6.500h6v3.500H6M6 12h6v3.500H6M17 4v16M17 6.500h3v3.500h-3M17 12h3v3.500h-3"/>',
  tea: '<path d="M6.5 8.500h11l-1.5 12H8zM5.5 8.500h13M12 8.500l1.5-5.500h2.5"/><circle cx="10.5" cy="16.5" r=".8"/><circle cx="13.5" cy="16.5" r=".8"/><circle cx="12" cy="14" r=".8"/>',
  bowling: '<circle cx="12" cy="12" r="8"/><circle cx="10" cy="8.5" r=".9"/><circle cx="13.5" cy="8" r=".9"/><circle cx="12.5" cy="11.3" r=".9"/>',
  dice: '<rect x="4.5" y="4.5" width="15" height="15" rx="3.5"/><circle cx="9" cy="9" r=".9"/><circle cx="15" cy="15" r=".9"/><circle cx="12" cy="12" r=".9"/>',
  key: '<circle cx="8.5" cy="8.5" r="4"/><path d="m11.5 11.5 8 8M16.5 16.500l2-2M14 14l1.5-1.5"/>',
  place: '<circle cx="12" cy="12" r="3.5"/><path d="M12 4v2.500M12 17.500V20M4 12h2.500M17.5 12H20"/>',
};
export const icon = kind => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[kind] || I.place}</svg>`;
export const iconPath = kind => I[kind] || I.place;

/** Which icon a venue gets, from Gaode's category code (several can be joined with "|"). */
export function venueKind(v) {
  if (v?.event) return v.event.cat;
  const code = String(v?.typecode || ''), type = String(v?.type || ''), has = re => re.test(code) || false;
  if (/050117/.test(code) || /火锅/.test(type)) return 'hotpot';
  if (/(^|\|)0505/.test(code) || /咖啡/.test(type)) return 'coffee';
  if (/(^|\|)050[6789]/.test(code) || /甜品|冷饮|糕饼|茶艺/.test(type)) return 'sweet';
  if (has(/(^|\|)05/) || /餐/.test(type)) return 'food';
  if (/080304/.test(code) || /酒吧/.test(type)) return 'bar';
  if (/080302/.test(code) || /KTV/i.test(type)) return 'mic';
  if (/08060/.test(code) || /电影|剧场|音乐厅/.test(type)) return 'film';
  if (has(/(^|\|)08/)) return 'game';
  if (has(/(^|\|)11/)) return 'park';
  if (has(/(^|\|)14/)) return 'art';
  if (/071400/.test(code) || /洗浴|推拿/.test(type)) return 'spa';
  if (has(/(^|\|)06/)) return 'shop';
  return v?.source === 'synthetic' ? 'food' : 'place';
}
