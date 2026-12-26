import type { Participant, Point, Venue } from './types.ts';

// Local metre approximation for shortlisting within Shanghai. Final ranks use routes.
function metres(a: Point, b: Point) {
  return Math.hypot((a[0] - b[0]) * 95000, (a[1] - b[1]) * 111000);
}

export function searchAreas(people: Participant[], radius: number): Point[] {
  const origins = people.map(p => p.point).sort((a,b) => a[0]-b[0] || a[1]-b[1]);
  const centre: Point = [0, 0];
  for (const p of origins) {
    centre[0] += p[0] / origins.length;
    centre[1] += p[1] / origins.length;
  }
  const areas = [centre];
  const seeds: Point[] = origins.map(p => [(centre[0]+p[0])/2, (centre[1]+p[1])/2]);
  const separation = (p: Point) => Math.min(...areas.map(a => metres(p, a)));
  while (seeds.length && areas.length < 3) {
    seeds.sort((a,b) => separation(b)-separation(a));
    const next = seeds.shift()!;
    if (separation(next) < Math.max(200, radius/2)) break;
    areas.push(next);
  }
  return areas.map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
}

// Candidate heuristics use mode-aware geometric cost only to allocate route queries.
// These values are never returned as journey-time estimates.
function candidateCost(point: Point, people: Participant[], objective: 'fair' | 'total') {
  const costs = people.map(person => {
    const speed = person.mode === 'walking' ? 1 : person.mode === 'bicycling' ? 3 : person.mode === 'moped' ? 4 : 5;
    const allowance = person.maxMinutes ?? 30;
    return metres(person.point, point) / speed / allowance;
  });
  return objective === 'fair' ? Math.max(...costs) : costs.reduce((sum, value) => sum + value, 0);
}
export function transportAreas(areas: Point[], stations: Venue[], people: Participant[], radius: number): Point[] {
  const stationsByCost = stations.filter(station => station.typecode?.startsWith('1505') && station.point[0] >= 120.8 && station.point[0] <= 122 && station.point[1] >= 30.7 && station.point[1] <= 31.9)
    .sort((a,b) => candidateCost(a.point, people, 'fair') - candidateCost(b.point, people, 'fair') || a.id.localeCompare(b.id));
  const station = stationsByCost.find(candidate => areas.every(area => metres(area, candidate.point) >= Math.max(250, radius / 2)));
  return station ? [...areas.slice(0, -1), station.point] : areas;
}

// Common cuisines map to Gaode POI category codes (餐饮服务 05xxxx), so "日料", "Japanese" and "суши"
// all search the same category. A code ending in 00 covers its whole sub-group.
const CUISINES: { codes: string[]; pattern: RegExp; activity?: boolean }[] = [
  { codes: ['050117'], pattern: /^(хого|хот[ -]?пот|hot[ -]?pot|火锅店?|火鍋店?)$/iu },
  { codes: ['050202'], pattern: /^(日料|日本料理|日本菜|日式|日料店|寿司|日式拉面|日本拉面|居酒屋|刺身|天妇罗|japanese|sushi|sashimi|ramen|izakaya|японск\S*|суши|рамен)$/iu },
  { codes: ['050203'], pattern: /^(韩料|韩国料理|韩餐|韩式|韩国菜|korean|корейск\S*)$/iu },
  { codes: ['050205'], pattern: /^(意大利菜|意大利面|意大利粉|意大利餐厅|意大利餐|意大利|意式餐厅|意式|意餐|意粉|意面|披萨|比萨|italian|pizza|pasta|spaghetti|lasagn?a|risotto|carbonara|bolognese|penne|ravioli|gnocchi|итальянск\S*|итальянц\S*|пицц\S*|паст\S*|спагетти|лазань\S*|ризотто|карбонар\S*)$/iu },
  { codes: ['050204'], pattern: /^(法餐|法国菜|法式|french|французск\S*)$/iu },
  { codes: ['050206'], pattern: /^(泰国菜|泰餐|泰式|越南菜|越式|东南亚菜|东南亚|越南粉|thai|vietnamese|pho|southeast asian|тайск\S*|вьетнамск\S*)$/iu },
  { codes: ['050210'], pattern: /^(英国菜|英式|british|english food|английск\S*)$/iu },
  { codes: ['050213'], pattern: /^(葡国菜|葡萄牙菜|portuguese|португальск\S*)$/iu },
  { codes: ['050215'], pattern: /^(巴西菜|巴西烤肉|brazilian|churrasco|бразильск\S*)$/iu },
  { codes: ['050217'], pattern: /^(其它亚洲菜|印尼菜|新加坡菜|马来菜|菲律宾菜|indonesian|singaporean|malaysian|filipino|азиатск\S*)$/iu },
  { codes: ['050214'], pattern: /^(德国菜|德餐|德式|german|немецк\S*)$/iu },
  { codes: ['050212'], pattern: /^(俄罗斯菜|俄餐|俄式|russian|русск\S*)$/iu },
  { codes: ['050216'], pattern: /^(墨西哥菜|墨西哥餐|墨西哥|mexican|burritos?|tacos?|мексиканск\S*)$/iu },
  { codes: ['050207'], pattern: /^(地中海菜|地中海|西班牙菜|西班牙餐|希腊菜|土耳其菜|mediterranean|spanish|tapas|greek|turkish|средиземноморск\S*|испанск\S*)$/iu },
  { codes: ['050209'], pattern: /^(印度菜|印度料理|咖喱|indian|curry|индийск\S*|карри)$/iu },
  { codes: ['050211'], pattern: /^(牛排|西式牛排|steak|стейк\S*)$/iu },
  { codes: ['050208'], pattern: /^(美式|美国菜|汉堡|american|burgers?|бургер\S*|американск\S*)$/iu },
  { codes: ['050200'], pattern: /^(西餐|外国菜|western|европейск\S*)$/iu },
  { codes: ['050102'], pattern: /^(川菜|四川菜|sichuan|szechuan|сычуаньск\S*)$/iu },
  { codes: ['050122'], pattern: /^(台湾菜|台菜|taiwanese|тайваньск\S*)$/iu },
  { codes: ['050103', '050123'], pattern: /^(粤菜|广东菜|潮汕菜|潮州菜|cantonese|кантонск\S*)$/iu },
  { codes: ['050107'], pattern: /^(本帮菜|上海菜|沪菜|shanghainese|шанхайск\S*)$/iu },
  { codes: ['050104'], pattern: /^(鲁菜|山东菜|shandong)$/iu },
  { codes: ['050105'], pattern: /^(苏菜|江苏菜|淮扬菜|jiangsu|huaiyang)$/iu },
  { codes: ['050106'], pattern: /^(浙菜|浙江菜|杭帮菜|杭州菜|zhejiang|hangzhou cuisine)$/iu },
  { codes: ['050109'], pattern: /^(徽菜|安徽菜|anhui)$/iu },
  { codes: ['050110'], pattern: /^(闽菜|福建菜|fujian)$/iu },
  { codes: ['050111'], pattern: /^(京菜|北京菜|北京烤鸭|烤鸭|beijing cuisine|peking duck|утка по-пекински|пекинск\S*)$/iu },
  { codes: ['050112'], pattern: /^(鄂菜|湖北菜|hubei)$/iu },
  { codes: ['050114'], pattern: /^(云南菜|贵州菜|云贵菜|滇菜|黔菜|yunnan|guizhou|юньнань\S*)$/iu },
  { codes: ['050116'], pattern: /^(老字号|老字号餐厅)$/iu },
  { codes: ['050118'], pattern: /^(特色菜|地方菜|地方风味|特色餐厅|农家菜|私房菜)$/iu },
  { codes: ['050108'], pattern: /^(湘菜|湖南菜|hunan)$/iu },
  { codes: ['050113'], pattern: /^(东北菜|dongbei)$/iu },
  { codes: ['050115'], pattern: /^(西北菜|新疆菜|xinjiang)$/iu },
  { codes: ['050119'], pattern: /^(海鲜|海鲜酒楼|seafood|морепродукт\S*)$/iu },
  { codes: ['050120'], pattern: /^(素食|素菜|素餐|vegetarian|vegan|вегетарианск\S*|веган\S*)$/iu },
  { codes: ['050121'], pattern: /^(清真|清真菜|halal|халяль)$/iu },
  { codes: ['050100'], pattern: /^(中餐|中国菜|chinese|китайск\S*)$/iu },
  { codes: ['050500'], pattern: /^(咖啡|咖啡厅|咖啡馆|coffee|cafe|café|кофе|кофейн\S*)$/iu },
  // Sweet shops and drinks are their own Gaode categories: 糕饼店 050800, 甜品店 050900, 冷饮店 050700 (milk tea), 茶艺馆 050600.
  { codes: ['050800', '050900'], pattern: /^(蛋糕|面包|烘焙|西点|糕点|甜品|甜点|cakes?|bakery|bakeries|bread|pastry|pastries|patisserie|desserts?|sweets|торт(?:а|ы|ов|у|ом|е|ик|ика|ики)?|пирожн\S*|пекарн\S*|выпечк\S*|десерт\S*|кондитерск\S*)$/iu },
  { codes: ['050700'], pattern: /^(奶茶|茶饮|果茶|冷饮|bubble ?tea|milk ?tea|boba|бабл[ -]?ти)$/iu },
  { codes: ['050600'], pattern: /^(茶馆|茶室|茶艺馆|tea ?house|чайхан\S*)$/iu },
  { codes: ['050300'], pattern: /^(快餐|快餐厅|茶餐厅|港式茶餐厅|肯德基|麦当劳|必胜客|吉野家|kfc|mcdonald'?s|pizza hut|fast ?food|фастфуд|макдоналдс|кфс)$/iu },
  { codes: ['050400'], pattern: /^(休闲餐饮|休闲餐厅|casual dining|bistro)$/iu },
];
// ---- Activities: not food. Codes are Gaode's own categories (体育休闲 08, 购物 06, 生活服务 07, 风景名胜 11, 科教文化 14). ----
const A = (codes: string[], pattern: RegExp) => ({ codes, pattern, activity: true as const });
const ACTIVITIES = [
  A(['080302'], /^(ktv|k歌|唱k|卡拉ok|karaoke|караоке|ктв)$/iu),
  A(['080304'], /^(酒吧|清吧|小酒馆|精酿|鸡尾酒|bar|bars|pub|pubs|cocktails?|craft beer|бар|бары|паб\S*|коктейл\S*)$/iu),
  A(['080301', '080303'], /^(夜店|夜总会|迪厅|蹦迪|night ?club|club|clubbing|disco|клуб\S*|дискотек\S*)$/iu),
  A(['080601'], /^(电影院|电影|看电影|影院|cinema|movies?|movie theat(?:er|re)|кино\S*)$/iu),
  A(['080602', '080603'], /^(音乐厅|剧场|话剧|音乐剧|演出|演唱会|theat(?:er|re)|concert|musical|театр\S*|концерт\S*)$/iu),
  A(['080102'], /^(保龄球|保龄球馆|bowling|боулинг\S*)$/iu),
  A(['080113'], /^(台球|桌球|斯诺克|billiards|snooker|бильярд\S*|снукер)$/iu),
  A(['080103'], /^(网球|网球场|tennis|теннис\S*)$/iu),
  A(['080104'], /^(篮球|篮球场|basketball|баскетбол\S*)$/iu),
  A(['080105'], /^(足球|足球场|football pitch|soccer|футбол\S*)$/iu),
  A(['080118'], /^(羽毛球|羽毛球场|badminton|бадминтон\S*)$/iu),
  A(['080112'], /^(乒乓球|乒乓|ping ?pong|table tennis|настольный теннис)$/iu),
  A(['080110'], /^(游泳|游泳馆|swimming|swim|pool|плаван\S*|бассейн\S*)$/iu),
  A(['080111'], /^(健身|健身房|健身中心|gym|fitness|тренажерн\S*|фитнес\S*|спортзал\S*)$/iu),
  A(['080107'], /^(溜冰|滑冰|溜冰场|ice skating|roller skating|skating|каток\S*|коньк\S*)$/iu),
  A(['080106'], /^(滑雪|滑雪场|skiing|ski|лыж\S*)$/iu),
  A(['080200'], /^(高尔夫|golf|гольф\S*)$/iu),
  A(['080100'], /^(运动|运动场馆|体育馆|sports?|спорт\S*)$/iu),
  A(['080305'], /^(游戏厅|电玩城|电玩|街机|arcade|game ?center|игровы\S*)$/iu),
  A(['080306'], /^(棋牌室|棋牌|麻将|打麻将|mahjong|mah-jong|маджонг\S*)$/iu),
  A(['080501'], /^(游乐场|游乐园|主题乐园|amusement park|theme park|парк аттракционов|аттракцион\S*)$/iu),
  A(['080502'], /^(钓鱼|垂钓|fishing|рыбалк\S*)$/iu),
  A(['080504'], /^(露营|露营地|camping|кемпинг\S*)$/iu),
  A(['110101'], /^(公园|散步|逛公园|park|parks|stroll|walk|парк\S*|прогулк\S*)$/iu),
  A(['110102', '110103', '110104'], /^(动物园|植物园|水族馆|zoo|botanical garden|aquarium|зоопарк\S*|аквариум\S*|ботаническ\S*)$/iu),
  A(['110105'], /^(广场|城市广场|plaza|square|площад\S*)$/iu),
  A(['110200'], /^(景点|景区|旅游景点|观光|sights?|sightseeing|attractions?|tourist|достопримечательност\S*)$/iu),
  A(['140100'], /^(博物馆|museums?|музе\S*)$/iu),
  A(['140200', '140300'], /^(展览|展览馆|展会|exhibitions?|exhibit|выставк\S*)$/iu),
  A(['140400'], /^(美术馆|画廊|艺术馆|art gallery|galleries|gallery|галере\S*)$/iu),
  A(['140500'], /^(图书馆|library|библиотек\S*)$/iu),
  A(['140600', '140700'], /^(科技馆|天文馆|science museum|planetarium|планетари\S*)$/iu),
  A(['060100'], /^(商场|购物中心|逛街|购物|mall|malls|shopping|shopping mall|торговый центр|тц|шопинг\S*)$/iu),
  A(['071400'], /^(洗浴|按摩|足疗|推拿|桑拿|spa|massage|sauna|спа|массаж\S*|саун\S*)$/iu),
];
CUISINES.push(...ACTIVITIES);
// Activities Gaode has no clean category for are found by name inside leisure/service/culture categories.
// `types` limits where Gaode looks, so a food place can never come back for them.
const ACTIVITY_WORDS: { pattern: RegExp; keyword: string; types: string }[] = [
  { pattern: /桌游|\b(?:board ?games?|tabletop)\b|настольн\S*\s+игр\S*|настолк\S*/iu, keyword: '桌游', types: '080000|070000|140000|060000|050500' },
  { pattern: /剧本杀|\bmurder mystery\b|детектив\S*\s+квест\S*/iu, keyword: '剧本杀', types: '080000|070000|140000|060000' },
  { pattern: /密室|\bescape ?rooms?\b|квест\S*/iu, keyword: '密室', types: '080000|070000|140000|060000' },
  { pattern: /\bvr\b|虚拟现实|виртуальн\S*\s+реальност\S*/iu, keyword: 'VR', types: '080000|070000|060000' },
  { pattern: /猫咖|\bcat ?cafe\b|котокафе|кошачь\S*\s+кафе/iu, keyword: '猫', types: '050500|080000|070000' },
  { pattern: /脱口秀|\bstand-?up\b|стендап\S*/iu, keyword: '脱口秀', types: '080000|140000' },
  { pattern: /livehouse|现场音乐|live music|живая музыка/iu, keyword: 'livehouse', types: '080000|140000' },
  { pattern: /射箭|\barchery\b|стрельб\S*\s+из лука/iu, keyword: '射箭', types: '080000' },
  { pattern: /攀岩|\bclimbing\b|скалолаз\S*/iu, keyword: '攀岩', types: '080000' },
  { pattern: /陶艺|手作|手工坊|\bpottery\b|\bworkshop\b|мастер-класс\S*|гончарн\S*/iu, keyword: '陶艺', types: '080000|070000|140000|060000' },
  { pattern: /真人cs|镭战|\blaser tag\b|лазертаг/iu, keyword: '真人CS', types: '080000' },
  { pattern: /卡丁车|\bgo-?karts?\b|картинг\S*/iu, keyword: '卡丁车', types: '080000' },
  { pattern: /蹦床|\btrampoline\b|батут\S*/iu, keyword: '蹦床', types: '080000' },
  { pattern: /书店|\bbook ?stores?\b|книжн\S*\s+магазин\S*/iu, keyword: '书店', types: '060000|140000' },
];
export function activityWord(label: string) {
  const text = positiveText(label);
  return ACTIVITY_WORDS.find(a => a.pattern.test(text)) ?? null;
}
// Find a known cuisine anywhere in the request ("韩式烤肉", "Korean food", "корейская кухня").
// Chinese terms match anywhere; Latin/Cyrillic terms must start a word, so "китайская" never reads as "тайская".
const MATCHERS = CUISINES.map(({ codes, pattern, activity }) => {
  const words = pattern.source.replace(/^\^\(/, '').replace(/\)\$$/, '');
  return { codes, activity: Boolean(activity), regex: new RegExp(`(?<![\\p{Script=Latin}\\p{Script=Cyrillic}])(?:${words})(?![\\p{Script=Latin}\\p{Script=Cyrillic}])`, 'iu') };
});
// Words left after removing the cuisine name ("韩式烤肉" -> "烤肉"), used to narrow the search inside that category.
const GENERIC = /(菜系|菜品|菜|料理|餐厅|餐|饭店|店|美食|food|cuisine|restaurants?|dishes|кухн\S*|ед\S*|ресторан\S*|[\s,，、。.!！?？])/giu;
// Concrete food requests take priority over cuisine adjectives such as 法式.
const DISHES = [
  { pattern: /蛋糕|\bcakes?\b|(?<![\p{L}])торт(?:а|ы|ов|у|ом|е|ик|ика|ики)?(?![\p{L}])/iu, keyword: '蛋糕', codes: ['050800', '050900'] },
  { pattern: /面包|\bbread\b|хлеб[а-яё]*/iu, keyword: '面包', codes: ['050800'] },
  { pattern: /奶茶|\b(?:milk ?tea|bubble ?tea|boba)\b|бабл[ -]?ти/iu, keyword: '奶茶', codes: ['050700'] },
  { pattern: /冰淇淋|冰激凌|\bice ?cream\b|морожен[а-яё]*/iu, keyword: '冰淇淋', codes: ['050700', '050900'] },
  { pattern: /披萨|比萨|\bpizza\b|пицц[а-яё]*/iu, keyword: '披萨', codes: ['050205'] },
  { pattern: /寿司|\bsushi\b|суши/iu, keyword: '寿司', codes: ['050202'] },
  // Gaode files Xinjiang food under the whole north-west (050115), so the name has to say Xinjiang.
  { pattern: /新疆|\bxinjiang\b|\buyghur\b|уйгурск[а-яё]*/iu, keyword: '新疆', codes: ['050115'] },
];
// Latin/Cyrillic dish words → the Chinese word that appears in place names, so name verification can succeed.
const FOOD_WORDS: [RegExp, string][] = [
  [/(?<![\p{L}])(?:bbq|barbecue|barbeque|grill(?:ed)?|шашлык\S*|барбекю|гриль)(?![\p{L}])/giu, '烧烤'],
  [/(?<![\p{L}])(?:dumplings?|jiaozi|gyoza|пельмен\S*|дамплинг\S*|гёдза)(?![\p{L}])/giu, '饺子'],
  [/(?<![\p{L}])(?:noodles?|лапш\S*)(?![\p{L}])/giu, '面'],
  [/(?<![\p{L}])(?:fried chicken|жарен\S* кур\S*)(?![\p{L}])/giu, '炸鸡'],
  [/(?<![\p{L}])(?:crayfish|crawfish|раки|раков\S*)(?![\p{L}])/giu, '小龙虾'],
  [/(?<![\p{L}])(?:dim sum|yum cha|дим[ -]?сам\S*)(?![\p{L}])/giu, '点心'],
  [/(?<![\p{L}])(?:buffet|шведск\S* стол|буфет\S*)(?![\p{L}])/giu, '自助'],
  [/(?<![\p{L}])(?:skewers?|шампур\S*)(?![\p{L}])/giu, '串'],
  [/(?<![\p{L}])(?:malatang|ma la tang)(?![\p{L}])/giu, '麻辣烫'],
  [/(?<![\p{L}])(?:congee|porridge|рисов\S* каш\S*)(?![\p{L}])/giu, '粥'],
  [/(?<![\p{L}])(?:wontons?|вонтон\S*)(?![\p{L}])/giu, '馄饨'],
  [/(?<![\p{L}])(?:baozi|steamed buns?|бао)(?![\p{L}])/giu, '包子'],
  [/(?<![\p{L}])(?:street food|snacks?|уличн\S* еда|закуск\S*)(?![\p{L}])/giu, '小吃'],
  [/(?<![\p{L}])(?:brunch|бранч\S*)(?![\p{L}])/giu, '早午餐'],
  [/(?<![\p{L}])(?:salads?|салат\S*)(?![\p{L}])/giu, '沙拉'],
  [/(?<![\p{L}])(?:sandwich(?:es)?|сэндвич\S*|сендвич\S*)(?![\p{L}])/giu, '三明治'],
  [/(?<![\p{L}])(?:kebabs?|shawarma|шаурм\S*|шаверм\S*|кебаб\S*)(?![\p{L}])/giu, '烤肉'],
  [/(?<![\p{L}])(?:hot ?dogs?|хот-?дог\S*)(?![\p{L}])/giu, '热狗'],
  [/(?<![\p{L}])(?:beef noodles?|говяж\S* лапш\S*)(?![\p{L}])/giu, '牛肉面'],
  [/(?<![\p{L}])(?:soup|суп\S*)(?![\p{L}])/giu, '汤'],
  [/(?<![\p{L}])(?:rice noodles|рисов\S* лапш\S*)(?![\p{L}])/giu, '米线'],
  [/(?<![\p{L}])(?:ice ?cream|морожен\S*)(?![\p{L}])/giu, '冰淇淋'],
  [/(?<![\p{L}])(?:donuts?|doughnuts?|пончик\S*)(?![\p{L}])/giu, '甜甜圈'],
  [/(?<![\p{L}])(?:waffles?|вафл\S*)(?![\p{L}])/giu, '华夫'],
];
function positiveText(value: string) {
  return translateFood(positiveClauses(value));
}
function translateFood(value: string) {
  return FOOD_WORDS.reduce((text, [pattern, zh]) => text.replace(pattern, ` ${zh} `), value).replace(/\s+/g, ' ').trim();
}
export function positiveClauses(value: string) {
  // Preserve clauses that express a positive request. Never match an explicitly negated food.
  return value.split(/[，,;；。]/u).filter(clause => !/^\s*(?:我\s*)?(不要|不想吃|不想喝|不吃|不喝|别|no\b|not\b|i don't want\b|без\b|не\b)/iu.test(clause)).join(' ').trim();
}
function foodDish(value: string) {
  return DISHES.find(dish => dish.pattern.test(positiveText(value)));
}
function cuisineMatch(value: string) {
  const positive = positiveText(value);
  const sweet = MATCHERS.find(m => m.codes.some(code => ['050800', '050900', '050700', '050600'].includes(code)) && m.regex.test(positive));
  return sweet ?? MATCHERS.find(m => m.regex.test(positive));
}
export function cuisineDetail(cuisine: string): string {
  if (foodDish(cuisine)) return '';
  const c = positiveText(cuisine);
  const m = cuisineMatch(c);
  if (!m) return '';
  const rest = c.replace(new RegExp(m.regex.source, 'giu'), ' ').replace(/^(想吃|想喝|我要|我想吃|我想喝)/u, '').replace(GENERIC, ' ').replace(/\s+/g, ' ').trim();
  // "Korean bbq" is translated to 烧烤, but Korean places call it 烤肉.
  const named = rest === '烧烤' && m.codes.some(code => ['050202', '050203', '050215'].includes(code)) ? '烤肉' : rest;
  return /[\u4e00-\u9fff]{2,}|[A-Za-zА-Яа-яЁё]{3,}/u.test(named) ? named : '';
}
export function cuisineCodes(cuisine: string): string[] | null {
  return foodDish(cuisine)?.codes ?? cuisineMatch(cuisine)?.codes ?? null;
}
export function foodQuery(label: string, widen = false) {
  const word = activityWord(label);
  const cuisine = cuisineMatch(label);
  const domain = word || (!foodDish(label) && cuisine?.activity) ? 'activity' as const : 'food' as const;
  if (word && !cuisine?.activity) {
    // e.g. 桌游, 密室逃脱: no Gaode category, so search leisure categories by name and verify the name.
    return { kind: 'keyword' as const, domain, label, exact: !widen, codes: null, types: widen ? '080000' : word.types, keyword: widen ? '' : word.keyword };
  }
  const dish = foodDish(label);
  const codes = cuisineCodes(label);
  const detail = cuisineDetail(label);
  const keyword = dish
    ? positiveText(label).replace(dish.pattern, dish.keyword)
      .replace(/^(?:我想吃|我想喝|想吃|想喝|我要|хочу|i want(?: to eat)?|i would like)\s*/iu, '')
      .replace(/\b(?:shops?|please)\b/giu, '').trim()
    : detail;
  return {
    kind: dish || detail ? 'dish' as const : codes || !label ? 'category' as const : 'keyword' as const,
    domain, label, exact: !widen,
    codes, types: null as string | null,
    keyword: widen ? '' : keyword || (codes ? '' : positiveText(label) || label.trim()),
  };
}
// Keep an unambiguous short food request if the model widens or mistranslates it.
export function explicitFoodRequest(request: string): string | null {
  const value = request.trim().replace(/[。.!！?？]+$/u, '').replace(/^(?:我想吃|我想喝|想吃|想喝|我要|хочу|i want(?: to eat)?|i would like)\s*/iu, '');
  const dish = DISHES.find(d => {
    const match = value.match(d.pattern);
    return match?.[0] === value;
  });
  return dish?.keyword ?? null;
}
// Free-text searches: Chinese words search every food category (05), and results must actually mention
// the words (below). Latin/Cyrillic words rarely appear in Chinese place names, so they stay restaurants-only
// (Chinese, foreign, fast food, casual dining) and trust Gaode's keyword search.
export const KEYWORD_TYPES = '050100|050200|050300|050400';
export const ALL_FOOD_TYPES = '050000';
export const hanWords = (text: string) => (text.match(/[\u4e00-\u9fff]+/gu) ?? []).join('');
export function keywordTypes(cuisine: string) { return activityWord(cuisine)?.types ?? (hanWords(translateFood(cuisine)).length >= 2 ? ALL_FOOD_TYPES : KEYWORD_TYPES); }
// Gaode's keyword search is loose: with no real match it still returns nearby places (a Spanish restaurant for
// "蛋糕"). For Chinese words: does the name or category contain a two-character piece of them?
export function mentionsWords(venue: Venue, keyword: string) {
  if (!keyword.trim()) return true;
  const label = (venue.name + ' ' + venue.type + ' ' + (venue.tags ?? '')).toLocaleLowerCase();
  const terms = keyword.toLocaleLowerCase().replace(/(?:餐厅|店)$/u, '').split(/\s+/u).filter(Boolean);
  return terms.length > 0 && terms.every(term => label.includes(term));
}
/** A place you would go to for a meal: Gaode 0501-0504 (Chinese, foreign, fast food, casual dining). Coffee, tea, cold drinks, bakeries and desserts (0505-0509) are not. */
export function isMealPlace(venue: Venue) {
  return (venue.typecode ?? '').split('|').some(t => /^050[1-4]/.test(t));
}
export function isHotpot(cuisine: string) { return cuisineCodes(cuisine)?.includes('050117') === true; }
const codeMatches = (code: string, typecode: string | null | undefined) =>
  (typecode ?? '').split('|').some(t => code.endsWith('0000') ? t.startsWith(code.slice(0, 2)) : code.endsWith('00') ? t.startsWith(code.slice(0, 4)) : t === code);

// Gaode sometimes files a place under the wrong foreign cuisine (a "泰式打抛饭" listed as Korean).
// If the name clearly names a different foreign cuisine, it does not count as a match.
const NAME_MARKERS: Record<string, RegExp> = {
  '050202': /日式|日本|寿司|居酒屋|拉面|烧鸟|和牛/u, '050203': /韩式|韩国|韩餐|济州|首尔|部队锅|石锅拌饭/u,
  '050204': /法式|法国/u, '050205': /意式|意大利|披萨|比萨/u, '050206': /泰式|泰国|泰料理|泰餐|越泰|越南|越式|东南亚/u,
  '050209': /印度/u, '050208': /美式|汉堡/u,
};
export function nameSaysOtherCuisine(name: string, wanted: string[]) {
  if (wanted.some(code => NAME_MARKERS[code]?.test(name))) return false;
  return Object.entries(NAME_MARKERS).some(([code, marker]) => !wanted.includes(code) && marker.test(name));
}
export function matchesCuisine(venue: Venue, cuisine: string) {
  if (!cuisine) return true;
  const codes = cuisineCodes(cuisine);
  if (codes) {
    const categoryMatches = codes.some(code => codeMatches(code, venue.typecode));
    const restaurantCuisine = codes.some(code => code.startsWith('0501') || code.startsWith('0502'));
    return categoryMatches && (!restaurantCuisine || !nameSaysOtherCuisine(venue.name, codes));
  }
  // Unknown wording: live results come from Gaode's keyword search (narrowed per search in the planner).
  if (venue.source === 'amap') return true;
  const label = (venue.name + ' ' + venue.type).toLowerCase();
  return label.includes(cuisine.toLowerCase());
}

export function shortlist(pages: Venue[][], people: Participant[], limit: number, objective: 'fair' | 'total' = 'fair') {
  const longest = (venue: Venue) => candidateCost(venue.point, people, objective);
  const queues = pages.map(page => [...page].sort((a,b) => longest(a)-longest(b) || a.id.localeCompare(b.id)));
  const result: Venue[] = [];
  // Give each area a turn. Prefer separated venues, then fill remaining slots.
  for (const spacing of [250, 0]) {
    let added = true;
    while (added && result.length < limit) {
      added = false;
      for (const queue of queues) {
        const next = queue.find(v => result.every(r => r.id !== v.id && metres(r.point,v.point) >= spacing));
        if (!next) continue;
        result.push(next);
        added = true;
        if (result.length === limit) break;
      }
    }
  }
  return result;
}
