// Real Shanghai events, checked by hand on 22 Dec 2026. Every entry links to the page its facts came from.
// Coordinates are Gaode's own (GCJ-02) for the venue. Prices and hours can change, so the card always says to check the source.
const V = {
  map: { en: 'Museum of Art Pudong', zh: '浦东美术馆', point: [121.49631, 31.238115] },
  psa: { en: 'Power Station of Art', zh: '上海当代艺术博物馆', point: [121.498406, 31.201041] },
  fosun: { en: 'Fosun Foundation', zh: '上海复星艺术中心', point: [121.49797, 31.226885] },
  foto: { en: 'Fotografiska Shanghai', zh: 'Fotografiska 影像艺术中心', point: [121.469617, 31.239697] },
  tank: { en: 'TANK Shanghai', zh: '上海油罐艺术中心', point: [121.464321, 31.164519] },
  shmEast: { en: 'Shanghai Museum East', zh: '上海博物馆东馆', point: [121.538745, 31.219913] },
  shm: { en: "Shanghai Museum, People's Square", zh: '上海博物馆（人民广场馆）', point: [121.47548, 31.228231] },
  expo: { en: 'World Expo Museum', zh: '上海世博会博物馆', point: [121.482161, 31.194391] },
  libEast: { en: 'Shanghai Library East', zh: '上海图书馆东馆', point: [121.547154, 31.219971] },
  lhs: { en: 'Liu Haisu Art Museum', zh: '刘海粟美术馆', point: [121.419424, 31.209504] },
  long: { en: 'Long Museum West Bund', zh: '龙美术馆（西岸馆）', point: [121.464761, 31.183954] },
  westbund: { en: 'West Bund Museum', zh: '西岸美术馆', point: [121.463841, 31.167682] },
  circus: { en: 'Shanghai Circus World', zh: '上海马戏城', point: [121.451111, 31.277829] },
  grand: { en: 'Shanghai Grand Theatre', zh: '上海大剧院', point: [121.471825, 31.2294] },
  oriental: { en: 'Shanghai Oriental Art Center', zh: '上海东方艺术中心', point: [121.541278, 31.222743] },
  symphony: { en: 'Shanghai Symphony Hall', zh: '上海交响乐团音乐厅', point: [121.451646, 31.211519] },
  opera: { en: 'Shanghai Grand Opera House', zh: '上海大歌剧院', point: [121.470925, 31.178705] },
  bfc: { en: 'BFC Bund Finance Center', zh: 'BFC 外滩金融中心', point: [121.497808, 31.226451] },
  panlong: { en: 'Panlong Tiandi', zh: '蟠龙新天地', point: [121.27552, 31.188492] },
  disney: { en: 'Disneytown', zh: '迪士尼小镇', point: [121.661262, 31.140296] },
  rockbund: { en: 'Yuanmingyuan Road, Rockbund', zh: '外滩源 圆明园路', point: [121.488154, 31.241568] },
  paulaner: { en: 'Paulaner North Bund', zh: '宝莱纳北外滩店', point: [121.497309, 31.24626] },
  kerry: { en: "Jing'an Kerry Centre", zh: '静安嘉里中心', point: [121.449749, 31.223558] },
  gym: { en: 'Shanghai Gymnasium', zh: '上海体育馆', point: [121.438321, 31.181431] },
  oriSports: { en: 'Oriental Sports Center', zh: '东方体育中心', point: [121.477469, 31.156002] },
};
const GOV = 'https://whlyj.sh.gov.cn/yshd/20261030/3eb3ba2bda464a67a2ea1cd474813639.html';
const NEWS = 'https://www.163.com/dy/article/LDHH5BOC0514R9P4.html';
const JAN = 'https://www.shanghaitourism.org/shanghai-in-january/';
const XMAS = 'https://www.sohu.com/a/1109789246_391486';
const SC = slug => `https://shanghaiconcerts.com/en/concerts/${slug}`;
// [id, category, venue, start, end, English, Chinese, time, price (null = not stated), url, extra: {closed: weekdays 0-6, dates: exact days, free}]
const RAW = [
  ['hirst', 'art', 'map', '2026-12-16', '2027-08-15', 'Damien Hirst', '达明安·赫斯特大展', '10:00–21:00', '¥80+', GOV],
  ['liujiakun', 'art', 'psa', '2026-11-14', '2027-02-28', 'Liu Jiakun: architecture', '刘家琨：明月构想', '11:00–19:00', '¥60', GOV, { closed: [1] }],
  ['martinez', 'art', 'fosun', '2026-11-11', '2027-01-03', 'Eddie Martinez', '艾迪·马丁内斯：侦探', '11:00–19:00', '¥80', GOV, { closed: [1] }],
  ['hofer', 'art', 'foto', '2026-10-30', '2027-02-21', 'Candida Höfer: photography', '康迪达·赫弗：集会排演', '10:30–23:00', '¥80', GOV],
  ['saban', 'art', 'tank', '2026-11-07', '2027-02-28', 'Analia Saban', '阿娜利亚·萨班：艺术机器', '12:00–18:00', null, GOV, { closed: [1] }],
  ['bada', 'art', 'shmEast', '2026-12-19', '2027-03-22', 'Bada Shanren at 400', '大音希声：八大山人诞辰四百周年大展', '', null, NEWS],
  ['met', 'art', 'shmEast', '2026-11-18', '2027-05-05', 'Jewelry from The Met', '环宇璀璨：大都会艺术博物馆珠宝珍藏展', '', null, NEWS],
  ['silla', 'art', 'shmEast', '2026-09-23', '2027-01-18', 'Golden crowns of Silla', '金冠之下：新罗文物精华展', '', null, NEWS],
  ['kremlin', 'art', 'expo', '2026-11-19', '2027-03-07', 'Treasures of the Kremlin', '克里姆林宫瑰宝', '', null, NEWS],
  ['prints', 'art', 'libEast', '2026-11-16', '2027-02-24', 'Antique woodblock prints', '镌史绘风：古籍版画展', '', null, NEWS],
  ['comics', 'art', 'lhs', '2026-11-06', '2027-01-10', '100 years of Chinese comics', '中国漫画百年回眸', '', null, NEWS],
  ['decade', 'art', 'long', '2026-11-11', '2027-02-14', 'Chinese contemporary art 1979–1989', '十年之路：1979-1989中国当代艺术', '', null, NEWS],
  ['computer', 'art', 'westbund', '2026-12-22', '2027-02-14', 'Computer Worlds', 'Computer Worlds 特展', '', null, JAN, { closed: [1] }],
  ['americas', 'art', 'shm', '2026-07-09', '2027-11-14', 'Ancient civilisations of the Americas', '古代美洲文明大展', '', null, JAN, { closed: [1] }],
  ['era', 'show', 'circus', '2026-12-22', '2027-02-28', 'ERA2 acrobatics', '时空之旅2 杂技', '', '¥361–880', JAN],
  ['strauss', 'music', 'grand', '2026-12-31', '2026-12-31', "Vienna Strauss Orchestra, New Year's Eve", '维也纳施特劳斯乐团跨年音乐会', '19:30, 22:30', '¥180–1280', JAN],
  ['carmen', 'show', 'oriental', '2027-01-01', '2027-01-01', 'Flamenco Madrid: Carmen', '马德里弗拉门戈《卡门》', '14:00', '¥180–880', SC('flamenco-madrid-carmen')],
  ['citizens', 'music', 'oriental', '2027-01-02', '2027-01-02', "Citizens' New Year concert", '东方市民音乐会 新年场', '10:00', '¥50–80', SC('2027-oriental-citizens-concert-sfuture-tenth-anniversary')],
  ['viennaroyal', 'music', 'oriental', '2027-01-02', '2027-01-02', 'Vienna Royal Symphony, New Year', '维也纳皇家交响乐团新年音乐会', '19:30', '¥180–1280', SC('vienna-royal-symphony-orchestra-2027-new-years-concert-shanghai')],
  ['varna', 'music', 'symphony', '2027-01-06', '2027-01-06', 'Varna Opera Philharmonic', '保加利亚瓦尔纳歌剧院爱乐乐团新年音乐会', '19:30', '¥80–880', SC('varna-opera-philharmonic-new-years-concert-2027')],
  ['pahud', 'music', 'symphony', '2027-01-07', '2027-01-07', 'Emmanuel Pahud, flute', '帕胡德长笛独奏音乐会', '19:30', '¥80–480', SC('emmanuel-pahud-recital')],
  ['chineseorch', 'music', 'symphony', '2027-01-09', '2027-01-09', 'Shanghai Chinese Orchestra', '上海民族乐团音乐会', '19:30', '¥80–580', SC('shanghai-chinese-orchestra-the-land-woven-in-verse')],
  ['swan', 'show', 'oriental', '2027-01-10', '2027-01-10', 'Moscow Ballet: Swan Lake', '莫斯科芭蕾舞团《天鹅湖》', '14:00', '¥180–680', SC('moscow-ballet-swan-lake-2027')],
  ['rush', 'music', 'symphony', '2027-01-13', '2027-01-13', 'Rush hour concert: Bach', '下班音乐会：巴赫', '18:30', '¥100–150', SC('rush-hour-concert-3-bach-to-the-power-of-n')],
  ['winterreise', 'music', 'grand', '2027-01-14', '2027-01-14', "Schubert's Winterreise", '舒伯特《冬之旅》', '19:30', '¥100–380', SC('sun-zhuohan-kajeng-wong-winterreise')],
  ['wave', 'show', 'opera', '2027-01-15', '2027-01-15', 'The Eternal Wave, dance drama', '舞剧《永不消逝的电波》', '', '¥180–880', SC('eternal-wave-dance-drama')],
  ['crossings', 'music', 'symphony', '2027-01-20', '2027-01-20', 'Kavakos and the Shanghai Symphony', '余隆、卡瓦科斯与上海交响乐团', '19:30', '¥80–580', SC('crossings-long-yu-kavakos-lu-yiwen-and-sso')],
  ['maksim', 'music', 'oriSports', '2027-01-30', '2027-01-30', 'Maksim Mrvica, piano', '马克西姆钢琴音乐会', '', null, 'https://us.trip.com/events/899578-shanghai-collection/'],
  ['sharks', 'sport', 'gym', '2027-01-03', '2027-01-03', 'Basketball: Shanghai Sharks v Guangzhou', '篮球：上海大鲨鱼 vs 广州', '', null, 'https://us.trip.com/events/899578-shanghai-collection/'],
  ['bfcmarket', 'market', 'bfc', '2026-11-28', '2027-01-10', 'BFC winter market', 'BFC 外滩咩好市集', '', 'free', XMAS],
  ['panlongny', 'market', 'panlong', '2026-11-26', '2027-01-03', 'Panlong winter season', '星愿江南·蟠龙跨年季', '', 'free', XMAS],
  ['kerrycircus', 'market', 'kerry', '2026-12-04', '2027-01-01', 'Kerry Centre circus and market', '静安嘉里中心 狂想马戏城', '', 'free', XMAS],
  ['disneymarket', 'market', 'disney', '2026-12-24', '2027-01-03', 'Disneytown Christmas market', '迪士尼小镇圣诞市集', '', null, 'https://www.shanghaidisneyresort.com/zh-cn/experience/event/disneytown-christmas-market',
    { dates: ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'] }],
  ['christkindl', 'market', 'rockbund', '2026-11-25', '2026-12-27', 'Christmas market on the Bund', '外滩源圣诞市集', '', '¥30–48', 'https://www.smartshanghai.com/event/christkindlmarkt-on-the-bund-2026', { closed: [1, 2] }],
  ['paulanermarket', 'market', 'paulaner', '2026-12-24', '2026-12-27', 'Paulaner winter market', '宝莱纳冬日集市', '14:00–21:00', '¥30', XMAS],
];
export const EVENTS = RAW.map(([id, cat, venue, start, end, en, zh, time, price, url, x = {}]) =>
  ({ id, cat, start, end, en, zh, time, price, url, free: price === 'free', closed: x.closed || [], dates: x.dates || null,
    // Opening days are only claimed when the source gave hours, closing days or exact dates.
    sure: Boolean(time || x.closed || x.dates || start === end || price === 'free'), place: V[venue], point: V[venue].point }));
export const EVENT_CATS = { art: ['Exhibitions', '展览'], music: ['Music', '音乐'], show: ['Shows', '演出'], market: ['Markets', '市集'], sport: ['Sports', '体育'] };

/** Today's date in Shanghai, YYYY-MM-DD. */
export const shanghaiDay = (now = Date.now()) => new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = day => new Date(`${day}T00:00:00Z`).getUTCDay();
export function onDay(e, day) {
  if (day < e.start || day > e.end) return false;
  return e.dates ? e.dates.includes(day) : !e.closed.includes(weekday(day));
}
/** filter: 'all' | 'today' | 'weekend' | 'free'. Finished events are never returned. */
export function eventsFor(filter = 'all', today = shanghaiDay()) {
  const current = EVENTS.filter(e => e.end >= today);
  if (filter === 'today') return current.filter(e => e.sure && onDay(e, today));
  if (filter === 'free') return current.filter(e => e.free);
  if (filter === 'weekend') {
    const w = weekday(today), days = w === 0 ? [today] : [addDays(today, 6 - w), addDays(today, 7 - w)];
    return current.filter(e => days.some(d => onDay(e, d)));
  }
  return current;
}
/** When a group would sensibly travel: an hour before a timed event, otherwise early afternoon, on the next day it is open. */
export function eventVisit(id, now = Date.now()) {
  const e = EVENTS.find(x => x.id === id); if (!e) return { date: '', time: '' };
  const today = shanghaiDay(now), clock = new Date(now + 8 * 3600e3).toISOString().slice(11, 16);
  const single = e.start === e.end ? /^\d\d:\d\d/.exec(e.time)?.[0] : null;
  const time = single ? `${String(Math.max(0, Number(single.slice(0, 2)) - 1)).padStart(2, '0')}${single.slice(2)}` : '14:00';
  let day = e.start > today ? e.start : today;
  if (day === today && clock >= time) day = addDays(day, 1);
  for (let i = 0; i < 14 && day <= e.end; i++, day = addDays(day, 1)) if (onDay(e, day)) return { date: day, time };
  return { date: '', time: '' }; // last day already under way: plan for now
}
/** The event as a place the planner can route to. */
export function eventVenue(id, today = shanghaiDay()) {
  const e = EVENTS.find(x => x.id === id);
  if (!e || e.end < today) return null;
  return { id: `event-${e.id}`, name: e.zh, type: 'event', typecode: null, point: e.point, address: e.place.zh, phone: null, cost: null, hours: null,
    entrance: null, distance: null, photo: null, tags: null, source: 'amap', event: e };
}
