import { MeetingMap, colors, escapeHtml as esc } from './map.js';
import { t, bindPageLanguage, venueName } from './i18n.js';
import { icon, venueKind } from './pins.js';
import { EN_LABELS, MORE_PICKS } from './i18n.js';
import { EVENTS, EVENT_CATS, eventsFor, eventVisit, onDay, shanghaiDay } from './events.js';
import { requiredChanges, compareVenues, compromiseOptions } from './limits.js';
import { avatarSvg, AVATAR_IDS, FACE, faceId, facePick } from './avatars.js';
import { buildTrip, traveller, takeFix, look, hint, far, lineSign, marks, piece, placeAt, steps as tripSteps, metres as tripMetres } from './trip.js';

const $ = id => document.getElementById(id);
const setLanguage = bindPageLanguage();
let preferredLanguage = 'en';
try { preferredLanguage = localStorage.getItem('meetpoint.language') || 'en'; } catch {}
const urlLanguage = new URLSearchParams(location.search).get('lang');
if (urlLanguage === 'zh' || urlLanguage === 'zh-CN') preferredLanguage = 'zh-CN'; else if (urlLanguage === 'en') preferredLanguage = 'en';
setLanguage(preferredLanguage);
// Line icons (no emoji anywhere in the interface).
const svg = d => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  pin: svg('<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  crosshair: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.5"/>'),
  map: svg('<path d="m9 4-6 2v14l6-2 6 2 6-2V4l-6 2-6-2Z"/><path d="M9 4v14M15 6v14"/>'),
  walk: svg('<circle cx="13" cy="4.5" r="1.8"/><path d="m9 21 2-6 2.5 2V21M11 15l1-5.500M8 11l3-2 3 1 2 3"/>'),
  train: svg('<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l2-4M15 21l-2-4"/><circle cx="9" cy="14" r=".6"/><circle cx="15" cy="14" r=".6"/>'),
  bus: svg('<rect x="4" y="4" width="16" height="13" rx="2.5"/><path d="M4 11h16M7 20v-3M17 20v-3"/><circle cx="8" cy="14" r=".6"/><circle cx="16" cy="14" r=".6"/>'),
  bike: svg('<circle cx="6" cy="16.500" r="3.500"/><circle cx="18" cy="16.500" r="3.500"/><path d="M6 16.500 9.500 9H15l3 7.500M9.500 9l4 7.500M14 6.500h2.500"/>'),
  moped: svg('<circle cx="6" cy="17" r="2.800"/><circle cx="18.500" cy="17" r="2.800"/><path d="M8.800 17h5.700l2.200-7.500L15.500 6H13M4 13.500c0-2 1.500-3 3.500-3h5l1.500 3"/>'),
  car: svg('<path d="M4 16v-4l2-5.500h12L20 12v4zM4 12h16M6.500 16v2M17.500 16v2"/>'),
  flag: svg('<path d="M6 21V4M6 5h11l-2 3.500 2 3.500H6"/>'),
};
const state = { reach: null, config: null, people: [], provider: 'demo', objective: 'fair', selected: null, activePerson: null, result: null, dirty: false, busy: false, aiDraft: null, booking: null, abort: null, showChanges: false };
const modeLabels = () => [['transit',t('Transit','公共交通')],['walking',t('Walk','步行')],['bicycling',t('Bike','骑行')],['moped',t('Moped','电动车')],['driving',t('Drive','驾车')]];
const star = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m8 1.5 1.8 3.8 4.2.6-3 3 .7 4.1L8 11l-3.7 2 .7-4.2-3-2.9 4.2-.6L8 1.5Z" fill="currentColor"/></svg>';
const STEPS = ['who', 'what', 'where'];
const steps = { at: 0, view: 'steps', editing: false };
function toast(message) { $('toast').textContent=message; $('toast').hidden=false; clearTimeout(toast.timer); toast.timer=setTimeout(()=>$('toast').hidden=true,4500); }
function banner(message='',type='') { $('state-banner').textContent=message; $('state-banner').className=`state-banner ${type}`; $('state-banner').hidden=!message; }
async function api(path, body, signal) {
  const response=await fetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal});
  let data; try{data=await response.json();}catch{throw new Error(t("Invalid server response.", "服务器响应格式有误。"));}
  if(!response.ok) throw new Error(errorMessage(data, response.status)); return data;
}
function errorMessage(data, status) {
  if (data.code === 'CALL_LIMIT') {
    const [needed, left] = (data.error.match(/\d+/g) || []).map(Number);
    if (Number.isFinite(left)) return t(`This search needs up to ${needed} calls. ${left} remain. Compare fewer places.`, `本次搜索最多需要 ${needed} 次调用，剩余 ${left} 次。请减少比较地点数。`);
    return t('Daily limit reached. Try again after midnight in Beijing.', '已达到每日限额，请在北京时间午夜后重试。');
  }
  if (data.code?.startsWith('AI_') || data.code === 'INVALID_MODEL_OUTPUT') return t('AI preferences unavailable. You can still use the manual form.', 'AI 暂时无法解析，请手动填写。');
  if (data.code === 'AMAP_REJECTED') {
    const code = data.error?.match(/\d{5}/)?.[0] || '—';
    return t(`Gaode rejected the request (${code}). Check service access and quota.`, `高德拒绝请求（${code}）。请检查服务权限和配额。`);
  }
  if (data.code === 'AMAP_UNREACHABLE') return t('Gaode is responding slowly right now. Please try again in a moment.', '高德服务响应较慢，请稍后再试。');
  if (data.code === 'AMAP_QUOTA') return t('Gaode\'s search quota for this app is used up for now. It resets by itself; please try later.', '本应用的高德搜索配额暂时用完，会自动恢复，请稍后再试。');
  if (data.code === 'START_MISSING') return t('Someone has not chosen a starting point yet.', '还有人没有设置出发点。');
  if (data.code === 'EVENT_GONE') return t('This event is over.', '该活动已结束。');
  if (data.code === 'NOT_CONFIGURED') return t('Live Gaode data is not set up on this server. Use the demo for now.', '此服务器尚未配置高德实时数据，请先使用演示数据。');
  if (data.code === 'IP_CALL_LIMIT') return t('This device has used today\'s search allowance. Try again after midnight in Beijing, or use the demo.', '本设备今日的搜索额度已用完，请在北京时间午夜后再试，或先使用演示数据。');
  if (data.code === 'RATE_LIMIT') return t('Too many requests at once. Wait a few seconds and try again.', '请求太频繁，请稍等几秒再试。');
  if (status === 429) return t('Too many requests. Try again in a minute.', '请求过多，请稍后再试。');
  if (status === 400) return t('Check the input values, Shanghai coordinates and departure date and time.', '请检查输入条件、上海坐标及出发日期和时间。');
  return t('Service unavailable. Check your connection or service settings.', '服务暂不可用，请检查网络或服务设置。');
}
const map = new MeetingMap($('map'),{
  live: id => { if (id.startsWith('friend:')) showFriendCard(id.slice(7)); },
  pick(point){if(where.pinning){where.pinning=false;setWhere(null);where.find=false;state.fixed={id:`pin-${String(point[0]).replace('.','_')}-${String(point[1]).replace('.','_')}`,name:t('The point on the map','地图上的位置'),point};renderWhere();markDirty();if(phone.matches)setSheet('half');fitStep();return;}if(state.busy){toast(t("Wait for the current search to finish.", "请等待本次计算完成。"));return;}if(!state.activePerson){toast(t("Select a friend first.", "请先选择一位朋友。"));return;}if (!canEditPerson(state.activePerson)) {toast(t('Choose your own starting point.','请选择自己的出发点。'));return;}
    const person=state.people.find(p=>p.id===state.activePerson);if(!person||(!state.picking&&!isUnset(person)))return; /* a stray tap never moves a start that is already set */ state.picking=false;person.point=point;roomPush();renderPeople();markDirty();updateMap();toast(t(`Starting point updated for ${person.name}.`, `已更新 ${person.name} 的出发点。`));},
  person(id){state.activePerson=id;renderPeople();updateMap();$('map-tip').textContent=t('Tap the map to set the starting point.', '点击地图设置出发点。');},
  venue(id){if(state.dirty)return;if(id===state.selected&&phone.matches){document.querySelector('.ps-card.on [data-ps-more]')?.click();return;}selectVenue(id);},
  place(){showPlace(trip.venue);},
  events(key){openEventCard(key);},
  moved(on){document.body.classList.toggle('map-moved',on);},
  mapStatus(real){$('map-status').textContent=real?'Gaode':t("Schematic map", "示意图");},
  mapError(message){$('map-message').textContent=message;$('map-message').hidden=false;$('map-status').textContent=t("Schematic · map unavailable", "示意图 · 地图不可用");},
});
function canEditPerson(id) {
  const room = state.room;
  return !room || Boolean(room.token && (room.owner || room.me === id));
}
function renderPeople(){
  if(!state.people.some(p=>p.id===state.activePerson))state.activePerson=(state.people.find(isUnset)||state.people[0])?.id;
  $('people-count').textContent=state.people.length;$('add-person').disabled=state.people.length>=5||state.busy||Boolean(state.room && !state.room.owner);
  $('people-list').innerHTML=state.people.map((p,i)=>{
    const mine=(!state.room || p.id === state.room.me);
    const search=state.config?.liveReady?`<div class="place-search-wrap"><input type="search" class="place-search" data-search-person="${esc(p.id)}" placeholder="${t('Search address or metro station','搜索地址或地铁站')}" autocomplete="off" enterkeyhint="search" ${state.busy?'disabled':''}><div class="suggest-list" data-suggest-for="${esc(p.id)}" hidden></div></div>`:'';
    const unset=isUnset(p);
    return `<div class="person-row ${state.activePerson===p.id?'selected':''} ${unset?'needs':''}" style="--person-color:${colors[i]}">
    <div class="pr-top"><button class="person-avatar" data-select-person="${esc(p.id)}" aria-label="${t('Select','选择')} ${esc(p.name)}">${p.avatar?avatarSvg(p.avatar):esc([...p.name][0]?.toUpperCase()||'?')}</button><button class="person-name" data-edit-person="${esc(p.id)}">${esc(p.name)}</button>
    <select class="person-mode" aria-label="${t('Travel mode','出行方式')} · ${esc(p.name)}" data-mode-person="${esc(p.id)}" ${state.busy?'disabled':''}>${modeLabels().map(([value,label])=>`<option value="${value}" ${p.mode===value?'selected':''}>${label}</option>`).join('')}</select>${i>0||state.people.length>2?`<button class="remove-person" data-remove-person="${esc(p.id)}" aria-label="${t('Remove','移除')} ${esc(p.name)}" ${state.busy?'disabled':''}>×</button>`:''}</div>
    ${mine&&i===0&&unset&&state.config?.liveReady?`<button class="use-here" data-use-location="${esc(p.id)}">${ICON.crosshair}<span>${t('Use my location','使用我的位置')}</span></button>`:''}
    <div class="pr-where">${search}${mine?`<button class="loc-button" data-use-location="${esc(p.id)}" aria-label="${t('Use my current location', '用我当前的位置')}" title="${t('Use my current location', '用我当前的位置')}">${ICON.crosshair}</button>`:''}<button class="loc-button" data-select-person="${esc(p.id)}" data-goto-map="1" aria-label="${t('Pick the start on the map','在地图上选择出发点')}" title="${t('Pick the start on the map','在地图上选择出发点')}">${ICON.map}</button></div>
    <button class="point-button" data-select-person="${esc(p.id)}">${t('Starting from','出发点')}: ${placeLabel(p)}</button>
    <details class="pr-more"><summary>${t('More for this person','此人更多设置')}</summary><label class="personal-limit">${t('Personal limit (min)', '个人上限（分钟）')}<input type="number" min="1" max="240" step="1" inputmode="numeric"
      data-limit-person="${esc(p.id)}" aria-label="${esc(p.name)} · ${t('Personal limit in minutes','个人上限（分钟）')}" placeholder="${$('max-minutes').value || t('Default','默认')}" value="${p.maxMinutes??''}" ${state.busy?'disabled':''}></label></details></div>`;}).join('');
  for (const row of $('people-list').children) {
    const id = row.querySelector('[data-select-person]').dataset.selectPerson;
    for (const control of row.querySelectorAll('input,select,[data-edit-person]')) control.disabled = state.busy || !canEditPerson(id);
    const remove = row.querySelector('[data-remove-person]');
    if (remove) remove.disabled = state.busy || Boolean(state.room && !state.room.owner);
  }
  $('map-legend').innerHTML=state.people.map((p,i)=>`<span class="legend-item" style="--person-color:${colors[i]}"><i class="legend-dot"></i>${esc(p.name)}</span>`).join('');
  $('call-estimate').textContent=state.provider==='demo' ? t('Demo · no external calls','演示 · 无外部调用') : '';

}
function mapCenter(){
  if ($('area-mode').value === 'manual' || !state.people.length) return [Number($('center-lng').value),Number($('center-lat').value)];
  return [0,1].map(axis => state.people.reduce((sum,p) => sum+p.point[axis],0)/state.people.length);
}
function filters(){return {cuisine:$('cuisine').value.trim().slice(0,80),budget:$('budget').value?Number($('budget').value):null,maxMinutes:$('max-minutes').value?Number($('max-minutes').value):null,date:$('date').value,time:$('time').value};}
function updateMap(fit=false){const from=state.dirty?[]:state.result?.people||[];map.update({people:state.people.map(p=>({...p,point:from.find(x=>x.id===p.id)?.point||p.point})).map(p=>state.provider==='live'&&typeof starterPoints==='object'&&isUnset(p)?{...p,unset:true}:p),ranked:state.dirty?[]:(state.result?.ranked||[]),selected:state.selected,activePerson:state.activePerson,provider:state.provider,center:mapCenter()},fit);}
function markDirty(){state.dirty=true;setHasResult(false);clearReach();state.showChanges=false;renderChanges();$('results').classList.add('is-dirty');$('results').querySelectorAll('button').forEach(b=>b.disabled=true);if(state.result)banner(t("Settings changed. Find a meeting place again to update the results.", "条件已更改，请重新搜索见面地点。"));updateMap();}
const unit = () => t('min', '分钟');
/** "28–31": how long the trips to one place take, shortest to longest. A small gap IS the fairness we promise. */
function tripRange(r) { const m = r.routes.filter(x => x.durationSeconds != null && state.people.some(p => p.id === x.participantId)).map(x => Math.ceil(x.durationSeconds / 60)); if (r.maxSeconds === null || !m.length) return '–'; const a = Math.min(...m), b = Math.max(...m); return a === b ? `${b}` : `${a}–${b}`; }
function venueType(venue) {
  if (venue.event) return `${t(...EVENT_CATS[venue.event.cat])} · ${t(venue.event.place.en, venue.event.place.zh)}`;
  if (venue.source === 'synthetic') return ({
    'demo-a': t('Chinese cuisine','中餐'), 'demo-b': t('Hotpot','火锅'), 'demo-c': t('Shanghai cuisine','本帮菜')
  })[venue.id];
  if (venue.type === 'Ресторан') return t('Restaurant','餐厅');
  // Gaode returns "餐饮服务;中餐厅;火锅店" (several categories joined with |). Show only the most specific name.
  // A place can have several (a restaurant inside a housing block): the food or leisure one is what matters here.
  const all = String(venue.type || '').split('|'), pick = all.find(x => x.startsWith('餐饮')) || all.find(x => /^(体育休闲|风景名胜|科教文化)/.test(x)) || all[0];
  const last = pick.split(';').filter(Boolean).pop() || '';
  if (/^(餐饮服务|餐饮相关场所|餐饮相关|中餐厅|外国餐厅|快餐厅|休闲餐饮场所|综合酒楼)$/.test(last)) { const kind = KINDS.find(([p]) => p.test(venue.name)); if (kind) return t(kind[2], kind[1]); if (/^餐饮/.test(last)) return t('Restaurant', '餐厅'); }
  return document.documentElement.lang === 'zh-CN' ? last : TYPE_EN[last] || last;
}
// Gaode files some places only as "餐饮服务" (food service): their own name says more.
const KINDS = [[/烤肉|烧肉/, '烤肉', 'Grilled meat'], [/火锅|涮|串串/, '火锅', 'Hotpot'], [/韩|朝鲜|冷面|部队锅/, '韩国料理', 'Korean'], [/寿司|日料|日式|居酒屋|拉面|日本|鳗鱼/, '日本料理', 'Japanese'], [/泰国|泰式|泰餐|泰料理/, '泰国菜', 'Thai'], [/印度/, '印度菜', 'Indian'], [/越南|越式/, '越南菜', 'Vietnamese'], [/新疆|清真|兰州/, '新疆清真', 'Xinjiang & halal'], [/川菜|四川|重庆|麻辣|酸菜鱼/, '川菜', 'Sichuan'], [/湘|湖南/, '湘菜', 'Hunan'], [/粤|潮汕|广东|茶餐厅|港式|点心/, '粤菜', 'Cantonese'], [/本帮|上海菜|小笼|生煎/, '本帮菜', 'Shanghai cuisine'], [/云南/, '云南菜', 'Yunnan'], [/烤鱼/, '烤鱼', 'Grilled fish'], [/烧烤|烤串/, '烧烤', 'BBQ'], [/海鲜|小龙虾/, '海鲜', 'Seafood'], [/牛排|西餐|bistro|意大利|意式|披萨|pizza/i, '西餐', 'Western'], [/汉堡|burger/i, '汉堡', 'Burgers'], [/咖啡|coffee|cafe/i, '咖啡', 'Coffee'], [/奶茶|茶饮|茶百道|喜茶/, '奶茶', 'Bubble tea'], [/蛋糕|甜品|烘焙|面包/, '甜品', 'Dessert'], [/面馆|米线|面$|饺/, '面馆', 'Noodles'], [/酒吧|bar\b/i, '酒吧', 'Bar']];
const TYPE_EN = {'火锅店':'Hotpot','日本料理':'Japanese','韩国料理':'Korean','意式菜品餐厅':'Italian','四川菜(川菜)':'Sichuan','广东菜(粤菜)':'Cantonese','上海菜':'Shanghai cuisine','湖南菜(湘菜)':'Hunan','东北菜':'Northeastern','西北菜':'Northwestern','云贵菜':'Yunnan & Guizhou','北京菜':'Beijing cuisine','江苏菜':'Jiangsu','浙江菜':'Zhejiang','福建菜':'Fujian','台湾菜':'Taiwanese','海鲜酒楼':'Seafood','中式素菜馆':'Vegetarian','清真菜馆':'Halal','中餐厅':'Chinese','综合酒楼':'Chinese','特色/地方风味餐厅':'Local specialties','外国餐厅':'International','西餐厅(综合风味)':'Western','法式菜品餐厅':'French','泰国/越南菜品餐厅':'Thai & Vietnamese','印度风味':'Indian','牛扒店(扒房)':'Steakhouse','美式风味':'American','墨西哥菜品':'Mexican','地中海风格菜品':'Mediterranean','快餐厅':'Fast food','茶餐厅':'Hong Kong café','茶艺馆':'Tea house','咖啡厅':'Café','糕饼店':'Bakery','甜品店':'Desserts','冷饮店':'Tea & cold drinks','休闲餐饮场所':'Casual dining','餐饮相关场所':'Food & drink','KTV':'Karaoke','酒吧':'Bar','电影院':'Cinema','保龄球馆':'Bowling','台球厅':'Billiards','公园':'Park','博物馆':'Museum','洗浴推拿场所':'Spa & massage','游戏厅':'Arcade','购物中心':'Mall'};
function changeText(change) {
  const name = state.people.find(p => p.id === change.participantId)?.name ?? change.participantId;
  return t(`${name}: +${change.extraMinutes} min (limit ${change.limit}, trip ${change.tripMinutes} min)`,
           `${name}：需多接受 ${change.extraMinutes} 分钟（上限 ${change.limit} 分钟，路程 ${change.tripMinutes} 分钟）`);
}
function renderChanges() {
  const button = $('changes-button'), panel = $('changes-panel');
  button.disabled = !state.result || state.dirty || state.busy || Boolean($('people-list').querySelector('[aria-invalid="true"]'));
  button.setAttribute('aria-expanded', String(state.showChanges && !button.disabled));
  panel.hidden = !state.showChanges || button.disabled;
  panel.replaceChildren();
  if (panel.hidden) return;
  const options = compromiseOptions(state.result.ranked);
  if (!options.length) {
    panel.textContent = t('No comparison is possible. Try other venues or a route for every friend.',
                          '暂无可比较方案。请调整地点范围，确保每个人都有可用路线。');
    return;
  }
  const intro = document.createElement('p');
  intro.textContent = t('Compared using existing routes, ordered by total extra minutes. Your limits stay as entered.',
                        '基于已有路线，按大家合计需放宽的分钟数排序。这里仅供比较，不会修改上限。');
  panel.append(intro);
  for (const {result, extra} of options) {
    const row = document.createElement('div');
    const venue = document.createElement('button');
    venue.className = 'venue-select'; venue.textContent = venueName(result.venue);
    venue.onclick = () => {
      selectVenue(result.venue.id);
      const card = $('results').querySelector('.venue-card.selected');
      card?.querySelector('.venue-select')?.focus({preventScroll:true});
      card?.scrollIntoView({block:'nearest'});
    };
    const total = document.createElement('span');
    total.className = 'change-total';
    total.textContent = extra ? t(`+${extra} min total`, `共需放宽 ${extra} 分钟`) : t('Fits everyone', '全员符合');
    row.append(venue, total);
    const lines = result.changes.length ? result.changes.map(changeText) : [t('Everyone is within their limit.', '所有人的路程都在上限内。')];
    for (const line of lines) { const p = document.createElement('p'); p.textContent = line; row.append(p); }
    panel.append(row);
  }
}
$('changes-button').addEventListener('click', () => { state.showChanges = !state.showChanges; renderChanges(); });

/** Everything else that fits, without routes yet: tapping one asks Gaode for everybody's way there and puts it next to the others. */
function moreHtml(d) {
  if (!d.more?.length || (state.room && !state.room.token)) return '';
  return `<section class="more-places" id="more-places"><h3>${t('More places that fit', '还有这些地方')}</h3><p>${t('Tap one to see how long it takes everyone.', '点一下，看看每个人要多久。')}</p>${d.more.map(m => `<button type="button" data-more="${esc(m.id)}">${m.photo ? `<span class="venue-photo"><img src="${esc(m.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>` : `<span class="venue-photo no-photo">${icon(venueKind(m))}</span>`}<b>${esc(m.name)}</b><small>${[m.rating ? `★ ${m.rating.toFixed(1)}` : '', m.cost ? `¥${m.cost}` : '', esc(m.address && m.address !== 'Address unavailable' ? m.address : '')].filter(Boolean).join(' · ')}</small></button>`).join('')}</section>`;
}
async function comparePlace(id) {
  const d = state.result, m = d?.more?.find(x => x.id === id); if (!m || state.busy) return;
  const body = { provider: state.provider, objective: state.objective, widen: false, smart: true, radius: 1500, areaMode: 'group', candidateLimit: 6, center: m.point, participants: d.people || state.people, constraints: { cuisine: '', budget: null, maxMinutes: d.constraints.maxMinutes ?? null, date: d.constraints.date || '', time: d.constraints.time || '' }, place: { id: m.id, name: m.name, point: m.point }, add: true };
  state.busy = true; const row = document.querySelector(`[data-more="${CSS.escape(id)}"]`); row?.classList.add('busy');
  try {
    if (state.room) { const view = await roomCall('POST', `/api/rooms/${state.room.id}/plan`, body, new AbortController().signal); state.busy = false; await applyRoom(view); }
    else { const { add, ...one } = body, out = await api('/api/plan', one); if (state.result !== d) return; d.ranked.push(out.ranked[0]); d.more = d.more.filter(x => x.id !== id); d.generatedAt = out.generatedAt; state.busy = false; reRank(); }
    selectVenue(id); if (phone.matches) setSheet('peek');
  } catch (error) { toast(error.message); } finally { state.busy = false; row?.classList.remove('busy'); }
}
document.addEventListener('click', event => { if (!event.target.closest('[data-more-open]')) return; if (phone.matches) setSheet('full'); setTimeout(() => $('more-places')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350); });
$('results').addEventListener('click', event => { const b = event.target.closest('[data-more]'); if (b) comparePlace(b.dataset.more); });
function renderResults() {
  const d = state.result;
  if (!d || state.dirty) return;
  const best = d.ranked.find(r => r.eligible);
  $('results').classList.remove('is-dirty');
  if (d.eventId) $('results-summary').textContent = t(`Trips for ${state.people.length} people`, `${state.people.length} 人的路程`);
  else $('results-summary').textContent = d.provider === 'demo'
    ? t('Sample venues and journey times.', '地点与路程用时均为演示数据。')
    : d.smart ? d.evaluated ? t(`${d.evaluated} best of ${Math.max(d.evaluated, d.smart.matched)} matching places`, `从 ${Math.max(d.evaluated, d.smart.matched)} 个匹配地点中选出 ${d.evaluated} 个`) : t('Live Gaode data · Shanghai', '高德实时数据 · 上海')
    : t(`${d.areas.length} areas · ${d.found} places found · ${d.evaluated} compared`, `${d.areas.length} 个区域 · 找到 ${d.found} 处 · 比较 ${d.evaluated} 处`);
  const longest = Math.max(1, ...d.ranked.flatMap(r => r.routes.map(route => route.durationSeconds || 0)));
  const miss = outcomeHtml(d);
  $('results').innerHTML = miss + d.ranked.map((r, index) => {
    const selected = r.venue.id === state.selected;
    const top = best?.venue.id === r.venue.id;
    const cost = r.venue.event ? `${esc(eventWhen(r.venue.event))}${d.constraints?.date ? `<br>${t(`Trip leaves ${monthDay(d.constraints.date)}, ${d.constraints.time}`, `按 ${monthDay(d.constraints.date)} ${d.constraints.time} 出发计算`)}` : ''}` : r.venue.cost === null ? t('Price unknown','人均价格未知') : t(`About ¥${r.venue.cost} per person`,`人均约 ${r.venue.cost} 元`);
    const stars = r.venue.rating ? `<span class="stars">★ ${r.venue.rating.toFixed(1)}</span>` : '';
    const chips = state.people.map((p,i) => {
      const route = r.routes.find(x => x.participantId === p.id);
      const ok = route?.status === 'ok';
      const duration = ok ? Math.ceil(route.durationSeconds / 60) + ' ' + unit() : t('No route','无路线');
      const walkTag = ok && route.autoWalk ? `<span class="walk-tag" title="${t('Close enough to walk','距离很近，步行即可')}">${t('walk','步行')}</span>` : '';
      const extra = r.changes.find(c => c.participantId === p.id);
      if (selected) {
        const width = ok ? Math.round(100 * route.durationSeconds / longest) : 0;
        const limit = p.maxMinutes ?? d.constraints.maxMinutes;
        const limitPercent = limit == null ? null : 100 * limit * 60 / longest;
        const tick = limitPercent !== null && limitPercent <= 100
          ? `<b class="limit-tick" style="left:${limitPercent}%"></b>` : '';
        const caption = limit == null ? '' : `<small>${t(`${limit} min limit`, `上限 ${limit} 分钟`)}</small>`;
        return `<div class="journey-row" style="--person-color:${colors[i]}">
          <span class="journey-name" title="${esc(p.name)}"><i class="j-av">${p.avatar?avatarSvg(p.avatar):esc([...p.name][0]?.toUpperCase()||'?')}</i>${esc(p.name)}${walkTag}${caption}</span>
          <span class="journey-track" aria-hidden="true"><i style="width:${width}%"></i>${tick}</span>
          <span class="journey-time">${duration}</span>${ok ? ridesHtml(route) : ''}${extra?`<span class="over-limit">+${extra.extraMinutes} ${unit()}</span>`:''}</div>${route.detour?`<div class="detour-row"><span class="detour-note" title="${esc(t('Straight line '+fmtDetour(route.detour.straightMetres)+', Gaode route '+fmtDetour(route.detour.routeMetres)+'. Gaode may not know a shortcut here.','直线 '+fmtDetour(route.detour.straightMetres)+'，高德路线 '+fmtDetour(route.detour.routeMetres)+'。此处可能有高德未收录的近路。'))}">${t('long detour','绕路较多')}</span></div>`:''}`;
      }
      return `<span class="route-chip" style="--person-color:${colors[i]}"><i class="legend-dot"></i>${esc(p.name)} · ${walkTag}${duration}</span>`;

    }).join('');
    const label = r.venue.event ? t('Event','活动') : top ? t('Best match','首选方案') : r.eligible ? (r.open?.status==='closing' ? t('Closes soon','即将打烊') : t('Also fits','同样符合')) : t('Outside constraints','未满足条件');
    const issues = r.changes.map(changeText);
    if (r.maxSeconds === null) issues.unshift(t('A route is missing for at least one friend.', '至少一位朋友缺少可用路线。'));
    if (r.overBudget) issues.unshift(t('Above budget.', '超过预算。'));
    const metrics = selected && r.maxSeconds !== null ? `<div class="fair-box"><span>${t('Everyone travels','每个人路上')}</span><strong>${tripRange(r)}<small>${unit()}</small></strong><em>${t(`${Math.ceil(r.totalSeconds/60)} min in total`,`合计 ${Math.ceil(r.totalSeconds/60)} 分钟`)}</em></div>` : '';
    return `<article class="venue-card ${selected?'selected':''} ${r.eligible?'':'ineligible'}"><div class="venue-top"><span class="choice-label ${top?'':'other'}">${top?star:''}${label}</span><span class="test-label">${d.provider==='demo'?t('DEMO','演示'):'GAODE'}</span></div>
      <div class="venue-main">${r.venue.photo ? `<span class="venue-photo"><img src="${esc(r.venue.photo)}" alt="${esc(venueName(r.venue))}" loading="lazy" referrerpolicy="no-referrer"><b>${index+1}</b></span>` : `<span class="venue-illustration place-icon" aria-label="${t('Rank','排名')} ${index+1}">${r.venue.event ? icon(venueKind(r.venue)) : `<b>${index+1}</b>`}</span>`}<div class="venue-info"><button class="venue-select" data-venue="${esc(r.venue.id)}">${esc(venueName(r.venue))}</button><p class="venue-type">${esc(venueType(r.venue))}</p></div></div>
      <div class="venue-meta">${stars}${cost}</div>
      ${selected && r.venue.photos?.length > 1 ? `<div class="photo-row">${r.venue.photos.map(u => `<span class="venue-photo"><img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>`).join('')}</div>` : ''}${metrics}<div class="${selected?'journey-list':'route-chips'}">${chips}</div>${reachBadge(r)}${selected ? extrasHtml(r) : ''}${issues.map(line=>`<p class="violation">${esc(line)}</p>`).join('')}
      ${voteBar(r)}<div class="venue-bottom">${r.venue.event ? `<a class="draft-button" href="${esc(r.venue.event.url)}" target="_blank" rel="noopener noreferrer">${t('Event details','活动详情')}</a><button class="draft-button" data-food-near="${esc(r.venue.event.id)}">${t('Food nearby','附近吃什么')}</button>` : `${openLabel(r)}`}</div></article>`;
  }).join('') + moreHtml(d) || `<div class="empty-state">${t('No matching places. Try another food or activity, budget or search radius.', '没有符合条件的地点。请调整餐饮/活动、预算或搜索半径。')}</div>`;
  if (!best && d.ranked.length && !d.smart) banner(t('No place meets every checked constraint. Explore the possible changes below.', '没有地点满足全部已核实的条件。可查看调整方案。'));
  renderChanges(); renderEvidence();
  $('places-section').classList.toggle('is-empty', !d.ranked.length);
  renderTrustStrip(); renderStrip(); setHasResult(d.ranked.length > 0);
}
// Amap URI API: opens Gaode route planning for each friend (callnative=1 tries the Gaode app on phones).
function gaodeNavUrl(person, venue, route) {
  const dest = venue.entrance ?? venue.point;
  if (route?.autoWalk) person = { ...person, mode: 'walking' };
  const params = new URLSearchParams({
    from: `${person.point[0]},${person.point[1]},${person.name}`,
    to: `${dest[0]},${dest[1]},${venue.name}`,
    mode: person.mode === 'transit' ? 'bus' : person.mode === 'walking' ? 'walk' : person.mode === 'bicycling' || person.mode === 'moped' ? 'ride' : 'car',
    policy: '0',
    src: 'meetpoint', callnative: '1',
  });
  return `https://uri.amap.com/navigation?${params}`;
}
function navLinks(venue) {
  return `<div class="nav-links"><span class="nav-title">${t('Open each route in Gaode','在高德中查看各自路线')}</span>${state.people.map((p,i)=>`<a class="nav-link" style="--person-color:${colors[i]}" href="${esc(gaodeNavUrl(p, venue, state.result?.ranked.find(r=>r.venue.id===venue.id)?.routes.find(x=>x.participantId===p.id)))}" target="_blank" rel="noopener noreferrer">${esc(p.name)} → ${t('Navigate','导航')}</a>`).join('')}</div>`;
}
function renderEvidence() {
  const d = state.result;
  const names = {cost:t('Average spend','人均消费'),hours:t('Opening hours','营业时间'),phone:t('Phone','电话'),entrance:t('Entrance','入口')};
  const rule = state.objective==='fair' ? t('Shortest longest trip first; when the minutes are equal, the better-rated place.', '先比较最长路程；分钟数相同时，评分更高的优先。') + ' ' + t('A place that closes within 90 minutes of arriving counts as 15 minutes farther.', '到店后 90 分钟内打烊的地点，按多 15 分钟路程计算。') : t('Lowest total time first, then shortest longest trip.', '先比较总用时，再比较最长路程。') + ' ' + t('A place that closes within 90 minutes of arriving counts as 15 minutes farther.', '到店后 90 分钟内打烊的地点，按多 15 分钟路程计算。');
  const notes = [rule, t('Times are compared in seconds and rounded up for display.', '按秒比较，用时向上取整为分钟显示。'),
    d.provider==='demo' ? t('Synthetic routes and places. The search radius applies only in Gaode mode.', '演示使用虚构路线和地点，搜索半径仅在高德模式下生效。') :
    d.smart ? t('We look around the fairest middle point, popular places first, skip what is closed or poorly rated, then compare real Gaode trips. Prices, ratings and hours come from Gaode listings.', '以对大家最公平的中间点为中心，优先热门地点，排除已打烊和评分较低的，再比较高德真实路线。价格、评分与营业时间来自高德地点资料。') :
    t('Up to 20 places per area are shortlisted by distance and compared using Gaode routes. Prices and hours come from place listings.', '每个区域最多检索20个地点，按距离初筛，再以高德路线比较。价格与营业时间来自地点资料。'),
    t(`Excluded as not matching: ${d.excludedByCuisine}. Above known budget: ${d.excludedByKnownBudget}.`,`类型不符：${d.excludedByCuisine} 处。已知价格超预算：${d.excludedByKnownBudget} 处。`)];
  if (d.constraints.cuisine) notes.push(t('Common foods and activities (hotpot, Japanese, Sichuan, coffee, KTV, cinema, bowling…) use Gaode categories in Chinese, English or Russian. Other words use Gaode keyword search.', '常见餐饮与活动（火锅、日料、川菜、咖啡、KTV、电影院、保龄球等，支持中英俄文）按高德分类筛选，其他词使用高德关键词搜索。'));
  if (d.provider==='live' && d.constraints.date) notes.push(t('Future transit timing is unverified.', '未来公共交通用时尚待验证。'));
  $('evidence-content').innerHTML = notes.map(n=>`<p>${esc(n)}</p>`).join('') + `<table><thead><tr><th>${t('Field','字段')}</th><th>${t('Available / found','有数据 / 总数')}</th></tr></thead><tbody>${Object.entries(d.coverage.fields).map(([k,n])=>`<tr><td>${names[k]}</td><td>${n} / ${d.coverage.count}</td></tr>`).join('')}</tbody></table>`;
}
/** walk 300 m > 11 > 2 > walk 200 m, with the colours of the metro lines. */
function ridesHtml(route) {
  if (!route.legs?.some(l => l.line)) return '';
  const parts = []; let walk = 0; const flush = () => { if (walk > 30) parts.push(`<span class="ride-walk">${ICON.walk}${Math.round(walk)}${t(' m', '米')}</span>`); walk = 0; };
  for (const l of route.legs) { if (l.type === 'walking') { walk += l.metres || 0; continue; } flush(); if (l.line) { const s = lineSign(l.line); parts.push(`<span class="line-sign ${s.dark ? 'dark' : ''} ${s.metro ? '' : 'bus'}" style="--line:${s.color}">${esc(s.text)}</span>`); } }
  flush(); return `<span class="rides">${parts.join('<u></u>')}</span>`;
}
function selectVenue(id){state.selected=id;renderResults();updateMap();map.reveal(state.result?.ranked.find(r=>r.venue.id===id)?.venue.point);}
async function plan(initial=false, extra={}){
  if(state.busy)return;
  if(state.fixed?.event&&!extra.eventId&&!extra.near)extra={...extra,eventId:state.fixed.event};
  if(!initial&&state.people.length<2){toast(t('Add at least one more person. Each needs a starting point.','请至少再添加一个人，并设置出发点。'));setTimeout(()=>{if($('add-menu').hidden)$('add-person').click();},0);return;}
  if(!initial&&state.provider==='live'&&state.people.some(isUnset)){toast(t('Choose everyone\'s starting point first: search an address, use your location, or pick it on the map.','请先为每个人选好出发点：搜索地址、使用当前位置，或在地图上选择。'));return;}
  for (const input of $('people-list').querySelectorAll('[data-limit-person]')) {
    if (!input.reportValidity()) return;
    readPersonalLimit(input, false);
  }
  for(const id of ['budget','max-minutes','date','time','center-lng','center-lat'])if(!$(id).reportValidity())return;
  const body0=filters();
  const body={provider:state.provider,objective:state.objective,widen:Boolean(state.widen),participants:state.people,constraints:filters(),...(state.where?{near:state.where.name}:{}),areaMode:$('area-mode').value,candidateLimit:Number($('candidate-limit').value),...($('radius').value==='auto'?{smart:true,radius:1500,widen:false}:{radius:Number($('radius').value)}),...(extra.now?{now:true}:{}),center:mapCenter(),...(extra.reachJobId?{reachJobId:extra.reachJobId}:{}),...(state.fixed&&!extra.eventId&&!extra.near?{place:state.fixed,widen:false}:{}),...(extra.eventId?{eventId:extra.eventId,candidateLimit:1,widen:false,constraints:{cuisine:'',budget:null,maxMinutes:body0.maxMinutes,...eventVisit(extra.eventId)}}:{}),...(extra.near?{areaMode:'manual',center:extra.near,radius:1500}:{})};
  clearReach();state.busy=true;state.showChanges=false;renderChanges();state.abort=new AbortController();renderPeople();
  $('plan-button').disabled=true;$('plan-button').innerHTML=`<span class="busy-dot"></span><span>${t('Comparing routes…','正在比较路线…')}</span>`;
  ['language','objective-fair','objective-total','parse-button'].forEach(id=>$(id).disabled=true);
  $('planner-busy')?.remove();
  const editable=[...document.querySelectorAll('.preferences input,.preferences select,.wish-box textarea')];editable.forEach(el=>el.disabled=true);
  if(state.provider==='demo')banner(t("Checking sample routes…", "正在计算示例路线…"), 'loading');else banner();
  const stopProgress = state.provider==='live' ? showProgress(state.people.length, body.candidateLimit) : () => {};
  if(!initial)window.showPlacesTab?.();
  renderTrustStrip();
  try {
    let result=state.room ? await roomPlan(body) : await api('/api/plan',body,state.abort.signal);
    // Nothing fits everyone, or the best place is far from the middle: look at alternatives on our own.
    if(!initial&&!body.eventId&&!body.place&&!extra.near&&state.provider==='live'&&!body.widen&&needsAlternatives(result)){
      banner(t('Nothing fits well, so I am looking at alternatives nearby…','没有特别合适的地点，正在查找附近的替代选择…'),'loading');
      try{
        const wider={...body,widen:true};
        const alt=state.room?await roomPlan(wider):await api('/api/plan',wider,state.abort.signal);
        if(alt.ranked.length&&(alt.ranked.some(r=>r.eligible)||!result.ranked.length||alt.ranked[0].maxSeconds<(result.ranked[0]?.maxSeconds??Infinity))){alt.autoAlt=true;alt.originalLabel=result.query?.label||'';result=alt;state.widen=true;}
      }catch(error){if(error.name==='AbortError')throw error;}
    }
    state.result=result;state.dirty=false;state.selected=result.ranked.find(r=>r.eligible)?.venue.id||result.ranked[0]?.venue.id||null;
    banner();renderResults();updateMap(true);
    if (!initial && phone.matches) { if (state.selected && (result.smart ? result.ranked.some(r=>r.maxSeconds!==null) : result.ranked.some(r=>r.eligible) && !outcomeHtml(result))) setSheet('peek'); }
    else if (!initial && matchMedia('(max-width: 950px)').matches) $('places-section').scrollIntoView({block:'start'});
  } catch(error){if(error.name!=='AbortError')banner(error.message,'error');}
  finally{stopProgress();if($('results').querySelector('.progress-box')){if(state.result&&state.result.provider===state.provider)renderResults();else renderEmptyPlan();}state.busy=false;renderTrustStrip();renderChanges();$('plan-button').disabled=false;$('plan-button').innerHTML='<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.8"/><path d="m13 13 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg><span>'+t('Find a meeting place','寻找见面地点')+'</span>';editable.forEach(el=>el.disabled=false);['language','objective-fair','objective-total','parse-button'].forEach(id=>$(id).disabled=false);renderPeople();}
}
function editPerson(id){if(state.busy || !canEditPerson(id))return;state.activePerson=id;const p=state.people.find(p=>p.id===id);$('person-name').value=p.name;$('person-lng').value=p.point[0];$('person-lat').value=p.point[1];renderPeople();updateMap();$('person-dialog').showModal();}
$('people-list').addEventListener('click',event=>{const edit=event.target.closest('[data-edit-person]'),select=event.target.closest('[data-select-person]'),remove=event.target.closest('[data-remove-person]');if(state.busy)return;if(edit)editPerson(edit.dataset.editPerson);if(select?.dataset.gotoMap){state.picking=true;toast(t('Tap the map where this person starts.','点击地图，设置此人的出发点。'));}if(select){state.activePerson=select.dataset.selectPerson;renderPeople();updateMap();if(select.dataset.gotoMap)setTab('map');toast(t("Tap the map to set this friend's starting point.", "点击地图设置这位朋友的出发点。"));}if(remove && (!state.room || state.room.owner)){state.people=state.people.filter(p=>p.id!==remove.dataset.removePerson);if(state.activePerson===remove.dataset.removePerson)state.activePerson=null;roomPush();renderPeople();markDirty();}});
function readPersonalLimit(input, commit) {
  const person = state.people.find(p => p.id === input.dataset.limitPerson);
  if (!person || !canEditPerson(person.id)) return;
  if (!input.validity.valid) {
    input.setAttribute('aria-invalid', 'true');
    renderChanges();
    if (commit) {
      toast(t('Enter a whole number from 1 to 240, or leave blank.', '请输入 1 到 240 的整数，或留空。'));
    }
    return;
  }
  const wasInvalid = input.hasAttribute('aria-invalid');
  input.removeAttribute('aria-invalid');
  const minutes = input.value === '' ? null : Number(input.value);
  if (minutes === (person.maxMinutes ?? null)) { if (wasInvalid) renderChanges(); return; }
  person.maxMinutes = minutes;
  refreshLimits();
  roomPush();
}
$('people-list').addEventListener('input', event => {
  if (event.target.dataset.limitPerson) readPersonalLimit(event.target, false);
});
$('people-list').addEventListener('change',event=>{const input = event.target;
  if (input.dataset.limitPerson) { readPersonalLimit(input, true); return; }
  const id=event.target.dataset.modePerson;if(id){state.people.find(p=>p.id===id).mode=event.target.value;roomPush();renderPeople();markDirty();}});
$('person-form').addEventListener('submit',event=>{event.preventDefault();const p=state.people.find(p=>p.id===state.activePerson);if(!p)return;const name=$('person-name').value.trim();if(!name){toast(t("Enter a name.", "请输入姓名。"));return;}p.name=name;p.point=[Number($('person-lng').value),Number($('person-lat').value)];$('person-dialog').close();roomPush();renderPeople();markDirty();});
function addBlankPerson(){if(state.people.length>=5||state.busy)return;const p={id:`p${Date.now().toString(36)}`,name:t(`Friend ${state.people.length+1}`,`朋友 ${state.people.length+1}`),point:[121.441+state.people.length*.004,31.23],mode:'transit'};
  if(state.provider==='live'&&typeof starterPoints==='object')starterPoints[p.id]=[...p.point];
  state.people.push(p);state.activePerson=p.id;roomPush();renderPeople();markDirty();updateMap(true);}
$('add-person').addEventListener('click',event=>{
  event.stopPropagation();
  const menu=$('add-menu'),live=(typeof friends==='object'?friends.list:[]).filter(f=>!state.people.some(p=>p.id===friends.planned[f.id]));
  menu.hidden=!menu.hidden;if(menu.hidden)return;
  menu.innerHTML=live.map(f=>`<button data-add-friend="${esc(f.id)}">${friendAvatar(f)}${esc(f.name)}${f.live?` <small>${t('live','实时')}</small>`:''}</button>`).join('')
    +`<button data-add-other>${t('Someone else (type an address)','其他人（输入地址）')}</button><button data-add-open-friends>${t('Friends…','好友…')}</button>`;
});
$('add-menu').addEventListener('click',event=>{
  const b=event.target.closest('button');if(!b)return;$('add-menu').hidden=true;
  if(b.dataset.addFriend)friendMeet(b.dataset.addFriend);else if(b.hasAttribute('data-add-other'))addBlankPerson();else $('friends-button').click();
});
document.addEventListener('click',event=>{if(!event.target.closest('#add-menu'))$('add-menu').hidden=true;});
document.querySelectorAll('[data-close]').forEach(button=>button.addEventListener('click',()=>$(button.dataset.close).close()));
document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}}));
document.querySelectorAll('.preferences input,.preferences select').forEach(input=>input.addEventListener('change',()=>{
  $('manual-center').hidden = $('area-mode').value !== 'manual';
  renderPeople();
  if (input.id === 'max-minutes' && input.validity.valid) refreshLimits(); else markDirty();
}));
$('plan-button').addEventListener('click',()=>smartPlan());
$('zoom-in').addEventListener('click',()=>map.changeZoom(1));$('zoom-out').addEventListener('click',()=>map.changeZoom(-1));$('map-fit').addEventListener('click',()=>map.fit());
$('results').addEventListener('click',event=>{if(state.dirty||state.busy)return;const voteButton=event.target.closest('[data-vote]');if(voteButton){castVote(voteButton.dataset.vote);return;}const go=event.target.closest('[data-go]');if(go){const x=state.result?.ranked.find(z=>z.venue.id===go.dataset.go);if(x)goTo(x);return;}const extra=event.target.closest('[data-extra]');if(extra){runExtra(extra.dataset.extra);return;}const selected=event.target.closest('[data-venue]'),book=event.target.closest('[data-book]');if(selected)selectVenue(selected.dataset.venue);if(book)openBooking(book.dataset.book);});
function reRank(){
  if(!state.result || state.dirty) return;
  const d=state.result;
  d.ranked.sort((a,b) => compareVenues(a,b,state.objective));
  d.objective=state.objective;
  state.selected=d.ranked[0]?.venue.id;
  banner(); renderResults(); updateMap();
}
function refreshLimits(){
  if (!state.result || state.dirty) return;
  const d = state.result;
  d.constraints.maxMinutes = filters().maxMinutes;
  for (const r of d.ranked) {
    r.changes = requiredChanges(state.people, r.routes, d.constraints.maxMinutes);
    r.eligible = r.maxSeconds !== null && !r.overBudget && !r.changes.length && r.open?.status !== 'closed';
  }
  reRank();
}
for(const objective of ['fair','total'])$('objective-'+objective).addEventListener('click',()=>{state.objective=objective;for(const v of ['fair','total']){$('objective-'+v).classList.toggle('active',v===objective);$('objective-'+v).setAttribute('aria-pressed',String(v===objective));}reRank();});
async function setProvider(provider){
  if(provider==='live'&&!state.config.liveReady){$('setup-dialog').showModal();return;}
  if(state.provider===provider)return;state.provider=provider;state.result=null;state.showChanges=false;renderChanges();state.selected=null;state.dirty=true;clearReach();renderTrustStrip();
  $('map-message').hidden=true;$('map-status').textContent=t("Schematic map", "示意图");
  $('map-disclosure').textContent=provider==='demo'?t("◇ Sample venues and times. For demonstration only.", "◇ 地点和时间均为示例，仅供演示。"):t("Gaode routes. Dashed lines show walking segments.", "高德路线，虚线表示步行路段。");
  renderEmptyPlan();banner();renderPeople();updateMap(true);await map.setProvider(provider,state.config);if(provider==='demo' && !state.room)await plan(true);
}
const EMPTY_ART = `<svg class="empty-art" viewBox="0 0 260 130" fill="none" aria-hidden="true"><path d="M38 96C70 96 88 60 130 60" stroke="#7c3aed" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 11"/><path d="M222 100C190 100 172 60 130 60" stroke="#f97316" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 11"/><path d="M212 26C184 26 168 60 130 60" stroke="#0891b2" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 11"/><circle cx="34" cy="96" r="15" fill="#7c3aed" stroke="#fff" stroke-width="4"/><circle cx="226" cy="100" r="15" fill="#f97316" stroke="#fff" stroke-width="4"/><circle cx="216" cy="26" r="15" fill="#0891b2" stroke="#fff" stroke-width="4"/><g class="empty-pin"><path d="M130 74c-4-9-23-15-23-36a23 23 0 0 1 46 0c0 21-19 27-23 36Z" fill="#ff5a4a" stroke="#fff" stroke-width="4"/><circle cx="130" cy="38" r="8" fill="#fff"/></g></svg>`;
function renderEmptyPlan(){
  const provider=state.provider;
  setHasResult(false);$('results').classList.remove('is-dirty');$('results').innerHTML='<div class="empty-state">'+EMPTY_ART+'<strong>'+t('Start with your group','先设置参加的人')+'</strong>'+t('Review the starting points and preferences, then start the search.','核对出发点和条件后，开始搜索。')+'</div>';$('results-summary').textContent=provider==='live'?t("Live Gaode data · Shanghai", "高德实时数据 · 上海"):t("Sample venues and journey times.", "地点与用时均为演示数据。");$('evidence-content').replaceChildren();
}
const serviceStatus = ready => ready ? t('enabled','已启用') : t('disabled','未启用');
function renderConfig(){const c=state.config;setTimeout(renderLiveInvite);$('ai-status').textContent=c.aiReady?"":t("AI is not available right now. Pick from the buttons above.", "AI 暂不可用，请从上方按钮选择。");$('setup-status').innerHTML=`${t('Gaode map','高德地图')} · ${serviceStatus(c.mapReady)}<br>Web Service · ${serviceStatus(c.liveReady)}<br>Qwen · ${serviceStatus(c.aiReady)}<br>${t('Today (Beijing)','今日（北京时间）')} · ${t('search','搜索')} ${c.budgets.spent.plan}/${c.budgets.limits.plan} · ${t('map proxy','地图代理')} ${c.budgets.spent.map}/${c.budgets.limits.map} · Qwen ${c.budgets.spent.ai}/${c.budgets.limits.ai}`;}
$('setup-button').addEventListener('click',()=>{$('setup-dialog').showModal();});$('refresh-config').addEventListener('click',async()=>{try{state.config=await api('/api/config');renderConfig();toast(t("Service status refreshed.", "服务状态已刷新。"));}catch(error){toast(error.message);}});
function applyFilters(f){if(f.cuisine!==$('cuisine').value)state.widen=false;document.querySelectorAll('.quick-picks .pick.active').forEach(b=>b.classList.remove('active'));$('cuisine').value=f.cuisine;$('budget').value=f.budget??'';$('max-minutes').value=f.maxMinutes??'';$('date').value=f.date;$('time').value=f.time;markDirty();}
$('example-button').addEventListener('click',()=>{if(state.busy)return;applyFilters({cuisine:'火锅',budget:150,maxMinutes:30,date:'',time:''});$('wish').value=t("Hotpot up to ¥150 per person, with a 30-minute travel limit.", "想吃火锅，人均不超过150元，每个人路上不超过30分钟。");toast(t("Example preferences applied.", "已填入示例条件。"));});
$('parse-button').addEventListener('click',async()=>{
  if(!state.config.aiReady){toast(t("Qwen is unavailable. Enter your preferences manually.", "通义千问暂不可用，请手动填写条件。"));return;}
  if(!$('wish').value.trim()){toast(t("Describe your preferences first.", "请先描述聚会需求。"));$('wish').focus();return;}
  $('parse-button').disabled=true;$('parse-button').textContent=t("Reading preferences…", "正在提取条件…");
  try{const data=await api('/api/parse',{text:$('wish').value});state.aiDraft=data.constraints;for(const [field,value] of Object.entries(data.constraints)) $('ai-'+field).value=value??'';$('ai-dialog').showModal();}
  catch(error){toast(error.message);}finally{$('parse-button').disabled=false;$('parse-button').textContent="AI";}
});
$('ai-review').addEventListener('submit',event=>{event.preventDefault();$('apply-ai').click();});
$('apply-ai').addEventListener('click',()=>{if(state.aiDraft){
  if (!$('ai-review').reportValidity()) return;
  if (Boolean($('ai-date').value) !== Boolean($('ai-time').value)) {toast(t("Enter both the departure date and time.", "请同时填写出发日期和时间。"));return;}
  applyFilters({cuisine:$('ai-cuisine').value.trim(), budget:$('ai-budget').value, maxMinutes:$('ai-maxMinutes').value, date:$('ai-date').value, time:$('ai-time').value});$('ai-dialog').close();toast(t("Preferences applied. Review them before searching.", "条件已填入表单，请核对后搜索。"));}});
function openBooking(id){state.booking=state.result.ranked.find(r=>r.venue.id===id)?.venue;if(!state.booking)return;$('booking-date').value='';$('booking-time').value='';$('booking-contact').textContent=state.booking.source==='synthetic'?t("This sample restaurant is fictional.", "该餐厅仅供演示。"):state.booking.phone?t(`Gaode phone (unverified): ${state.booking.phone}`,`高德联系电话（待核实）：${state.booking.phone}`):t("No phone number is available.", "暂无餐厅联系电话。");bookingText();$('booking-dialog').showModal();}
function bookingText(){const v=state.booking;if(!v)return;const date=$('booking-date').value||'【日期】';const time=$('booking-time').value||'【到店时间】';$('booking-text').value=`您好！请问${date} ${time}，${state.people.length}位有合适的桌位吗？想预约${venueName(v)}。请确认是否有位、营业时间、人均消费以及预订条件。谢谢！`;}
$('booking-date').addEventListener('change',bookingText);$('booking-time').addEventListener('change',bookingText);
$('copy-booking').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('booking-text').value);toast(t("Draft copied. Send it yourself to request a table.", "草稿已复制，可自行发送给餐厅询问余位。"));}catch{$('booking-text').focus();$('booking-text').select();toast(t("Copy the selected text manually.", "请手动复制选中的文本。"));}});
$('language').addEventListener('change', event => {
  setLanguage(event.target.value);
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', event.target.value === 'zh-CN' ? 'zh' : 'en');
    history.replaceState(null, '', url);
  }
  if (typeof renderRoomBar === 'function') setTimeout(renderRoomBar);
  try { localStorage.setItem('meetpoint.language', event.target.value); } catch {}
  $('plan-button').querySelector('span:last-child').textContent = t('Find a meeting place','寻找见面地点');
  $('parse-button').textContent = $('parse-button').disabled ? t('Reading preferences…','正在提取条件…') : "AI";
  $('map-tip').textContent = t('Select a friend, then tap their starting point on the map.', '选中一位朋友，再点击地图设置出发点。');
  $('map-status').textContent = map.amap ? 'Gaode' : t('Schematic map', '示意图');
  if (!$('map-message').hidden) $('map-message').textContent = t('Gaode map unavailable. Showing schematic.', '高德地图暂不可用，已显示示意图。');
  $('map-disclosure').textContent = state.provider === 'demo' ? t('Sample venues and times. For demonstration only.', '地点和时间均为示例，仅供演示。') : t('Gaode routes. Dashed lines show walking segments.', '高德路线，虚线表示步行路段。');
  $('toast').hidden = true;
  if (!state.config) return;
  banner(); renderConfig(); renderPeople(); updateMap();
  if (state.result && !state.dirty) renderResults();
  else {
    renderEmptyPlan(); renderChanges();
    if (state.dirty && state.result) markDirty();
  }
});
// Two starter friends near the centre of Shanghai; people tap the map or search an address to move them.
function starterPeople(){
  const [a]=state.config.demoParticipants;
  starterPoints.p1 = [...a.point];
  return [{id:'p1',name:t('You','你'),point:a.point,mode:'transit'}];
}
async function init(){
  try{state.config=await api('/api/config');
    // The site always uses real Gaode data. Sample data exists only for development: ?dev=1, or a server with no Gaode key.
    const live=state.config.liveReady&&!new URLSearchParams(location.search).has('dev');
    state.provider=live?'live':'demo';
    state.people=live?starterPeople():structuredClone(state.config.demoParticipants);
    state.activePerson=state.people[0].id;renderConfig();renderPeople();updateMap(true);
    if(live){$('map-disclosure').textContent=t("Gaode routes. Dashed lines show walking segments.", "高德路线，虚线表示步行路段。");await map.setProvider('live',state.config);}
    const roomId=new URLSearchParams(location.search).get('room');
    const onTheWay=Boolean(savedTrip()); // the page was reloaded during a trip: go straight back to it
    if(live&&!roomId&&!onTheWay)await requireProfile();
    if(live&&!state.tryNext&&!onTheWay)locateMeOnOpen();
    if(roomId)await loadRoom(roomId);else if(live){renderEmptyPlan();banner();updateMap(true);if(state.tryNext){state.tryNext=false;await runExample();}}else await plan(true);}
  catch{banner(t("Cannot reach Where2Meet. Check that the local server is running.", "无法连接约在哪，请检查本地服务器是否运行。"),'error');$('plan-button').disabled=true;}
}

// ---------- Group rooms: invite link, each friend sets their own point, shared results, votes ----------
const roomKey = id => `meetpoint.room.${id}`;
let roomPushTimer = null;
function roomHeaders(){ return state.room?.token ? {'X-Room-Token': state.room.token} : {}; }
function roomError(data, status){
  const known = {ROOM_CHANGED:t('Someone updated the room. Review the current group and try again.', '房间已更新，请核对成员后重试。'), ROOM_NOT_FOUND:t('This room does not exist or has expired.','房间不存在或已过期。'), ROOM_FULL:t('This room is full (5 people).','房间已满（5 人）。'),
    ROOM_CLAIMED:t('Someone already joined with that name.','这个名字已被其他人认领。'), ROOM_TOKEN:t('Join the room first.','请先加入房间。'), ROOM_LIMIT:t('Too many open rooms. Try again later.','房间过多，请稍后再试。')};
  return known[data?.code] || errorMessage(data || {}, status);
}
async function roomCall(method, path, body, signal, etag){
  const headers = {'Content-Type':'application/json', ...roomHeaders()};
  if (etag) headers['If-None-Match'] = etag;
  // A phone that falls asleep in the middle of a request may never get an answer: give up, so that the next one can go.
  const stop = new AbortController(), giveUp = setTimeout(() => stop.abort(), signal ? 90000 : 15000), cancel = () => stop.abort(); signal?.addEventListener('abort', cancel, { once: true }); if (signal?.aborted) stop.abort();
  let response; try { response = await fetch(path, {method, headers, body: body===undefined ? undefined : JSON.stringify(body), signal: stop.signal}); }
  catch (error) { if (signal?.aborted || error.name !== 'AbortError') throw error; throw new Error(t('No connection. Trying again…', '网络不稳定，正在重试…')); }
  finally { clearTimeout(giveUp); signal?.removeEventListener('abort', cancel); }
  if (response.status === 304) return null;
  let data; try { data = await response.json(); } catch { throw new Error(t('Invalid server response.','服务器响应格式有误。')); }
  if (!response.ok) { const error = new Error(roomError(data, response.status)); error.code = data.code; throw error; }
  if (method === 'GET') data.etag = response.headers.get('ETag');
  return data;
}
function saveRoomIdentity(){ try { localStorage.setItem(roomKey(state.room.id), JSON.stringify({token: state.room.token, me: state.room.me, owner: !!state.room.owner})); } catch {} }
function roomLink(){ return `${location.origin}/?room=${state.room.id}&lang=${document.documentElement.lang === 'zh-CN' ? 'zh' : 'en'}`; }
function applySettings(s){
  if (!s) return;
  const c = s.constraints || {};
  $('cuisine').value = c.cuisine || ''; $('budget').value = c.budget ?? ''; $('max-minutes').value = c.maxMinutes ?? '';
  $('date').value = c.date || ''; $('time').value = c.time || '';
  $('center-lng').value = s.center[0]; $('center-lat').value = s.center[1];
  $('radius').value = s.smart ? 'auto' : String(s.radius); $('area-mode').value = s.areaMode; $('candidate-limit').value = String(s.candidateLimit);
  $('manual-center').hidden = s.areaMode !== 'manual';
  state.fixed = s.place || null;
  state.where = s.areaMode === 'manual' && s.near ? { name: s.near, point: s.center } : null;
  if (typeof renderWhere === 'function') setTimeout(() => renderWhere());
  if (s.objective && s.objective !== state.objective) {
    state.objective = s.objective;
    for (const v of ['fair','total']) { $('objective-'+v).classList.toggle('active', v===s.objective); $('objective-'+v).setAttribute('aria-pressed', String(v===s.objective)); }
  }
}
async function applyRoom(view){
  const room = state.room;
  if (view.version < room.version) return;
  room.data = view; room.version = view.version; room.etag = view.etag;
  if (view.settings && view.settings.provider !== state.provider && (view.settings.provider === 'demo' || state.config.liveReady)) {
    await setProvider(view.settings.provider);
    if (state.room !== room || view.version < room.version) return;
  }
  applySettings(view.settings);
  state.people = structuredClone(view.people); syncUnset(state.people);
  if (!state.people.some(p => p.id === state.activePerson)) state.activePerson = state.people.some(p => p.id === room.me) ? room.me : state.people[0]?.id ?? null;
  if (view.plan) {
    const fresh = state.result?.generatedAt !== view.plan.generatedAt;
    state.result = view.plan; state.dirty = false;
    if (fresh || !view.plan.ranked.some(r => r.venue.id === state.selected)) state.selected = view.plan.ranked.find(r => r.eligible)?.venue.id || view.plan.ranked[0]?.venue.id || null;
    banner(); renderPeople(); renderResults();
  } else {
    state.result = null; state.selected = null; state.dirty = true; state.showChanges = false;
    renderPeople(); renderEmptyPlan(); renderChanges(); banner();
  }
  room.liveAt = Date.now();
  renderRoomBar(); updateMap(Boolean(view.plan) && room.fitted !== view.plan.generatedAt); room.fitted = view.plan?.generatedAt; drawLive();
}
function renderRoomBar(){
  renderMeet();
  const bar = $('room-bar'), room = state.room;
  $('invite-button').textContent = room && !room.token ? t('Join room','加入房间') : room ? t('Share room link','分享房间链接') : t('Invite friends','邀请朋友');
  if (!room?.data) { bar.hidden = true; return; }
  const view = room.data, me = view.people.find(p => p.id === room.me);
  let votes = '';
  if (view.plan) {
    const counts = {}; for (const v of Object.values(view.votes)) counts[v] = (counts[v] || 0) + 1;
    const total = Object.keys(view.votes).length, people = view.people.length;
    const winner = Object.entries(counts).find(([, n]) => n === people);
    const name = id => venueName(view.plan.ranked.find(r => r.venue.id === id)?.venue);
    votes = winner ? `<strong class="room-consensus">${t(`Everyone voted for ${esc(name(winner[0]))}!`, `大家都选了 ${esc(name(winner[0]))}！`)}</strong>`
                   : `<span>${t(`${total} of ${people} voted`, `已投票 ${total}/${people}`)}</span>`;
  }
  const sharing = view.live?.people?.length || (view.plan && me && meetPhase(room) === 'go');
  if (!sharing) { bar.hidden = true; return; }
  bar.innerHTML = `${votes ? `<div class="room-line">${votes}</div>` : ''}${liveLines()}`;
  bar.hidden = false;
}
function voteBar(r){
  const room = state.room?.data;
  if (!room?.plan || room.plan.generatedAt !== state.result?.generatedAt) return '';
  const voters = state.people.filter(p => room.votes[p.id] === r.venue.id);
  const mine = state.room.me && room.votes[state.room.me] === r.venue.id;
  const canVote = state.room.token && state.room.me && state.people.some(p => p.id === state.room.me);
  return `<div class="vote-row"><span class="voters">${voters.map(p => `<span class="mini-avatar" style="--person-color:${colors[state.people.indexOf(p)]}" title="${esc(p.name)}">${esc([...p.name][0])}</span>`).join('')}<span class="vote-count">${t(`${voters.length} vote${voters.length===1?'':'s'}`, `${voters.length} 票`)}</span></span>${canVote ? `<button class="vote-button ${mine?'voted':''}" data-vote="${esc(r.venue.id)}">${mine ? t('✓ Your vote','✓ 已投票') : t('Vote','投票')}</button>` : ''}</div>${reactionBlock(r, room, canVote)}`;
}
const REACTS = [['like', '+1', () => t('Good', '不错')], ['far', '~', () => t('Too far', '太远')], ['no', '-', () => t('Not today', '今天不想')]];
function reactionBlock(r, room, canVote) {
  const vid = r.venue.id, notes = room.notes || {}, me = state.room.me;
  const rows = state.people.map((p, i) => ({ p, i, n: notes[p.id]?.[vid] })).filter(x => x.n);
  const count = k => rows.filter(x => x.n.r === k).length;
  const mine = notes[me]?.[vid] || {};
  const draft = state.room.draft?.[vid] ?? '';
  const buttons = canVote ? REACTS.map(([k, , label]) => `<button type="button" class="react-btn ${mine.r === k ? 'on' : ''} react-${k}" data-react="${esc(vid)}" data-kind="${k}" aria-pressed="${mine.r === k}">${label()}${count(k) ? ` <b>${count(k)}</b>` : ''}</button>`).join('')
    : REACTS.filter(([k]) => count(k)).map(([k, , label]) => `<span class="react-btn react-${k} static">${label()} <b>${count(k)}</b></span>`).join('');
  const comments = rows.filter(x => x.n.c).map(x => `<li><span class="mini-avatar" style="--person-color:${colors[x.i]}">${esc([...x.p.name][0])}</span><span><b>${esc(x.p.name)}</b> ${esc(x.n.c)}</span></li>`).join('');
  const box = canVote ? `<div class="comment-row"><input class="comment-input" data-comment-for="${esc(vid)}" maxlength="80" placeholder="${t('Add a short comment', '写一句话')}" value="${esc(mine.c && draft === '' ? mine.c : draft)}" aria-label="${t('Comment', '评论')}"><button type="button" class="comment-send" data-comment-send="${esc(vid)}">${t('Send', '发送')}</button></div>` : '';
  if (!buttons && !comments && !box) return '';
  return `<div class="react-block"><div class="react-row">${buttons}</div>${comments ? `<ul class="comments">${comments}</ul>` : ''}${box}</div>`;
}
async function sendReaction(body) {
  if (!state.room?.token) return;
  try { const view = await roomCall('POST', `/api/rooms/${state.room.id}/react`, body); if (view.version >= state.room.version) await applyRoom(view); }
  catch (error) { toast(error.message); }
}
$('results').addEventListener('click', event => {
  const rb = event.target.closest('[data-react]');
  if (rb) { const mine = state.room?.data?.notes?.[state.room.me]?.[rb.dataset.react]?.r; sendReaction({ venueId: rb.dataset.react, reaction: mine === rb.dataset.kind ? null : rb.dataset.kind }); return; }
  const cs = event.target.closest('[data-comment-send]');
  if (cs) { const input = cs.parentElement.querySelector('.comment-input'); const vid = cs.dataset.commentSend; if (state.room) (state.room.draft ??= {})[vid] = ''; sendReaction({ venueId: vid, comment: input.value }); }
});
$('results').addEventListener('input', event => { const i = event.target.closest('.comment-input'); if (i && state.room) (state.room.draft ??= {})[i.dataset.commentFor] = i.value; });
$('results').addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.matches('.comment-input')) { event.preventDefault(); event.target.parentElement.querySelector('.comment-send').click(); } });
async function castVote(venueId){
  if (!state.room?.token) return;
  const mine = state.room.data?.votes?.[state.room.me] === venueId;
  try {
    const view = await roomCall('POST', `/api/rooms/${state.room.id}/vote`, {venueId: mine ? null : venueId});
    if (view.version >= state.room.version) await applyRoom(view);
  } catch (error) { toast(error.message); }
}
function roomPush(){
  if (!state.room?.token) return;
  clearTimeout(roomPushTimer);
  state.room.pending = true;
  roomPushTimer = setTimeout(() => flushRoomPush().catch(error => toast(error.message)), 500);
}
async function flushRoomPush(){
  clearTimeout(roomPushTimer);
  const room = state.room;
  if (!room?.token) return;
  if (room.saving) return room.saving;
  room.saving = (async () => {
    while (room.pending) {
      room.pending = false;
      let view;
      try {
        view = await roomCall('PUT', `/api/rooms/${room.id}/people`, {people: withUnset(), version: room.version});
      } catch (error) {
        if (error.code === 'ROOM_CHANGED') {
          // A friend changed something at the same moment: keep their change AND ours, then save again.
          const latest = await roomCall('GET', `/api/rooms/${room.id}`), mine = withUnset(), base = room.data?.people || [], same = (a, b) => JSON.stringify(a) === JSON.stringify(b), of = (l, id) => l.find(p => p.id === id);
          const merged = latest.people.filter(p => of(mine, p.id) || !of(base, p.id)).map(p => { const m = of(mine, p.id); return m && !same(m, of(base, p.id)) ? m : p; });
          for (const m of mine) if (!of(latest.people, m.id) && !of(base, m.id) && merged.length < 5) merged.push(m);
          room.data = latest; room.version = latest.version; state.people = structuredClone(merged); syncUnset(state.people);
          room.clash = (room.clash || 0) + 1;
          if (room.clash < 4) { room.pending = true; continue; }
          room.clash = 0; await applyRoom(latest);
        }
        else if (error.code) await applyRoom({ ...(await roomCall('GET', `/api/rooms/${room.id}`)) });
        else { clearTimeout(room.retry); room.retry = setTimeout(() => { if (state.room === room) { room.pending = true; flushRoomPush().catch(() => {}); } }, 5000); }
        throw error;
      }
      room.clash = 0;
      if (view.version < room.version) continue;
      room.data = view; room.version = view.version;
      if (!room.pending) {
        state.people = structuredClone(view.people); syncUnset(state.people);
        if (!view.plan && state.result) {
          state.result = null; state.selected = null; state.showChanges = false; state.dirty = true;
          renderEmptyPlan(); renderChanges();
        }
        // Do not replace the focused number field when its debounced save completes.
        if (!document.activeElement?.matches('[data-limit-person]')) renderPeople();
        updateMap();
        if (state.result && !state.dirty) renderResults();
      }
      renderRoomBar();
    }
  })();
  try { await room.saving; } finally { room.saving = null; }
}
async function roomPlan(body){
  await flushRoomPush();
  const view = await roomCall('POST', `/api/rooms/${state.room.id}/plan`, body, state.abort.signal);
  state.room.data = view; state.room.version = view.version;
  state.people = structuredClone(view.people); syncUnset(state.people);
  setTimeout(() => { renderPeople(); renderRoomBar(); });
  return view.plan;
}
let lastPlannerInput = 0;
document.addEventListener('input', event => { if (event.target.closest?.('.planner')) lastPlannerInput = Date.now(); }, true);
async function roomPoll(){
  if (!state.room || state.busy || state.room.pending || state.room.saving || document.hidden) return;
  // Pause only while someone is actively typing (3 s), not whenever a field merely has focus.
  if ((Date.now() - lastPlannerInput < 3000 && document.activeElement?.closest?.('.planner')) || (!trip.on && document.querySelector('dialog[open]'))) return;
  try {
    const view = await roomCall('GET', `/api/rooms/${state.room.id}`, undefined, undefined, state.room.etag);
    const room = state.room;
    if (!room || !view || view.version < room.version || state.busy || room.pending || room.saving) return;
    const old = room.data;
    room.liveAt = Date.now();
    if (old && old.plan?.generatedAt === view.plan?.generatedAt && JSON.stringify(old.people) === JSON.stringify(view.people)) {
      const onlyLive = old.version === view.version;
      room.data = view; room.version = view.version; room.etag = view.etag;
      renderRoomBar(); drawLive();
      if (!onlyLive && state.result && !state.dirty) renderResults();
    } else await applyRoom(view);
  } catch (error) {
    if (error.code === 'ROOM_NOT_FOUND') { banner(error.message, 'error'); state.room = null; renderRoomBar(); }
  }
}
// ---------- Live location ("我出发了 · 共享位置") ----------
// Opt-in per person; only while this page is open; the server keeps only the latest point, in memory,
// and ends sharing on arrival, on "stop", after 2 hours, or after 30 minutes without an update.
function wgsToGcj(lng, lat) {
  if (lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271) return [lng, lat];
  const a = 6378245.0, ee = 0.006693421622965943, x = lng - 105, y = lat - 35;
  let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  dLat += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
  dLat += (20 * Math.sin(y * Math.PI) + 40 * Math.sin(y / 3 * Math.PI)) * 2 / 3;
  dLat += (160 * Math.sin(y / 12 * Math.PI) + 320 * Math.sin(y * Math.PI / 30)) * 2 / 3;
  let dLng = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  dLng += (20 * Math.sin(6 * x * Math.PI) + 20 * Math.sin(2 * x * Math.PI)) * 2 / 3;
  dLng += (20 * Math.sin(x * Math.PI) + 40 * Math.sin(x / 3 * Math.PI)) * 2 / 3;
  dLng += (150 * Math.sin(x / 12 * Math.PI) + 300 * Math.sin(x / 30 * Math.PI)) * 2 / 3;
  const radLat = lat / 180 * Math.PI; let magic = Math.sin(radLat); magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
  dLng = (dLng * 180) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
  return [Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))];
}
const geoMetres = (a, b) => { const r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos((a[1] + b[1]) / 2 * r), y = (b[1] - a[1]) * r; return Math.hypot(x, y) * 6371000; };
const share = { watchId: null, roomId: null, lastSent: 0, lastPoint: null, started: 0, sending: false, endTimer: null };
const LIVE_SEND_EVERY_MS = 15000, LIVE_SEND_MOVED_M = 60, LIVE_MAX_MS = 2 * 60 * 60 * 1000;
function isSharing() { return share.watchId !== null && share.roomId === state.room?.id; }
function canShare() { const r = state.room; return !!(r?.token && r.me && r.data?.people?.some(p => p.id === r.me)); }
function startSharing() {
  if (!canShare()) return;
  if (!window.isSecureContext || !navigator.geolocation) { toast(t('Location needs the https:// link of this site.', '定位需要通过本网站的 https:// 链接打开。')); return; }
  if (isSharing()) return;
  share.roomId = state.room.id; share.started = Date.now(); share.lastSent = 0; share.lastPoint = null;
  share.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  clearTimeout(share.endTimer); share.endTimer = setTimeout(() => { stopSharing(true); tripNoGps(); }, Math.max(0, LIVE_MAX_MS - (trip.on ? Date.now() - trip.started : 0)));
  renderRoomBar();
  toast(t('Finding your location… Allow location access if your phone asks.', '正在获取位置…如果手机询问，请允许定位。'));
}
function endWatch() {
  if (share.watchId !== null) navigator.geolocation.clearWatch(share.watchId);
  share.watchId = null; clearTimeout(share.endTimer);
}
async function stopSharing(silent = false) {
  const roomId = share.roomId; endWatch(); share.roomId = null;
  if (roomId && state.room?.id === roomId && state.room.token) {
    try { const live = await roomCall('DELETE', `/api/rooms/${roomId}/live`); applyLive(live); } catch {}
  }
  renderRoomBar();
  if (!silent) toast(t('Location sharing stopped.', '已停止共享位置。'));
}
function onPositionError(error) {
  if (error.code === 1) { endWatch(); share.roomId = null; renderRoomBar(); tripNoGps(); toast(t('Location is blocked. Allow it for this site in your phone/browser settings, then try again.', '定位被拒绝。请在手机或浏览器设置里允许本网站定位，然后重试。')); }
  else if (!share.lastPoint) toast(t('Still looking for your location… Move near a window or outdoors.', '仍在定位…可以靠近窗户或到室外。'));
}
async function onPosition(position) {
  tripFix(position);
  if (!isSharing() || share.sending) return;
  const point = wgsToGcj(position.coords.longitude, position.coords.latitude);
  const now = Date.now();
  const moved = share.lastPoint ? geoMetres(share.lastPoint, point) : Infinity;
  if (share.lastSent && now - share.lastSent < LIVE_SEND_EVERY_MS && moved < LIVE_SEND_MOVED_M) return;
  if (share.lastSent && now - share.lastSent < 5500) return;
  share.sending = true;
  try {
    const live = await roomCall('POST', `/api/rooms/${share.roomId}/live`, { point, accuracy: Math.round(position.coords.accuracy || 0) || null });
    share.lastSent = Date.now(); share.lastPoint = point;
    // Before the group has searched, your starting point follows where you really are,
    // so routes are calculated from your real position (afterwards it stays put, so votes are kept).
    const me = state.people.find(p => p.id === state.room?.me);
    if (me && !state.room.data?.plan && geoMetres(me.point, point) > 40) setOwnStart(me, point);
    applyLive(live);
    const mine = live.people.find(p => p.personId === state.room?.me);
    if (mine?.arrived) { endWatch(); share.roomId = null; renderRoomBar(); if (trip.on) tripArrived(true); else toast(t('You have arrived! Sharing stopped.', '你已到达！已停止共享位置。')); }
  } catch (error) {
    if (error.code === 'LIVE_OUTSIDE' || error.code === 'ROOM_NOT_FOUND' || error.code === 'ROOM_TOKEN') { endWatch(); share.roomId = null; renderRoomBar(); tripNoGps(); }
    if (error.code) toast(error.message); else share.lastSent = Date.now(); // no signal (metro): quietly try again in a few seconds
  } finally { share.sending = false; }
}
function setOwnStart(person, point) {
  person.point = point; placeNames[person.id] = { name: t('My location', '我的位置'), point };
  roomPush(); renderPeople(); if (!state.dirty) markDirty(); updateMap();
}
function useMyLocation(personId) {
  if (!window.isSecureContext || !navigator.geolocation) { toast(t('Location needs the https:// link of this site.', '定位需要通过本网站的 https:// 链接打开。')); return; }
  const person = state.people.find(p => p.id === personId); if (!person || !canEditPerson(personId)) return;
  toast(t('Finding your location…', '正在获取位置…'));
  navigator.geolocation.getCurrentPosition(pos => {
    const point = wgsToGcj(pos.coords.longitude, pos.coords.latitude);
    if (point[0] < 120.8 || point[0] > 122 || point[1] < 30.7 || point[1] > 31.9) { toast(t('You seem to be outside Shanghai; set the start on the map instead.', '你似乎不在上海，请在地图上设置出发点。')); return; }
    setOwnStart(person, point); toast(t('Starting point set to your current location.', '已把出发点设为你当前的位置。'));
  }, error => toast(error.code === 1 ? t('Location is blocked. Allow it for this site in your phone/browser settings.', '定位被拒绝。请在手机或浏览器设置里允许本网站定位。') : t('Could not get your location. Try again outdoors or set it on the map.', '无法获取位置。请到室外重试或在地图上设置。')),
  { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 });
}
function applyLive(live) {
  if (!state.room?.data || !live) return;
  state.room.data.live = live; state.room.liveAt = Date.now();
  renderRoomBar(); drawLive();
}
function drawLive() {
  const live = state.room?.data?.live;
  const people = state.room?.data?.people || [];
  const extra = Math.round((Date.now() - (state.room?.liveAt || Date.now())) / 1000);
  const fExtra = Math.round((Date.now() - friends.at||Date.now()) / 1000);
  const fl = friends.list.filter(f => f.live).map(f => ({ personId: `friend:${f.id}`, point: f.live.point, color: FRIEND_COLOR, name: f.name, avatar: f.avatar || null, arrived: false, stale: f.live.secondsAgo + fExtra > 120 }));
  map.showLive((live?.people || []).filter(l => l.point).map(l => {
    const i = people.findIndex(p => p.id === l.personId);
    return { personId: l.personId, point: l.point, color: colors[i] || '#447ac5', name: people[i]?.name || '?', arrived: l.arrived, stale: l.secondsAgo + extra > 120 };
  }).concat(fl));
}
function fmtDetour(m){return m<950?`${Math.round(m/10)*10} m`:`${(m/1000).toFixed(1)} km`;}
function agoText(seconds) {
  if (seconds < 60) return t(`${seconds} s ago`, `${seconds} 秒前`);
  return t(`${Math.round(seconds / 60)} min ago`, `${Math.round(seconds / 60)} 分钟前`);
}
function liveLines() {
  const room = state.room, view = room?.data; if (!view) return '';
  const live = view.live || { people: [], destination: null };
  const extra = Math.round((Date.now() - (room.liveAt || Date.now())) / 1000);
  const me = canShare();
  let html = '';
  if (live.people.length || me) {
    const destVenue = live.destination && (view.plan?.ranked.find(r => r.venue.id === live.destination.id)?.venue || live.destination);
    const dest = destVenue
      ? t(`Meeting at <b>${esc(venueName(destVenue))}</b> (most votes).`, `目的地：<b>${esc(venueName(destVenue))}</b>（得票最多）。`)
      : view.plan ? t('Vote for a place to see who is how far away.', '投票选定地点后，可看到每个人还有多远。') : '';
    const rows = live.people.map(l => {
      const i = view.people.findIndex(p => p.id === l.personId), p = view.people[i]; if (!p) return '';
      const status = l.arrived ? t('arrived', '已到达') : l.leftSecondsAgo === null && !l.point ? t('not left yet', '还没出发') : t('on the way', '在路上');
      return `<div class="live-row"><span class="mini-avatar" style="--person-color:${colors[i]}">${esc([...p.name][0])}</span><b>${esc(p.name)}</b><span>${status}</span><small>${l.point ? agoText(l.secondsAgo + extra) : ''}</small></div>`;
    }).join('');
    html += `<div class="room-line live-box">${dest ? `<div>${dest}</div>` : ''}${rows}`;
    if (me) {
      const mineServer = live.people.find(l => l.personId === room.me);
      html += live.destination && !mineServer?.arrived ? `<button class="live-button" data-live="go">${t('Go', '出发')}</button>` : isSharing()
        ? `<button class="live-button on" data-live="stop">${t('Sharing your location · Stop', '正在共享位置 · 停止')}</button>`
        : mineServer?.arrived ? `<div class="live-arrived">${t('You have arrived.', '你已到达。')}</div>`
        : mineServer
          ? `<button class="live-button" data-live="start">${t('Resume sharing location', '继续共享位置')}</button> <button class="text-button" data-live="stop">${t('Stop', '停止')}</button>`
          : `<button class="live-button" data-live="start">${t("I'm leaving · share location", '我出发了 · 共享位置')}</button>`;
      html += `<small class="live-note">${t('Only people with the room link see it, while this page is open. Stops on arrival or after 2 hours.', '仅持有房间链接的人可见，需保持页面打开。到达或 2 小时后自动停止。')}</small>`;
    }
    html += `</div>`;
  }
  return html;
}
document.addEventListener('click', event => {
  const u = event.target.closest('[data-use-location]'); if (u) { useMyLocation(u.dataset.useLocation); return; }
  const b = event.target.closest('[data-live]'); if (!b) return;
  if (b.dataset.live === 'go') { const r = state.result?.ranked.find(x => x.venue.id === state.room?.data?.live?.destination?.id); if (r) goTo(r); }
  else if (b.dataset.live === 'start') startSharing(); else stopSharing();
});
setInterval(() => { if (state.room?.data?.live?.people?.length) { renderRoomBar(); drawLive(); } }, 15000);
setInterval(roomPoll, 4000);
async function loadRoom(id){
  let saved = null; try { saved = JSON.parse(localStorage.getItem(roomKey(id)) || 'null'); } catch {}
  state.room = {id, token: saved?.token || null, me: saved?.me || null, owner: !!saved?.owner, version: 0, data: null, pending: false};
  try {
    const view = await roomCall('GET', `/api/rooms/${id}`);
    await applyRoom(view);
    if (state.room.me) { state.activePerson = state.room.me; renderPeople(); }
    if (!state.room.token) openJoin(view);
  } catch (error) {
    state.room = null; renderRoomBar();
    if (error.code === 'ROOM_NOT_FOUND') {
      const url = new URL(location.href);
      url.searchParams.delete('room');
      history.replaceState(null, '', url);
    }
    await plan(true);
    banner(error.message, 'error');
  }
}
function openJoin(view){
  const free = view.people.filter(p => !view.claimed.includes(p.id));
  $('join-claims').innerHTML = free.length
    ? `<p class="microcopy">${t('The organizer already added:','组织者已添加：')}</p>` + free.map(p => `<button class="secondary-button join-claim" data-claim="${esc(p.id)}">${t(`I'm ${esc(p.name)}`, `我是 ${esc(p.name)}`)}</button>`).join('')
    : '';
  $('join-form').hidden = view.people.length >= 5;
  $('join-error').textContent = view.people.length >= 5 && !free.length ? t('This room is full (5 people).','房间已满（5 人）。') : '';
  $('join-dialog').showModal();
}
async function joinRoom(body){
  const room = state.room;
  if (!room || room.joining) return;
  room.joining = true;
  try {
    const data = await roomCall('POST', `/api/rooms/${state.room.id}/join`, body);
    state.room.token = data.token; state.room.me = data.me; saveRoomIdentity();
    $('join-dialog').close();
    state.activePerson = data.me;
    await applyRoom(data.room);
    toast(t('You joined. Tap "Use my current location" or the map to set your start.', '已加入。点“用我当前的位置”或点击地图设置你的出发点。'));
  } catch (error) { $('join-error').textContent = error.message; }
  finally { room.joining = false; }
}
$('join-claims').addEventListener('click', event => { const b = event.target.closest('[data-claim]'); if (b) joinRoom({claim: b.dataset.claim}); });
$('join-form').addEventListener('submit', event => {
  event.preventDefault();
  const name = $('join-name').value.trim();
  if (!name) { $('join-error').textContent = t('Enter your name.','请输入名字。'); return; }
  const others = state.people;
  const point = others.length ? [0,1].map(i => Number((others.reduce((s,p) => s + p.point[i], 0) / others.length + 0.004).toFixed(6))) : [121.4737, 31.2304];
  joinRoom({person: {name, point, mode: $('join-mode').value, ...(friends.me?.avatar ? { avatar: friends.me.avatar } : {})}});
});
async function openShare(){
  $('share-link').value = roomLink();
  $('share-note').hidden = !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
  $('share-dialog').showModal();
}
$('copy-share').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('share-link').value); toast(t('Link copied. Send it to your group chat.','链接已复制，发到群聊吧。')); }
  catch { $('share-link').select(); toast(t('Copy the selected link manually.','请手动复制选中的链接。')); }
});
$('invite-button').addEventListener('click', async () => {
  if (state.busy || $('invite-button').disabled) return;
  if (state.room) { if (state.room.token) openShare(); else openJoin(state.room.data); return; }
  try {
    $('invite-button').disabled = true;
    await ensureRoom();
    openShare();
  } catch (error) { toast(error.message); } finally { $('invite-button').disabled = false; }
});
async function ensureRoom(){
  if (state.room) return;
  const data = await roomCall('POST', '/api/rooms', {people: withUnset()});
  state.room = {id: data.room.id, token: data.token, me: data.me, owner: true, version: 0, data: null, pending: false};
  saveRoomIdentity();
  const lang = new URLSearchParams(location.search).get('lang');
  history.replaceState(null, '', `?room=${data.room.id}${lang ? `&lang=${lang}` : ''}`);
  await applyRoom(data.room);
}

// A photo that fails to load falls back to the rank number (no inline handlers: CSP blocks them).
document.addEventListener('error', event => { const img = event.target; if (img instanceof HTMLImageElement && img.closest('.venue-photo')) { img.parentNode.classList.add('no-photo'); img.remove(); } }, true);
const started = init();

// ---------- Extras on the chosen place: AI explanation, after the meal, share poster ----------
function explainFacts(r) {
  const d = state.result, zh = document.documentElement.lang === 'zh-CN';
  const people = state.people.map(p => { const route = r.routes.find(x => x.participantId === p.id);
    return { name: p.name, mode: route?.mode || p.mode, minutes: Math.ceil((route?.durationSeconds || 0) / 60), limit: p.maxMinutes ?? d.constraints.maxMinutes ?? null, walk: !!route?.autoWalk }; });
  const other = d.ranked.find(x => x.venue.id !== r.venue.id && x.maxSeconds !== null);
  return { lang: zh ? 'zh' : 'en', venue: venueName(r.venue), cuisine: d.constraints.cuisine || '', cost: r.venue.cost, objective: state.objective,
    longest: Math.ceil(r.maxSeconds / 60), total: Math.ceil(r.totalSeconds / 60), people,
    runnerUp: other ? { venue: venueName(other.venue), longest: Math.ceil(other.maxSeconds / 60), total: Math.ceil(other.totalSeconds / 60) } : null };
}
const afterKinds = () => ({ sweet: ['', t('Dessert & coffee','甜品咖啡')], night: ['', t('Bar & KTV','酒吧 KTV')], walk: ['', t('Walk in a park','公园散步')] });
function extrasHtml(r) {
  if (r.maxSeconds === null) return '';
  const id = r.venue.id, ex = state.explain?.id === id ? state.explain : null, af = state.after?.id === id ? state.after : null;
  const explain = ex ? `<div class="ai-explain ${ex.loading ? 'loading' : ''}"><span class="ai-badge">${ex.source === 'qwen' ? 'Qwen' : t('Summary','摘要')}</span><p>${ex.loading ? t('Writing an explanation…','正在生成说明…') : esc(ex.text)}${ex.source === 'error' ? ` <button class="text-button retry" data-extra="explain-retry">${t('Retry','重试')}</button>` : ''}</p>${ex.source === 'qwen' ? `<small>${t('Written by AI from Where2Meet\'s computed times only.','AI 仅根据约在哪计算出的用时撰写。')}</small>` : ''}</div>` : '';
  let after = '';
  if (af) {
    const kinds = afterKinds();
    after = `<div class="after-box"><div class="after-title">${t('After the meal · within 1 km','饭后去哪 · 1 公里内')}</div>${af.loading ? `<p class="after-empty">${t('Looking nearby…','正在查找附近…')}</p>` : af.error ? `<p class="after-empty">${t('Could not check nearby places right now.','暂时无法查询附近地点。')} <button class="text-button retry" data-extra="after-retry">${t('Retry','重试')}</button></p>` :
      af.groups.map(g => `<div class="after-group"><span class="after-kind">${kinds[g.kind][0]} ${kinds[g.kind][1]}</span>${g.places.length ? g.places.slice(0, 3).map(p => `<a class="after-place" ${p.id.startsWith('demo-') ? '' : `href="${esc(afterNavUrl(r.venue, p))}" target="_blank" rel="noopener noreferrer"`}><b>${esc(p.name)}</b><span>${p.distance == null ? '' : `${Math.round(p.distance)} m · ~${Math.max(1, Math.round(p.distance / 75))} ${t('min walk','分钟步行')}`}${p.cost ? ` · ¥${p.cost}` : ''}</span></a>`).join('') : `<span class="after-empty">${t('Nothing found nearby','附近暂无')}</span>`}</div>`).join('')}</div>`;
  }
  const more = [['after', t('After the meal','饭后去哪')], ['home', t('Route home','回家路线')]].map(([k, l]) => `<button class="extra-button" data-extra="${k}">${l}</button>`).join('')
    + (r.venue.event ? '' : `<button class="extra-button" data-book="${esc(id)}">${t('Draft reservation','生成订位草稿')}</button>`);
  return `<div class="card-acts"><button type="button" class="card-go" data-go="${esc(id)}">${fsvg('<path d="M20 4 4 11l7 2 2 7z"/>')}${t("Go", "出发")}</button><button type="button" data-extra="poster">${t('Share card','分享卡片')}</button></div>
    <div class="card-asks"><button type="button" data-extra="explain">${t('Why this place?','为什么选这里？')}</button></div>${explain}
    <details class="card-more" ${state.more === id || af || state.home?.id === id ? 'open' : ''}><summary>${t('More', '更多')}<small>${t('after the meal, way home, booking', '饭后去哪、回家路线、订位')}</small></summary><div class="extras">${more}</div>${after}${homeHtml(r)}${state.provider === 'live' ? navLinks(r.venue) : ''}</details>`;
}
function afterNavUrl(from, place) {
  const a = from.entrance ?? from.point;
  return `https://uri.amap.com/navigation?${new URLSearchParams({ from: `${a[0]},${a[1]},${from.name}`, to: `${place.point[0]},${place.point[1]},${place.name}`, mode: 'walk', src: 'meetpoint', callnative: '1' })}`;
}
async function runExtra(kind) {
  if (kind === 'home-retry' && state.home) { const r0 = state.result?.ranked.find(x => x.venue.id === state.home.id); if (r0) return checkHome(r0, { date: state.home.date, time: state.home.time }); }
  if (kind.endsWith('-retry')) { const base = kind.slice(0, -6); state[base] = null; return runExtra(base); }
  const r = state.result?.ranked.find(x => x.venue.id === state.selected); if (!r) return;
  const id = r.venue.id;
  if (kind === 'explain') {
    state.explain = { id, loading: true }; renderResults();
    try { const out = await api('/api/explain', explainFacts(r)); state.explain = { id, ...out }; }
    catch { state.explain = { id, text: t('Could not write an explanation right now.', '暂时无法生成说明。'), source: 'error' }; }
    renderResults();
  } else if (kind === 'after') {
    if (state.after?.id === id && !state.after.error) { state.after = null; renderResults(); return; }
    state.after = { id, loading: true }; renderResults();
    try { const out = await api('/api/after', { point: r.venue.entrance ?? r.venue.point, provider: state.result.provider }); state.after = { id, groups: out.groups }; }
    catch (error) { state.after = { id, error: error.message }; }
    renderResults();
  } else if (kind === 'home') {
    if (state.home?.id === id && !state.home.error) { state.home = null; renderResults(); return; }
    await checkHome(r, defaultLeave(r));
  } else if (kind === 'poster') openPoster(r);
}
function wrapText(ctx, text, maxWidth) {
  const out = []; let line = '';
  for (const ch of [...text]) { if (ctx.measureText(line + ch).width > maxWidth && line) { out.push(line); line = ch.trimStart(); } else line += ch; }
  if (line) out.push(line); return out;
}
/** The share card: the place, everyone's minutes, one QR code. Nothing else. */
function drawPoster(r, qr, joins, photos = [], avatars = []) {
  const rows = state.people.length, W = 1080, top = photos.length ? 820 : 470, H = top + 60 + rows * 118 + 50 + 330, c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'), font = (w, s) => `${w} ${s}px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",Arial,sans-serif`;
  const round = (a, b, w, h, k, fill) => { x.fillStyle = fill; x.beginPath(); x.roundRect(a, b, w, h, k); x.fill(); };
  x.fillStyle = '#f4f5fb'; x.fillRect(0, 0, W, H);
  const grad = x.createLinearGradient(0, 0, W, top); grad.addColorStop(0, '#4f46e5'); grad.addColorStop(1, '#7c3aed'); x.fillStyle = grad; x.fillRect(0, 0, W, top);
  // The place itself: one big photo (and two small ones), dark at the edges so the words stay readable.
  const cover = (im, a, b, w, h) => { const k = Math.max(w / im.width, h / im.height), sw = w / k, sh = h / k; x.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, a, b, w, h); };
  if (photos.length) {
    const side = photos.length > 1 ? 350 : 0; cover(photos[0], 0, 0, W - side - (side ? 8 : 0), top);
    photos.slice(1).forEach((im, i, l) => { const h = (top - 8 * (l.length - 1)) / l.length; cover(im, W - side, i * (h + 8), side, h); });
    const shade = x.createLinearGradient(0, 0, 0, top); shade.addColorStop(0, 'rgba(21,26,45,.62)'); shade.addColorStop(.24, 'rgba(21,26,45,.05)'); shade.addColorStop(.45, 'rgba(21,26,45,.1)'); shade.addColorStop(1, 'rgba(21,26,45,.9)'); x.fillStyle = shade; x.fillRect(0, 0, W, top);
  }
  x.fillStyle = '#ffffffcc'; x.font = font(600, 34); x.fillText(t('Let’s meet here', '我们在这里见'), 70, 104);
  x.fillStyle = '#fff'; let size = 68; x.font = font(800, size); let name = wrapText(x, venueName(r.venue), W - 140);
  if (name.length > 2) { size = 54; x.font = font(800, size); name = wrapText(x, venueName(r.venue), W - 140); }
  const nameY = photos.length ? top - 170 - (Math.min(2, name.length) - 1) * (size + 12) : 190; name.slice(0, 2).forEach((l, i) => x.fillText(l, 70, nameY + i * (size + 12)));
  x.font = font(800, 78); const range = tripRange(r), y0 = top - 62; x.fillText(range, 70, y0); const wide = x.measureText(range).width;
  x.font = font(600, 36); x.fillText(t('min each', '分钟 · 每个人的路程'), 70 + wide + 18, y0);
  round(50, top + 30, W - 100, rows * 118 + 40, 36, '#fff');
  const most = Math.max(1, ...r.routes.map(z => z.durationSeconds || 0));
  state.people.forEach((p, i) => { const rt = r.routes.find(z => z.participantId === p.id), y = top + 50 + i * 118, ok = rt?.durationSeconds != null;
    x.fillStyle = colors[i]; x.beginPath(); x.arc(124, y + 59, 34, 0, 7); x.fill(); if (avatars[i]) x.drawImage(avatars[i], 94, y + 29, 60, 60); else { x.fillStyle = '#fff'; x.font = font(700, 32); x.textAlign = 'center'; x.fillText([...p.name][0] || '?', 124, y + 70); x.textAlign = 'left'; }
    x.fillStyle = '#151a2d'; x.font = font(650, 34); x.fillText([...p.name].slice(0, 12).join(''), 182, y + 50);
    round(182, y + 72, 560, 14, 7, '#eceef6'); if (ok) round(182, y + 72, Math.max(14, 560 * rt.durationSeconds / most), 14, 7, colors[i]);
    x.textAlign = 'right'; x.fillStyle = '#151a2d'; x.font = font(750, 40); x.fillText(ok ? `${Math.ceil(rt.durationSeconds / 60)} ${t('min', '分钟')}` : '–', W - 90, y + 72); x.textAlign = 'left'; });
  const fy = top + 60 + rows * 118 + 50;
  round(50, fy, W - 100, 280, 36, '#fff');
  if (qr) { const n = qr.getModuleCount(), k = Math.floor(220 / n), o = fy + (280 - n * k) / 2; x.fillStyle = '#151a2d'; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (qr.isDark(a, b)) x.fillRect(90 + b * k, o + a * k, k, k); }
  x.fillStyle = '#151a2d'; x.font = font(750, 42); x.fillText(joins ? t('Scan to join and vote', '扫码加入，一起投票') : t('Scan to plan yours', '扫码规划你们的聚会'), 370, fy + 116);
  x.fillStyle = '#667085'; x.font = font(500, 28); wrapText(x, r.venue.address && r.venue.address !== 'Address unavailable' ? r.venue.address : t('Set your start, see your minutes, pick a place.', '设置出发点，看看多久到，一起选地方。'), W - 470).slice(0, 2).forEach((l, i) => x.fillText(l, 370, fy + 166 + i * 38));
  x.fillStyle = '#fff'; x.font = font(700, 32); x.fillText(t('Where2Meet', '约在哪'), W - 70 - x.measureText(t('Where2Meet', '约在哪')).width, 104);
  return c;
}
async function openPoster(r) {
  let card = r, joins = !!state.room;
  // The code on the card must let friends in, so a plan made alone becomes a group first. The same search is reused, not paid for again.
  if (!state.room && !state.example && state.provider === 'live' && !r.venue.event && state.people.length < 5) {
    toast(t('Preparing the card…', '正在准备卡片…'));
    try { await ensureRoom(); await plan(); card = state.result?.ranked.find(z => z.venue.id === r.venue.id) || state.result?.ranked[0] || r; if (state.result) selectVenue(card.venue.id); joins = !!state.room; } catch { /* the card still works, with a link to the site */ }
  }
  const { default: qrcode } = await import('./qrcode.js'), qr = qrcode(0, 'M'); qr.addData(joins && state.room ? roomLink() : `${location.origin}/`); qr.make();
  const load = src => new Promise(done => { const im = new Image(), stop = setTimeout(() => done(null), 7000); im.onload = () => { clearTimeout(stop); done(im); }; im.onerror = () => { clearTimeout(stop); done(null); }; im.src = src; });
  const shots = (card.venue.photos || [card.venue.photo]).filter(Boolean).slice(0, 3), faces = state.people.map(p => p.avatar ? load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(avatarSvg(p.avatar).replace('<svg ', '<svg width="96" height="96" '))}`) : null);
  if (shots.length) toast(t('Preparing the card…', '正在准备卡片…'));
  const [photos, avatars] = await Promise.all([Promise.all(shots.map(u => load(`/api/photo?u=${encodeURIComponent(u)}`))), Promise.all(faces)]);
  const canvas = drawPoster(card, qr, joins, photos.filter(Boolean), avatars), url = canvas.toDataURL('image/png');
  $('poster-image').src = url; $('download-poster').href = url; $('download-poster').download = 'where2meet.png'; state.posterCanvas = canvas; $('poster-dialog').showModal();
}
$('copy-poster').addEventListener('click', () => {
  state.posterCanvas?.toBlob(async blob => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); toast(t('Poster copied. Paste it into WeChat.', '海报已复制，可粘贴到微信。')); } catch { toast(t('Copy is not supported here. Download the PNG instead.', '此处不支持复制，请下载图片。')); } });
});

function openLabel(r) {
  const o = r.open || { status: 'unknown' };
  if (o.status === 'open') return `<span class="open-label ok">✓ ${t('Open when you arrive','到店时营业')} · ${t('table unconfirmed','余位待确认')}</span>`;
  if (o.status === 'closing') return `<span class="open-label warn">${t(`Closes ~${o.closesIn} min after you arrive`,`到店后约${o.closesIn}分钟打烊`)}</span>`;
  if (o.status === 'closed') return `<span class="open-label bad">✕ ${t('Closed when you arrive','到店时已打烊')}</span>`;
  return `<span class="unknown-label">${t('Hours and tables unconfirmed','营业与余位待确认')}</span>`;
}

// ---------- Getting home: is there still a metro/bus when the meal ends? ----------
function beijingNow() { return new Date(Date.now() + 8 * 3600e3).toISOString(); }
function defaultLeave(r) {
  const c = state.result.constraints, now = beijingNow();
  const date = c.date || now.slice(0, 10), time = c.time || now.slice(11, 16);
  const [h, m] = time.split(':').map(Number);
  let mins = h * 60 + m + Math.ceil(r.maxSeconds / 60) + 120; // arrive + about 2 hours at the table
  const day = new Date(Date.parse(`${date}T00:00:00Z`) + Math.floor(mins / 1440) * 864e5).toISOString().slice(0, 10);
  mins %= 1440;
  return { date: day, time: `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}` };
}
async function checkHome(r, when) {
  const id = r.venue.id;
  state.home = { id, ...when, loading: true }; renderResults();
  try {
    const out = await api('/api/home', { provider: state.result.provider, from: r.venue.entrance ?? r.venue.point, date: when.date, time: when.time,
      people: state.people.map(p => { const rt = r.routes.find(x => x.participantId === p.id); return { id: p.id, point: p.point, mode: rt?.autoWalk ? 'walking' : p.mode }; }) });
    state.home = { id, ...when, people: out.people };
  } catch (error) { state.home = { id, ...when, error: error.message }; }
  renderResults();
}
function homeHtml(r) {
  const h = state.home; if (!h || h.id !== r.venue.id) return '';
  const link = p => { const a = r.venue.entrance ?? r.venue.point;
    return `https://uri.amap.com/navigation?${new URLSearchParams({ from: `${a[0]},${a[1]},${r.venue.name}`, to: `${p.point[0]},${p.point[1]},${p.name}`, mode: 'bus', policy: '0', src: 'meetpoint', callnative: '1' })}`; };
  const gd = p => state.result.provider === 'live' ? ` <a class="home-link" href="${esc(link(p))}" target="_blank" rel="noopener noreferrer">${t('Last train in Gaode ↗','在高德看末班车 ↗')}</a>` : '';
  const rows = h.loading ? `<p class="after-empty">${t('Checking public transport…','正在查询公共交通…')}</p>` : h.error ? `<p class="after-empty">${esc(h.error)} <button class="text-button retry" data-extra="home-retry">${t('Retry','重试')}</button></p>` :
    h.people.map(x => { const p = state.people.find(q => q.id === x.id); if (!p) return ''; const name = esc(p.name);
      if (x.status === 'transit') return `<div class="home-row"><b>${name}</b><span>${esc(x.lines.join(' → '))} · ${x.minutes} ${t('min','分钟')}${gd(p)}</span></div>`;
      if (x.status === 'walk') return `<div class="home-row"><b>${name}</b><span>${x.minutes} ${t('min walk','分钟步行')}</span></div>`;
      if (x.status === 'none') return `<div class="home-row bad"><b>${name}</b><span>${t('Gaode found no public transport route','高德未找到公共交通路线')}${x.taxiFee ? ` · ${t('taxi','打车')} ~¥${Math.round(x.taxiFee)}` : ''}${gd(p)}</span></div>`;
      if (x.status === 'own') return `<div class="home-row"><b>${name}</b><span>${t('Own way home (walk, bike or car)','自行回家（步行/骑行/驾车）')}</span></div>`;
      return `<div class="home-row"><b>${name}</b><span>${t('Could not check','无法查询')}${gd(p)}</span></div>`; }).join('') + (h.people?.some(x => x.status === 'error') ? `<button class="text-button retry" data-extra="home-retry">${t('Retry','重试')}</button>` : '');
  return `<div class="after-box home-box"><div class="after-title">${t('Route home','回家路线')}</div><label class="home-when">${t('Leave at','离开时间')} <input type="time" id="home-time" value="${esc(h.time)}"></label>${rows}<small class="home-note">${t("Gaode's suggested route for that time. Gaode's open data does not include last-train times, so check them in the Gaode app before you go.",'这是高德对该时间的建议路线。高德开放数据不含末班车时间，出发前请在高德App中确认末班车。')}</small></div>`;
}
document.addEventListener('change', e => {
  if (e.target.id !== 'home-time' || !state.home) return;
  const r = state.result?.ranked.find(x => x.venue.id === state.home.id); if (!r || !/^\d{2}:\d{2}$/.test(e.target.value)) return;
  checkHome(r, { date: state.home.date, time: e.target.value });
});

// ---------- Trust: how MeetPoint decides ----------
$('trust-button').addEventListener('click', () => $('trust-dialog').showModal());
$('trust-strip').addEventListener('click', () => $('trust-dialog').showModal());
function renderTrustStrip() {
  renderLiveInvite(); renderReachButton();
  const d = state.result, el = $('trust-strip');
  if (!d || d.provider !== state.provider || state.busy) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = d.provider === 'live'
    ? t('✓ Live Gaode data · ✓ Checkable rule · ✓ AI numbers checked  ⓘ', '✓ 高德实时数据 · ✓ 规则可检查 · ✓ AI 数字经核对  ⓘ')
    : t('Demo data · not real travel times  ⓘ', '演示数据 · 不是真实用时  ⓘ');
}

// ---------- Live search progress ----------
// The server answers in one request and reports no progress, so this lists what the search does and how long
// it has been running; it never marks a step as finished.
function showProgress(people, places) {
  const routes = people * places, started = Date.now();
  const steps = state.fixed ? [t('Looking up the place', '正在查询这个地点'), t(`Asking Gaode for ${people} people's real trips`, `用高德计算 ${people} 个人的真实路程`), t('Getting everyone ready to go', '准备一起出发')] : [t('Finding good places near the fairest middle point', '在最公平的中间点附近找好地方'), t(`Asking Gaode for ${people} people's real trips`, `用高德计算 ${people} 个人的真实路程`), t('Picking the fairest', '选出最公平的')], ends = [2.5, 2.5 + routes * .4];
  const draw = () => {
    const sec = Math.round((Date.now() - started) / 1000);
    $('results').innerHTML = `<div class="progress-box"><div class="progress-head"><span class="busy-dot"></span>${t('Searching with live Gaode data…', '正在用高德实时数据搜索…')}</div><ol>${steps.map((x, i) => `<li class="${sec >= (ends[i] ?? 1e9) ? 'done' : sec >= (ends[i - 1] ?? 0) ? 'now' : ''}"><span>${sec >= (ends[i] ?? 1e9) ? '✓' : i + 1}</span>${esc(x)}</li>`).join('')}</ol>${sec > 14 ? `<p>${t('Gaode is a little slow right now…', '高德响应稍慢，请再等等…')}</p>` : ''}</div>`;
  };
  draw(); const timer = setInterval(draw, 1000);
  return () => clearInterval(timer);
}
// ---------- One tap to see real Gaode results (for judges landing on the demo) ----------
function renderLiveInvite() {
  const el = $('live-invite'); if (!el) return;
  el.hidden = !(state.provider === 'demo' && state.config?.liveReady && !state.room && !state.busy);
}
$('live-invite')?.addEventListener('click', async () => {
  if (state.busy) return;
  await setProvider('live');
  if (state.provider !== 'live') return;
  applyFilters({ cuisine: '火锅', budget: 150, maxMinutes: null, date: '', time: '' });
  await plan(true);
});

// ---------- Search outcome: what was searched, verified matches, broadening (API contract) ----------
$('cuisine').addEventListener('input', () => { state.widen = false; });
document.addEventListener('click', e => {
  const pick = e.target.closest('.quick-picks [data-pick]'); if (!pick || state.busy) return;
  state.widen = false; $('cuisine').value = pick.dataset.pick; markDirty();
  document.querySelectorAll('.quick-picks .pick').forEach(b => b.classList.toggle('active', b === pick));
});
function needsAlternatives(d) {
  if (d?.smart) return false; // the server already widened and moved the time by itself
  if (!d?.ranked) return false;
  if (!d.ranked.length) return true;
  if (!d.ranked.some(r => r.eligible)) return true;
  const best = d.ranked.find(r => r.eligible) || d.ranked[0];
  return best.maxSeconds !== null && best.maxSeconds > 45 * 60;
}
function outcomeHtml(d) {
  if (d.smart) return smartOutcome(d);
  const label = d.query?.label || d.constraints?.cuisine || '';
  const parts = [];
  if (d.autoAlt) parts.push(`<div class="outcome widened">${esc(d.originalLabel ? t(`Nothing for “${d.originalLabel}” fits everyone well, so these are alternatives nearby.`, `没有适合所有人的“${d.originalLabel}”，以下是附近的替代选择。`) : t('Nothing fits everyone well, so these are alternatives nearby.', '没有特别适合所有人的地点，以下是附近的替代选择。'))}</div>`);
  if (d.query && d.query.exact === false && !d.autoAlt) {
    const act = d.query.domain === 'activity';
    const what = act ? t('other leisure and entertainment places', '其他休闲娱乐场所') : d.query.kind === 'keyword' ? t('other restaurants (never coffee, tea or sweets)', '其他餐厅（不含咖啡、茶饮、甜品）') : t('the same food category', '同一餐饮类别');
    parts.push(`<div class="outcome widened">${esc(act ? t(`Broadened search: showing ${what}. Where2Meet has not verified that these places offer “${label}”.`, `已放宽搜索：显示${what}。约在哪未核实这些地方是否提供“${label}”。`) : t(`Broadened search: showing ${what}. Where2Meet has not verified that these places serve “${label}”.`, `已放宽搜索：显示${what}。约在哪未核实这些地方是否提供“${label}”。`))} <button class="text-button retry" data-widen="0">${t('Back to exact search', '恢复精确搜索')}</button></div>`);
  } else if (d.keywordMiss && label) {
    const wider = d.query?.domain === 'activity' ? t('other leisure and entertainment places', '其他休闲娱乐场所') : d.query?.kind === 'keyword' ? t('other restaurants (never coffee, tea or sweets)', '其他餐厅（不含咖啡、茶饮、甜品）') : t('the same food category', '同一餐饮类别');
    parts.push(`<div class="outcome miss">${esc(t(`No verified matches for “${label}” nearby.`, `附近没有核实匹配“${label}”的地点。`))}<br><small>${esc(t(`Broadening searches ${wider} instead. Those places will not be checked for “${label}”; budget, limits and opening hours still apply.`, `放宽后将搜索${wider}，不再核实是否有“${label}”；预算、时间上限和营业时间仍然生效。`))}</small> <button class="text-button retry" data-widen="1">${t('Broaden the search', '放宽搜索')}</button></div>`);
  }
  const codes = {
    NO_FOOD_MATCH: d.query?.domain === 'activity' ? t('No matching places were found in the searched area.', '搜索范围内没有找到匹配的场所。') : t('No matching food places were found in the searched area.', '搜索范围内没有找到匹配的餐饮场所。'),
    OVER_BUDGET: t('Places were found, but all are over the budget. Raise the budget or clear it.', '找到了地点，但都超出预算。可提高或清除预算。'),
    NO_ROUTES: t('Gaode found no route for at least one friend. Check the starting points and travel modes.', '至少有一位朋友没有高德路线，请检查出发点和出行方式。'),
    NO_ELIGIBLE_PLACE: t('No place fits everyone right now. Open “What can we change?” to see who would need to give a little.', '目前没有满足所有人的地点。打开“可以怎样调整？”看看谁需要让一点。'),
  };
  codes.NONE_IN_REACH_AREA = t('None of the places found lies inside everyone\'s estimated zone. Only a limited shortlist was searched, so this does not prove the area has no places.', '找到的地点都不在所有人的估算范围内。只搜索了有限的候选，不代表该区域没有地点。');
  if (d.code && codes[d.code] && !(d.code === 'NO_FOOD_MATCH' && parts.length)) parts.push(`<div class="outcome code">${esc(codes[d.code])}</div>`);
  return parts.join('');
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-widen]'); if (!b || state.busy) return;
  state.widen = b.dataset.widen === '1'; plan();
});

// ---------- Starting-point search (GET /api/places/suggest; Shanghai only) ----------
// Debounced 400 ms, at least 2 characters, stale requests aborted, and nothing changes until the user picks one.
const placeNames = {};
const starterPoints = {};
function isUnset(p) { const q = starterPoints[p.id]; return Boolean(q && q[0] === p.point[0] && q[1] === p.point[1]); }
function placeLabel(p) { if (isUnset(p)) return `<em>${t('not chosen yet', '还没选')}</em>`; const n = placeNames[p.id]; return n && n.point[0] === p.point[0] && n.point[1] === p.point[1] ? `${esc(n.name)}` : t('a pin on the map','地图上的位置'); }
const suggest = { timer: null, abort: null, results: {} };
document.addEventListener('input', e => {
  const input = e.target.closest('[data-search-person]'); if (!input) return;
  const id = input.dataset.searchPerson, list = document.querySelector(`[data-suggest-for="${CSS.escape(id)}"]`);
  clearTimeout(suggest.timer); suggest.abort?.abort();
  const q = input.value.trim();
  if (q.length < 2) { list.hidden = true; return; }
  suggest.timer = setTimeout(async () => {
    suggest.abort = new AbortController();
    list.hidden = false; list.innerHTML = `<p>${t('Searching…', '搜索中…')}</p>`;
    try {
      const items = await api(`/api/places/suggest?${new URLSearchParams({ q, city: '021', ...(map.center() ? { near: map.center().join(',') } : {}) })}`, null, suggest.abort.signal);
      suggest.results[id] = Array.isArray(items) ? items : [];
      list.innerHTML = suggest.results[id].length
        ? suggest.results[id].map((x, i) => `<button type="button" data-suggest-pick="${i}" data-suggest-person="${esc(id)}"><b>${esc(x.name)}</b><span>${esc(x.address && x.address !== 'Address unavailable' ? x.address : '')}</span></button>`).join('')
        : `<p>${t('No places found in Shanghai.', '上海范围内没有找到。')}</p>`;
    } catch (error) {
      if (error.name === 'AbortError') return;
      list.innerHTML = `<p>${esc(error.message)}</p>`;
    }
  }, 400);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-suggest-pick]');
  if (!b) { if (!e.target.closest('.place-search-wrap')) document.querySelectorAll('.suggest-list').forEach(l => l.hidden = true); return; }
  const id = b.dataset.suggestPerson, item = suggest.results[id]?.[Number(b.dataset.suggestPick)];
  const person = state.people.find(p => p.id === id); if (!item || !person || !canEditPerson(id)) return;
  person.point = item.point; placeNames[id] = { name: item.name, point: item.point };
  roomPush(); renderPeople(); markDirty(); updateMap(true);
  toast(t(`Starting point for ${person.name}: ${item.name}`, `${person.name} 的出发点：${item.name}`));
});

// ---------- Shared reachable zone: Gaode JS API ArrivalRange (metro + bus, up to 60 min) ----------
// Free with the JS API key we already use. Drawn for transit riders only; walking, cycling and driving friends
// are listed as not shown. A place counts as "reachable by everyone shown" only if it lies inside each zone.
function clearReach() {
  map.clearZones('free-transit');
  state.reach = null;
  const note = $('reach-note'); if (note) note.hidden = true;
  const b = $('reach-button'); if (b) b.classList.remove('active');
}
function renderReachButton() {
  const b = $('reach-button'); if (!b) return;
  b.hidden = !(state.result && state.result.provider === 'live' && map.amap && !state.busy && state.people.some(p => p.mode === 'transit'));
}
function reachBadge(r) {
  if (!state.reach?.done) return '';
  return state.reach.inside.has(r.venue.id)
    ? `<div class="reach-badge ok">${t('Inside everyone\'s reach area shown on the map', '在地图上所有人的到达圈内')}</div>`
    : `<div class="reach-badge">${t('Outside at least one reach area', '至少不在一个人的到达圈内')}</div>`;
}
// Gaode "reachcircle" (the request behind AMap.ArrivalRange), through our /_AMapService proxy, which adds the
// security code. Returns polygons as [outer, ...holes], each a list of [lng, lat]. strategy 2 = metro + bus.
const parseRing = text => String(text || '').split(';').map(x => x.split(',').map(Number)).filter(q => q.length === 2 && q.every(Number.isFinite));
async function arrival(point, minutes) {
  const url = `/_AMapService/v3/direction/reachcircle?${new URLSearchParams({ key: state.config.jsKey, location: point.join(','), time: String(minutes), strategy: '2', extensions: 'all', output: 'json', s: 'rsv3', platform: 'JS' })}`;
  const data = await api(url);
  if (data.status !== '1' || !Array.isArray(data.polylines)) throw new Error(data.info || 'reach area unavailable');
  return data.polylines.map(pl => [parseRing(pl.outer), ...(Array.isArray(pl.inners) ? pl.inners : []).map(parseRing)]).filter(poly => poly[0].length >= 3);
}
// Ray casting; a point inside a hole is outside the polygon.
function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const inPolygon = (pt, [outer, ...holes]) => inRing(pt, outer) && !holes.some(h => inRing(pt, h));
async function showReach() {
  if (state.reach) { clearReach(); renderResults(); renderReachButton(); return; }
  const AMap = window.AMap; if (!AMap || !map.amap) return;
  const d = state.result;
  const riders = state.people.filter(p => p.mode === 'transit');
  // Nobody set a limit: use the time the best place really needs, so the shared area means something.
  const needed = Math.min(60, Math.ceil(Math.max(20, ...(d.ranked.find(r => r.maxSeconds !== null)?.routes ?? []).filter(r => riders.some(p => p.id === r.participantId)).map(r => r.durationSeconds / 60)) / 5) * 5);
  const others = state.people.filter(p => p.mode !== 'transit');
  state.reach = { loading: true, inside: new Set(), done: false };
  $('reach-button').classList.add('active');
  const note = $('reach-note'); note.hidden = false; note.textContent = t('Asking Gaode for metro and bus reach areas…', '正在向高德查询地铁公交到达圈…');
  try {
    const zones = await Promise.all(riders.map(async p => {
      const minutes = Math.max(5, Math.min(60, Math.round(p.maxMinutes ?? d.constraints.maxMinutes ?? needed)));
      return { p, minutes, bounds: await arrival(p.point, minutes) };
    }));
    const color = id => colors[state.people.findIndex(x => x.id === id)] || '#1677ff';
    map.showZones({ key: 'free-transit', zones: zones.map(z => ({ personId: z.p.id, color: color(z.p.id), rings: z.bounds })), fit: true });
    const inZone = (pt, z) => z.bounds.some(polygon => inPolygon(pt, polygon));
    for (const r of d.ranked) if (zones.length && zones.every(z => inZone(r.venue.point, z))) state.reach.inside.add(r.venue.id);
    state.reach.done = true; state.reach.loading = false;
    const same = new Set(zones.map(z => z.minutes)).size === 1, count = state.reach.inside.size;
    const who = zones.map(z => same ? z.p.name : t(`${z.p.name} ${z.minutes} min`, `${z.p.name} ${z.minutes} 分钟`)).join(t(', ', '、'));
    note.textContent = (same ? t(`Coloured areas: where each person gets within ${zones[0].minutes} minutes by metro and bus, leaving now.`, `彩色区域：每个人现在出发，乘地铁公交 ${zones[0].minutes} 分钟内能到的地方。`)
      : t(`Coloured areas: where each person gets by metro and bus, leaving now (${who}).`, `彩色区域：每个人现在出发，乘地铁公交能到的地方（${who}）。`))
      + ' ' + (count ? t(`${count} of ${d.ranked.length} places are inside everyone's area.`, `${d.ranked.length} 个地点中有 ${count} 个大家都能到。`) : t('No place on the list is inside everyone\'s area. Give someone a little more time.', '列表里没有大家都能到的地点，可以给某人多留一点时间。'))
      + (others.length ? ' ' + t(`Not drawn: ${others.map(p => p.name).join(', ')} (metro and bus only).`, `未画出：${others.map(p => p.name).join('、')}（仅支持地铁和公交）。`) : '');
    if (phone.matches) { setSheet('peek'); toast(note.textContent); } // the areas are on the map: show it
    renderResults();
  } catch {
    clearReach();
    note.hidden = false; note.textContent = t('Could not get reach areas from Gaode right now.', '暂时无法从高德获取到达圈。');
  }
  renderReachButton();
}
$('reach-button').addEventListener('click', showReach);

// ---------- Phone layout: the map fills the screen; plan and results live in a bottom sheet (like Gaode / Zenly). ----------
// Desktop keeps the three columns. The sheet has three heights: peek (map almost full), half (default), full.
const phone = matchMedia('(max-width: 900px)');
const sheetEl = document.createElement('div');
sheetEl.id = 'sheet'; sheetEl.className = 'sheet'; sheetEl.dataset.state = 'half';
sheetEl.innerHTML = '<div class="sheet-grip" id="sheet-grip" role="button" tabindex="0" aria-label="Resize panel"><i></i></div><div class="strip-note" id="strip-note" hidden></div><div class="place-strip" id="place-strip" aria-label="Places"></div><div class="sheet-body" id="sheet-body"></div>';
document.body.appendChild(sheetEl);
const sheetBody = sheetEl.querySelector('#sheet-body');
const TAB_H = 62;
const ev = { on: false, filter: 'all', key: null };
const sheetHeights = { peek: () => ev.on ? 26 : hasResult() ? 214 + ($('strip-note').hidden ? 0 : 38) : 84, half: () => stepHeight(), full: () => innerHeight - 70 - TAB_H };
function sheetPx(state = sheetEl.dataset.state) { const h = sheetHeights[state]; return typeof h === 'function' ? h() : h; }
function layoutForPhone() {
  const main = document.querySelector('main.workspace'), plan = $('plan-section'), places = $('places-section'), mapSec = $('map-section');
  if (phone.matches) { sheetBody.append(plan, places); sheetEl.hidden = false; document.body.classList.add('phone'); setSheet(sheetEl.dataset.state, true); }
  else { main.insertBefore(plan, mapSec); main.append(places); sheetEl.hidden = true; document.body.classList.remove('phone'); map.pad = null; sheetEl.style.removeProperty('height'); }
  requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); map.amap?.resize?.(); });
}
function hasResult() { return document.body.classList.contains('has-result'); }
function setHasResult(on) {
  if (hasResult() === on) return;
  document.body.classList.toggle('has-result', on);
  if (phone.matches && sheetEl.dataset.state === 'peek') setSheet('peek', true);
}
function setSheet(state, silent) {
  const changed = sheetEl.dataset.state !== state;
  sheetEl.dataset.state = state; sheetEl.style.height = `${sheetPx(state)}px`;
  document.body.dataset.sheet = state; document.documentElement.style.setProperty('--sheet-h', `${sheetPx(state) + (phone.matches ? TAB_H : 0)}px`);
  // Gaode wants [top, bottom, left, right]. A full sheet covers the map, so frame it as if the sheet were half open.
  map.pad = phone.matches ? [84, Math.min(sheetPx(state === 'full' ? 'half' : state), innerHeight * .46) + 34, 40, 40] : null; markTab();
  if (state === 'peek' && !silent) sheetBody.scrollTop = hasResult() ? $('places-section').offsetTop - 8 : 0; // never a half-cut line
  if (!silent) requestAnimationFrame(() => { map.amap?.resize?.(); if (changed && state !== 'full' && !map.moved && !ev.on) updateMap(true); });
}
// Old tab names still work: plan = half, map = peek, places = full.
function setTab(tab) {
  if (!phone.matches) return;
  if (tab === 'map') setSheet('peek');
  else if (tab === 'places') { setSheet('half'); requestAnimationFrame(() => { sheetBody.scrollTo({ top: $('places-section').offsetTop - 8, behavior: 'smooth' }); }); }
  else { setSheet('half'); sheetBody.scrollTo({ top: 0, behavior: 'smooth' }); }
}
// After a search, show the results in the sheet while the route is drawn on the map above.
window.showPlacesTab = () => { if (phone.matches) setTab('places'); };
$('sheet-grip').addEventListener('click', () => setSheet({ peek: 'half', half: 'full', full: 'peek' }[sheetEl.dataset.state]));
{ // drag the grip to resize, then snap to the nearest height
  let startY = 0, startH = 0, dragging = false;
  const grip = $('sheet-grip');
  grip.addEventListener('pointerdown', e => { dragging = true; startY = e.clientY; startH = sheetEl.getBoundingClientRect().height; grip.setPointerCapture(e.pointerId); sheetEl.classList.add('dragging'); });
  grip.addEventListener('pointermove', e => { if (!dragging) return; const h = Math.max(sheetPx('peek'), Math.min(sheetPx('full'), startH + startY - e.clientY)); sheetEl.style.height = `${h}px`; document.documentElement.style.setProperty('--sheet-h', `${h}px`); });
  const end = e => {
    if (!dragging) return; dragging = false; sheetEl.classList.remove('dragging');
    const h = sheetEl.getBoundingClientRect().height, moved = Math.abs(e.clientY - startY);
    if (moved < 6) return; // a tap: the click handler cycles
    const best = ['peek', 'half', 'full'].sort((a, b) => Math.abs(sheetPx(a) - h) - Math.abs(sheetPx(b) - h))[0];
    setSheet(best); grip.dataset.dragged = '1'; setTimeout(() => { delete grip.dataset.dragged; }, 50);
  };
  grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
  grip.addEventListener('click', e => { if (grip.dataset.dragged) e.stopImmediatePropagation(); }, true);
}
phone.addEventListener('change', layoutForPhone);
addEventListener('resize', () => { if (phone.matches) setSheet(sheetEl.dataset.state, true); });
layoutForPhone();
document.getElementById('goto-map')?.addEventListener('click', () => setTab('map'));
// Typing in the sheet while it is small opens it, so the keyboard never hides the field.
sheetBody.addEventListener('focusin', e => { if (sheetEl.dataset.state === 'peek' && e.target.matches('input,textarea,select')) setSheet('half'); });

// ---------- Friends: saved friend list with opt-in live location (see server/friends.ts) ----------
const FRIEND_KEY = 'w2m-friend';
function friendAvatar(f) {
  const av = f.avatar ? avatarSvg(f.avatar) : '';
  return `<span class="f-avatar ${f.live ? 'live' : ''} ${av ? 'has-av' : ''}">${av || esc([...f.name][0]?.toUpperCase() || '?')}</span>`;
}
function avatarPicker(current) {
  const own = facePick(current) ? current : null, option = id => `<button type="button" class="av-opt ${id === current ? 'on' : ''}" data-avatar="${id}" role="radio" aria-checked="${id === current}">${avatarSvg(id)}</button>`;
  return `<div class="av-grid" role="radiogroup" aria-label="${t('Choose an avatar', '选择头像')}">${own ? option(own) : ''}${AVATAR_IDS.slice(0, own ? 11 : 12).map(option).join('')}</div><button type="button" class="av-make" data-avatar-make="${own || ''}">${avatarSvg(own || 'x1310215')}<span>${own ? t('Change my face', '修改我的头像') : t('Make my own face', '捏一个自己的头像')}</span></button>`;
}
const faceDialog = document.createElement('dialog'); faceDialog.className = 'friends-dialog face-dialog'; document.body.append(faceDialog);
function openFace(grid, from) {
  const names = { skin: t('Skin', '肤色'), style: t('Hair', '发型'), hair: t('Colour', '发色'), extra: t('Extras', '配饰'), mood: t('Mood', '表情'), shirt: t('Clothes', '衣服'), bg: t('Background', '背景') }, colour = new Set(['skin', 'hair', 'shirt', 'bg']);
  const pick = facePick(from) || Object.fromEntries(Object.keys(FACE).map(k => [k, Math.floor(Math.random() * FACE[k].length)])); let row = 'style';
  const draw = () => { faceDialog.innerHTML = `<div class="dialog-heading"><div><h2>${t('My face', '我的头像')}</h2></div><button type="button" class="close-button" data-face="close" aria-label="${t('Close', '关闭')}">×</button></div>
    <div class="face-top"><div class="face-big">${avatarSvg(faceId(pick))}</div><button type="button" class="face-dice" data-face="dice">${t('Surprise me', '随机一个')}</button></div>
    <div class="face-tabs">${Object.keys(FACE).map(k => `<button type="button" data-face-row="${k}" class="${k === row ? 'on' : ''}">${names[k]}</button>`).join('')}</div>
    <div class="face-options ${colour.has(row) ? 'colours' : ''}">${FACE[row].map((v, i) => `<button type="button" data-face-pick="${i}" class="${pick[row] === i ? 'on' : ''}" aria-label="${names[row]} ${i + 1}" ${colour.has(row) ? `style="background:${v}"` : ''}>${colour.has(row) ? '' : avatarSvg(faceId({ ...pick, [row]: i }))}</button>`).join('')}</div>
    <button type="button" class="primary-button" data-face="save">${t('Use this face', '就用这个')}</button>`; };
  faceDialog.onclick = event => {
    const b = event.target.closest('button'); if (!b) return;
    if (b.dataset.face === 'close') return faceDialog.close();
    if (b.dataset.face === 'dice') for (const k in FACE) pick[k] = Math.floor(Math.random() * FACE[k].length);
    if (b.dataset.faceRow) row = b.dataset.faceRow;
    if (b.dataset.facePick) pick[row] = Number(b.dataset.facePick);
    if (b.dataset.face === 'save') { faceDialog.close(); const x = document.createElement('button'); x.type = 'button'; x.hidden = true; x.dataset.avatar = faceId(pick); grid.append(x); x.click(); return; } // saved exactly like a ready-made one
    draw();
  };
  draw(); faceDialog.showModal();
}
document.addEventListener('click', event => { const b = event.target.closest('[data-avatar-make]'); if (b) { event.preventDefault(); openFace(b.previousElementSibling, b.dataset.avatarMake); } });
const FRIEND_COLOR = '#0f766e';
const friends = { recovery: null, draftAvatar: null, planned: {}, invites: [], id: null, token: null, me: null, list: [], at: 0, watchId: null, lastSent: 0, lastPoint: null, myPoint: null, pending: null, error: '', busy: false, endTimer: null };
const fsvg = d => `<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
try { const saved = JSON.parse(localStorage.getItem(FRIEND_KEY) || 'null'); if (saved?.id && saved?.token) { friends.id = saved.id; friends.token = saved.token; } } catch {}
$('friends-button').setAttribute('aria-label', t('Friends', '好友')); $('friends-button').title = t('Friends', '好友');
function fMetres(a, b) { const r = Math.PI / 180, x = (b[0] - a[0]) * r * Math.cos((a[1] + b[1]) / 2 * r), y = (b[1] - a[1]) * r; return Math.round(Math.hypot(x, y) * 6371000); }
function fDistance(m) { return m < 950 ? t(`${Math.round(m / 10) * 10} m`, `${Math.round(m / 10) * 10} 米`) : t(`${(m / 1000).toFixed(1)} km`, `${(m / 1000).toFixed(1)} 公里`); }
function friendHeaders() { return friends.id ? { 'X-Friend-Id': friends.id, 'X-Friend-Token': friends.token } : {}; }
async function friendCall(method, path, body) {
  const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json', ...friendHeaders() }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data; try { data = await response.json(); } catch { throw new Error(t('Invalid server response.', '服务器响应格式有误。')); }
  if (!response.ok) { const error = new Error(data.error || t('Request failed.', '请求失败。')); error.code = data.code; throw error; }
  return data;
}
function friendApply(data) {
  if (data.token) { friends.id = data.me.id; friends.token = data.token; try { localStorage.setItem(FRIEND_KEY, JSON.stringify({ id: friends.id, token: friends.token })); } catch {} }
  friends.me = data.me; friends.list = data.friends; friends.at = Date.now(); friends.error = '';
  friends.invites = data.invites || []; friends.requests = data.requests || [];
  { const p0 = state.people[0]; if (p0 && !state.room) { if (p0.name === t('You', '你') || p0.name === t('Me', '我')) p0.name = friends.me.name; p0.avatar = friends.me.avatar || null; renderPeople(); updateMap(); } }
  $('friends-dot').hidden = !friends.list.some(f => f.live) && !friends.invites.length && !friends.requests.length;
  drawLive(); renderFriendBar(); renderInviteBanner();
}
async function friendsRefresh(quiet) {
  if (!friends.id) return;
  try { friendApply(await friendCall('GET', '/api/friends/me')); }
  catch (error) {
    if (error.code === 'FRIEND_AUTH') { friendsForget(); }
    else if (!quiet) friends.error = error.message;
  }
  if ($('friends-dialog').open && document.activeElement?.id !== 'f-rename') renderFriendsDialog();
}
function friendsForget() {
  endFriendWatch(); try { localStorage.removeItem(FRIEND_KEY); } catch {}
  friends.id = friends.token = friends.me = null; friends.list = []; friends.invites = []; $('friends-dot').hidden = true; drawLive(); renderFriendBar(); renderInviteBanner();
}
function friendSharing() { return friends.watchId !== null; }
function endFriendWatch() { if (friends.watchId !== null) navigator.geolocation.clearWatch(friends.watchId); friends.watchId = null; clearTimeout(friends.endTimer); }
async function friendsShareStart() {
  if (!navigator.geolocation) { toast(t('This browser cannot share location.', '此浏览器无法共享位置。')); return; }
  friends.lastSent = 0; friends.lastPoint = null;
  friends.watchId = navigator.geolocation.watchPosition(friendPosition, error => {
    if (error.code === 1) { endFriendWatch(); toast(t('Location is blocked. Allow it for this site in your browser settings.', '位置权限被拒绝。请在浏览器设置中允许本网站使用位置。')); renderFriendsDialog(); }
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
  friends.endTimer = setTimeout(() => friendsShareStop(true), 2 * 60 * 60 * 1000);
  renderFriendsDialog();
}
async function friendPosition(position) {
  const point = wgsToGcj(position.coords.longitude, position.coords.latitude);
  friends.myPoint = point;
  const now = Date.now(), moved = friends.lastPoint ? fMetres(friends.lastPoint, point) : Infinity;
  if (friends.lastSent && ((now - friends.lastSent < 15000) || (now - friends.lastSent < 60000 && moved < 25))) return;
  if (friends.busy) return; friends.busy = true;
  try { friendApply(await friendCall('POST', '/api/friends/live', { point, accuracy: Math.round(position.coords.accuracy || 0) })); friends.lastSent = Date.now(); friends.lastPoint = point; }
  catch (error) {
    if (error.code === 'FRIEND_AUTH' || error.code === 'LIVE_OUTSIDE') { endFriendWatch(); toast(error.message); }
  } finally { friends.busy = false; if ($('friends-dialog').open) renderFriendsDialog(); }
}
async function friendsShareStop(auto) {
  endFriendWatch();
  try { if (friends.id) friendApply(await friendCall('DELETE', '/api/friends/live')); } catch {}
  toast(auto ? t('Sharing ended after 2 hours.', '已满 2 小时，位置共享已结束。') : t('Location sharing stopped.', '已停止共享位置。'));
  renderFriendsDialog();
}
function friendLink() { return `${location.origin}/?friend=${friends.me.code}&lang=${document.documentElement.lang === 'zh-CN' ? 'zh' : 'en'}`; }
function friendStatus(f) {
  if (!f.live) return `<span class="f-sub">${t('Not sharing right now', '当前未共享位置')}</span>`;
  const ago = f.live.secondsAgo + Math.round((Date.now() - friends.at) / 1000);
  const away = friends.myPoint ? ` · ${fDistance(fMetres(friends.myPoint, f.live.point))} ${t('from you', '距你')}` : '';
  return `<span class="f-sub live">${t('Live', '实时')} · ${agoText(ago)}${away}</span>`;
}
function renderFriendsDialog() {
  const dlg = $('friends-dialog');
  const head = `<div class="dialog-heading"><div><h2>${friends.me ? t('Friends', '好友') : dlg.dataset.from === 'chat' ? t('Chat with friends', '和好友聊天') : t('Your profile', '你的资料')}</h2></div><button class="close-button" data-close="friends-dialog" aria-label="${t('Close', '关闭')}">×</button></div>`;
  let body = '';
  if (!friends.me) {
    body = `<p>${t('Choose a name and add friends to plan and chat together. Your location stays off until you switch it on yourself.', '起个名字，加好友，一起约见和聊天。位置共享默认关闭，只有你自己能打开。')}</p>
      <label class="f-label">${t('Pick an avatar', '选一个头像')}</label>${avatarPicker(friends.draftAvatar)}
      <label>${t('Your name', '你的名字')}<input id="f-name" maxlength="24" autocomplete="off" placeholder="${t('What friends call you', '朋友怎么称呼你')}"></label>
      ${friends.pending ? `<p class="f-note">${t(`After this you can add ${esc(friends.pending.name)}.`, `完成后即可添加 ${esc(friends.pending.name)}。`)}</p>` : ''}
      <button class="primary-button" id="f-start">${t('Create my profile', '创建资料')}</button>${friends.error ? `<p class="f-error">${esc(friends.error)}</p>` : ''}`;
  } else {
    const me = friends.me, sharing = friendSharing() || me.sharing;
    const pending = friends.pending ? `<div class="f-card f-pending"><b>${t(`Add ${esc(friends.pending.name)} as a friend?`, `把 ${esc(friends.pending.name)} 加为好友？`)}</b><span class="f-sub">${t('You can then meet and chat. Your location stays off until you switch it on.', '添加后就能约见和聊天。位置共享默认关闭，由你决定。')}</span><div class="f-actions"><button class="primary-button" id="f-accept">${t('Add friend', '添加好友')}</button><button class="chip-button" id="f-decline">${t('Not now', '以后再说')}</button></div></div>` : '';
    const share = `<div class="f-card"><div class="f-row"><div><b>${t('Share my location with friends', '向好友共享我的位置')}</b><span class="f-sub">${sharing ? t(`On · ends in ${me.sharing?.endsInMinutes ?? 120} min`, `已开启 · ${me.sharing?.endsInMinutes ?? 120} 分钟后结束`) : t('Off. Only friends can see it, for up to 2 hours.', '未开启。仅好友可见，最长 2 小时。')}</span></div>
      <button class="${sharing ? 'chip-button on' : 'primary-button small'}" id="f-share">${sharing ? t('Stop', '停止') : t('Start sharing', '开始共享')}</button></div></div>`;
    const asks = (friends.requests || []).map(r => `<div class="f-friend f-ask">${friendAvatar(r)}<div class="f-info"><b>${esc(r.name)}</b><span class="f-sub">${t('wants to be your friend', '想加你为好友')}</span></div><button class="chip-button strong" data-f-yes="${esc(r.id)}">${t('Accept', '接受')}</button><button class="chip-button" data-f-no="${esc(r.id)}">${t('Decline', '拒绝')}</button></div>`).join('');
    const num = String(me.number || '······').replace(/^(...)/, '$1 ');
    const add = `<div class="f-add"><b>${t('Add a friend', '添加好友')}</b>
      <form class="f-num" id="f-num-form"><input id="f-num" inputmode="numeric" autocomplete="off" maxlength="9" placeholder="${t('6-digit number', '好友的 6 位号码')}" aria-label="${t("Friend's number", '好友号码')}" value="${esc(friends.draftNumber || '')}"><button class="primary-button small" type="submit">${t('Add', '添加')}</button></form>
      <div class="f-mine"><div><span class="f-sub">${t('Your number', '你的号码')}</span><strong>${num}</strong></div><button class="chip-button" id="f-copy-num">${t('Copy', '复制')}</button><button class="chip-button ${friends.qr ? 'on' : ''}" id="f-qr" aria-expanded="${!!friends.qr}">${t('QR code', '二维码')}</button></div>
      ${friends.qr ? `<div class="f-qr">${friends.qr}<span class="f-sub">${t('Your friend scans this with WeChat or the camera.', '让好友用微信或相机扫一扫。')}</span></div>` : ''}</div>`;
    const rows = friends.list.length ? friends.list.map(f => `<div class="f-friend" data-fid="${esc(f.id)}">${friendAvatar(f)}<div class="f-info"><b>${esc(f.name)}</b>${friendStatus(f)}</div>
      <button class="chip-button strong" data-f-plan="${esc(f.id)}">${f.meet ? t('Open chat', '打开聊天') : t('Meet', '约见')}</button>${f.live ? `<button class="chip-button" data-f-map="${esc(f.id)}">${t('Show', '查看')}</button>` : ''}<button class="icon-button f-remove" data-f-remove="${esc(f.id)}" aria-label="${t('Remove', '移除')} ${esc(f.name)}">×</button></div>`).join('')
      : `<p class="f-empty">${t('No friends yet. Tell each other your numbers, or scan the QR code.', '还没有好友。互报号码，或扫二维码即可添加。')}</p>`;
    body = `${pending}${asks}${add}<div class="f-list">${rows}</div>${share}
      <details class="f-more"><summary>${t('Invite with a link', '用链接邀请')}</summary><div class="f-card"><span class="f-sub">${t('For friends who are far away. Anyone who opens this link can add you.', '适合不在身边的朋友。打开此链接的人可以添加你。')}</span>
      <div class="f-actions"><button class="chip-button" id="f-copy">${t('Copy friend link', '复制好友链接')}</button>${navigator.share ? `<button class="chip-button" id="f-send">${t('Send', '发送')}</button>` : ''}<button class="chip-button" id="f-reset">${t('Reset link', '重置链接')}</button><button class="chip-button" id="f-room">${t('Link for one meetup, no account', '单次见面链接，无需注册')}</button></div></div></details>
      <details class="f-more"><summary>${t('Your profile', '我的资料')}</summary>${avatarPicker(me.avatar)}
        <div class="f-card f-recovery"><b>${t('Recovery code', '恢复码')}</b><span class="f-sub">${t('Use it to get your profile back on a new phone or after clearing the browser.', '换手机或清除浏览器数据后，用它找回你的资料。')}</span>${friends.recovery ? `<div class="gate-code">${esc(friends.recovery)}</div><span class="f-sub">${t('Save it now. Showing a new code cancels the old one.', '请现在保存。生成新码后旧码失效。')}</span>` : ''}<div class="f-actions"><button class="chip-button" id="f-recovery">${t('Show a new recovery code', '生成新的恢复码')}</button></div></div><label>${t('Name', '名字')}<input id="f-rename" maxlength="24" value="${esc(me.name)}"></label><div class="f-actions"><button class="chip-button" id="f-save-name">${t('Save name', '保存名字')}</button><button class="chip-button danger" id="f-delete">${t('Delete my profile', '删除我的资料')}</button></div></details>
      ${friends.error ? `<p class="f-error">${esc(friends.error)}</p>` : ''}`;
  }
  const typing = document.activeElement?.id === 'f-num' && dlg.contains(document.activeElement);
  dlg.innerHTML = head + body;
  if (typing) { const n = $('f-num'); n?.focus(); n?.setSelectionRange(n.value.length, n.value.length); }
}
async function friendAction(work) {
  try { friends.error = ''; await work(); } catch (error) { friends.error = error.message; if (error.code === 'FRIEND_AUTH') friendsForget(); }
  renderFriendsDialog();
}
$('friends-dialog').addEventListener('input', event => { if (event.target.id === 'f-num') friends.draftNumber = event.target.value; });
$('friends-dialog').addEventListener('submit', event => {
  if (event.target.id !== 'f-num-form') return; event.preventDefault();
  friendAction(async () => {
    const number = $('f-num').value.replace(/\D/g, '');
    if (number.length !== 6) throw new Error(t('A friend number has 6 digits.', '好友号码是 6 位数字。'));
    const d = await friendCall('POST', '/api/friends/request', { number }); friendApply(d); friends.draftNumber = '';
    toast(d.result === 'connected' ? t('You are friends now.', '你们已成为好友。') : d.result === 'already' ? t('You are already friends.', '你们已经是好友了。') : t('Request sent. You are connected when they accept.', '请求已发送，对方接受后即成为好友。'));
  });
});
$('friends-dialog').addEventListener('click', event => {
  const el = event.target.closest('button'); if (!el) return;
  if (el.dataset.fYes || el.dataset.fNo) return friendAction(async () => { friendApply(await friendCall('POST', '/api/friends/answer', { id: el.dataset.fYes || el.dataset.fNo, accept: Boolean(el.dataset.fYes) })); if (el.dataset.fYes) toast(t('You are friends now.', '你们已成为好友。')); });
  if (el.id === 'f-copy-num') return friendAction(async () => { await navigator.clipboard.writeText(friends.me.number); toast(t('Number copied.', '号码已复制。')); });
  if (el.id === 'f-qr') return friendAction(async () => {
    if (friends.qr) { friends.qr = null; return; }
    const { default: qrcode } = await import('./qrcode.js'); const q = qrcode(0, 'M'); q.addData(friendLink()); q.make(); friends.qr = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
  });
  const id = el.id, fid = el.dataset.fPlan || el.dataset.fMap || el.dataset.fRemove;
  if (el.dataset.close) { $(el.dataset.close).close(); return; }
  if (el.dataset.avatar) {
    if (!friends.me) { const typed = $('f-name')?.value || ''; friends.draftAvatar = el.dataset.avatar; renderFriendsDialog(); if ($('f-name')) $('f-name').value = typed; return; }
    return friendAction(async () => { friendApply(await friendCall('PUT', '/api/friends/me', { avatar: el.dataset.avatar })); });
  }
  if (id === 'f-start') return friendAction(async () => {
    const name = $('f-name').value.trim(); if (!name) throw new Error(t('Enter your name first.', '请先输入名字。'));
    friendApply(await friendCall('POST', '/api/friends', { name, avatar: friends.draftAvatar }));
    if (friends.pending?.code) await friendsLookupPending();
  });
  if (id === 'f-accept') return friendAction(async () => { friendApply(await friendCall('POST', '/api/friends/add', { code: friends.pending.code })); toast(t(`${friends.pending.name} is now your friend.`, `已添加 ${friends.pending.name} 为好友。`)); friends.pending = null; });
  if (id === 'f-decline') { friends.pending = null; return renderFriendsDialog(); }
  if (id === 'f-share') return friendSharing() || friends.me?.sharing ? friendsShareStop(false) : friendsShareStart();
  if (id === 'f-room') { $('friends-dialog').close(); $('invite-button').click(); return; }
  if (id === 'f-copy') return friendAction(async () => { await navigator.clipboard.writeText(friendLink()); toast(t('Invite link copied.', '邀请链接已复制。')); });
  if (id === 'f-send') return navigator.share({ title: 'Where2Meet', text: t(`Add me on Where2Meet, ${friends.me.name}`, `在约在哪加我为好友：${friends.me.name}`), url: friendLink() }).catch(() => {});
  if (id === 'f-reset') return friendAction(async () => { friendApply(await friendCall('POST', '/api/friends/code')); toast(t('New invite link ready. The old one no longer works.', '已生成新链接，旧链接失效。')); friends.qr = null; });
  if (id === 'f-recovery') return friendAction(async () => { const d = await friendCall('POST', '/api/friends/recovery'); friends.recovery = d.recovery; friendApply(d); });
  if (id === 'f-save-name') return friendAction(async () => { friendApply(await friendCall('PUT', '/api/friends/me', { name: $('f-rename').value })); toast(t('Name saved.', '名字已保存。')); });
  if (id === 'f-delete') { if (!confirm(t('Delete your Friends profile? Your friends will no longer see you.', '删除你的好友资料？好友将无法再看到你。'))) return; return friendAction(async () => { endFriendWatch(); await friendCall('DELETE', '/api/friends/me'); friendsForget(); }); }
  if (el.dataset.fRemove) return friendAction(async () => { const f = friends.list.find(x => x.id === fid); if (!confirm(t(`Remove ${f?.name || 'this friend'}?`, `移除 ${f?.name || '该好友'}？`))) return; friendApply(await friendCall('DELETE', `/api/friends/remove/${encodeURIComponent(fid)}`)); });
  if (el.dataset.fMap) { const f = friends.list.find(x => x.id === fid); if (f?.live) { $('friends-dialog').close(); setTab('map'); map.focusPoint?.(f.live.point); } return; }
  if (el.dataset.fPlan) { $('friends-dialog').close(); return friendMeet(fid); }
});
async function friendsLookupPending() {
  const code = friends.pending?.code; if (!code) return;
  try { friends.pending.name = (await friendCall('GET', `/api/friends/lookup/${encodeURIComponent(code)}`)).name; }
  catch (error) { friends.pending = null; friends.error = error.message; }
}
$('friends-button').addEventListener('click', async () => {
  friends.error = ''; renderFriendsDialog(); $('friends-dialog').showModal();
  await friendsRefresh(); renderFriendsDialog();
});
// An invite link opens the dialog and asks before adding anyone.
(async () => {
  const code = new URLSearchParams(location.search).get('friend'); if (!code) return;
  friends.pending = { code, name: '…' };
  await friendsLookupPending();
  if (friends.id) await friendsRefresh(true);
  history.replaceState(null, '', location.pathname + (new URLSearchParams(location.search).get('lang') ? `?lang=${new URLSearchParams(location.search).get('lang')}` : ''));
  if (friends.pending && friends.me && !document.getElementById('gate')) { renderFriendsDialog(); $('friends-dialog').showModal(); } else if (friends.error) toast(friends.error);
})();
// Keep friends fresh while the page is visible.
setInterval(() => { if (friends.id && document.visibilityState === 'visible') friendsRefresh(true); }, 8000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (friends.id) friendsRefresh(true); chatPoll(); roomPoll(); } });
if (friends.id) friendsRefresh(true);

// ---------- Plan together: tap a friend, we make the room for you and ask them to join ----------
function myLocation() {
  return new Promise(resolve => {
    if (friends.myPoint) return resolve(friends.myPoint);
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      pos => { friends.myPoint = wgsToGcj(pos.coords.longitude, pos.coords.latitude); resolve(friends.myPoint); },
      () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  });
}
async function enterFriendMeet(f) {
  const id = f.meet?.roomId; let saved = null; try { saved = id && JSON.parse(localStorage.getItem(roomKey(id)) || 'null'); } catch {}
  if (!saved?.token) {
    const data = await friendCall('POST', '/api/friends/meet', { friendId: f.id });
    if (!data.room) return false;
    saved = { token: data.token, me: data.me, owner: false };
    try { localStorage.setItem(roomKey(data.room.id), JSON.stringify(saved)); } catch {}
    state.room = { id: data.room.id, token: saved.token, me: saved.me, owner: false, version: 0, data: null, pending: false };
    state.activePerson = saved.me; await applyRoom(data.room);
  } else await loadRoom(id);
  if (!state.room) return false;
  const lang = new URLSearchParams(location.search).get('lang'); history.replaceState(null, '', `?room=${state.room.id}${lang ? `&lang=${lang}` : ''}`);
  setTab('plan'); friendsRefresh(true); return true;
}
async function friendMeet(friendId) {
  const f = friends.list.find(x => x.id === friendId);
  if (!f) return;
  if (state.example) endExample();
  // One meetup and one chat per pair of friends, whoever taps first.
  if (f.meet && state.room?.id === f.meet.roomId) { openChat(); return; }
  try { if (await enterFriendMeet(f)) { openChat(); return; } } catch (error) { toast(error.message); return; }
  if (state.room && !state.room.owner) { toast(t('Only the person who started this meetup can add friends.', '只有发起人可以添加好友。')); return; }
  if (state.people.some(p => p.id === friends.planned[friendId])) { toast(t(`${f.name} is already in this plan.`, `${f.name} 已在行程中。`)); return; }
  if (state.people.length >= 5) { toast(t('The plan is full (5 people).', '行程人数已满（最多 5 人）。')); return; }
  toast(t('Setting up your meetup…', '正在创建行程…'));
  const mine = await myLocation();
  const friendPerson = { id: `f${Date.now().toString(36)}`, name: f.name, point: f.live ? f.live.point : [Number((121.4737 + state.people.length * .004).toFixed(6)), 31.2304], mode: 'transit', ...(f.avatar ? { avatar: f.avatar } : {}) };
  if (!f.live) starterPoints[friendPerson.id] = [...friendPerson.point]; // they choose their own start when they join
  friends.planned[friendId] = friendPerson.id;
  if (!state.room) {
    const me = { ...state.people[0], name: friends.me?.name || state.people[0].name, ...(mine ? { point: mine } : {}) };
    const untouched = state.people.every(p => isUnset(p));
    state.people = untouched ? [me, friendPerson] : [{ ...me }, ...state.people.slice(1), friendPerson].slice(0, 5);
    state.activePerson = me.id;
  } else state.people.push(friendPerson);
  try {
    renderPeople(); markDirty(); updateMap(true);
    await ensureRoom(); roomPush(); await flushRoomPush().catch(() => {});
    const target = friendPerson;
    const answer = await friendCall('POST', '/api/friends/invite', { roomId: state.room.id, claims: { [friendId]: target.id }, me: state.room.me });
    friendApply(answer);
    if (answer.join) { if (await enterFriendMeet(f)) { openChat(); toast(t(`${f.name} had just started this meetup, so you are in it together.`, `${f.name} 刚刚发起了这次见面，你们已在一起。`)); return; } }
    setTab('plan');
    toast(mine
      ? t(`${f.name} was asked to join. Choose what you feel like and tap Find.`, `已邀请 ${f.name} 加入。选好想吃什么，点“寻找见面地点”。`)
      : t(`${f.name} was asked to join. Set your own start (tap the location button) and search.`, `已邀请 ${f.name} 加入。请先设置你自己的出发点再搜索。`));
  } catch (error) { toast(error.message); }
}
function renderInviteBanner() {
  const box = $('invite-banner'), inv = friends.invites?.[friends.invites.length - 1];
  if (!inv || state.room?.id === inv.roomId) {
    // A friend wrote in a meetup that is not open on this phone.
    const f = friends.list.find(x => x.meet?.last && !x.meet.last.mine && x.meet.roomId !== state.room?.id && x.meet.roomId !== new URLSearchParams(location.search).get('room') && x.meet.last.id > seenMessage(x.meet.roomId));
    box.hidden = !f; if (!f) return;
    box.innerHTML = `<div><b>${esc(f.name)}</b> ${esc(f.meet.last.text.slice(0, 90))}</div><div class="f-actions"><button class="primary-button small" id="msg-open">${t('Open chat', '打开聊天')}</button></div>`;
    $('msg-open').onclick = () => friendMeet(f.id); return;
  }
  box.hidden = false;
  box.innerHTML = `<div><b>${esc(inv.from)}</b> ${t('invited you to plan a meetup', '邀请你一起规划见面')}</div><div class="f-actions"><button class="primary-button small" id="inv-join">${t('Join', '加入')}</button><button class="chip-button" id="inv-no">${t('Not now', '以后再说')}</button></div>`;
  $('inv-join').onclick = async () => {
    box.hidden = true;
    const from = friends.list.find(f => f.meet?.roomId === inv.roomId);
    if (from) { try { if (await enterFriendMeet(from)) { friendCall('POST', '/api/friends/invite/dismiss', { id: inv.id }).catch(() => {}); if (state.room?.data?.chat?.length) openChat(); return; } } catch (error) { toast(error.message); } }
    try { friendApply(await friendCall('POST', '/api/friends/invite/dismiss', { id: inv.id })); } catch {}
    await loadRoom(inv.roomId);
    { const lang = new URLSearchParams(location.search).get('lang'); history.replaceState(null, '', `?room=${inv.roomId}${lang ? `&lang=${lang}` : ''}`); }
    if (state.room && !state.room.token) { await joinRoom({ claim: inv.personId }); if (!state.room?.token) openJoin(state.room.data); }
    setTab('plan');
  };
  $('inv-no').onclick = async () => { box.hidden = true; try { friendApply(await friendCall('POST', '/api/friends/invite/dismiss', { id: inv.id })); } catch {} };
}
// Friend bubbles over the map (like Zenly): tap one to see them and plan together.
function renderFriendBar() {
  const bar = $('friend-bar'); if (!bar) return;
  if (!friends.me) { bar.innerHTML = `<button class="fb-add" id="fb-open" aria-label="${t('Friends', '好友')}">${fsvg('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M19 8v6M16 11h6"/>')}</button>`; return; }
  bar.innerHTML = friends.list.map(f => `<button class="fb-friend ${f.live ? 'live' : ''}" data-fb="${esc(f.id)}" title="${esc(f.name)}">${friendAvatar(f)}<small>${esc(f.name)}</small></button>`).join('')
    + `<button class="fb-add" id="fb-open" aria-label="${t('Friends', '好友')}">${fsvg('<path d="M12 5v14M5 12h14"/>')}</button>`;
}
$('friend-bar').addEventListener('click', event => {
  if (event.target.closest('#fb-open')) { $('friends-button').click(); return; }
  const b = event.target.closest('[data-fb]'); if (b) showFriendCard(b.dataset.fb);
});
const FRIEND_MODES = () => [['walking', t('Walk', '步行')], ['transit', t('Transit', '公交')], ['bicycling', t('Bike', '骑行')], ['moped', t('Moped', '电动车')], ['driving', t('Drive', '驾车')]];
function showFriendCard(id, mode = 'transit', route = null, note = '') {
  const f = friends.list.find(x => x.id === id), card = $('friend-card'); if (!f) return;
  if (f.live && !route) map.focusPoint?.(f.live.point);
  const away = f.live && friends.myPoint ? ` · ${fDistance(fMetres(friends.myPoint, f.live.point))} ${t('from you', '距你')}` : '';
  const status = route ? `<span class="f-sub live">${route.minutes ?? '?'} ${t('min', '分钟')} · ${fDistance(route.metres ?? 0)}</span>` : f.live ? `<span class="f-sub live">${t('Live', '实时')} · ${agoText(f.live.secondsAgo + Math.round((Date.now() - friends.at) / 1000))}${away}</span>` : `<span class="f-sub">${t('Not sharing right now', '当前未共享位置')}</span>`;
  card.hidden = false;
  card.innerHTML = `<div class="fc-top">${friendAvatar(f, 'f-avatar')}<div class="f-info"><b>${esc(f.name)}</b>${status}</div><button class="icon-button" id="fc-close" aria-label="${t('Close', '关闭')}">×</button></div>
    ${f.live ? `<div class="fc-modes">${FRIEND_MODES().map(([m, label]) => `<button class="mode-chip ${m === mode ? 'on' : ''}" data-fmode="${m}">${label}</button>`).join('')}</div>` : ''}
    ${note ? `<p class="f-note">${esc(note)}</p>` : ''}
    <div class="f-actions"><button class="primary-button small" id="fc-route" ${f.live ? '' : 'disabled'}>${t('Show route', '查看路线')}</button><button class="chip-button strong" id="fc-plan">${t('Plan meetup together', '一起规划见面')}</button></div>`;
  $('fc-close').onclick = () => { card.hidden = true; map.clearFriendRoute?.(); };
  $('fc-plan').onclick = () => { card.hidden = true; map.clearFriendRoute?.(); friendMeet(id); };
  const go = async chosen => {
    if (!friends.myPoint) { const here = await myLocation(); if (!here) { showFriendCard(id, chosen, null, t('Allow location for this site so I can start the route from where you are.', '请允许本网站使用位置，才能从你所在位置开始规划路线。')); return; } }
    try {
      const r = await friendCall('POST', '/api/friends/route', { friendId: id, from: friends.myPoint, mode: chosen });
      map.showFriendRoute?.(r.legs, FRIEND_COLOR); showFriendCard(id, chosen, r);
    } catch (error) { showFriendCard(id, chosen, null, error.message); }
  };
  $('fc-route').onclick = () => go(mode);
  card.querySelectorAll('[data-fmode]').forEach(b => { b.onclick = () => go(b.dataset.fmode); });
}
renderFriendBar();

// Tapping anywhere on a collapsed person row opens it (the address search sits inside).
$('people-list').addEventListener('click',event=>{
  const row=event.target.closest('.person-row');if(!row||row.classList.contains('selected'))return;
  if(event.target.closest('button,input,select,summary,a,label'))return;
  row.querySelector('.person-avatar')?.click();
});

// Own location on open: the browser asks once; the person's own marker appears straight away.
function locateMeOnOpen() {
  if (!navigator.geolocation || state.room) return;
  navigator.geolocation.getCurrentPosition(pos => {
    const point = wgsToGcj(pos.coords.longitude, pos.coords.latitude);
    friends.myPoint = point;
    const p0 = state.people[0]; if (!p0 || state.room) return;
    if (point[0] < 120.8 || point[0] > 122.2 || point[1] < 30.6 || point[1] > 31.9) { toast(t('You are outside Shanghai, so the map stays on Shanghai. Tap the map to set your start.', '你不在上海，地图保持在上海。点地图设置出发点。')); return; }
    p0.point = point; delete starterPoints[p0.id]; placeNames[p0.id] = { name: t('My location', '我的位置'), point };
    renderPeople(); markDirty(); updateMap(true);
  }, () => {}, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
}
// Quiet layout: filters, the AI box and date options live behind one "More" row.
(() => {
  const more = document.querySelector('.more-options'); if (!more) return;
  const sum = more.querySelector('summary'); if (sum) sum.textContent = t('Budget, time and limits', '预算、时间和上限');
  const inner = more.querySelector('.field-grid')?.parentElement || more;
  for (const sel of ['.wish-row', '#ai-status', '#example-button', '.preferences > .field-grid.three']) { const el = document.querySelector(sel); if (el) inner.insertBefore(el, inner.firstChild); }
})();

// Search bar: suggestions while typing (from the quick picks), Enter to search, and a clear button.
(() => {
  const input = $('cuisine'); if (!input) return;
  const box = document.createElement('div'); box.id = 'cuisine-suggest'; box.className = 'cuisine-suggest'; box.hidden = true;
  input.closest('.big-field').after(box);
  const picks = () => [...document.querySelectorAll('.quick-picks [data-pick]')].map(b => ({ value: b.dataset.pick, label: b.textContent.trim() }))
    .concat(MORE_PICKS.map(([value, en]) => ({ value, label: t(en, value) })));
  const show = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { box.hidden = true; return; }
    const hits = picks().filter(p => p.label.toLowerCase().includes(q) || p.value.toLowerCase().includes(q)).filter(p => p.value !== input.value.trim()).slice(0, 5);
    box.innerHTML = hits.map(h => `<button type="button" data-v="${esc(h.value)}">${esc(h.label)}${h.label !== h.value ? ` <small>${esc(h.value)}</small>` : ''}</button>`).join('');
    box.hidden = !hits.length;
  };
  input.addEventListener('input', show);
  input.addEventListener('blur', () => setTimeout(() => { box.hidden = true; }, 150));
  box.addEventListener('click', event => {
    const b = event.target.closest('button'); if (!b || state.busy) return;
    state.widen = false; input.value = b.dataset.v; box.hidden = true; markDirty();
  });
  input.addEventListener('keydown', event => { if (event.key === 'Enter' && !state.busy) { event.preventDefault(); box.hidden = true; input.blur(); $('plan-button').click(); } });
  input.setAttribute('enterkeyhint', 'search');
  input.placeholder = t('Hotpot, coffee, KTV…', '火锅、咖啡、KTV…');
})();

// ---------- Sign-up screen: the app asks for a profile (name + avatar) before the map; a recovery code brings it back on a new phone ----------
async function requireProfile() {
    try { if (!friends.id && !friends.pending && sessionStorage.getItem('w2m-guest')) return; } catch { /* storage blocked */ }
    if (friends.id) { await friendsRefresh(true); if (friends.me || friends.id) return; }
  return new Promise(resolve => {
    const g = document.createElement('div'); g.id = 'gate'; g.className = 'gate'; g.setAttribute('role', 'dialog'); g.setAttribute('aria-modal', 'true');
    document.body.append(g);
    const st = { step: 'new', avatar: AVATAR_IDS[Math.floor(Math.random() * AVATAR_IDS.length)], error: '', busy: false, name: '' };
    const finish = async () => {
      g.remove(); resolve();
      if (friends.pending?.code) { await friendsLookupPending(); if (friends.pending) { renderFriendsDialog(); $('friends-dialog').showModal(); } }
    };
    const draw = () => {
      const join = friends.pending?.name && friends.pending.name !== '…' ? `<p class="gate-note">${t(`You will be able to add ${esc(friends.pending.name)} next.`, `接下来你可以添加 ${esc(friends.pending.name)}。`)}</p>` : '';
      const err = st.error ? `<p class="f-error">${esc(st.error)}</p>` : '';
      let body;
      if (st.step === 'new') body = `<h1>${t('Create your profile', '创建你的资料')}</h1>
        <p>${t('Pick an avatar and a name. Your friends see them on the map. No email or password.', '选一个头像和名字，好友会在地图上看到。无需邮箱或密码。')}</p>${join}
        ${avatarPicker(st.avatar)}
        <label>${t('Your name', '你的名字')}<input id="g-name" maxlength="24" autocomplete="off" value="${esc(st.name)}" placeholder="${t('What friends call you', '朋友怎么称呼你')}"></label>${err}
        <button class="primary-button" id="g-go" ${st.busy ? 'disabled' : ''}>${t('Continue', '继续')}</button>
        <button class="chip-button gate-guest" id="g-guest">${t('Continue as guest', '先逛逛，不注册')}</button>
        <button class="chip-button gate-guest" id="g-example">${t('See an example first', '先看个例子')}</button>
        <button class="gate-link" id="g-have">${t('I already have a profile', '我已有资料')}</button>`;
      else if (st.step === 'recover') body = `<h1>${t('Restore your profile', '找回资料')}</h1>
        <p>${t('Enter the recovery code you saved when you created it.', '输入创建时保存的恢复码。')}</p>
        <label>${t('Recovery code', '恢复码')}<input id="g-code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX"></label>${err}
        <button class="primary-button" id="g-restore" ${st.busy ? 'disabled' : ''}>${t('Restore', '找回')}</button>
        <button class="gate-link" id="g-back">${t('Back', '返回')}</button>`;
      else body = `<h1>${t('Save your recovery code', '保存你的恢复码')}</h1>
        <p>${t('If you change phone or clear your browser, this code gets your profile and friends back. Take a screenshot or copy it.', '换手机或清除浏览器后，用这个码可找回资料和好友。请截图或复制保存。')}</p>
        <div class="gate-code">${esc(friends.recovery || '')}</div>
        <button class="chip-button" id="g-copy">${t('Copy code', '复制恢复码')}</button>
        <button class="primary-button" id="g-done">${t('I saved it, open the map', '已保存，进入地图')}</button>`;
      g.innerHTML = `<div class="gate-card"><div class="eyebrow">${t('WHERE2MEET', '约在哪')}</div>${body}</div>`;
      if (st.step === 'new') g.querySelector('#g-name')?.addEventListener('input', e => { st.name = e.target.value; });
    };
    g.addEventListener('click', async event => {
      const el = event.target.closest('button'); if (!el || st.busy) return;
      if (el.dataset.avatar) { st.name = g.querySelector('#g-name')?.value || st.name; st.avatar = el.dataset.avatar; return draw(); }
      if (el.id === 'g-example') { state.tryNext = true; return finish(); }
      if (el.id === 'g-guest') { try { sessionStorage.setItem('w2m-guest', '1'); } catch { /* storage blocked: ask again next time */ } return finish(); }
      if (el.id === 'g-have') { st.step = 'recover'; st.error = ''; return draw(); }
      if (el.id === 'g-back') { st.step = 'new'; st.error = ''; return draw(); }
      if (el.id === 'g-copy') { try { await navigator.clipboard.writeText(friends.recovery); toast(t('Code copied.', '已复制。')); } catch { toast(t('Copy failed. Take a screenshot instead.', '复制失败，请截图保存。')); } return; }
      if (el.id === 'g-done') return finish();
      if (el.id === 'g-go' || el.id === 'g-restore') {
        st.error = ''; st.busy = true;
        try {
          if (el.id === 'g-go') {
            const name = (g.querySelector('#g-name')?.value || '').trim(); st.name = name;
            if (!name) throw new Error(t('Enter your name first.', '请先输入名字。'));
            const d = await friendCall('POST', '/api/friends', { name, avatar: st.avatar });
            friends.recovery = d.recovery; friendApply(d); st.step = 'saved';
          } else {
            const code = g.querySelector('#g-code')?.value || '';
            friendApply(await friendCall('POST', '/api/friends/recover', { code }));
            st.busy = false; return finish();
          }
        } catch (error) { st.error = error.message; }
        st.busy = false; draw();
      }
    });
    g.addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.matches('input')) g.querySelector('#g-go,#g-restore')?.click(); });
    draw();
  });
}

// ---------- Navigation: bottom tab bar on phones (Map / Friends / Meetup) and a profile chip in the header ----------
const navIcons = {
  map: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  friends: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c.4-3.4 2.7-5.2 6-5.2s5.6 1.8 6 5.2"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.8c1.7.6 2.8 2.2 3 4.2"/></svg>',
  meetup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>',
};
var navEl = document.createElement('nav');
navEl.id = 'navbar'; navEl.className = 'navbar'; navEl.setAttribute('aria-label', t('Main', '主导航'));
navIcons.chat = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2 2 0 0 1 4 14z"/></svg>';
navEl.innerHTML = `<button data-nav="meetup">${navIcons.map}<span>${t('Meet', '约见')}</span></button><button data-nav="chat">${navIcons.chat}<span>${t('Chat', '聊天')}</span><i class="nav-count" id="nav-count" hidden></i></button><button data-nav="friends">${navIcons.friends}<span>${t('Friends', '好友')}</span><i class="nav-dot" id="nav-dot" hidden></i></button>`;
document.body.appendChild(navEl);
function markTab() {
  if (!navEl || !navEl.querySelector) return;
  const friendsOpen = $('friends-dialog')?.open;
  navEl.querySelector('[data-nav="meetup"]').classList.toggle('on', !friendsOpen);
  navEl.querySelector('[data-nav="friends"]').classList.toggle('on', !!friendsOpen);
}
navEl.addEventListener('click', event => {
  const b = event.target.closest('button'); if (!b) return;
  if (b.dataset.nav === 'friends') { delete $('friends-dialog').dataset.from; $('friends-button').click(); return; }
  if (b.dataset.nav === 'chat') { openInbox(); return; }
  if (ev.on) { ev.on = false; closeEventCard(); }
  if (steps.view === 'results') { steps.editing = false; syncView(); setSheet(sheetEl.dataset.state === 'peek' ? 'half' : 'peek'); } else setSheet('half');
  sheetBody.scrollTo({ top: 0 }); markTab();
});
$('friends-dialog').addEventListener('close', markTab);
$('friends-dialog').addEventListener('toggle', markTab);
const chip = document.createElement('button');
chip.id = 'profile-chip'; chip.type = 'button'; chip.className = 'profile-chip'; chip.hidden = true;
document.querySelector('.header-actions').prepend(chip);
chip.addEventListener('click', () => $('friends-button').click());
function renderProfileChip() {
  const me = friends.me, live = friends.list.some(f => f.live) || friends.invites.length || friends.requests?.length;
  chip.hidden = !me;
  if (me) chip.innerHTML = `${friendAvatar({ name: me.name, avatar: me.avatar, live: false })}<span class="pc-name">${esc(me.name)}</span>${friends.list.length ? `<span class="pc-count">${friends.list.length}</span>` : ''}${live ? '<i class="pc-live"></i>' : ''}`;
  $('nav-dot').hidden = !live;
}
{ const apply = friendApply; friendApply = function (data) { apply(data); renderProfileChip(); }; }
{ const forget = friendsForget; friendsForget = function () { forget(); renderProfileChip(); }; }
renderProfileChip(); markTab();

// ---------- Events on the map: real, hand-checked events (public/events.js). A dot opens a card; "Go with friends" plans the trip there ----------
ev.filter = 'all';
const monthDay = day => { const [, m, d] = day.split('-').map(Number); return t(`${d} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m - 1]}`, `${m}月${d}日`); };
function eventWhen(e) {
  const today = shanghaiDay();
  const days = e.start === e.end ? monthDay(e.start) : e.start <= today ? t(`Until ${monthDay(e.end)}`, `至${monthDay(e.end)}`) : `${monthDay(e.start)} – ${monthDay(e.end)}`;
  return [days, e.time].filter(Boolean).join(' · ');
}
const eventPrice = e => e.free ? t('Free entry', '免费入场') : e.price || t('Price at the source', '票价见详情');
function eventGroups() {
  const groups = new Map();
  for (const e of ev.on ? eventsFor(ev.filter) : []) { const key = e.point.join(','); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(e); }
  return groups;
}
function drawEvents() {
  const groups = eventGroups();
  map.showEvents([...groups].map(([key, list]) => ({ key, point: list[0].point, cat: list[0].cat, count: list.length, active: key === ev.key, title: t(list[0].place.en, list[0].place.zh) })));
  $('ev-filters').hidden = !ev.on; $('ev-toggle').classList.toggle('on', ev.on); $('ev-toggle').setAttribute('aria-pressed', ev.on);
  { const was = document.body.classList.contains('events-on'); document.body.classList.toggle('events-on', ev.on); if (was !== ev.on && phone.matches && sheetEl.dataset.state === 'peek') setSheet('peek', true); }
  $('ev-filters').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.ev === ev.filter));
  $('ev-count').textContent = ev.on ? [...groups.values()].flat().length : '';
}
function openEventCard(key) {
  const list = eventGroups().get(key); if (!list) return;
  ev.key = key; drawEvents(); $('friend-card').hidden = true;
  if (typeof setSheet === 'function' && matchMedia('(max-width: 900px)').matches) setSheet('peek');
  const today = shanghaiDay(), card = $('event-card'); card.hidden = false;
  card.innerHTML = `<div class="ec-top"><div><b>${esc(t(list[0].place.en, list[0].place.zh))}</b>${list.length > 1 ? `<span>${t(`${list.length} events here`, `${list.length} 个活动`)}</span>` : ''}</div><button class="icon-button" id="ec-close" aria-label="${t('Close', '关闭')}">×</button></div>
    <div class="ec-list">${list.map(e => `<article class="ec-item"><i class="ec-dot"></i><div class="ec-body"><h3>${esc(t(e.en, e.zh))}</h3>
      <p>${esc(eventWhen(e))}${e.sure && onDay(e, today) ? ` <em>${t('on today', '今天有')}</em>` : ''}</p><p class="${e.free ? 'free' : ''}">${esc(eventPrice(e))}</p>
      <div class="ec-actions"><button class="primary-button small" data-ev-go="${esc(e.id)}">${t('Go with friends', '和朋友一起去')}</button><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${t('Details', '查看详情')}</a></div></div></article>`).join('')}</div>
    <small class="ec-note">${t('Checked 22 Dec 2026. Confirm time and price at the source.', '2026年12月22日核对。时间与票价以来源页面为准。')}</small>`;
}
function closeEventCard() { ev.key = null; $('event-card').hidden = true; drawEvents(); }
{
  const box = document.createElement('div'); box.className = 'ev-bar';
  box.innerHTML = `<button id="ev-toggle" class="ev-toggle" type="button">${icon('show')}<span>${t('Events', '活动')}</span><b id="ev-count"></b></button>
    <div id="ev-filters" class="ev-filters" hidden>${[['all', t('All', '全部')], ['today', t('Today', '今天')], ['weekend', t('This weekend', '本周末')], ['free', t('Free', '免费')]].map(([k, l]) => `<button type="button" data-ev="${k}">${l}</button>`).join('')}</div>`;
  const card = document.createElement('div'); card.id = 'event-card'; card.className = 'event-card'; card.hidden = true;
  $('map-section').append(box, card);
  box.addEventListener('click', event => {
    const b = event.target.closest('button'); if (!b) return;
    if (b.id === 'ev-toggle') ev.on = !ev.on; else ev.filter = b.dataset.ev;
    ev.key = null; card.hidden = true; drawEvents();
    if (ev.on) { if (typeof setSheet === 'function' && matchMedia('(max-width: 900px)').matches) setSheet('peek'); map.fitEvents(); }
    if (ev.on && !eventGroups().size) toast(t('No events for this filter.', '该筛选下暂无活动。'));
  });
  card.addEventListener('click', event => {
    if (event.target.closest('#ec-close')) return closeEventCard();
    const go = event.target.closest('[data-ev-go]'); if (!go) return;
    if (state.people.length < 2 || (state.provider === 'live' && state.people.some(isUnset))) { closeEventCard(); if (typeof setSheet === 'function' && matchMedia('(max-width: 900px)').matches) setSheet('half'); }
    else { ev.on = false; closeEventCard(); }
    plan(false, { eventId: go.dataset.evGo });
  });
  $('results').addEventListener('click', event => {
    const near = event.target.closest('[data-food-near]'); if (!near || state.dirty || state.busy) return;
    const e = EVENTS.find(x => x.id === near.dataset.foodNear); if (e) plan(false, { near: e.point });
  });
  drawEvents();
}

// ---------- Finish: icon tiles for categories, search bar first, language switch, quiet header ----------
const PICK_ICON = { '火锅':'hotpot','日料':'sushi','韩餐':'bowl','意大利菜':'pizza','川菜':'chili','烧烤':'grill','咖啡':'coffee','奶茶':'tea','甜品':'sweet','KTV':'mic','酒吧':'bar','电影院':'film','保龄球':'bowling','台球':'game','桌游':'dice','密室逃脱':'key','公园':'park','博物馆':'art','洗浴按摩':'spa' };
function dressPicks() {
  document.querySelectorAll('.quick-picks .pick').forEach(b => { if (!b.querySelector('.pick-ic')) b.insertAdjacentHTML('afterbegin', `<i class="pick-ic">${icon(PICK_ICON[b.dataset.pick] || 'place')}</i>`); });
}
dressPicks();
{
  const field = document.querySelector('.wish-section .big-field'), picks = document.querySelector('.quick-picks'), box = $('cuisine-suggest');
  if (field && picks) { field.classList.add('search-field'); field.insertAdjacentHTML('afterbegin', '<svg class="search-ic" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" stroke="currentColor" stroke-width="1.8"/><path d="m13 13 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'); picks.before(field); if (box) picks.before(box); }
  // A mouse wheel can scroll the category rows sideways too.
  document.querySelectorAll('.pick-row').forEach(row => row.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && row.scrollWidth > row.clientWidth) { const before = row.scrollLeft; row.scrollLeft += e.deltaY; if (row.scrollLeft !== before) e.preventDefault(); } }, { passive: false }));
  const lang = $('language'), swap = document.createElement('button');
  swap.type = 'button'; swap.className = 'lang-swap'; lang.hidden = true; lang.after(swap);
  const label = () => { const zh = lang.value === 'zh-CN'; swap.innerHTML = `<span class="${zh ? '' : 'on'}">EN</span><span class="${zh ? 'on' : ''}">中</span>`; swap.setAttribute('aria-label', zh ? 'Switch to English' : '切换到中文'); };
  swap.addEventListener('click', () => { if (lang.disabled) return; lang.value = lang.value === 'zh-CN' ? 'en' : 'zh-CN'; lang.dispatchEvent(new Event('change')); });
  lang.addEventListener('change', () => setTimeout(() => { label(); dressPicks(); })); label();
  $('setup-button').hidden = true;
  const how = document.createElement('button'); how.type = 'button'; how.id = 'how-link'; how.className = 'how-link'; how.textContent = t('How we choose', '推荐依据');
  how.addEventListener('click', () => $('trust-dialog').showModal());
  lang.addEventListener('change', () => { how.textContent = t('How we choose', '推荐依据'); });
  $('results-summary').after(how);
}
// Labels made by script follow the language switch as well.
$('language').addEventListener('change', () => setTimeout(() => {
  const set = (el, text) => { if (el) el.textContent = text; };
  set(document.querySelector('#ev-toggle span'), t('Events', '活动'));
  const f = { all: t('All', '全部'), today: t('Today', '今天'), weekend: t('This weekend', '本周末'), free: t('Free', '免费') };
  document.querySelectorAll('#ev-filters [data-ev]').forEach(b => set(b, f[b.dataset.ev]));
  const n = { chat: t('Chat', '聊天'), friends: t('Friends', '好友'), meetup: t('Meet', '约见') };
  document.querySelectorAll('#navbar [data-nav]').forEach(b => set(b.querySelector('span'), n[b.dataset.nav]));
  set(document.querySelector('.more-options > summary'), t('Budget, time and limits', '预算、时间和上限'));
  $('cuisine').placeholder = t('Hotpot, coffee, KTV…', '火锅、咖啡、KTV…');
  if (ev.key) openEventCard(ev.key); else drawEvents();
}));


// ---------- Places as cards under the map: swipe to compare, tap a number on the map to jump. The camera stays still. ----------
const strip = { key: '', timer: 0, hold: 0 };
function renderStrip() {
  const box = $('place-strip'), d = state.result; if (!box || !d) return;
  { const note = (d.smart || state.room?.data?.live?.destination?.venue) && d.ranked.length ? stripNote(d) : '', el = $('strip-note'); if (el.innerHTML !== note) { el.innerHTML = note; el.hidden = !note; if (phone.matches && sheetEl.dataset.state === 'peek') setSheet('peek', true); } }
  const key = [d.generatedAt, state.objective, document.documentElement.lang, JSON.stringify(state.room?.data?.votes || {}), state.room?.data?.live?.destination?.id, d.more?.length, d.ranked.map(r => r.venue.id).join()].join('|');
  if (key !== strip.key) {
    strip.key = key;
    const votes = state.room?.data?.plan ? state.room.data.votes : null, me = state.room?.me;
    box.innerHTML = d.ranked.map((r, n) => {
      const sub = [r.venue.rating ? `★ ${r.venue.rating.toFixed(1)}` : '', r.venue.event ? eventWhen(r.venue.event) : r.venue.cost ? `¥${r.venue.cost}` : '', r.open?.status === 'closing' ? t('closes soon', '即将打烊') : r.open?.status === 'closed' ? t('closed then', '届时已打烊') : '', !r.eligible && r.open?.status !== 'closed' ? t('outside limits', '超出条件') : ''].filter(Boolean).join(' · ');
      const times = state.people.map((p, i) => { const m = r.routes.find(x => x.participantId === p.id); return `<span style="--person-color:${colors[i]}"><i>${p.avatar ? avatarSvg(p.avatar) : esc([...p.name][0] || '?')}</i>${m?.durationSeconds == null ? '–' : Math.ceil(m.durationSeconds / 60)}</span>`; }).join('');
      const count = votes ? Object.values(votes).filter(v => v === r.venue.id).length : 0;
      const vote = votes && me && state.room.token ? `<button type="button" class="ps-vote ${votes[me] === r.venue.id ? 'on' : ''}" data-ps-vote="${esc(r.venue.id)}">${votes[me] === r.venue.id ? t('Voted', '已投') : t('Vote', '投票')}${count ? ` ${count}` : ''}</button>` : '';
      return `<article class="ps-card" data-ps="${esc(r.venue.id)}"><div class="ps-top">${r.venue.event ? '' : `<b>${n + 1}</b>`}<button type="button" class="ps-name">${esc(venueName(r.venue))}</button><strong>${tripRange(r)}<small>${unit()}</small></strong></div><div class="ps-sub">${sub || '&nbsp;'}</div><div class="ps-bottom"><div class="ps-times">${times}</div></div><div class="ps-acts">${vote && !d.place && !d.eventId && meetPhase(state.room) !== 'go' ? vote : `<button type="button" class="ps-go main" data-go="${esc(r.venue.id)}">${fsvg('<path d="M20 4 4 11l7 2 2 7z"/>')}${t('Go', '出发')}</button>`}<button type="button" class="ps-more" data-ps-more="${esc(r.venue.id)}">${t('Details', '详情')}</button><button type="button" class="ps-icon" data-ps-share="${esc(r.venue.id)}" aria-label="${t('Share card', '分享卡片')}">${fsvg('<path d="M12 15V4M8 7.500 12 4l4 3.500M5 13v6h14v-6"/>')}</button></div></article>`;
    }).join('');
  }
  let card = null; for (const c of box.children) { const on = c.dataset.ps === state.selected; c.classList.toggle('on', on); if (on) card = c; }
  if (card && !strip.swiping) { strip.hold = Date.now() + 600; box.scrollTo({ left: card.offsetLeft - (box.clientWidth - card.offsetWidth) / 2, behavior: strip.shown === d.generatedAt ? 'smooth' : 'instant' }); }
  strip.shown = d.generatedAt;
}
$('place-strip').addEventListener('scroll', () => {
  if (Date.now() < strip.hold) return;
  clearTimeout(strip.timer);
  strip.timer = setTimeout(() => {
    const box = $('place-strip'), mid = box.scrollLeft + box.clientWidth / 2;
    const near = [...box.children].sort((a, b) => Math.abs(a.offsetLeft + a.offsetWidth / 2 - mid) - Math.abs(b.offsetLeft + b.offsetWidth / 2 - mid))[0];
    if (near && near.dataset.ps !== state.selected && !state.dirty && !state.busy) { strip.swiping = true; selectVenue(near.dataset.ps); strip.swiping = false; }
  }, 110);
}, { passive: true });
$('place-strip').addEventListener('click', event => {
  if (state.dirty || state.busy) return;
  if (event.target.closest('a')) return;
  const go = event.target.closest('[data-go]'); if (go) { const x = state.result?.ranked.find(z => z.venue.id === go.dataset.go); if (x) goTo(x); return; }
  const share = event.target.closest('[data-ps-share]'); if (share) { const x = state.result?.ranked.find(z => z.venue.id === share.dataset.psShare); if (x && x.maxSeconds !== null) { selectVenue(x.venue.id); openPoster(x); } return; }
  const v = event.target.closest('[data-ps-vote]'); if (v) { castVote(v.dataset.psVote); return; }
  const card = event.target.closest('[data-ps]'); if (!card) return;
  const open = event.target.closest('[data-ps-more]') || card.dataset.ps === state.selected;
  if (card.dataset.ps !== state.selected) selectVenue(card.dataset.ps);
  if (open) { setSheet('half'); requestAnimationFrame(() => { const el = $('results').querySelector('.venue-card.selected'); if (el) sheetBody.scrollTop += el.getBoundingClientRect().top - sheetBody.getBoundingClientRect().top - 12; }); }
});

// ---------- 3D map ----------
{
  const b = document.createElement('button'); b.id = 'map-3d'; b.type = 'button'; b.textContent = '3D'; b.setAttribute('aria-label', t('3D map', '3D 地图')); b.setAttribute('aria-pressed', 'false');
  document.querySelector('.map-tools').append(b);
  b.addEventListener('click', () => {
    const on = !map.tilted, at = state.result?.ranked.find(r => r.venue.id === state.selected)?.venue.point || (state.people[0] && !isUnset(state.people[0]) ? state.people[0].point : [121.4998, 31.2367]);
    if (!map.set3D(on, state.dirty && !hasResult() ? undefined : at)) { toast(t('3D needs the Gaode map.', '3D 需要高德地图。')); return; }
    b.textContent = on ? '2D' : '3D'; b.setAttribute('aria-pressed', String(on)); document.body.classList.toggle('map-3d', on);
  });
}

// ---------- One search box for everything: a word searches at once; a sentence is read by the AI first ----------
const looksLikeSentence = q => /[,，。;；¥￥]|\d|tomorrow|tonight|today|weekend|\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|half an hour|明天|后天|今晚|今天|周末|(?:周|星期)[一二三四五六日天]|晚上|中午|下午|半小时|завтра|сегодня|вечером|выходн|юан/iu.test(q) || (/[\u4e00-\u9fff]/.test(q) ? q.length > 7 : q.split(/\s+/).length > 3);
function aiNote(html) {
  let el = $('ai-note'); if (!el) { el = document.createElement('p'); el.id = 'ai-note'; el.className = 'ai-note'; document.querySelector('.search-field').after(el); }
  el.innerHTML = html; el.hidden = !html;
}
const cuisineLabel = v => document.documentElement.lang === 'zh-CN' ? v : EN_LABELS[v] || v;
const aiSummary = c => [cuisineLabel(c.cuisine), c.budget ? t(`up to ¥${c.budget}`, `人均 ¥${c.budget} 内`) : '', c.maxMinutes ? t(`${c.maxMinutes} min at most`, `最多 ${c.maxMinutes} 分钟`) : '', c.date ? `${monthDay(c.date)} ${c.time}` : ''].filter(Boolean).map(esc).join(' · ');
async function smartPlan() {
  const q = $('cuisine').value.trim();
  if (state.busy || smartPlan.reading) return;
  if (!q || !looksLikeSentence(q)) { return plan(); }
  smartPlan.reading = true; aiNote(`<span class="busy-dot"></span>${t('Reading your request…', '正在理解你的需求…')}`); $('plan-button').disabled = true;
  try {
    const { constraints: c } = await api('/api/parse', { text: q });
    // What the sentence does not mention stays as it was set before.
    applyFilters({ cuisine: c.cuisine, budget: c.budget ?? $('budget').value, maxMinutes: c.maxMinutes ?? $('max-minutes').value, date: c.date || $('date').value, time: c.time || $('time').value });
    aiNote('');
  } catch (error) { aiNote(''); toast(error.message); $('plan-button').disabled = false; smartPlan.reading = false; return; }
  $('plan-button').disabled = false; smartPlan.reading = false;
  plan();
}
$('cuisine').maxLength = 200;
$('cuisine').addEventListener('input', () => aiNote(''));
document.querySelector('.quick-picks')?.addEventListener('click', () => aiNote(''));
{ const w = document.querySelector('.wish-row'); if (w) w.hidden = true; }

// ---------- Meeting together: who is here, what happens next, a short chat, and the AI that turns the chat into one search ----------
function withUnset() { return state.people.map(p => { const { unset, ...rest } = p; return isUnset(p) ? { ...rest, unset: true } : rest; }); }
function syncUnset(people) { for (const p of people) if (p.unset) starterPoints[p.id] = [...p.point]; else if (isUnset(p)) delete starterPoints[p.id]; }
const meet = { el: document.createElement('section'), chatKey: '', seen: 0, asking: false };
meet.el.id = 'meet'; meet.el.className = 'meet'; meet.el.hidden = true;
meet.el.innerHTML = `<ol class="meet-steps"></ol><p class="meet-now" role="status"></p><div class="meet-people"></div><button type="button" class="meet-open" id="meet-open"></button><button type="button" class="meet-new" id="meet-new"></button>`;
$('plan-section').prepend(meet.el);
function meetPhase(room) {
  const v = room.data, need = Math.max(1, v.people.filter(p => v.claimed.includes(p.id)).length); // only people who are really here can vote
  if (v.live?.destination?.venue) return 'go'; // somebody is on the way, or the place was changed for everyone
  if (!v.plan) return v.people.some(p => p.unset) ? 'join' : 'talk';
  if (v.plan.place || v.plan.eventId) return 'go'; // they came with a place in mind
  const counts = {}; for (const id of Object.values(v.votes)) counts[id] = (counts[id] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top && top[1] > need / 2 ? 'go' : 'vote';
}
function renderMeet() {
  const room = state.room, v = room?.data;
  meet.el.hidden = !v; document.body.classList.toggle('in-room', !!v); if (!v) return;
  const phase = meetPhase(room), order = ['join', 'talk', 'vote', 'go'], at = order.indexOf(phase);
  const names = list => list.map(p => esc(p.name)).join(t(', ', '、'));
  const steps = [t('Join', '加入'), t('Talk', '商量'), t('Vote', '投票'), t('Go', '出发')];
  meet.el.querySelector('.meet-steps').innerHTML = steps.map((s, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}">${s}</li>`).join('');
  const noStart = v.people.filter(p => p.unset), mine = v.people.find(p => p.id === room.me), waiting = v.people.filter(p => !v.votes[p.id] && v.claimed.includes(p.id));
  const place = phase !== 'go' ? null : v.live?.destination?.venue ? { venue: v.live.destination.venue } : v.plan.ranked.find(r => r.venue.id === v.live?.destination?.id) || v.plan.ranked[0];
  const now = !room.token ? t('Join to take part.', '加入后即可参与。')
    : phase === 'join' ? (mine?.unset ? t('Set where you start from, below.', '请在下方设置你的出发点。') : t(`Waiting for ${names(noStart)} to set a start. You can already chat.`, `等待 ${names(noStart)} 设置出发点，可以先聊聊。`))
    : phase === 'talk' ? t('Everyone is ready.', '大家都准备好了。')
    : phase === 'vote' ? (room.me && !v.votes[room.me] ? t('Vote for the place you like.', '给你喜欢的地点投票。') : !waiting.length ? t('Votes are split. Talk it over and change a vote.', '票数分散，商量一下再改投吧。') : t(`Waiting for ${names(waiting)} to vote.`, `等待 ${names(waiting)} 投票。`))
    : t(`Decided: ${esc(venueName(place?.venue))}. Tap Go when you leave.`, `就去：${esc(venueName(place?.venue))}。出门时点“出发”。`) + (v.live?.destination?.venue ? ` <button type="button" class="note-act go" data-goal-go>${t('Go', '出发')}</button>` : '');
  meet.el.querySelector('.meet-now').innerHTML = now;
  meet.el.querySelector('.meet-people').innerHTML = v.people.map((p, i) => { const here = v.claimed.includes(p.id), ok = v.plan ? !!v.votes[p.id] : here && !p.unset;
    return `<span class="${ok ? 'ok' : ''} ${here ? '' : 'away'}" style="--person-color:${colors[i]}"><i>${p.avatar ? avatarSvg(p.avatar) : esc([...p.name][0] || '?')}</i>${esc(p.name)}<small>${v.plan ? (v.votes[p.id] ? t('voted', '已投票') : t('not yet', '未投票')) : !here ? t('invited', '已邀请') : p.unset ? t('no start yet', '未设出发点') : t('ready', '已就绪')}</small></span>`; }).join('');
  chatTake(v); renderChat();
}

// ---------- Chat: its own full screen. It has its own update loop, so nothing else on the page can stop messages from arriving. ----------
const chat = { room: null, log: [], out: [], open: false, asking: false, etag: null, busy: false, key: '' };
const seenMessage = id => { try { return Number(localStorage.getItem(`w2m.seen.${id}`)) || 0; } catch { return 0; } };
const sawMessage = (id, n) => { try { localStorage.setItem(`w2m.seen.${id}`, String(n)); } catch {} };
const chatEl = document.createElement('section'); chatEl.id = 'chat'; chatEl.className = 'chat'; chatEl.hidden = true;
chatEl.setAttribute('role', 'dialog'); chatEl.setAttribute('aria-modal', 'true');
chatEl.innerHTML = `<header class="chat-top"><button type="button" class="chat-back" id="chat-back">${fsvg('<path d="m15 5-7 7 7 7"/>')}</button><div class="chat-who"><b id="chat-title"></b><span id="chat-status"></span></div><div class="chat-faces" id="chat-faces"></div></header>
  <div class="chat-log" id="meet-chat" aria-live="polite"></div>
  <div class="chat-bottom"><button type="button" class="chat-ai" id="meet-ai"></button><form class="chat-form"><input id="meet-input" maxlength="200" autocomplete="off" enterkeyhint="send"><button class="chat-send" type="submit">${fsvg('<path d="M12 19V5M6 11l6-6 6 6"/>')}</button></form><button type="button" class="primary-button chat-join" id="chat-join" hidden></button></div>`;
document.body.append(chatEl);
const chatFab = document.createElement('button'); chatFab.type = 'button'; chatFab.id = 'chat-fab'; chatFab.className = 'chat-fab'; chatFab.hidden = true; $('map-section').append(chatFab);
const CHAT_ICON = fsvg('<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2 2 0 0 1 4 14z"/>');
function chatTake(view) {
  if (!state.room || view.id !== state.room.id) return;
  if (chat.room !== view.id) Object.assign(chat, { room: view.id, log: [], out: [], etag: null, key: '', known: null });
  const list = view.chat || [], old = chat.log.at(-1)?.id || 0, now = list.at(-1)?.id || 0;
  if (now < old) return; // an older answer that arrived late
  chat.log = list;
  const fresh = list.filter(m => m.id > (chat.known ?? Infinity) && m.person !== state.room.me);
  if (fresh.length && !chat.open) { const m = fresh.at(-1); toast(m.goal ? t(`${view.people.find(p => p.id === m.person)?.name || ''} changed the place: ${m.text}`, `${view.people.find(p => p.id === m.person)?.name || ''}把目的地改为：${m.text}`) : `${m.person ? view.people.find(p => p.id === m.person)?.name || '' : 'AI'}: ${m.text}`); if (m.goal) navigator.vibrate?.(200); }
  chat.known = now;
}
const chatUnread = () => state.room ? chat.log.filter(m => m.id > seenMessage(state.room.id) && m.person !== state.room.me).length : 0;
function renderChat() {
  const room = state.room, v = room?.data; chatFab.hidden = !v;
  if (!v) { if (chat.open) closeChat(); $('nav-count').hidden = true; return; }
  if (chat.open && !document.hidden) sawMessage(room.id, chat.log.at(-1)?.id || 0);
  { const c = $('nav-count'), k = chatUnread(); if (c) { c.hidden = !k; c.textContent = k; } }
  const n = chatUnread(), badge = n ? `<i class="chat-badge">${n}</i>` : '', last = chat.log.at(-1), nameOf = id => v.people.find(p => p.id === id)?.name || t('Left', '已离开');
  chatFab.innerHTML = `${CHAT_ICON}<span>${t('Chat', '聊天')}</span>${badge}`;
  $('meet-open').innerHTML = `${CHAT_ICON}<span><b>${t('Group chat', '群聊')}</b><small>${last ? `${esc(last.person === null ? 'AI' : last.person === room.me ? t('You', '你') : nameOf(last.person))}: ${esc(last.text)}` : t('Say what you feel like eating', '说说想吃什么')}</small></span>${badge}`;
  $('meet-new').textContent = t('Leave and start a new meetup', '离开，重新发起');
  if (!chat.open) return;
  const others = v.people.filter(p => p.id !== room.me), away = others.filter(p => !v.claimed.includes(p.id));
  $('chat-title').textContent = others.map(p => p.name).join(t(', ', '、')) || t('Group chat', '群聊');
  $('chat-status').textContent = !others.length ? t('Nobody else is here yet', '还没有其他人') : away.length ? t(`${away.map(p => p.name).join(', ')} ${away.length > 1 ? 'have' : 'has'} not opened the invite yet`, `${away.map(p => p.name).join('、')} 还没打开邀请`) : t('Everyone is here', '大家都在');
  $('chat-status').classList.toggle('ok', others.length > 0 && !away.length);
  $('chat-faces').innerHTML = v.people.map((p, i) => `<i class="${v.claimed.includes(p.id) ? '' : 'away'}" style="--person-color:${colors[i]}">${p.avatar ? avatarSvg(p.avatar) : esc([...p.name][0] || '?')}</i>`).join('');
  $('chat-back').setAttribute('aria-label', t('Back', '返回'));
  const input = $('meet-input'), ai = $('meet-ai'); input.placeholder = t('Message', '发消息…'); document.querySelector('.chat-send').setAttribute('aria-label', t('Send', '发送'));
  document.querySelector('.chat-form').hidden = !room.token; $('chat-join').hidden = !!room.token; $('chat-join').textContent = t('Join to chat', '加入后聊天');
  ai.hidden = !room.token || !state.config?.aiReady || !chat.log.some(m => m.person); ai.disabled = chat.asking;
  ai.innerHTML = chat.asking ? `<span class="busy-dot"></span>${t('Reading the chat…', '正在阅读聊天…')}` : t('Let AI suggest one plan for everyone', '让 AI 综合大家的想法');
  const key = [room.id, last?.id, chat.out.map(m => m.key + m.state).join(), document.documentElement.lang, state.busy, v.people.map(p => p.name).join()].join('|');
  if (key === chat.key) return; chat.key = key;
  const box = $('meet-chat'), lastAi = chat.log.filter(m => !m.person).at(-1)?.id, clock = at => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  let prev = null;
  box.innerHTML = (chat.log.length || chat.out.length ? '' : `<div class="chat-empty"><b>${t('What does everyone feel like?', '大家想吃什么？')}</b><span>${t('For example: “Hotpot near the Bund, under ¥150”. Then let AI find one plan that suits everyone.', '例如：“外滩附近吃火锅，人均150以内”。然后让 AI 找出适合大家的方案。')}</span></div>`)
    + chat.log.map(m => {
      const same = prev && prev.person === m.person && m.at - prev.at < 180000; prev = m;
      if (!m.person) return `<div class="msg ai"><b>AI</b><p>${esc(m.text)}</p><span class="msg-form">${aiSummary(m.suggest)}</span>${m.id === lastAi && m.suggest.cuisine ? `<button type="button" data-ai-use="${m.id}">${t('Search this', '按此搜索')}</button>` : ''}</div>`;
      const i = v.people.findIndex(p => p.id === m.person), p = v.people[i], me = m.person === room.me;
      if (m.goal) { prev = null; return `<div class="msg-goal">${ICON.flag}<span>${me ? t(`You changed the place: ${esc(m.text)}`, `你把目的地改为：${esc(m.text)}`) : t(`${esc(nameOf(m.person))} changed the place: ${esc(m.text)}`, `${esc(nameOf(m.person))}把目的地改为：${esc(m.text)}`)}</span></div>`; }
      return `<div class="line ${me ? 'me' : ''} ${same ? 'same' : ''}" style="--person-color:${colors[i] || '#8089a5'}">${me ? '' : `<i>${same ? '' : p?.avatar ? avatarSvg(p.avatar) : esc([...(p?.name || '?')][0])}</i>`}<div>${me || same ? '' : `<b>${esc(nameOf(m.person))}</b>`}<p>${esc(m.text)}</p></div><time>${clock(m.at)}</time></div>`; }).join('')
    + chat.out.map(m => `<div class="line me ${m.state}"><div><p>${esc(m.text)}</p></div>${m.state === 'failed' ? `<button type="button" data-resend="${m.key}">${t('Not sent. Tap to retry', '未发送，点此重试')}</button>` : `<time>${t('sending', '发送中')}</time>`}</div>`).join('');
  box.scrollTop = box.scrollHeight;
}
/** The Chat tab: the open meetup's chat, or the list of friends to talk to. */
function openInbox() {
  if (state.room) { openChat(); return; }
  const open = friends.list.filter(f => f.meet); if (open.length === 1) { friendMeet(open[0].id); return; }
  if (!friends.me) { $('friends-dialog').dataset.from = 'chat'; $('friends-button').click(); return; }
  toast(friends.list.length ? t('Tap Meet next to a friend to start a chat.', '点好友旁边的“约见”开始聊天。') : t('Add a friend first, then you can chat.', '先添加好友，就能聊天了。')); $('friends-button').click();
}
function openChat() {
  if (!state.room) return;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  chat.open = true; chat.key = ''; chatEl.hidden = false; document.body.classList.add('chat-open'); chatFit(); renderMeet(); chatPoll();
}
function closeChat() { chat.open = false; chatEl.hidden = true; document.body.classList.remove('chat-open'); $('meet-input').blur(); if (state.room) renderMeet(); }
// Keep the message box above the phone's keyboard.
function chatFit() { const w = window.visualViewport; if (!w || !chat.open) return; chatEl.style.setProperty('--chat-h', `${w.height}px`); chatEl.style.setProperty('--chat-y', `${w.offsetTop}px`); $('meet-chat').scrollTop = 1e6; }
window.visualViewport?.addEventListener('resize', chatFit); window.visualViewport?.addEventListener('scroll', chatFit);
async function chatPoll() {
  const room = state.room; if (!room?.data || document.hidden || chat.busy) return;
  chat.busy = true;
  try {
    const view = await roomCall('GET', `/api/rooms/${room.id}`, undefined, AbortSignal.timeout(8000), chat.room === room.id ? chat.etag : null);
    if (!view || state.room !== room) return;
    chatTake(view); chat.etag = view.etag;
    if (view.version === room.version) { room.data = view; room.etag = view.etag; }
    else room.data = { ...room.data, claimed: view.claimed };
    renderMeet();
  } catch { /* the next round tries again */ } finally { chat.busy = false; }
}
setInterval(() => { if (chat.open) chatPoll(); }, 1500);
setInterval(() => { if (!chat.open) chatPoll(); }, 4000);
async function sendMessage(m) {
  m.state = 'sending'; renderChat();
  try { const view = await roomCall('POST', `/api/rooms/${m.room}/say`, { text: m.text }, AbortSignal.timeout(12000)); chat.out = chat.out.filter(x => x !== m); chatTake(view); renderMeet(); }
  catch (error) { m.state = 'failed'; renderChat(); if (error.code) toast(error.message); }
}
chatEl.querySelector('form').addEventListener('submit', event => {
  event.preventDefault(); const input = $('meet-input'), text = input.value.trim(); if (!text || !state.room?.token) return;
  input.value = ''; const m = { key: `${Date.now()}`, text, room: state.room.id, state: 'sending' }; chat.out.push(m); sendMessage(m);
});
chatFab.addEventListener('click', openChat); $('meet-open').addEventListener('click', openChat);
$('meet-new').addEventListener('click', async () => {
  const room = state.room; if (!room) return;
  if (friends.id) { try { await friendCall('POST', '/api/friends/meet', { end: room.id }); } catch {} }
  const lang = new URLSearchParams(location.search).get('lang'); location.href = `/${lang ? `?lang=${lang}` : ''}`;
});
document.addEventListener('keydown', event => { if (event.key === 'Escape' && chat.open) closeChat(); });
chatEl.addEventListener('click', async event => {
  if (event.target.closest('#chat-back')) { closeChat(); return; }
  if (event.target.closest('#chat-join')) { closeChat(); openJoin(state.room.data); return; }
  const again = event.target.closest('[data-resend]'); if (again) { const m = chat.out.find(x => x.key === again.dataset.resend); if (m) sendMessage(m); return; }
  if (event.target.closest('#meet-ai')) {
    chat.asking = true; renderChat();
    try { chatTake(await roomCall('POST', `/api/rooms/${state.room.id}/ai`, { lang: document.documentElement.lang === 'zh-CN' ? 'zh' : 'en' })); }
    catch (error) { toast(error.message); } finally { chat.asking = false; renderMeet(); }
    return;
  }
  const use = event.target.closest('[data-ai-use]'); if (!use || state.busy) return;
  const c = chat.log.find(m => m.id === Number(use.dataset.aiUse))?.suggest; if (!c) return;
  setWhere(null); // the chat's own words say where, if anywhere
  applyFilters({ cuisine: c.cuisine, budget: c.budget, maxMinutes: c.maxMinutes, date: c.date, time: c.time }); closeChat(); plan();
});

// ---------- Where: between us (fair), or near a place people want to go to ----------
const WHERES = [['the Bund', '外滩', 121.4885, 31.2385], ['Xintiandi', '新天地', 121.4750, 31.2190], ["Jing'an Temple", '静安寺', 121.4465, 31.2236], ['Lujiazui', '陆家嘴', 121.5020, 31.2380], ['Xujiahui', '徐家汇', 121.4366, 31.1955], ['Wujiaochang', '五角场', 121.5146, 31.2980], ["People's Square", '人民广场', 121.4737, 31.2304]];
const whereEl = document.createElement('div'); whereEl.id = 'where'; whereEl.className = 'where';
whereEl.innerHTML = '<div class="where-row" id="where-row" role="group"></div><div class="where-find" id="where-find" hidden><input id="where-input" autocomplete="off" maxlength="60" enterkeyhint="search"><div class="where-list" id="where-list"></div></div>';
$('plan-section').append(whereEl);
const where = { find: false, items: [], timer: null, abort: null };
function setWhere(w) {
  state.fixed = null; state.where = w; $('area-mode').value = w ? 'manual' : 'group'; $('manual-center').hidden = !w;
  if (w) { $('center-lng').value = w.point[0]; $('center-lat').value = w.point[1]; }
  renderWhere();
}
function renderWhere() {
  const w = state.where, sameSpot = p => w && Math.abs(w.point[0] - p[2]) < 1e-6 && Math.abs(w.point[1] - p[3]) < 1e-6, custom = w && !WHERES.some(sameSpot);
  const mine = state.people.find(p => p.id === (state.room?.me || state.people[0]?.id)), canMe = mine && !isUnset(mine);
  $('where-row').setAttribute('aria-label', t('Where to meet', '在哪儿见'));
  const fixed = !!state.fixed || where.known, near = !fixed && (!!w || where.near);
  $('where-row').innerHTML = `<button type="button" class="where-opt ${near || fixed ? '' : 'on'}" data-where="mid" aria-pressed="${!near && !fixed}">${fsvg('<circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="20" r="2"/><circle cx="12" cy="11.500" r="1.500"/><path d="m6.500 7.300 4 3.200M17.500 7.300l-4 3.200M12 13.500V18"/>')}<span>${t('Between us', '大家中间')}<small>${t('Fair for everyone', '对每个人都公平')}</small></span></button>
    <button type="button" class="where-opt ${near ? 'on' : ''}" data-where="near" aria-pressed="${near}">${fsvg('<path d="M12 21s7-6.200 7-11a7 7 0 1 0-14 0c0 4.800 7 11 7 11Z"/><circle cx="12" cy="10" r="2.500"/>')}<span>${w ? t(`Near ${esc(w.name)}`, `${esc(w.name)}附近`) : t('Near a place', '某个地方附近')}<small>${t('The Bund, a mall, a station…', '外滩、商场、地铁站…')}</small></span></button>
    <button type="button" class="where-opt ${fixed ? 'on' : ''}" data-where="known" aria-pressed="${fixed}">${fsvg('<path d="M7 21V4M7 5h11l-2.500 4L18 13H7"/>')}<span>${state.fixed ? esc(state.fixed.name) : t('We know the place', '已经选好地方')}<small>${state.fixed ? t('Tap to change', '点击更换') : t('Restaurant, park, event, any point', '餐厅、公园、活动、任意地点')}</small></span></button>
    ${near ? `<div class="where-chips"><button type="button" class="find ${where.find ? 'open' : ''}" data-where="find">${t('Search…', '搜索…')}</button>${custom ? `<button type="button" class="on" data-where="keep">${esc(w.name)}</button>` : ''}${WHERES.map((p, i) => `<button type="button" class="${sameSpot(p) ? 'on' : ''}" data-where="${i}">${esc(t(p[0], p[1]))}</button>`).join('')}${canMe ? `<button type="button" data-where="me">${t('Near me', '我附近')}</button>` : ''}</div>` : ''}`;
  whereEl.classList.toggle('picking', !!(where.known && where.find)); document.body.classList.toggle('picking-place', !!(where.known && where.find));
  $('where-find').hidden = !where.find; $('where-input').placeholder = fixed ? t('Restaurant, park, museum, event…', '餐厅、公园、展览、活动…') : t('Street, mall, metro station…', '街道、商场、地铁站…');
  { const label = $('plan-button').querySelector('span:last-child'); if (label && !state.busy) label.textContent = state.fixed ? t('Show everyone\'s way there', '看大家怎么去') : t('Find a meeting place', '寻找见面地点'); }
}
whereEl.addEventListener('click', event => {
  if (state.busy) return;
  const item = event.target.closest('[data-where-pick]');
  if (event.target.closest('[data-where-pin]')) { where.pinning = true; if (phone.matches) setSheet('peek'); toast(t('Tap the map where you want to meet.', '在地图上点一下见面的位置。')); return; }
  if (item) { const x = where.items[Number(item.dataset.wherePick)]; if (!x) return; where.find = false; $('where-input').value = ''; $('where-list').innerHTML = ''; if (where.known) { setWhere(null); state.fixed = { id: x.id, name: x.name, point: x.point, ...(x.event ? { event: x.event } : {}) }; renderWhere(); } else setWhere({ name: x.name, point: x.point }); markDirty(); fitStep(); return; }
  const b = event.target.closest('[data-where]'); if (!b) return; const k = b.dataset.where;
  if (k === 'keep') return;
  if (k === 'known') { where.known = true; where.near = false; where.find = true; $('where-input').value = ''; renderWhere(); knownIdeas(''); fitStep(); $('where-input').focus({ preventScroll: true }); return; }
  if (where.known || state.fixed) { where.known = false; where.find = false; $('where-list').innerHTML = ''; if (state.fixed) { state.fixed = null; markDirty(); } }
  if (k === 'near') { where.near = true; renderWhere(); fitStep(); return; }
  if (k === 'mid') where.near = false;
  if (k === 'find') { where.find = !where.find; renderWhere(); fitStep(); if (where.find) $('where-input').focus(); return; }
  where.find = false;
  if (k === 'mid') setWhere(null);
  else if (k === 'me') { const p = state.people.find(x => x.id === (state.room?.me || state.people[0]?.id)); setWhere({ name: t('my start', '我的出发点'), point: [...p.point] }); }
  else { const p = WHERES[Number(k)]; setWhere({ name: t(p[0], p[1]), point: [p[2], p[3]] }); }
  markDirty();
});
$('where-input').addEventListener('input', () => {
  clearTimeout(where.timer); where.abort?.abort(); const q = $('where-input').value.trim(), list = $('where-list');
  if (where.known && q.length < 2) { knownIdeas(''); return; }
  if (q.length < 2) { list.innerHTML = ''; return; }
  where.timer = setTimeout(async () => {
    where.abort = new AbortController(); list.innerHTML = `<p>${t('Searching…', '搜索中…')}</p>`;
    try { const found = await api(`/api/places/suggest?${new URLSearchParams({ q, city: '021', ...(where.known ? { kind: 'venue', near: mapCenter().join(',') } : {}) })}`, null, where.abort.signal); where.items = Array.isArray(found) ? found.slice(0, where.known ? 8 : 5) : []; if (where.known) { knownIdeas(q, where.items); return; }
      list.innerHTML = where.items.map((x, i) => `<button type="button" data-where-pick="${i}">${x.photo ? `<img src="${esc(x.photo)}" alt="" referrerpolicy="no-referrer">` : ''}<b>${esc(x.name)}</b><span>${[x.rating ? `★ ${Number(x.rating).toFixed(1)}` : '', x.cost ? `¥${esc(String(x.cost))}` : '', esc(x.address && x.address !== 'Address unavailable' ? x.address : '')].filter(Boolean).join(' · ')}</span></button>`).join('') || `<p>${t('No places found in Shanghai.', '上海范围内没有找到。')}</p>`; fitStep(); }
    catch (error) { if (error.name !== 'AbortError') list.innerHTML = `<p>${esc(error.message)}</p>`; }
  }, 350);
});
/** What can be chosen as "our place": a point on the map, events from the list, and places Gaode found by name. */
function knownIdeas(q, places = []) {
  const low = q.toLowerCase(), hits = eventsFor('all').filter(e => !q || [e.en, e.zh, e.place.en, e.place.zh].some(x => x.toLowerCase().includes(low))).slice(0, q ? 4 : 5);
  where.items = [...hits.map(e => ({ id: `ev-${e.id}`, event: e.id, name: t(e.en, e.zh), address: `${t(e.place.en, e.place.zh)} · ${eventWhen(e)}`, point: e.point, icon: e.cat })), ...places];
  $('where-list').innerHTML = `${q ? '' : `<button type="button" class="where-pin" data-where-pin><i>${ICON.pin}</i><b>${t('Any point on the map', '在地图上点一个位置')}</b><span>${t('A corner, a gate, a bench', '路口、门口、任何地方')}</span></button>${where.items.length ? `<p class="where-title">${t('Events now', '近期活动')}</p>` : ''}`}` + where.items.map((x, i) => `<button type="button" class="${x.photo || x.icon ? 'pic' : ''}" data-where-pick="${i}">${x.photo ? `<img src="${esc(x.photo)}" alt="" referrerpolicy="no-referrer">` : x.icon ? `<i>${icon(x.icon)}</i>` : ''}<b>${esc(x.name)}</b><span>${[x.rating ? `★ ${Number(x.rating).toFixed(1)}` : '', x.cost ? `¥${esc(String(x.cost))}` : '', esc(x.address && x.address !== 'Address unavailable' ? x.address : '')].filter(Boolean).join(' · ')}</span></button>`).join('') + (q && !where.items.length ? `<p>${t('No places found in Shanghai.', '上海范围内没有找到。')}</p>` : ''); fitStep();
}
$('where-input').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); $('where-list').querySelector('[data-where-pick]')?.click(); } });
{ const draw = renderPeople; renderPeople = function (...a) { draw(...a); renderWhere(); renderTry(); }; }

// ---------- One-tap example: three made-up friends, a real search ----------
const tryEl = document.createElement('button'); tryEl.type = 'button'; tryEl.id = 'try-example'; tryEl.className = 'try-example'; $('plan-section').prepend(tryEl);
const exampleBar = document.createElement('div'); exampleBar.id = 'example-bar'; exampleBar.className = 'example-bar'; exampleBar.hidden = true; $('map-section').append(exampleBar);
function renderTry() {
  tryEl.hidden = state.provider !== 'live' || !!state.room || !!state.example || !state.people.every(isUnset);
  tryEl.innerHTML = `<b>${t('See an example', '看个例子')}</b><span>${t('3 friends across Shanghai want hotpot', '上海三位朋友想吃火锅')}</span>`;
  exampleBar.hidden = !state.example;
  exampleBar.innerHTML = `<span>${t('Example: 3 friends', '示例：三位朋友')}</span><button type="button" id="example-end">${t('Plan mine', '规划我的')}</button>`;
}
async function runExample() {
  if (state.busy || state.room) return;
  state.example = true; setWhere(null);
  state.people = [[t('You', '你'), 'a1', 121.436603, 31.195514], [t('Lin', '小林'), 'a4', 121.514632, 31.298043], [t('Mei', '小美'), 'a7', 121.527213, 31.228682]].map(([name, avatar, x, y], i) => ({ id: `ex${i + 1}`, name, avatar, point: [x, y], mode: 'transit' }));
  state.activePerson = 'ex1'; renderPeople(); applyFilters({ cuisine: t('Hotpot', '火锅'), budget: null, maxMinutes: null, date: '', time: '' }); updateMap(true);
  await plan();
}
function endExample() {
  if (!state.example) return; state.example = false; state.result = null; state.selected = null;
  state.people = starterPeople(); if (friends.me) { state.people[0].name = friends.me.name; state.people[0].avatar = friends.me.avatar || null; }
  state.activePerson = state.people[0].id; renderPeople(); applyFilters({ cuisine: '', budget: null, maxMinutes: null, date: '', time: '' }); renderEmptyPlan(); banner(); updateMap(true); setTab('plan');
}
tryEl.addEventListener('click', () => runExample());
exampleBar.addEventListener('click', async event => { if (!event.target.closest('#example-end') || state.busy) return; endExample(); if (!friends.id) await requireProfile(); });
renderWhere(); if (state.config) renderTry();
$('language').addEventListener('change', () => setTimeout(() => { strip.key = ''; chat.key = ''; if (hasResult()) renderStrip(); renderMeet(); renderWhere(); renderTry(); aiNote(''); $('cuisine').placeholder = searchHint(); $('map-3d').setAttribute('aria-label', t('3D map', '3D 地图')); }));
function searchHint() { return state.config?.aiReady === false ? t('Hotpot, coffee, KTV…', '火锅、咖啡、KTV…') : t('Korean, under ¥100, 30 min', '韩餐，人均100内，30分钟'); }
$('cuisine').placeholder = searchHint();


// ---------- What the smart search did, in one line each: shown above the results and above the cards on the map ----------
function dayWord(date) { const today = shanghaiDay(), tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 864e5).toISOString().slice(0, 10); return date === today ? t('today', '今天') : date === tomorrow ? t('tomorrow', '明天') : monthDay(date); }
function areaLine(d) { const a = d.smart?.area; return a ? t(`Near ${esc(a.en)}`, `${esc(a.zh)}附近`) : ''; }
function stripNote(d) {
  if (state.room?.data && meetPhase(state.room) === 'go') return meet.el.querySelector('.meet-now').innerHTML;
  const more = d.more?.length ? `<button type="button" class="note-act" data-more-open>${t(`${d.more.length} more`, `还有 ${d.more.length} 家`)}</button>` : '';
  return [areaLine(d), smartNotes(d)[0], more].filter(Boolean).join(' · '); }
function smartNotes(d) {
  const s = d.smart, label = esc(d.query?.label || ''), out = [], act = (attr, text) => ` <button type="button" class="note-act" ${attr}>${text}</button>`;
  if (d.code === 'NO_ELIGIBLE_PLACE' && d.ranked.length) {
    const best = d.ranked.find(r => r.maxSeconds !== null), limit = d.constraints.maxMinutes;
    if (best && d.ranked.every(r => r.open?.status === 'closed')) out.push(t(`These are closed at ${s.checkedFor.time}.`, `${s.checkedFor.time} 时这些地点已打烊。`) + ['12:00', '18:30'].filter(x => x !== s.checkedFor.time).slice(-1).map(x => act(`data-at="${x}"`, t(`Try ${x}`, `试试 ${x}`))).join(''));
    else if (best && limit) out.push(t(`Nothing within ${limit} min for everyone. The fairest is ${Math.ceil(best.maxSeconds / 60)} min.`, `没有所有人都在 ${limit} 分钟内的地点，最公平的是 ${Math.ceil(best.maxSeconds / 60)} 分钟。`) + act('data-clear="max-minutes"', t('Drop limit', '取消上限')));
  }
  if (s.unknownPlace) out.unshift(t(`I could not find “${esc(s.unknownPlace)}” in Shanghai, so these are between you.`, `在上海没有找到“${esc(s.unknownPlace)}”，以下是你们之间的地点。`));
  if (s.instead) out.push(t(`Gaode lists no “${label}” places here. The closest match is ${s.instead.en} food.`, `高德上这里没有“${label}”，最接近的是${s.instead.zh}。`));
  if (s.shift) out.push((s.shift.reason === 'meal' ? t(`Times are for ${dayWord(s.shift.date)} ${s.shift.time}.`, `以下按${dayWord(s.shift.date)} ${s.shift.time} 计算。`) : s.shift.reason === 'night' ? t(`The metro is closed now, so this is for ${dayWord(s.shift.date)} ${s.shift.time}.`, `地铁已停运，以下按${dayWord(s.shift.date)} ${s.shift.time} 计算。`) : t(`Most are closed now, so this is for ${dayWord(s.shift.date)} ${s.shift.time}.`, `现在大多已打烊，以下按${dayWord(s.shift.date)} ${s.shift.time} 计算。`)) + act('data-now', t('Now instead', '看现在的')));
  if (s.taxi) out.push(t('The metro is closed at this hour, so these are taxi times.', '此时地铁已停运，以下为打车用时。'));
  if (s.loose) out.push(t(`No place is named after “${label}”. These are Gaode's closest suggestions.`, `没有名称直接匹配“${label}”的地点，以下是高德的相近推荐。`));
  if (s.widened) out.push(s.area ? t(`Nothing right there. The closest is ${s.nearestKm} km away.`, `那里没有合适的，最近的在 ${s.nearestKm} 公里外。`) : t(`Nothing close to the middle, so I looked further out.`, '中间点附近没有合适的，已扩大范围。'));
  if (s.failedRoutes) out.push(t('Gaode did not answer for some trips.', '部分路线高德暂未返回。') + act('data-again', t('Search again', '重新搜索')));
  return out;
}
function smartOutcome(d) {
  const s = d.smart, label = esc(d.query?.label || ''), parts = [areaLine(d), ...smartNotes(d)].filter(Boolean).map(x => `<div class="outcome note">${x}</div>`);
  const tries = (s.related || []).map(w => `<button type="button" class="chip-button" data-try="${esc(w)}">${esc(cuisineLabel(w))}</button>`).join('');
  const filters = [$('budget').value && t('budget', '预算'), $('max-minutes').value && t('travel limit', '路程上限')].filter(Boolean).join(t(' and ', '和'));
  if (d.code === 'NO_FOOD_MATCH') parts.push(`<div class="outcome miss"><b>${label ? t(`Nothing found for “${label}”.`, `没有找到“${label}”。`) : t('Nothing found here.', '这里没有找到地点。')}</b>${tries ? `<p>${t('People also like:', '可以试试：')}</p><div class="try-row">${tries}</div>` : `<p>${t('Try another word, or pick one of the icons.', '换个词，或从图标中选择。')}</p>`}</div>`);
  else if (d.code === 'OVER_BUDGET') parts.push(`<div class="outcome miss"><b>${t(`Every match costs more than ¥${d.constraints.budget} per person.`, `匹配的地点人均都超过 ¥${d.constraints.budget}。`)}</b><div class="try-row"><button type="button" class="chip-button" data-clear="budget">${t('Search without a budget', '不限预算再搜')}</button></div></div>`);
  else if (d.code === 'NO_ROUTES') parts.push(`<div class="outcome miss"><b>${t('Gaode found no route for someone at this time.', '这个时间高德没有找到某位朋友的路线。')}</b><p>${t('Check the starting points, or switch that person to Drive.', '请检查出发点，或把该朋友改为驾车。')}</p></div>`);
  else if (d.code === 'NO_ELIGIBLE_PLACE' && !(d.ranked.length && smartNotes(d).length)) {
    const closed = d.ranked.length && d.ranked.every(r => r.open?.status === 'closed');
    parts.push(closed || (!d.ranked.length && !filters) ? `<div class="outcome miss"><b>${t(`Everything we found is closed at ${s.checkedFor.time}.`, `${s.checkedFor.time} 时找到的地点都已打烊。`)}</b><div class="try-row">${['12:00', '18:30'].filter(x => x !== s.checkedFor.time).map(x => `<button type="button" class="chip-button" data-at="${x}">${t(`Try ${x}`, `试试 ${x}`)}</button>`).join('')}</div></div>`
      : `<div class="outcome miss"><b>${t('Nothing fits everyone’s limits yet.', '目前没有满足所有条件的地点。')}</b>${$('max-minutes').value ? `<div class="try-row"><button type="button" class="chip-button" data-clear="max-minutes">${t('Search without the travel limit', '不限路程再搜')}</button></div>` : `<p>${t('Open “What can we change?” to see who would need to give a little.', '打开“可以怎样调整？”看看谁需要让一点。')}</p>`}</div>`);
  }
  return parts.join('');
}
document.addEventListener('click', event => {
  if (state.busy) return;
  const el = event.target.closest('[data-now],[data-again],[data-try],[data-clear],[data-at]'); if (!el || !el.closest('#results,#strip-note')) return;
  event.stopPropagation();
  if (el.hasAttribute('data-now')) { $('date').value = ''; $('time').value = ''; return plan(false, { now: true }); }
  if (el.hasAttribute('data-again')) return plan();
  if (el.dataset.try) { document.querySelectorAll('.quick-picks .pick.active').forEach(b => b.classList.remove('active')); $('cuisine').value = cuisineLabel(el.dataset.try); }
  if (el.dataset.clear) $(el.dataset.clear).value = '';
  if (el.dataset.at) { const at = state.result?.smart?.checkedFor, later = at && el.dataset.at <= at.time; $('date').value = later ? new Date(Date.parse(`${at.date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10) : at?.date || shanghaiDay(); $('time').value = el.dataset.at; }
  renderFilterChips(); plan();
}, true);

// ---------- Active filters as chips under the search box: always visible, one tap removes them ----------
function renderFilterChips() {
  let box = $('filter-chips'); if (!box) { box = document.createElement('div'); box.id = 'filter-chips'; box.className = 'filter-chips'; document.querySelector('.search-field').after(box); }
  const chips = [];
  if ($('budget').value) chips.push(['budget', t(`up to ¥${$('budget').value}`, `人均 ¥${$('budget').value} 内`)]);
  if ($('max-minutes').value) chips.push(['max-minutes', t(`${$('max-minutes').value} min at most`, `最多 ${$('max-minutes').value} 分钟`)]);
  if ($('date').value && $('time').value) chips.push(['date', `${dayWord($('date').value)} ${$('time').value}`]);
  if ($('radius').value && $('radius').value !== 'auto') chips.push(['radius', t(`within ${$('radius').selectedOptions[0].textContent}`, `${$('radius').selectedOptions[0].textContent} 内`)]);
  box.hidden = !chips.length;
  box.innerHTML = chips.map(([id, text]) => `<button type="button" data-drop="${id}">${esc(text)}<i aria-hidden="true">×</i></button>`).join('');
  $('search-clear').hidden = !$('cuisine').value;
}
{
  const x = document.createElement('button'); x.type = 'button'; x.id = 'search-clear'; x.className = 'search-clear'; x.hidden = true; x.textContent = '×'; x.setAttribute('aria-label', t('Clear', '清空'));
  document.querySelector('.search-field').append(x);
  x.addEventListener('click', event => { event.preventDefault(); if (state.busy) return; $('cuisine').value = ''; document.querySelectorAll('.quick-picks .pick.active').forEach(b => b.classList.remove('active')); aiNote(''); markDirty(); renderFilterChips(); $('cuisine').focus(); });
  document.addEventListener('click', event => {
    const b = event.target.closest('[data-drop]'); if (!b || state.busy) return;
    if (b.dataset.drop === 'radius') $('radius').value = 'auto'; else $(b.dataset.drop).value = ''; if (b.dataset.drop === 'date') $('time').value = '';
    renderFilterChips(); markDirty();
  });
  for (const id of ['budget', 'max-minutes', 'date', 'time', 'radius', 'cuisine']) for (const type of ['input', 'change']) $(id).addEventListener(type, () => renderFilterChips());
  { const apply = applyFilters; applyFilters = function (f) { apply(f); renderFilterChips(); }; }
  { const settings = applySettings; applySettings = function (s) { settings(s); renderFilterChips(); }; }
  document.querySelector('.quick-picks')?.addEventListener('click', () => setTimeout(renderFilterChips));
  $('cuisine-suggest')?.addEventListener('click', () => setTimeout(renderFilterChips));
  $('language').addEventListener('change', () => setTimeout(renderFilterChips));
  renderFilterChips();
}

// ---------- Three steps: who, what, where. One question on screen at a time; after a search the form folds into one line. ----------
const stepHead = document.createElement('div'); stepHead.id = 'step-head'; stepHead.className = 'step-head'; $('plan-section').prepend(stepHead);
const stepNext = document.createElement('button'); stepNext.type = 'button'; stepNext.id = 'step-next'; stepNext.className = 'primary-button step-next';
{ const bottom = document.querySelector('.planner-bottom'); bottom.prepend(stepNext); $('plan-section').append(bottom); }
const quick = document.createElement('div'); quick.id = 'who-friends'; quick.className = 'who-friends'; $('people-list').before(quick);
$('meet').after($('room-bar'));
const sumPill = document.createElement('button'); sumPill.type = 'button'; sumPill.id = 'sum-pill'; sumPill.className = 'sum-pill'; $('map-section').append(sumPill);
// The eight most wanted choices; the last tile opens the rest.
{ const row = document.querySelectorAll('.pick-row'), main = ['火锅', '日料', '韩餐', '咖啡', 'KTV', '电影院'];
  document.querySelectorAll('.quick-picks .pick').forEach(b => b.classList.toggle('main', main.includes(b.dataset.pick)));
  row[1].insertAdjacentHTML('beforeend', `<button type="button" class="pick main" id="pick-events"><i class="pick-ic">${icon('show')}</i><span></span></button><button type="button" class="pick main" id="pick-more" aria-expanded="false"><i class="pick-ic">${fsvg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>')}</i><span></span></button>`);
  $('pick-events').onclick = () => { $('ev-toggle').click(); };
  $('pick-more').onclick = () => { const on = document.querySelector('.quick-picks').classList.toggle('all'); $('pick-more').setAttribute('aria-expanded', on); drawSteps(); }; }
function stepHeight() {
  if (steps.view === 'results') return Math.round(innerHeight * .62);
  const plan = $('plan-section'); if (!plan || !phone.matches) return Math.round(innerHeight * .46);
  const last = document.querySelector('.planner-bottom'); if (!last) return Math.round(innerHeight * .46);
  const top = plan.getBoundingClientRect().top, ends = [...plan.children].filter(x => x !== last && x.offsetHeight).map(x => x.getBoundingClientRect().bottom - top); // the button sticks to the edge, so it is counted by its height only
  return Math.min(Math.max(280, Math.max(0, ...ends) + last.offsetHeight + 40), innerHeight - TAB_H - 190);
}
function fitStep() { if (phone.matches && sheetEl.dataset.state === 'half') setSheet('half', true); }
const wishText = () => cuisineLabel($('cuisine').value.trim()) || t('Any food', '吃什么都行');
const whereText = () => { const a = steps.view === 'results' && state.result?.smart?.area; return state.fixed ? t('your choice', '你们选的') : a ? t(a.en, a.zh) : state.where ? state.where.name : t('between us', '大家中间'); };
function drawSteps() {
  document.body.dataset.step = STEPS[steps.at]; stepNext.classList.toggle('quiet', steps.at === 0 && state.people.length < 2);
  const title = [t("Who's coming?", '谁来？'), t('What do you feel like?', '想吃什么、玩什么？'), t('Where?', '在哪儿？')][steps.at];
  const sub = [state.room?.data ? meet.el.querySelector('.meet-now').innerHTML : state.people.length < 2 ? t('Invite a friend, or add them by address.', '邀请好友，或按地址添加。') : '', t('Tap one, or type anything.', '点一个，或直接输入。'), `${esc(wishText())} · ${state.people.map(p => esc(p.name)).join(t(', ', '、'))}`][steps.at];
  stepHead.innerHTML = `<div class="step-bars">${steps.at ? `<button type="button" data-step-to="${steps.at - 1}" aria-label="${t('Back', '返回')}">${fsvg('<path d="m15 5-7 7 7 7"/>')}</button>` : ''}${STEPS.map((_, i) => `<i class="${i <= steps.at ? 'on' : ''}"></i>`).join('')}</div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}`;
  stepNext.textContent = steps.at === 0 ? (state.people.length > 1 ? t(`Next with ${state.people.length} people`, `${state.people.length} 个人，下一步`) : t('Next', '下一步')) : $('cuisine').value.trim() ? t('Next', '下一步') : t('Any food is fine', '吃什么都行');
  { const k = $('known-jump'); if (k) k.textContent = t('We already know the place', '已经选好地方了？直接去'); }
  $('pick-events').querySelector('span').textContent = t('Events', '活动'); $('pick-more').querySelector('span').textContent = document.querySelector('.quick-picks').classList.contains('all') ? t('Less', '收起') : t('More', '更多');
  const inPlan = new Set(state.people.map(p => p.id)), free = friends.list.filter(f => !inPlan.has(friends.planned[f.id]) && !(f.meet && f.meet.roomId === state.room?.id)), can = !state.room || state.room.owner;
  quick.innerHTML = can && state.people.length < 5 && !state.example ? free.map(f => `<button type="button" data-who="${esc(f.id)}">${friendAvatar(f)}<span>${esc(f.name)}</span></button>`).join('') + `<button type="button" data-who-new>${`<span class="f-avatar plus">${fsvg('<path d="M12 5v14M5 12h14"/>')}</span>`}<span>${t('Invite', '邀请')}</span></button><button type="button" data-who-address><span class="f-avatar plus">${ICON.map}</span><span>${t('Address', '按地址')}</span></button>` : '';
  requestAnimationFrame(fitStep);
}
function goStep(i) { steps.at = i; steps.editing = true; syncView(); drawSteps(); renderWhere(); if (phone.matches) setSheet('half'); sheetBody.scrollTo({ top: 0 }); $('plan-section').scrollTo?.({ top: 0 }); if (!map.moved && !ev.on) updateMap(true); }
/** Results are on screen while searching and after; a change or "Change" brings the questions back. */
function syncView() {
  const v = !steps.editing && (state.busy || (state.result && !state.dirty)) ? 'results' : 'steps';
  if (v !== steps.view || document.body.dataset.view !== v) { steps.view = v; document.body.dataset.view = v; if (v === 'steps') drawSteps(); if (phone.matches && sheetEl.dataset.state !== 'peek') { setSheet(v === 'results' && !state.busy && state.result?.ranked.length ? 'peek' : 'half', true); sheetBody.scrollTop = 0; } }
  sumPill.hidden = v !== 'results' || ev.on;
  sumPill.innerHTML = state.result?.place ? `${navIcons.meetup}<span>${esc(state.result.place.name)} · ${t(`${state.people.length} people`, `${state.people.length} 人`)}</span><b>${t('Change', '修改')}</b>` : `${navIcons.meetup}<span>${esc(state.result?.eventId || state.result?.ranked?.[0]?.venue.event ? t('Event', '活动') : wishText())}${state.result?.ranked?.[0]?.venue.event || /附近|旁边|边上|near |next to /i.test(wishText()) ? '' : ` · ${esc(whereText())}`} · ${t(`${state.people.length} people`, `${state.people.length} 人`)}</span><b>${t('Change', '修改')}</b>`;
}
stepHead.addEventListener('click', event => { const b = event.target.closest('[data-step-to]'); if (b && !state.busy) goStep(Number(b.dataset.stepTo)); });
sumPill.addEventListener('click', () => { if (!state.busy) goStep(state.example ? 1 : 2); });
quick.addEventListener('click', event => { const b = event.target.closest('button'); if (!b || state.busy) return; if (b.dataset.who) friendMeet(b.dataset.who); else if (b.hasAttribute('data-who-address')) addBlankPerson(); else $('friends-button').click(); });
stepNext.addEventListener('click', () => {
  if (steps.at === 0) {
    if (state.people.length < 2) { toast(t('Add at least one friend first.', '请先添加至少一位好友。')); return; }
    const mine = state.people.filter(p => isUnset(p) && (!state.room || p.id === state.room.me)); // a friend in the group sets their own start on their phone
    if (state.provider === 'live' && mine.length) { state.activePerson = mine[0].id; renderPeople(); toast(t(`Where does ${mine[0].name} start from? Search an address or use the location button.`, `${mine[0].name}从哪儿出发？搜索地址，或点定位按钮。`)); return; }
    goStep(1); return;
  }
  leaveWhat();
});
function leaveWhat() {
  const text = $('cuisine').value.trim();
  // "hotpot near the Bund" already answers the last question.
  const i = WHERES.findIndex(p => text.toLowerCase().includes(p[0].replace(/^the /, '').toLowerCase()) || text.includes(p[1]));
  if (i >= 0 || /附近|旁边|边上|(?:^|\s)(?:near|next to|close to|around|возле|около|рядом)\s/iu.test(text)) { steps.at = 2; $('plan-button').click(); return; }
  goStep(2);
}
document.querySelector('.quick-picks').addEventListener('click', event => { if (event.target.closest('[data-pick]') && !state.busy) setTimeout(() => { if ($('cuisine').value.trim()) leaveWhat(); }, 0); });
$('cuisine-suggest').addEventListener('click', event => { if (event.target.closest('button') && !state.busy) setTimeout(leaveWhat, 0); });
$('cuisine').addEventListener('keydown', event => { if (event.key === 'Enter' && !event.isComposing && document.body.dataset.step === 'what') { event.preventDefault(); event.stopImmediatePropagation(); $('cuisine').blur(); leaveWhat(); } }, true);
$('cuisine').addEventListener('input', () => { stepNext.textContent = $('cuisine').value.trim() ? t('Next', '下一步') : t('Any food is fine', '吃什么都行'); });
$('plan-button').addEventListener('click', event => { if (where.known && !state.fixed) { event.stopImmediatePropagation(); toast(t('Choose the place first.', '请先选择一个地点。')); $('where-input').focus(); return; } steps.editing = false; }, true);
// A short way for groups that already know where they are going.
const knownJump = document.createElement('button'); knownJump.type = 'button'; knownJump.id = 'known-jump'; knownJump.className = 'known-jump'; document.querySelector('.wish-section').append(knownJump);
knownJump.addEventListener('click', () => { if (state.busy) return; goStep(2); whereEl.querySelector('[data-where=known]').click(); });
{ const old = plan; plan = async function (...a) { steps.editing = false; const p = old(...a); syncView(); try { return await p; } finally { syncView(); } }; }
{ const old = renderPeople; renderPeople = function (...a) { old(...a); if (steps.view === 'steps') drawSteps(); syncView(); }; }
{ const old = renderResults; renderResults = function (...a) { const x = old(...a); syncView(); return x; }; }
{ const old = markDirty; markDirty = function (...a) { old(...a); syncView(); }; }
{ const old = friendApply; friendApply = function (d) { old(d); if (steps.view === 'steps' && steps.at === 0) drawSteps(); }; }
{ const old = renderMeet; renderMeet = function () { old(); if (state.room?.data?.plan && hasResult()) renderStrip(); if (steps.view === 'steps' && steps.at === 0) { const x = stepHead.querySelector('p'), now = state.room?.data ? meet.el.querySelector('.meet-now').innerHTML : ''; if (now && x?.innerHTML !== now) drawSteps(); } }; }
document.body.append($('invite-banner')); // above the panel, wherever people are
{ const old = banner; banner = function (message = '', type = '') { old(message, type); if (message && type === 'error') toast(message); }; }
{ const old = drawEvents; drawEvents = function (...a) { old(...a); syncView(); }; }
{ const old = endExample; endExample = function () { old(); goStep(0); }; }
$('language').addEventListener('change', () => setTimeout(() => { drawSteps(); syncView(); }));
addEventListener('resize', () => requestAnimationFrame(fitStep));
document.querySelector('.more-options')?.addEventListener('toggle', fitStep);
new MutationObserver(() => requestAnimationFrame(fitStep)).observe($('filter-chips'), { attributes: true, childList: true });
drawSteps(); syncView();

// ---------- "Show everyone's route": all trips to the chosen place, played on one clock ----------
const playBtn = document.createElement('button'); playBtn.type = 'button'; playBtn.id = 'play-routes'; playBtn.className = 'play-routes'; playBtn.hidden = true; $('map-section').append(playBtn);
let playing = 0;
const chosenPlace = () => state.result?.ranked.find(r => r.venue.id === state.selected);
function drawPlay() {
  const r = chosenPlace(); playBtn.hidden = steps.view !== 'results' && phone.matches || state.dirty || state.busy || ev.on || !r?.routes?.some(x => x.status === 'ok' && x.legs?.some(l => l.path?.length >= 2));
  playBtn.innerHTML = `${fsvg('<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>')}<span>${playing ? t('Play again', '重播') : t("Show everyone's route", '看大家的路线')}</span>`;
}
playBtn.addEventListener('click', () => {
  const r = chosenPlace(); if (!r) return;
  if (phone.matches && sheetEl.dataset.state !== 'peek') setSheet('peek', true);
  const minutes = state.people.map(p => { const x = r.routes.find(z => z.participantId === p.id); return x?.durationSeconds ? Math.ceil(x.durationSeconds / 60) : 0; });
  if (map.playRoutes(minutes, m => t(`${m} min`, `${m} 分钟`), null)) { playing = r.venue.id; drawPlay(); }
});
{ const old = syncView; syncView = function () { old(); if (playing && playing !== state.selected) playing = 0; drawPlay(); }; }
syncView();

// "More" on a card stays open while the card is redrawn (votes, answers from Gaode).
$('results').addEventListener('toggle', event => { if (!event.target.matches?.('.card-more')) return; const id = event.target.closest('.venue-card')?.querySelector('[data-venue]')?.dataset.venue; if (event.target.open) state.more = id; else if (state.more === id) state.more = null; }, true);

// ---------- On the way: next step in big letters, everyone moving on the map, no extra Gaode requests ----------
// Real position = GPS younger than a minute. Otherwise the timetable moves the face on and the screen says "about".
const trip = { on: false, sim: 0, venue: null, me: null, people: new Map(), started: 0, gps: false, watch: null, follow: false, wake: null, frame: 0, drawn: 0, moved: 0, key: '', routing: false, asked: 0 };
const TRIP_KEY = 'w2m.trip', TRIP_MAX_MS = 2 * 60 * 60 * 1000;
const tripEl = document.createElement('section'); tripEl.id = 'trip'; tripEl.className = 'trip'; tripEl.hidden = true;
tripEl.innerHTML = '<div class="trip-top" id="trip-top" aria-live="polite"></div><button type="button" class="trip-view" id="trip-view"></button><div class="trip-bottom" id="trip-bottom"></div>';
$('map-section').append(tripEl);
const tripAsk = document.createElement('dialog'); tripAsk.id = 'trip-ask'; tripAsk.className = 'friends-dialog trip-ask'; document.body.append(tripAsk);
const TRIP_ICON = { walk: ICON.walk, train: ICON.train, bus: ICON.bus, ride: ICON.train, flag: ICON.flag, ahead: fsvg('<path d="M12 20V5M6 11l6-6 6 6"/>'), left: fsvg('<path d="M19 20v-6a4 4 0 0 0-4-4H5M10 5 5 10l5 5"/>'), right: fsvg('<path d="M5 20v-6a4 4 0 0 1 4-4h10M14 5l5 5-5 5"/>') };
const tripNow = () => trip.sim ? trip.started + (Date.now() - trip.started) * trip.sim : Date.now();
const clockAt = ms => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai' });
const minutesText = s => t(`${Math.ceil(s / 60)} min`, `${Math.ceil(s / 60)} 分钟`);

/** The big "Go" button on a place. In a group everybody goes to the same place: the one with the most votes. */
async function goTo(r) {
  if (trip.on || state.busy) return;
  const room = state.room;
  if (room && !room.token) { openJoin(room.data); return; }
  const mineId = room?.me || state.people[0]?.id, route = r.routes.find(x => x.participantId === mineId);
  if (!buildTrip(route)) { toast(t('Gaode has no route for you to this place.', '高德没有返回你到这里的路线。')); return; }
  if (room?.data?.plan) {
    if (!room.data.live?.destination && room.data.votes?.[room.me] !== r.venue.id) await castVote(r.venue.id);
    const dest = state.room?.data?.live?.destination;
    if (dest && dest.id !== r.venue.id) { askChange(r.venue, dest); return; }
  }
  if (state.example) { beginTrip(r, { sim: true }); return; }
  askStart(r);
}
function askStart(r) {
  const room = state.room, can = window.isSecureContext && navigator.geolocation, group = !!room;
  tripAsk.innerHTML = `<div class="dialog-heading"><div><h2>${t(`To ${esc(venueName(r.venue))}`, `去${esc(venueName(r.venue))}`)}</h2></div><button class="close-button" data-close="trip-ask" aria-label="${t('Close', '关闭')}">×</button></div>
    <p>${group ? t('With your location, friends see where you are until you arrive, for 2 hours at most. Without it, they see an estimate from the route.', '开启位置后，好友能看到你到哪了，到达即停止，最长 2 小时。不开启时，好友看到的是按路线推算的大概位置。') : t('Your location shows where you are on the route. It stays on this phone.', '开启位置后，可以看到自己在路线上的位置，位置只留在这台手机上。')}</p>
    ${can ? `<button type="button" class="primary-button" data-trip-start="gps">${t('Go with my location', '开启位置，出发')}</button>` : `<p class="f-note">${t('Location needs the https:// link of this site.', '定位需要通过本网站的 https:// 链接打开。')}</p>`}
    <button type="button" class="trip-plain" data-trip-start="plain">${t('Go without location', '不开启位置，出发')}</button>`;
  tripAsk.onclick = event => { if (event.target.closest('[data-close]')) { tripAsk.close(); return; } const b = event.target.closest('[data-trip-start]'); if (!b) return; tripAsk.close(); beginTrip(r, { gps: b.dataset.tripStart === 'gps' }); };
  tripAsk.showModal();
}
/** The group is heading somewhere else: change it for everybody, or join them. */
function askChange(venue, dest) {
  tripAsk.innerHTML = `<div class="dialog-heading"><div><h2>${t(`Everyone goes to ${esc(venueName(dest))}`, `大家正要去${esc(venueName(dest))}`)}</h2></div><button class="close-button" data-close="trip-ask" aria-label="${t('Close', '关闭')}">×</button></div>
    <p>${t('Change the place for the whole group? Everyone is told at once.', '要为全组换地方吗？大家会立刻收到通知。')}</p>
    <button type="button" class="primary-button" data-ask="new">${t(`Change to ${esc(venueName(venue))}`, `改去${esc(venueName(venue))}`)}</button><button type="button" class="trip-plain" data-ask="old">${t(`Go to ${esc(venueName(dest))}`, `还是去${esc(venueName(dest))}`)}</button>`;
  tripAsk.onclick = async event => { if (event.target.closest('[data-close]')) { tripAsk.close(); return; } const b = event.target.closest('[data-ask]'); if (!b) return; tripAsk.close(); if (b.dataset.ask === 'old' || await setGoal({ venueId: venue.id })) joinGoal(); };
  tripAsk.showModal();
}
/** Changes the place for the whole group. */
async function setGoal(body) {
  try { const view = await roomCall('POST', `/api/rooms/${state.room.id}/goal`, body); await applyRoom(view); return true; } catch (error) { toast(error.message); return false; }
}
const myPerson = () => (state.room?.data?.people || state.people).find(p => p.id === (state.room?.me || state.people[0]?.id));
/** To the place the group goes to now: with the route we have, or one new request from where I am. */
async function joinGoal() {
  const dest = state.room?.data?.live?.destination, venue = dest?.venue || state.result?.ranked.find(r => r.venue.id === dest?.id)?.venue; if (!venue) return;
  await goToVenue(venue);
}
async function goToVenue(venue) {
  const moving = trip.on && !trip.sim, was = moving ? mine() : null, gps = trip.gps, now = Date.now(), seen = was?.who && look(was.who, now), from = seen && !seen.arrived ? seen.point : seen?.arrived ? trip.venue.point : null;
  const r = state.result?.ranked.find(x => x.venue.id === venue.id), me = myPerson(); if (!me) return;
  let route = r?.routes.find(x => x.participantId === me.id), mode = trip.mode, asked = null;
  if (from || !buildTrip(route)) {
    toast(t('Asking Gaode for your way there…', '正在查询你的路线…'));
    try { route = (await askRoute(venue, from || me.point, mode || me.mode)).route; asked = { point: from || me.point, mode: mode || me.mode }; } catch (error) { toast(error.message); if (!buildTrip(route)) return; }
  }
  const go = { venue, asked, routes: [route, ...(r?.routes || []).filter(x => x.participantId !== me.id)] };
  if (!moving) { askStart(go); return; }
  await beginTrip(go, { gps, moved: true }); if (r) state.selected = venue.id;
  if (was.who.point && now - was.who.pointAt < 60000 && !seen.arrived) { takeFix(mine().who, was.who.point, 0, was.who.pointAt); tripTick(true); if (gps && trip.room) tellGroup({ point: was.who.point, accuracy: 50 }); }
  if (gps) wakeGps();
}
/** One new route. A trip without a group, and a person who has not set off yet, use the same address. */
const askRoute = (venue, point, mode) => api('/api/trip/route', { provider: state.provider, participant: { id: myPerson().id, name: myPerson().name, point, mode: mode || 'transit' }, venue: { id: venue.id, point: venue.point, entrance: venue.entrance ?? null } });
document.addEventListener('click', event => { if (event.target.closest('[data-goal-go]') && !trip.on) { event.stopPropagation(); joinGoal(); } }, true);
function tripPerson(p, i, route, startedAt) { const way = buildTrip(route); return { id: p.id, name: p.name, avatar: p.avatar || null, color: colors[i], plan: way, way, who: way ? traveller(way, startedAt) : null, left: null, seen: null, routeKey: null }; }
async function beginTrip(r, { gps = false, sim = false, saved = null, moved = false } = {}) {
  if (!buildTrip(r.routes.find(x => x.participantId === (state.room?.me || state.people[0]?.id)))) { toast(t('Gaode has no route for you to this place.', '高德没有返回你到这里的路线。')); return; }
  const room = state.room, people = room?.data?.people || state.people, at = saved?.started || Date.now();
  trip.me = room?.me || people[0].id; trip.venue = r.venue; trip.started = at; trip.gps = gps; trip.key = ''; trip.arrivedAt = 0; trip.ending = 0; trip.asked = 0; trip.open = false; trip.cheered = false; trip.coarse = 0; trip.fixAt = 0; trip.kick = Date.now(); if (!moved) trip.mode = saved?.mode || null; clearTimeout(trip.retry);
  trip.people = new Map(people.map((p, i) => [p.id, tripPerson(p, i, r.routes.find(x => x.participantId === p.id), at)]));
  const longest = Math.max(1, ...[...trip.people.values()].map(p => p.way?.total || 0)); trip.sim = sim ? Math.max(1, longest / 70) : 0; // the example: a whole trip in 70 seconds
  if (sim) for (const p of trip.people.values()) p.left = at;
  if (saved?.from) mine().who = traveller(mine().way, saved.from); // a route asked for on the way starts later than the trip
  trip.from = saved?.from || at; mine().left = at; trip.on = true; trip.room = room?.id || null;
  document.body.classList.add('trip-on'); tripEl.hidden = false; ev.on = false;
  if (playing) playing = 0;
  tripLines(); tripTick(true); trip.follow = false; requestAnimationFrame(() => { map.amap?.resize?.(); tripPads(); map.tripFit(); });
  cancelAnimationFrame(trip.frame); tripLoop(); keepAwake();
  if (sim) return;
  saveTrip(r);
  if (room && !saved) { await tellGroup({ left: true }); if (r.asked) tellRoute(r.asked); }
  if (gps && trip.on) { share.lastSent = 0; if (room) startSharing(); else soloWatch(); }
}
const mine = () => trip.people.get(trip.me);
/** "I left" and "I'm here" must reach the group even when there is no signal at that moment. */
async function tellGroup(body) {
  const room = trip.room, start = trip.started; clearTimeout(trip.retry); if (!room) return;
  try { applyLive(await roomCall('POST', `/api/rooms/${room}/live`, body)); }
  catch (error) { if (error.code) toast(error.message); else trip.retry = setTimeout(() => { if (trip.started === start && state.room?.id === room) tellGroup(body); }, 8000); }
}
/** Friends draw me on the way I really take. The server has just asked Gaode for this same way, so it answers from memory. */
async function tellRoute(asked) { if (trip.room) try { const out = await roomCall('POST', `/api/rooms/${trip.room}/route`, asked); if (out.live) applyLive(out.live); } catch { /* they still see the position */ } }
function soloWatch() {
  if (trip.watch !== null) return;
  clearTimeout(trip.limit); trip.limit = setTimeout(tripNoGps, Math.max(0, TRIP_MAX_MS - (Date.now() - trip.started)));
  trip.watch = navigator.geolocation.watchPosition(tripFix, error => { if (error.code === 1) tripNoGps(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
}
function tripFix(position) {
  const me = trip.on && !trip.sim && mine(); if (!me?.who || me.who.arrived) return;
  const point = wgsToGcj(position.coords.longitude, position.coords.latitude), accuracy = position.coords.accuracy || 0;
  trip.coarse = accuracy > 300 ? accuracy : 0; trip.fixAt = Date.now();
  const now = Date.now(), at = position.timestamp; // some phones send a wrong clock with the position
  takeFix(me.who, point, accuracy, at > now - 30_000 && at <= now ? at : now);
  if (accuracy <= 300 && tripMetres(point, trip.venue.point) <= 80 + Math.min(accuracy, 70)) tripArrived();
  tripTick();
}
/** Browsers stay silent while a phone stands still, and drop the watch when it sleeps. So: ask ourselves, and start the watch again. */
function wakeGps() {
  if (!trip.on || trip.sim || !trip.gps || document.hidden || mine()?.who?.arrived || !navigator.geolocation) return;
  trip.kick = Date.now();
  if (trip.room) { const id = share.watchId; if (id !== null) { navigator.geolocation.clearWatch(id); share.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 }); } else startSharing(); } else { if (trip.watch !== null) navigator.geolocation.clearWatch(trip.watch); trip.watch = null; soloWatch(); }
}
function gpsOn() { trip.gps = true; trip.fixAt = 0; share.lastSent = 0; if (trip.room) startSharing(); else soloWatch(); tripTick(true); }
function tripNoGps() { if (!trip.on) return; trip.gps = false; if (trip.watch !== null) navigator.geolocation.clearWatch(trip.watch); trip.watch = null; tripTick(true); }
async function tripArrived(told = false) {
  const me = mine(); if (!me?.who || me.who.arrived) return;
  me.who.arrived = true; me.there = trip.arrivedAt = Date.now(); if (trip.watch !== null) navigator.geolocation.clearWatch(trip.watch); trip.watch = null; endWatch(); share.roomId = null;
  try { localStorage.removeItem(TRIP_KEY); } catch {}
  tripTick(true);
  if (trip.room && !told && !trip.sim) await tellGroup({ arrived: true });
}
function endTrip() {
  const quit = !mine()?.who?.arrived && !trip.sim; trip.on = false; if (quit) clearTimeout(trip.retry); clearTimeout(trip.limit); clearTimeout(trip.timer); cancelAnimationFrame(trip.frame); trip.wake?.release?.().catch?.(() => {}); trip.wake = null;
  if (trip.watch !== null) navigator.geolocation.clearWatch(trip.watch); trip.watch = null; try { localStorage.removeItem(TRIP_KEY); } catch {}
  if (quit && trip.room) { share.roomId = trip.room; stopSharing(true); }
  document.body.classList.remove('trip-on'); tripEl.hidden = true; map.tripPad = null; map.tripHide(); requestAnimationFrame(() => { map.amap?.resize?.(); updateMap(true); }); syncView(); drawLive();
}
/** The screen stays on where the browser can do it; it has to be asked again each time the page comes back. */
async function keepAwake() { if (!trip.on || document.hidden || !navigator.wakeLock) return; try { trip.wake = await navigator.wakeLock.request('screen'); if (!trip.on) trip.wake.release(); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && trip.on) { share.sending = false; keepAwake(); wakeGps(); tripTick(true); roomPoll(); } });
function saveTrip(r) {
  const me = mine(), route = { ...r.routes.find(x => x.participantId === trip.me), ...(trip.newRoute || {}) };
  try { localStorage.setItem(TRIP_KEY, JSON.stringify({ room: trip.room, started: trip.started, from: trip.from, mode: trip.mode, gps: trip.gps, venue: r.venue, person: { id: me.id, name: me.name, avatar: me.avatar }, route })); } catch {}
}
/** The phone may reload the page on the way: carry on where we were. */
function savedTrip() { try { const x = JSON.parse(localStorage.getItem(TRIP_KEY) || 'null'); if (x && Date.now() - x.started < TRIP_MAX_MS) return x; localStorage.removeItem(TRIP_KEY); } catch {} return null; }
async function restoreTrip() {
  const x = savedTrip(); if (!x) return;
  if (x.room && !state.room) {
    let gone = false; try { await api(`/api/rooms/${x.room}`); } catch { gone = navigator.onLine !== false; }
    if (!gone) { const lang = new URLSearchParams(location.search).get('lang'); location.replace(`/?room=${x.room}${lang ? `&lang=${lang}` : ''}`); return; }
    x.room = null;
  }
  if ((x.room || null) !== (state.room?.id || null)) return;
  if (!x.room) { state.people = [{ ...x.person, point: x.route.legs[0]?.path[0] || x.venue.point, mode: x.route.mode || 'transit' }, ...state.people.slice(1)]; renderPeople(); }
  const ranked = state.room?.data?.plan?.ranked.find(r => r.venue.id === x.venue.id);
  beginTrip({ venue: x.venue, routes: [x.route, ...(ranked?.routes || []).filter(q => q.participantId !== x.route.participantId)] }, { gps: x.gps, saved: x });
}
function tripLines() { map.tripShow([...trip.people.values()].filter(p => p.way && !p.way.guess && (p.id === trip.me || p.left)).sort((a, b) => (a.id === trip.me) - (b.id === trip.me)).map(p => ({ id: p.id, legs: p.way.legs, color: p.color, mine: p.id === trip.me })), trip.venue, marks(mine().way, t)); }
function tripPads() { map.tripPad = [$('trip-top').offsetHeight + 56, $('trip-bottom').offsetHeight + 34, 84, 84]; }
/** What friends' phones told the group: who left, their last position, a new route, who is there. */
function tripFriends() {
  const live = state.room?.data?.live; if (!trip.room || !live) return;
  const base = state.room.liveAt || Date.now(); let redraw = false;
  for (const p of trip.people.values()) {
    const l = live.people.find(x => x.personId === p.id);
    if (p.id === trip.me) continue;
    if (!l) { if (p.left) { p.left = null; redraw = true; if (p.way) p.who = traveller(p.way, Date.now()); } continue; }
    const left = l.leftSecondsAgo !== null ? base - l.leftSecondsAgo * 1000 : l.point ? base - l.secondsAgo * 1000 : null;
    const again = p.left && l.leftSecondsAgo !== null && left - p.left > 10_000;
    if (left && (!p.left || again)) { p.left = left; if (again && !l.route) { p.way = p.plan; p.routeKey = null; if (!p.way) p.who = null; } if (p.way) p.who = traveller(p.way, left); redraw = true; }
    if (left === null && p.left) { p.left = null; redraw = true; }
    if (l.route) { const key = `${l.route.durationSeconds}:${l.route.legs.length}:${l.route.distanceMeters}`; if (key !== p.routeKey) { p.routeKey = key; const way = buildTrip(l.route); if (way) { p.way = way; p.who = traveller(way, base - l.routeSecondsAgo * 1000); redraw = true; } } }
    // A friend whose route we do not know yet is still shown where they are, with a rough time.
    if (!p.who && l.point && !l.arrived) { const m = tripMetres(l.point, trip.venue.point); p.way = buildTrip({ durationSeconds: Math.max(60, m * 1.35 / 4), legs: [{ type: 'walking', path: [l.point, trip.venue.point] }] }); if (p.way) { p.way.guess = true; p.who = traveller(p.way, base); } }
    if (!p.who) continue;
    if (l.point) takeFix(p.who, l.point, l.accuracy, base - l.secondsAgo * 1000);
    if (l.arrived && !p.who.arrived) p.there = base - l.secondsAgo * 1000;
    p.who.arrived = l.arrived;
  }
  if (redraw) tripLines();
}
function tripLoop() {
  if (!trip.on) return;
  if (!trip.sim) { const quiet = Date.now() - Math.max(trip.fixAt || 0, trip.kick || 0); if (quiet > 20000) wakeGps(); tripTick(true); clearTimeout(trip.timer); trip.timer = setTimeout(tripLoop, 1000); return; }
  const now = performance.now(); if (now - trip.moved > 50) { trip.moved = now; tripTick(); }
  trip.frame = requestAnimationFrame(tripLoop);
}
/** How someone moves right now (a small sign on the face) and the trail behind them. */
function going(p, v) {
  if (v.arrived) return { by: 'here' };
  if (v.off || p.way.guess) return { by: v.moving || 'walk', icon: v.moving === 'walk' ? ICON.walk : TRIP_ICON.ahead, trail: null };
  const at = placeAt(p.way, v.sec), leg = p.way.legs[at.leg], by = leg.type === 'transit' ? (at.waiting ? 'wait' : 'ride') : leg.type === 'walking' ? 'walk' : 'ride';
  const icon = leg.type === 'transit' ? (lineSign(leg.line).metro ? ICON.train : ICON.bus) : leg.type === 'walking' ? ICON.walk : leg.type === 'bicycling' ? ICON.bike : leg.type === 'moped' ? ICON.moped : ICON.car;
  return { by, icon, trail: at.waiting || p.who.off ? null : piece(p.way, Math.max(0, v.sec - Math.max(300, p.way.total * .35)), v.sec) };
}
function tripTick(force = false) {
  if (!trip.on) return; tripFriends();
  const now = tripNow(), views = new Map(), claimed = state.room?.data?.claimed;
  for (const p of trip.people.values()) if (p.who && p.left) { if (trip.sim && now - trip.started >= p.way.total * 1000 && !p.who.arrived) { p.who.arrived = true; p.there = p.way.total; } views.set(p.id, look(p.who, now)); }
  map.tripMove([...trip.people.values()].filter(p => views.has(p.id)).map(p => { const v = views.get(p.id); return { id: p.id, name: p.name, avatar: p.avatar, color: p.color, me: p.id === trip.me, point: v.arrived ? trip.venue.point : v.point, approx: v.approx && !trip.sim, arrived: v.arrived, ...going(p, v) }; }));
  { const v = views.get(trip.me); if (v && performance.now() - (trip.greyed || 0) > 300) { trip.greyed = performance.now(); map.tripDone(v.arrived || v.off || v.sec < 5 ? null : piece(mine().way, 0, v.sec)); } }
  if (trip.follow && !map.moved && performance.now() - (trip.followed || 0) > (trip.sim ? 900 : 3000)) { trip.followed = performance.now(); map.tripFit(trip.me, trip.sim ? 14.3 : 16); }
  if (!force && performance.now() - trip.drawn < (trip.sim ? 250 : 900)) return; trip.drawn = performance.now();
  drawTripTop(views); drawTripBottom(views, now, claimed); $('trip-view').textContent = trip.follow && !map.moved ? t('See everyone', '看全部') : t('My position', '看自己');
  const h = $('trip-top').offsetHeight + '/' + $('trip-bottom').offsetHeight; if (h !== trip.h) { trip.h = h; tripPads(); if (!trip.follow && !map.moved && !trip.open) map.tripFit(); document.documentElement.style.setProperty('--trip-bottom', `${$('trip-bottom').offsetHeight}px`); }
}
const setHtml = (el, html) => { if (el.dataset.html !== html) { el.dataset.html = html; el.innerHTML = html; } };
function drawTripTop(views) {
  const me = mine(), v = views.get(trip.me); if (!v) return;
  const place = venueName(trip.venue), dest = state.room?.data?.live?.destination, h = v.arrived ? { icon: 'flag', main: t('You are here', '你到了'), sub: place, then: '' } : v.off ? { icon: 'ahead', main: t(`${far(v.metres, t)} to ${place}`, `离${place}还有 ${far(v.metres, t)}`), sub: t('You took another way', '你走了另一条路'), then: '' } : hint(me.way, v.sec, place, t);
  const age = v.age === null ? '' : v.age < 90 ? t(`${v.age} s ago`, `${v.age} 秒前`) : t(`${Math.round(v.age / 60)} min ago`, `${Math.round(v.age / 60)} 分钟前`);
  let note = '';
  if (trip.sim) note = `<p class="trip-note">${t(`Example: time runs ${Math.round(trip.sim)} times faster. Not real positions.`, `示例：时间加快 ${Math.round(trip.sim)} 倍，不是真实位置。`)}</p>`;
  else if (trip.room && dest && dest.id !== trip.venue.id) note = `<div class="trip-alert"><span>${(n => n ? t(`${esc(n)} changed the place: ${esc(venueName(dest))}`, `${esc(n)}把地点改为${esc(venueName(dest))}`) : t(`The group now goes to ${esc(venueName(dest))}.`, `大家改去${esc(venueName(dest))}了。`))(state.room.data.people.find(p => p.id === dest.by)?.name)}</span><button type="button" data-trip="switch">${t('Go there', '改去那里')}</button></div>`;
  else if (!v.arrived && me.who.off && !v.approx) note = `<div class="trip-alert"><span>${t('Another way? Tell me how you go.', '换了走法？选一下出行方式。')}</span><button type="button" data-trip="mode" ${trip.routing || Date.now() - trip.asked < 30000 ? 'disabled' : ''}>${trip.routing ? t('Updating…', '更新中…') : t('Choose', '选择')}</button></div>`;
  else if (!v.arrived && trip.gps && trip.coarse) note = `<p class="trip-note">${t(`Your phone gives only a rough place (±${far(trip.coarse, t)}). Turn on “Precise location” for this browser.`, `手机只给了大概位置（±${far(trip.coarse, t)}）。请为浏览器开启“精确位置”。`)}</p>`;
  else if (!v.arrived && v.approx && !trip.gps && window.isSecureContext && navigator.geolocation) note = `<div class="trip-alert"><span>${t('Location is off, this is an estimate.', '未开启位置，目前是推算。')}</span><button type="button" data-trip="gps">${t('Turn on', '开启位置')}</button></div>`;
  else if (!v.arrived && v.approx) note = `<p class="trip-note">${!trip.gps ? t('Location is off. This step is estimated from the route.', '未开启位置，当前步骤按路线时间推算。') : v.age === null ? t('Looking for your location. Estimated for now.', '正在定位，暂按路线时间推算。') : t(`No signal. Estimated, last position ${age}.`, `没有定位信号，按路线推算，上次定位 ${age}。`)}</p>`;
  const sign = h.sign, list = trip.open && !v.arrived ? `<ol class="trip-list">${tripSteps(me.way, place, t).map(s => `<li class="${v.sec >= s.to ? 'done' : v.sec >= s.from ? 'now' : ''}">${s.sign ? `<span class="line-sign ${s.sign.dark ? 'dark' : ''} ${s.sign.metro ? '' : 'bus'}" style="--line:${s.sign.color}">${esc(s.sign.text)}</span>` : `<i>${s.icon === 'walking' ? ICON.walk : s.icon === 'bicycling' ? ICON.bike : s.icon === 'moped' ? ICON.moped : ICON.car}</i>`}<div><b>${esc(s.main)}</b><small>${esc(s.sub)}</small></div><em>${s.minutes} ${unit()}</em></li>`).join('')}<li><i>${ICON.flag}</i><div><b>${esc(place)}</b></div></li></ol>` : '';
  setHtml($('trip-top'), `<div class="trip-step"><i class="${sign ? 'sign' : ''} ${sign?.dark ? 'dark' : ''}" ${sign ? `style="--line:${sign.color}"` : ''}>${sign ? esc(sign.text) : TRIP_ICON[h.icon] || TRIP_ICON.ahead}</i><div><b>${esc(h.main)}</b>${h.sub ? `<span>${esc(h.sub)}</span>` : ''}</div></div>${v.arrived ? '' : `<button type="button" class="trip-then" data-trip="list" aria-expanded="${!!trip.open}"><span>${esc(h.then || t('Whole route', '全部路线'))}</span>${fsvg('<path d="m6 9 6 6 6-6"/>')}</button>`}${list}${note}`);
}
const me0 = () => trip.mode || mine()?.way?.legs.find(l => l.type !== 'walking')?.type || 'walking';
const modeIcon = m => ({ transit: ICON.train, walking: ICON.walk, bicycling: ICON.bike, moped: ICON.moped, driving: ICON.car })[m] || ICON.walk;
function drawTripBottom(views, now, claimed) {
  const v = views.get(trip.me), team = [...trip.people.values()], others = trip.room || trip.sim ? team.filter(p => p.id !== trip.me) : [], all = trip.sim ? team : team.filter(p => p.id === trip.me || claimed?.includes(p.id)), here = all.filter(p => views.get(p.id)?.arrived).length;
  const about = (v.approx || v.off) && !trip.sim ? t('about ', '约 ') : '';
  const race = trip.race && others.length > 0, order = [...trip.people.values()].filter(p => views.has(p.id)).sort((a, b) => (views.get(b.id).arrived - views.get(a.id).arrived) || (views.get(a.id).arrived ? (a.there || 0) - (b.there || 0) : views.get(a.id).left - views.get(b.id).left)).map(p => p.id), listed = race ? [...others, mine()].sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)) : others;
  const rows = listed.map(p => {
    const x = views.get(p.id); let main, sub = '';
    if (x?.arrived) main = t('Arrived', '已到达');
    else if (x) { const guess = (x.approx || x.off || p.way.guess) && !trip.sim; main = x.late ? t('Should be close', '应该快到了') : `${guess ? t('about ', '约 ') : ''}${minutesText(x.left)}`; sub = !guess ? '' : x.off ? t('took another way', '走了另一条路') : p.way.guess && !x.approx ? t('rough guess', '粗略估计') : x.age === null ? t('estimated, location off', '按路线推算，未开启位置') : t(`estimated, last seen ${Math.max(1, Math.round(x.age / 60))} min ago`, `按路线推算，${Math.max(1, Math.round(x.age / 60))} 分钟前更新`); }
    else main = p.left ? t('On the way', '在路上') : claimed && !claimed.includes(p.id) ? t('Has not joined', '还没进群') : t('Not left yet', '还没出发');
    return `<li class="${x?.arrived ? 'here' : ''}" style="--person-color:${p.color}">${race ? `<em class="place-${order.indexOf(p.id) + 1}">${order.indexOf(p.id) + 1 || '–'}</em>` : ''}<i>${p.avatar ? avatarSvg(p.avatar) : esc([...p.name][0] || '?')}</i><b>${esc(p.name)}</b><span>${main}${sub ? `<small>${sub}</small>` : ''}</span></li>`;
  }).join('');
  const head = v.arrived ? `<div class="trip-time"><strong>${here === all.length ? t('Everyone is here', '大家都到了') : t(`${here} of ${all.length} here`, `${here}/${all.length} 人已到`)}</strong></div>` : `<div class="trip-time"><strong>${about}${Math.ceil(v.left / 60)}<small>${unit()}</small></strong><span>${t(`Arrive ${about}${clockAt(now + v.left * 1000)}`, `${about}${clockAt(now + v.left * 1000)} 到达`)}</span></div>`;
  const near = (v.approx || v.off) && !trip.sim || v.left < 240, acts = v.arrived ? `<button type="button" class="main" data-trip="end">${t('Done', '完成')}</button>` : `${near && !trip.sim ? `<button type="button" class="main" data-trip="here">${t("I'm here", '我到了')}</button>` : ''}<button type="button" data-trip="end">${trip.ending && Date.now() - trip.ending < 4000 ? t('Tap again to end', '再点一次结束') : t('End', '结束')}</button>`;
  if (v.arrived && here === all.length && all.length > 1 && !trip.cheered) { trip.cheered = true; cheer(); }
  setHtml($('trip-bottom'), `<div class="trip-head">${head}<div class="trip-acts">${trip.room ? `<button type="button" data-trip="chat">${t('Chat', '聊天')}</button>` : ''}${acts}</div></div>${rows ? `<ul>${rows}</ul>` : ''}<div class="trip-more">${trip.sim ? '' : `<button type="button" data-trip="place">${ICON.pin}<span>${t('Change place', '换地方')}</span></button>${v.arrived ? '' : `<button type="button" data-trip="mode">${modeIcon(me0())}<span>${t('How I go', '换方式')}</span></button>`}`}${others.length ? `<button type="button" data-trip="race" aria-pressed="${!!trip.race}">${ICON.flag}<span>${race ? t('Safety first', '安全第一') : t('Race', '比谁先到')}</span></button>` : ''}</div>`);
}
/** Everybody made it. */
function cheer() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'); box.className = 'cheer'; const tint = ['#5b3df5', '#ff6b5a', '#ffd27a', '#8b7bff'];
  box.innerHTML = Array.from({ length: 36 }, (_, i) => `<i style="--x:${Math.round(Math.random() * 100)}%;--d:${(Math.random() * .7).toFixed(2)}s;--r:${Math.round(Math.random() * 720 - 360)}deg;background:${tint[i % 4]}"></i>`).join(''); tripEl.append(box); setTimeout(() => box.remove(), 3600);
}
/** The place behind the small flag: photos and facts. */
const placeDialog = document.createElement('dialog'); placeDialog.className = 'friends-dialog place-dialog'; document.body.append(placeDialog);
function showPlace(venue) {
  if (!venue) return; const shots = (venue.photos || [venue.photo]).filter(Boolean);
  placeDialog.innerHTML = `<div class="dialog-heading"><div><h2>${esc(venueName(venue))}</h2><p>${esc(venueType(venue))}</p></div><button type="button" class="close-button" aria-label="${t('Close', '关闭')}">×</button></div>${shots.length ? `<div class="photo-row">${shots.map(u => `<span class="venue-photo"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer"></span>`).join('')}</div>` : ''}
    <p class="place-facts">${[venue.rating ? `★ ${venue.rating.toFixed(1)}` : '', venue.cost ? t(`about ¥${venue.cost} each`, `人均约 ¥${venue.cost}`) : '', venue.hours ? esc(venue.hours) : ''].filter(Boolean).join(' · ')}</p>${venue.address && venue.address !== 'Address unavailable' ? `<p>${esc(venue.address)}</p>` : ''}`;
  placeDialog.onclick = event => { if (event.target === placeDialog || event.target.closest('.close-button')) placeDialog.close(); }; placeDialog.showModal();
}
/** A new way from where I am now, also with another way of travelling (metro -> moped). One tap = one request. */
async function tripReroute(mode = null) {
  const me = mine(); if (trip.routing || !me?.who || me.who.arrived) return;
  if (Date.now() - trip.asked < 30000) { toast(t('One moment: a new route is possible every 30 seconds.', '请稍等，每 30 秒可以更新一次路线。')); return; }
  const venue = trip.venue, before = trip.mode; if (mode) trip.mode = mode; // kept even if the place changes while Gaode answers
  trip.routing = true; trip.asked = Date.now(); tripTick(true);
  try {
    const at = me.who.pointAt, fresh = at && Date.now() - at < 120000, point = fresh ? me.who.point : look(me.who, Date.now()).point, how = mode || trip.mode || myPerson()?.mode || 'transit';
    const out = trip.room ? await roomCall('POST', `/api/rooms/${trip.room}/route`, { point, mode: how }) : await askRoute(trip.venue, point, how);
    const way = buildTrip(out.route); if (!way || !trip.on || trip.venue !== venue) return;
    me.way = way; me.who = traveller(way, fresh ? at : Date.now()); if (fresh) takeFix(me.who, point, 0, at); trip.from = fresh ? at : Date.now(); trip.newRoute = out.route; saveTrip({ venue: trip.venue, routes: [out.route] }); trip.newRoute = null; if (out.live) applyLive(out.live); tripLines(); map.tripFit(trip.follow ? trip.me : null, 16);
    toast(t('New route ready.', '新路线已就绪。'));
  } catch (error) { trip.asked = 0; if (trip.venue === venue) trip.mode = before; toast(error.message); } finally { trip.routing = false; tripTick(true); }
}
function askMode() {
  const now = me0();
  tripAsk.innerHTML = `<div class="dialog-heading"><div><h2>${t('How are you going?', '你怎么去？')}</h2></div><button class="close-button" data-close="trip-ask" aria-label="${t('Close', '关闭')}">×</button></div><div class="mode-pick">${modeLabels().map(([m, label]) => `<button type="button" data-mode-now="${m}" class="${m === now ? 'on' : ''}">${modeIcon(m)}<span>${label}</span></button>`).join('')}</div><p>${t('A new route from where you are now. Friends see it too.', '从你现在的位置重新规划，好友也会看到。')}</p>`;
  tripAsk.onclick = event => { if (event.target.closest('[data-close]')) { tripAsk.close(); return; } const b = event.target.closest('[data-mode-now]'); if (!b) return; tripAsk.close(); tripReroute(b.dataset.modeNow); };
  tripAsk.showModal();
}
/** Somewhere else, on the way: another place from the list, any place by name, or a new fair search from where everybody is now. */
function askPlace() {
  const group = !!trip.room, list = (state.result?.ranked || []).filter(r => r.venue.id !== trip.venue.id).slice(0, 5).map(r => r.venue); let items = list, timer = null;
  const row = (v, i) => `<button type="button" data-new-place="${i}">${v.photo ? `<img src="${esc(v.photo)}" alt="" referrerpolicy="no-referrer">` : `<i>${ICON.pin}</i>`}<b>${esc(v.event && v.event.zh ? venueName(v) : v.name)}</b><span>${[v.rating ? `★ ${Number(v.rating).toFixed(1)}` : '', v.cost ? `¥${esc(String(v.cost))}` : '', esc(v.address && v.address !== 'Address unavailable' ? v.address : '')].filter(Boolean).join(' · ')}</span></button>`;
  tripAsk.innerHTML = `<div class="dialog-heading"><div><h2>${t('Go somewhere else', '换个地方')}</h2></div><button class="close-button" data-close="trip-ask" aria-label="${t('Close', '关闭')}">×</button></div>
    <p>${group ? t('Everyone in the group is told at once and gets a new route.', '全组会立刻收到通知，并得到新路线。') : t('You get a new route from where you are.', '会从你现在的位置重新规划。')}</p>
    <input id="new-place" autocomplete="off" maxlength="60" enterkeyhint="search" placeholder="${t('Restaurant, park, mall…', '餐厅、公园、商场…')}"><div class="where-list new-places">${list.map(row).join('')}</div>
    <button type="button" class="trip-plain" data-new-search>${t('Search a new fair place', '重新找公平的地点')}</button>`;
  const box = tripAsk.querySelector('.new-places');
  tripAsk.querySelector('#new-place').addEventListener('input', event => { clearTimeout(timer); const q = event.target.value.trim(); if (q.length < 2) { items = list; box.innerHTML = list.map(row).join(''); return; }
    timer = setTimeout(async () => { box.innerHTML = `<p>${t('Searching…', '搜索中…')}</p>`; const near = mine()?.who?.point || trip.venue.point; try { const found = await api(`/api/places/suggest?${new URLSearchParams({ q, city: '021', kind: 'venue', near: near.join(',') })}`); items = Array.isArray(found) ? found.slice(0, 8) : []; box.innerHTML = items.map(row).join('') || `<p>${t('No places found in Shanghai.', '上海范围内没有找到。')}</p>`; } catch (error) { box.innerHTML = `<p>${esc(error.message)}</p>`; } }, 350); });
  tripAsk.onclick = async event => {
    if (event.target.closest('[data-close]')) { tripAsk.close(); return; }
    if (event.target.closest('[data-new-search]')) { tripAsk.close(); pauseTrip(); return; }
    const b = event.target.closest('[data-new-place]'); if (!b) return; const v = items[Number(b.dataset.newPlace)]; tripAsk.close(); if (!v) return;
    if (!group) { await goToVenue({ ...v, entrance: v.entrance ?? null }); return; }
    if (await setGoal(list.includes(v) ? { venueId: v.id } : { place: { id: v.id, name: v.name, point: v.point } })) await joinGoal();
  };
  tripAsk.showModal();
}
/** To the search without ending the trip for the group: friends keep their way until a new place is chosen. */
function pauseTrip() {
  const room = trip.room; if (room) trip.room = null; endTrip(); trip.room = null;
  if (room && share.watchId !== null) share.roomId = room; state.fixed = null; goStep(1);
  toast(room ? t('Your friends keep going until you choose a new place.', '选好新地点之前，好友会继续按原路线走。') : t('Choose what you feel like.', '选一下想去什么地方。'));
}
tripEl.addEventListener('click', event => {
  if (event.target.closest('#trip-view')) { trip.follow = !(trip.follow && !map.moved); trip.followed = performance.now(); map.tripFit(trip.follow ? trip.me : null, trip.sim ? 14.3 : 16); tripTick(true); return; }
  const b = event.target.closest('[data-trip]'); if (!b) return;
  if (b.dataset.trip === 'chat') openChat();
  else if (b.dataset.trip === 'race') { trip.race = !trip.race; tripTick(true); }
  else if (b.dataset.trip === 'list') { trip.open = !trip.open; tripTick(true); }
  else if (b.dataset.trip === 'here') tripArrived();
  else if (b.dataset.trip === 'reroute') tripReroute();
  else if (b.dataset.trip === 'switch') joinGoal();
  else if (b.dataset.trip === 'mode') askMode();
  else if (b.dataset.trip === 'place') askPlace();
  else if (b.dataset.trip === 'gps') gpsOn();
  else if (b.dataset.trip === 'end') { if (trip.sim || mine()?.who?.arrived || (trip.ending && Date.now() - trip.ending < 4000)) endTrip(); else { trip.ending = Date.now(); tripTick(true); setTimeout(() => tripTick(true), 4100); } }
});
$('language').addEventListener('change', () => setTimeout(() => tripTick(true)));
started.then(restoreTrip);
