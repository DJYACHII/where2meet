// A small stand-in for Gaode's place search, filled with real listings around the Bund (read on 23 Dec 2026: name, category,
// rating, average price, distance in metres from 121.4928,31.2407). Directions and hours are made up; trips are computed, not real.
type Row = [name: string, typecode: string, rating: number | null, cost: number | null, metres: number, hours?: string, tag?: string];
const DAY = '周一至周日 10:00-22:00', LATE = '周一至周日 17:00-02:00', SPLIT = '周一至周日 11:00-14:00,17:00-21:30';
export const LISTS: Record<string, Row[]> = {
  '韩国料理': [['啊撒啊撒.倘辛아싸아싸(正大广场店)', '050700', 4.5, 95, 797, DAY, '芝士,韩式拌饭'], ['SONAMU松那木·韩国烤肉店(正大广场店)', '050203', 4.5, 156, 668, '周一至周日 11:30-00:00 10-01至10-07 周一至周日 10:00-23:30'], ['安又胖韩国烤肉(上海正大广场店)', '050000', 4.0, 112, 776, SPLIT], ['毕真烤肉店(正大广场店)', '050100', 4.2, 149, 756, SPLIT], ['霜花店朝鲜族料理(南京东路店)', '050202', 4.4, 76, 997, DAY], ['韩吞·新派韩国料理(正大广场店)', '050000', 4.4, 92, 796, DAY], ['七八冷面·朝鲜米酒屋(南京东路悦荟店)', '050203', 4.4, 56, 984, DAY], ['魔都朴大叔韩国自助烤肉(翔阳商厦店)', '050203', 4.4, 105, 1001, DAY], ['虎头囍越越泰料理·小酒馆(陆家嘴店)', '050203', 4.5, 84, 1072, DAY], ['韩式烤肉', '050203', 3.6, 89, 1621, DAY], ['清晨家烤肉(BFC外滩金融中心店)', '050203', 4.5, 253, 1783, LATE], ['釜大班·韩国炸酱面专门店(北外滩店)', '050203', 3.2, 30, 1071, DAY]],
  '日本料理': [['岸花·慢怡精食料理', '050202', 4.6, 252, 497, SPLIT], ['空蝉怀石料理(益丰·外滩源店)', '050202', 4.3, 1978, 341, SPLIT], ['鮨冠OMAKASE食べ放題(上海外滩店)', '050202', 4.7, 828, 372, SPLIT], ['小熊匠日本料理(北外滩店)', '050202', 4.5, 80, 555, DAY], ['鮨东云(虹口店)', '050000', 4.7, 375, 447, DAY], ['金匠寿司(正大广场店)', '050202', 4.7, 96, 754, DAY], ['黑木日本料理', '050202', 4.4, 3019, 715, SPLIT]],
  '火锅': [['玺融苑·精致粤菜·海鲜·江景·夜景', '050117', 4.6, 398, 270, DAY], ['海底捞火锅(外滩店)', '050117', 4.7, 120, 565, '周一至周日 10:00-07:00'], ['海底捞火锅(南京东路店)', '050117', 4.7, 121, 900, '周一至周日 10:00-07:00'], ['东来顺饭庄(外滩店)', '050117', 4.5, 123, 448, DAY], ['马加锅市·农场牛肉小火锅(新世界店)', '050117', 4.3, 57, 734, DAY], ['左庭右院鲜牛肉火锅(新世界店)', '050117', 4.5, 133, 771, DAY], ['阳坊涮肉(正大广场店)', '050117', 4.5, 135, 748, DAY], ['醉辉皇海鲜火锅酒家', '050100', 4.2, 147, 267, DAY]],
  '汉堡': [['肯德基(外滩店)', '050301', 4.3, 43, 240, '周一至周日 09:00-24:00'], ['POP露台餐厅', '050208', 4.6, 398, 752, DAY], ['安徽料理柴爿馄饨(静安店)', '050000', 4.5, 34, 2548, DAY], ['麦当劳(正大广场店)', '050302', 4.3, 24, 776, '24小时营业'], ['FIVE GUYS(宏伊广场南京东路店)', '050300', 4.5, 90, 867, DAY], ['汉堡王(名人店)', '050300', 4.3, 27, 879, DAY], ['汉堡王(上海正大广场)', '050300', 4.1, 27, 816, DAY]],
  '印度菜': [['汗巴巴巴基斯坦餐厅', '050200', 4.6, 105, 1765, DAY], ['TurcTaj图尔克泰姬印度土耳其餐厅', '050217', 4.2, 66, 1612, DAY], ['克比叔叔印度餐厅Kebabs on the Grille', '050209', 4.5, 127, 2479, DAY], ['上海老饭店(豫园店)', '050107', 4.6, 138, 1469, DAY], ['东方明珠旋转餐厅', '050100', 4.5, 332, 667, DAY]],
  'KTV': [['巴黎1874·印象派之夜', '080302|080304', 3.1, 126, 449, LATE], ['魅KTV(陆家嘴正大广场店)', '080302', 4.6, 69, 721, '周一至周日 12:00-06:00'], ['星聚会KTV(外滩南京路旗舰店)', '080302', 4.6, 48, 1351, '周一至周日 11:00-06:00'], ['纯K(浙江路店)', '080302', 4.8, 200, 1636, '周一至周日 12:00-06:00'], ['酷秀ktv·派对', '080302', 4.6, 79, 1340, LATE]],
  '博物馆': [['中国证券博物馆', '140100', 4.7, null, 432, '周二至周日 10:00-16:00'], ['上海邮政博物馆', '140100', 4.7, null, 864, '周三至周四,周六至周日 09:00-17:00'], ['上海震旦博物馆', '140100', 4.6, null, 907, '周二至周日 10:00-17:00'], ['林芳朱外滩博物馆(外滩18号店)', '140100', 2.8, null, 379, DAY]],
  '新疆菜': [['耶里夏丽(陆家嘴正大广场店)', '050100', 4.6, 92, 786, DAY], ['品回味清真西北菜(外滩南京东路店)', '050121', 4.5, 70, 945, DAY], ['晓疆山·大美新疆菜(白玉兰广场店)', '050100', 4.4, 83, 973, DAY]],
  '海底捞': [['海底捞火锅(外滩店)', '050117', 4.7, 120, 565, '周一至周日 10:00-07:00'], ['海底捞火锅(南京东路店)', '050117', 4.7, 121, 900, '周一至周日 10:00-07:00'], ['四川海底捞餐饮有限公司', '170000', null, null, 700]],
  '星巴克': [['星巴克(外滩店)', '050501', 4.5, 30, 225, '周一至周日 07:00-24:00'], ['星巴克臻选咖啡·酒坊BarMixato', '050501', 4.6, 30, 421, DAY]],
  '墨西哥菜': [['Yoki table屋顶花园餐厅', '050000', 4.6, 158, 993, DAY], ['PHILLYS费乐斯·现烤三明治', '050300', 4.1, 35, 2446, DAY], ["Chili's Cafe&Bar", '050201|050500', 4.8, 164, 758, DAY]],
  '': [['临江荟·融合菜', '050100', 4.4, 375, 181, DAY], ['肯德基(外滩店)', '050301', 4.3, 43, 240, '周一至周日 09:00-24:00'], ['上海本帮面', '050100', 4.1, 48, 223, DAY], ['蟹珍香·百年蟹黄面(外滩店)', '050100', 4.6, 102, 213, DAY], ['裕玲珑·上海小笼', '050100', 4.5, 44, 207, DAY], ['秘制蟹黄小笼', '050100', 3.0, null, 222, DAY], ['Costa Coffee(上海外滩店)', '050500', 4.3, 40, 220, '周一至周四,周日 08:00-23:00；周五至周六 08:00-24:00'], ['璟荣食品', '050800', 4.4, 26, 178, DAY], ['罗斯福牛扒馆Steak by Roosevelt', '050211|050201', 4.5, 665, 276, SPLIT]],
};
export const MIDDLE = [121.4928, 31.2407];
const place = (metres: number, seed: number) => { const a = seed * 2.399; return [MIDDLE[0]! + Math.cos(a) * metres / 95000, MIDDLE[1]! + Math.sin(a) * metres / 111000]; };
const poi = (r: Row, seed: number, near: number[]) => { const at = place(r[4], seed); return { id: `B${[...r[0]].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 1e9, 7)}`, name: r[0], typecode: r[1], type: '餐饮服务', location: at.map(n => n.toFixed(6)).join(','), distance: String(Math.round(Math.hypot((at[0]! - near[0]!) * 95000, (at[1]! - near[1]!) * 111000))),
  business: { ...(r[2] ? { rating: String(r[2]) } : {}), ...(r[3] ? { cost: `${r[3]}.00` } : {}), opentime_week: r[5] ?? '', tag: r[6] ?? '' } }; };
const typeOk = (want: string, have: string) => want.split('|').some(w => have.split('|').some(h => w.endsWith('0000') ? h.startsWith(w.slice(0, 2)) : w.endsWith('00') ? h.startsWith(w.slice(0, 4)) : h === w));
export type Log = { places: { keywords: string; types: string; radius: number; location: string; sort: string }[]; routes: number };
export function fakeGaode(log: Log, options: { lists?: typeof LISTS; fail?: (n: number, url: URL) => Response | null } = {}): typeof fetch {
  const lists = options.lists ?? LISTS; let n = 0;
  return (async (raw: string | URL) => {
    const url = new URL(String(raw)), q = (k: string) => url.searchParams.get(k) ?? '', bad = options.fail?.(++n, url); if (bad) return bad;
    if (url.pathname.includes('/place/')) {
      const near = q('location').split(',').map(Number), radius = Number(q('radius'));
      log.places.push({ keywords: q('keywords'), types: q('types'), radius, location: q('location'), sort: q('sortrule') });
      const rows = q('keywords') ? lists[q('keywords')] ?? [] : Object.values(lists).flat();
      const pois = rows.map((r, i) => poi(r, i + 1, near)).filter((p, i, all) => typeOk(q('types'), p.typecode) && Number(p.distance) <= radius && all.findIndex(x => x.id === p.id) === i).slice(0, 25);
      return Response.json({ status: '1', infocode: '10000', count: String(pois.length), pois });
    }
    log.routes++;
    const [a, b] = [q('origin'), q('destination')].map(x => x.split(',').map(Number)), km = Math.hypot((a![0]! - b![0]!) * 95, (a![1]! - b![1]!) * 111);
    if (url.pathname.includes('transit')) return Response.json({ status: '1', infocode: '10000', route: { transits: [{ cost: { duration: String(Math.round((9 + km * 3) * 60)) }, distance: String(Math.round(km * 1300)), walking_distance: '500', segments: [] }] } });
    return Response.json({ status: '1', infocode: '10000', route: { paths: [{ cost: { duration: String(Math.round(km * 1.3 * (url.pathname.includes('walking') ? 13 : 4) * 60)) }, distance: String(Math.round(km * 1300)), steps: [] }] } });
  }) as unknown as typeof fetch;
}
