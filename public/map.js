import { t, venueName } from './i18n.js';
import { avatarSvg } from './avatars.js';
import { lineName, lineSign } from './trip.js';
import { iconPath } from './pins.js';

export const colors = ['#7c3aed', '#f97316', '#0891b2', '#e11d48', '#16a34a'];
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const initials = name => [...name.trim()][0]?.toUpperCase() || '?';

const DRAW_MS = 1700, calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches; const RACE_MS = 5200;
const ease = x => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
const span = (a, b) => Math.hypot((b[0] - a[0]) * .855, b[1] - a[1]); // good enough for sharing time between points in Shanghai
/** The first part of a path, `length` long, ending exactly between two points if needed. */
export function partialPath(path, length) {
  const out = [path[0]]; let left = length;
  for (let i = 1; i < path.length; i++) {
    const d = span(path[i - 1], path[i]);
    if (d >= left) { const k = d ? left / d : 0; out.push([path[i - 1][0] + (path[i][0] - path[i - 1][0]) * k, path[i - 1][1] + (path[i][1] - path[i - 1][1]) * k]); return out; }
    out.push(path[i]); left -= d;
  }
  return out;
}
export const pathLength = path => path.reduce((sum, p, i) => i ? sum + span(path[i - 1], p) : 0, 0);
// Places are quiet numbers, the same numbers as on the cards below the map. 
// Only a number on the map: long Chinese names stay on the card. A tap on the chosen number opens the place.
const pinHtml = (venue, rank, active) => `<div class="pin ${active ? 'on' : ''}"><b>${(!venue.event && rank) || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20V5M7 5.500h10l-2 3.500 2 3.500H7"/></svg>'}</b></div>`;
const signHtml = (s, text) => `<span class="line-sign ${s.dark ? 'dark' : ''} ${s.metro ? '' : 'bus'}" style="--line:${s.color}">${escapeHtml(text ?? s.text)}</span>`;
// Gaode's own shop, hospital and mall icons are switched off, so the only dots on the map are ours. 3D uses the full map with buildings.
const QUIET = { style: 'amap://styles/whitesmoke', features: ['bg', 'road', 'building'] }, FULL = { style: 'amap://styles/normal', features: ['bg', 'road', 'building', 'point'] };

const tailPath = (path, skip) => partialPath([...path].reverse(), pathLength(path) - skip).reverse();

export class MeetingMap {
  constructor(container, callbacks) {
    this.container = container; this.callbacks = callbacks; this.zoom = 1;
    this.amap = null; this.amapLoading = null; this.overlays = []; this.focusOverlays = [];
    this.zones = new Map(); this.zoneOverlays = new Map(); this.pendingZoneFit = false;
    this.live = []; this.liveMarkers = new Map();
    this.data = { people: [], ranked: [], selected: null, center: [121.446533,31.223231], provider: 'demo' };
    this.routeKey = document.createElement('div');
    this.routeKey.className = 'map-route-key';
    this.routeKey.hidden = true;
    this.container.parentElement.append(this.routeKey);
    this.resizer = new ResizeObserver(() => { if (!this.amap) this.render(); });
    this.resizer.observe(container);
  }
  async setProvider(provider, config) {
    if (provider !== 'live' || !config.mapReady) {
      if (this.amap) { this.amap.destroy(); this.amap = null; this.overlays = []; this.zoneOverlays.clear(); }
      this.render(); return;
    }
    if (this.amap) return;
    try {
      if (!window.AMap) {
        window._AMapSecurityConfig = { serviceHost: `${location.origin}/_AMapService` };
        if (!this.amapLoading) this.amapLoading = new Promise((resolve, reject) => {
          const script = document.createElement('script');
          const timeout = setTimeout(() => { script.remove(); this.amapLoading = null; reject(new Error(t('Gaode map unavailable. Showing schematic.', '高德地图暂不可用，已显示示意图。'))); }, 15000);
          script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(config.jsKey)}`;
          script.onload = () => {
            clearTimeout(timeout);
            if (window.AMap) resolve();
            else { this.amapLoading = null; script.remove(); reject(new Error(t('Gaode map unavailable. Showing schematic.', '高德地图暂不可用，已显示示意图。'))); }
          };
          script.onerror = () => { clearTimeout(timeout); this.amapLoading = null; script.remove(); reject(new Error(t('Gaode map unavailable. Showing schematic.', '高德地图暂不可用，已显示示意图。'))); };
          document.head.append(script);
        });
        await this.amapLoading;
      }
      if (this.data.provider !== 'live' || this.amap) return;
      this.container.replaceChildren();
      this.amap = new window.AMap.Map(this.container, { center: matchMedia('(max-width:900px)').matches ? [121.47, 31.02] : [121.47, 31.22], zoom: 10.6, viewMode: '3D', pitch: 0, resizeEnable: true, showBuildingBlock: true, pitchEnable: false, rotateEnable: false, mapStyle: QUIET.style, features: QUIET.features });
      for (const type of ['pointermove', 'wheel']) this.container.addEventListener(type, e => { if (type === 'wheel' || e.buttons || e.pointerType === 'touch') this.setMoved(true); }, { passive: true });
      // The first tiles can take several seconds: say so instead of showing an empty grey area.
      const wait = document.createElement('div'); wait.className = 'map-wait'; wait.innerHTML = `<span class="busy-dot"></span>${t('Loading the map…', '地图加载中…')}`;
      this.container.parentElement.append(wait);
      const done = () => wait.remove(); this.amap.on('complete', done); setTimeout(done, 20000);
      for (const e of ['zoomend', 'moveend']) this.amap.on(e, () => { this.spread(); this.farAway(); });
      this.amap.on('zoomchange', () => this.farAway());
      this.amap.on('click', event => this.callbacks.pick([Number(event.lnglat.lng.toFixed(6)), Number(event.lnglat.lat.toFixed(6))]));
      this.callbacks.mapStatus(true); this.renderReal(); this.showEvents(this.events); for (const key of this.zones.keys()) this.drawZonesReal(key);
      // A zone fit requested before AMap was ready is honoured now, together with people and places.
      if (this.pendingZoneFit) this.fitZones(); else this.fitReal(true);
      this.pendingZoneFit = false;
    } catch (error) {
      if (this.data.provider === 'live') { this.callbacks.mapError(error.message); this.render(); }
    }
  }
  update(data, fit = false) {
    this.data = { ...this.data, ...data };
    if (fit) this.zoom = 1;
    this.render();
    if (this.amap && fit) this.fitReal(true);
  }
  /** Reach zones by layer key ('free-transit' | 'qianyu'). zones: [{personId, color, rings: multipolygon, dashed}],
   *  rings: [[outer, ...holes], ...] in [lng, lat]; overlap: {rings} | null (drawn with a strong outline). */
  showZones({ key, zones = [], overlap = null, fit = false }) {
    this.zones.set(key, { zones, overlap });
    if (this.amap) { this.drawZonesReal(key); if (fit) this.fitZones(); }
    else { if (fit) this.pendingZoneFit = true; this.zoom = fit ? 1 : this.zoom; this.render(); }
  }
  /** Live positions of friends who chose to share: [{personId, point, color, name, arrived, stale}]. */
  showLive(list) {
    const before = this.liveIds;
    this.live = list || [];
    this.liveIds = this.live.map(l => l.personId).sort().join(',');
    if (this.trip) return;
    if (!this.amap) { this.render(); return; }
    if (before !== this.liveIds && !this.drawingLive) { this.renderReal(); return; }
    const AMap = window.AMap, seen = new Set();
    for (const l of this.live) {
      seen.add(l.personId);
      const html = `<div class="marker-live ${l.arrived ? 'arrived' : ''} ${l.stale ? 'stale' : ''}" style="--person-color:${l.color}"><span>${l.avatar ? avatarSvg(l.avatar) : escapeHtml(initials(l.name))}</span></div>`;
      const old = this.liveMarkers.get(l.personId);
      if (old) { old.setPosition(l.point); old.setContent(html); }
      else { const m = new AMap.Marker({ position: l.point, anchor: 'center', bubble: false, zIndex: 150, title: l.name, content: html }); m.on('click', () => this.callbacks.live?.(l.personId)); this.liveMarkers.set(l.personId, m); this.amap.add(m); }
    }
    for (const [id, m] of this.liveMarkers) if (!seen.has(id)) { this.amap.remove(m); this.liveMarkers.delete(id); }
  }
  liveSvg(project) {
    return this.live.map(l => { const [x, y] = project(l.point);
      return `<g transform="translate(${x},${y})" opacity="${l.stale ? .5 : 1}" pointer-events="none"><circle r="17" fill="${l.color}" fill-opacity=".22"/><circle r="14" fill="${l.color}" stroke="#fff" stroke-width="3"/><text y="4" text-anchor="middle" font-size="11" font-weight="700" fill="#fff">${l.arrived ? '✓' : escapeHtml(initials(l.name))}</text></g>`; }).join('');
  }
  /** True after the person moved the map: then nothing re-frames it on its own, and a small "show all" button appears. */
  setMoved(on) { if (this.moved === on) return; this.moved = on; this.callbacks.moved?.(on); }
  /** Bring a point into view only when it is hidden; otherwise the camera stays where it is. */
  reveal(point) {
    if (!this.amap || !point) return;
    if (this.tilted) { this.amap.panTo(point); return; }
    try {
      const p = this.amap.lngLatToContainer(point), size = this.amap.getSize(), [top, bottom, left, right] = this.pad || [80, 80, 60, 60];
      const x = p.x ?? p.getX(), y = p.y ?? p.getY(), w = size.width ?? size.getWidth(), h = size.height ?? size.getHeight();
      if (x < left / 2 || x > w - right / 2 || y < top / 2 + 20 || y > h - bottom + 40) this.amap.panTo(point);
    } catch { /* keep the camera */ }
  }
  /** Numbers that would sit on top of each other are nudged apart (at most a few pixels from the real spot), so each can be tapped. */
  spread() {
    if (!this.amap || !this.pins?.length) return;
    try {
      const at = point => { const p = this.amap.lngLatToContainer(point); return [p.x ?? p.getX(), p.y ?? p.getY()]; };
      const list = this.pins.map(({ marker, point, selected }) => { const home = at(point); return { marker, selected, home, now: [...home] }; });
      const chosen = list.find(p => p.selected), GAP = 28;
      for (const p of list) if (!p.selected && chosen && Math.abs(p.home[0] - chosen.home[0]) < 26 && p.home[1] > chosen.home[1] - 58 && p.home[1] < chosen.home[1] + 14) p.now[1] = chosen.home[1] + 16;
      for (let round = 0; round < 40; round++) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j]; if (a.selected || b.selected) continue;
        let dx = b.now[0] - a.now[0], dy = b.now[1] - a.now[1]; const d = Math.hypot(dx, dy);
        if (d >= GAP) continue; if (d < .5) { dx = 1; dy = 0; }
        const push = (GAP - d) / 2 / Math.max(d, 1); a.now[0] -= dx * push; b.now[0] += dx * push;
        if (!chosen || a.now[1] - dy * push > chosen.home[1] + 14 || a.now[1] < chosen.home[1] - 58) a.now[1] -= dy * push;
        b.now[1] += dy * push;
      }
      for (const p of list) p.marker.setOffset(new window.AMap.Pixel(p.selected ? 0 : Math.round(p.now[0] - p.home[0]), p.selected ? 0 : Math.round(p.now[1] - p.home[1])));
    } catch { /* cosmetic only */ }
  }
  /** 3D: tilted city with buildings around one place. Off: flat, quiet, everybody in view. */
  set3D(on, point) {
    if (!this.amap) return false;
    this.tilted = on; const look = on ? FULL : QUIET;
    this.amap.setMapStyle(look.style); this.amap.setFeatures(look.features);
    this.amap.setStatus({ pitchEnable: on, rotateEnable: on });
    if (on) { this.amap.setZoomAndCenter(16.8, point || this.amap.getCenter(), false, 500); setTimeout(() => { if (this.tilted) { this.amap.setPitch(55, false, 500); this.amap.setRotation(-20, false, 500); } }, 520); }
    else { this.amap.setPitch(0, true); this.amap.setRotation(0, true); this.fitReal(true); }
    return true;
  }
  center() { try { const c = this.amap?.getCenter?.(); return c ? [Number(c.lng.toFixed(5)), Number(c.lat.toFixed(5))] : null; } catch { return null; } }
  // A temporary route (e.g. to a friend) drawn above everything else; cleared by clearFriendRoute().
  showFriendRoute(legs, color = '#2563eb') {
    this.clearFriendRoute(); if (!this.amap || !window.AMap) return;
    const AMap = window.AMap, all = [], segments = [];
    for (const leg of legs || []) {
      if (!leg.path || leg.path.length < 2) continue;
      const walking = leg.type === 'walking', dash = walking ? [12, 8] : undefined;
      const casing = new AMap.Polyline({ path: leg.path, strokeColor: '#fff', strokeWeight: 11, strokeOpacity: .9, strokeStyle: walking ? 'dashed' : 'solid', strokeDasharray: dash, lineJoin: 'round', lineCap: walking ? 'butt' : 'round', zIndex: 60, bubble: true });
      const line = new AMap.Polyline({ path: leg.path, strokeColor: color, strokeWeight: 7, strokeOpacity: 1, strokeStyle: walking ? 'dashed' : 'solid', strokeDasharray: dash, lineJoin: 'round', lineCap: walking ? 'butt' : 'round', zIndex: 61 });
      all.push(casing, line); segments.push({ group: 0, path: leg.path, lines: [casing, line] });
    }
    this.friendRoute = all; if (all.length) this.drawIn('friend', segments, color ? [color] : [], `friend:${Date.now()}`); if (all.length) { this.amap.add(all); try { this.amap.setFitView(all, false, this.pad || [90, 200, 40, 40]); } catch {} }
  }
  /** Routes draw themselves from each person to the place, all arriving together, with a dot leading each line.
   *  `key` identifies the trip: a re-render of the same trip continues where the animation was instead of restarting. */
  drawIn(slot, segments, tints, key, race = null) {
    this.drawing ??= {};
    const old = this.drawing[slot];
    if (old) { cancelAnimationFrame(old.frame); if (old.heads.length) try { this.amap?.remove(old.heads); } catch {} }
    const start = old?.key === key ? old.start : performance.now() + 250;
    const run = this.drawing[slot] = { key, start, frame: 0, heads: [] };
    const span = race ? RACE_MS : DRAW_MS;
    if (!segments.length || calm() || performance.now() - start > span) return;
    const groups = new Map();
    for (const s of segments) { const g = groups.get(s.group) || { total: 0, parts: [] }; s.from = g.total; s.length = pathLength(s.path); g.total += s.length; g.parts.push(s); groups.set(s.group, g); }
    for (const s of segments) for (const l of s.lines) l.hide();
    for (const [i, g] of groups) { g.head = new window.AMap.Marker({ position: g.parts[0].path[0], anchor: 'center', zIndex: 130, bubble: true, content: `<div class="route-head" style="--person-color:${tints[i] || '#2563eb'}"></div>` }); run.heads.push(g.head); }
    // A race in real proportion: one shared clock, so whoever has the shorter trip arrives first.
    if (race) for (const [i, g] of groups) { g.minutes = race.minutes[i] || race.longest; const box = document.createElement('div'); box.className = 'route-head race'; box.style.setProperty('--person-color', tints[i]); g.label = document.createElement('b'); g.label.textContent = race.text(0); box.append(g.label); g.head.setContent(box); }
    this.amap.add(run.heads);
    const last = segments.at(-1)?.path.at(-1), step = now => {
      if (this.drawing[slot] !== run || !this.amap) return;
      const k = Math.min(1, Math.max(0, (now - start) / span)), eased = ease(k);
      for (const g of groups.values()) {
        const done = race ? Math.min(1, k * race.longest / g.minutes) : eased;
        if (race && !g.home) { g.label.textContent = race.text(Math.round(done * g.minutes)); if (done >= 1) { g.home = true; g.label.parentElement.classList.add('home'); } }
        const at = g.total * done;
        for (const s of g.parts) {
          if (s.full) continue;
          const own = at - s.from;
          if (own <= 0 && k < 1) continue;
          const whole = own >= s.length || done >= 1, path = whole ? s.path : partialPath(s.path, own);
          if (path.length < 2) continue;
          for (const l of s.lines) { l.setPath(path); if (!s.shown) l.show(); }
          s.shown = true; s.full = whole;
          g.head.setPosition(path[path.length - 1]);
        }
      }
      if (race) this.spreadLabels([...groups.values()], last);
      if (k < 1) run.frame = requestAnimationFrame(step);
      else if (race) { run.frame = 0; race.end?.(); }
      else { try { this.amap.remove(run.heads); } catch {} run.heads = []; }
    };
    run.frame = requestAnimationFrame(step);
  }
  /** Minute labels stand above their dot; where two would touch (or cover the place's name), the later one moves up. */
  spreadLabels(groups, place) {
    const at = p => { const q = this.amap.lngLatToContainer(p); return [q.x ?? q.getX(), q.y ?? q.getY()]; }, taken = [];
    try { if (place) { const [x, y] = at(place); taken.push([x, y - 26, 300]); } } catch { return; }
    for (const g of groups) {
      if (g.home) continue;
      const [x, y] = at(g.head.getPosition()); let lift = 0;
      while (lift < 300 && taken.some(([a, b, w]) => Math.abs(a - x) < (w + 74) / 2 && Math.abs(b - (y - 35 - lift)) < 33)) lift += 6;
      taken.push([x, y - 35 - lift, 74]); g.label.style.bottom = `${22 + lift}px`;
    }
  }
  /** Play everyone's trip to the chosen place on one clock. Returns false when there is no route to show. */
  playRoutes(minutes, text, end) {
    const last = this.lastPlan; if (!this.amap || !last?.segments.length) return false;
    this.glide = false; const pad = this.pad; if (pad) this.pad = [pad[0] + 26, pad[1] + 40, 56, 56]; this.fitReal(); this.pad = pad;
    for (const s of last.segments) { s.full = s.shown = false; s.lines.forEach(l => l.setPath(s.path)); }
    if (calm()) return true;
    this.drawIn('plan', last.segments, colors, `race:${Date.now()}`, { minutes, longest: Math.max(1, ...minutes.filter(Boolean)), text, end });
    return true;
  }
  /** Event dots: [{key, point, cat, count, active, title}]; a tap calls callbacks.events(key). */
  showEvents(list) {
    this.events = list || [];
    if (!this.amap) { this.render(); return; }
    if (this.eventMarkers?.length) this.amap.remove(this.eventMarkers);
    this.eventMarkers = this.events.map(e => {
      const m = new window.AMap.Marker({ position: e.point, anchor: 'center', bubble: false, zIndex: e.active ? 115 : 90, title: e.title,
        content: `<div class="ev-pin ${e.active ? 'on' : ''}"><i></i>${e.active ? `<span>${escapeHtml(e.title)}</span>` : ''}</div>` });
      m.on('click', () => this.callbacks.events?.(e.key)); return m;
    });
    if (this.eventMarkers.length) this.amap.add(this.eventMarkers);
  }
  fitEvents() { if (this.amap && this.eventMarkers?.length) {
    // City-centre events fill the view; a few far ones (Disneytown, Panlong) stay a scroll away.
    const near = this.eventMarkers.filter((m, i) => Math.abs(this.events[i].point[0] - 121.483) < .08 && Math.abs(this.events[i].point[1] - 31.215) < .07);
    this.setMoved(false); this.amap.setFitView(near.length ? near : this.eventMarkers, false, this.pad || [90, 60, 60, 60], 13);
  } }
  clearFriendRoute() { const d = this.drawing?.friend; if (d) { cancelAnimationFrame(d.frame); try { this.amap?.remove(d.heads); } catch {} delete this.drawing.friend; }
    if (this.friendRoute?.length && this.amap) { try { this.amap.remove(this.friendRoute); } catch {} } this.friendRoute = []; }
  focusPoint(point) { if (this.amap) { try { this.amap.setZoomAndCenter(16, point, false, 400); } catch {} } }
  zoneOverlayList() { return [...this.zoneOverlays.values()].flat(); }
  fitZones() {
    const list = [...this.overlays, ...this.zoneOverlayList()];
    if (this.amap && list.length) this.amap.setFitView(list, false, this.pad || [60, 60, 60, 60]);
  }
  clearZones(key) {
    this.zones.delete(key);
    if (!this.zones.size) this.pendingZoneFit = false;
    if (this.amap) { const o = this.zoneOverlays.get(key); if (o?.length) this.amap.remove(o); this.zoneOverlays.delete(key); }
    else this.render();
  }
  drawZonesReal(key) {
    const AMap = window.AMap, old = this.zoneOverlays.get(key);
    if (old?.length) this.amap.remove(old);
    const data = this.zones.get(key); if (!data) { this.zoneOverlays.delete(key); return; }
    const list = [];
    for (const z of data.zones) for (const polygon of z.rings || [])
      list.push(new AMap.Polygon({ path: polygon, fillColor: z.color, fillOpacity: .1, strokeColor: z.color, strokeOpacity: .75, strokeWeight: 2, strokeStyle: z.dashed === false ? 'solid' : 'dashed', bubble: true, zIndex: 20 }));
    for (const polygon of data.overlap?.rings || []) {
      const o = new AMap.Polygon({ path: polygon, fillColor: '#5b3df5', fillOpacity: .5, strokeWeight: 0, bubble: true, zIndex: 22 }); list.push(o);
    }
    this.zoneOverlays.set(key, list);
    if (list.length) this.amap.add(list);
  }
  zonesSvg(project) {
    let out = '';
    const d = polygon => polygon.map(ring => 'M' + ring.map(p => project(p).map(n => n.toFixed(1)).join(',')).join('L') + 'Z').join('');
    for (const { zones, overlap } of this.zones.values()) {
      for (const z of zones) for (const polygon of z.rings || [])
        out += `<path d="${d(polygon)}" fill="${z.color}" fill-opacity=".1" fill-rule="evenodd" stroke="${z.color}" stroke-opacity=".75" stroke-width="2" ${z.dashed === false ? '' : 'stroke-dasharray="6 5"'} pointer-events="none"/>`;
      for (const polygon of overlap?.rings || [])
        out += `<path d="${d(polygon)}" fill="#5b3df5" fill-opacity=".5" fill-rule="evenodd" stroke="#5b3df5" stroke-opacity=".5" stroke-width=".6" pointer-events="none"/>`;
    }
    return out;
  }
  changeZoom(delta) { if (this.amap) this.amap.setZoom(this.amap.getZoom() + delta); else { this.zoom = Math.max(.65, Math.min(3, this.zoom + delta * .2)); this.render(); } }
  fit() { this.zoom = 1; if (this.amap) this.fitReal(true); else this.render(); }
  fitReal(all = false) {
    // "Show all" includes any reach zones on the map.
    if (this.tilted || this.trip) return;
    const overlays = all ? [...this.overlays, ...this.zoneOverlayList()] : this.focusOverlays;
    this.setMoved(false);
    if (this.amap && overlays.length) this.amap.setFitView(overlays, !this.glide || calm(), this.pad || [95, 65, 145, 65], 15); this.glide = true;
  }
  showRouteKey(chosen) {
    const hasRoutes = chosen?.routes?.some(route => route.status === 'ok' && route.legs?.some(leg => leg.path?.length >= 2));
    this.routeKey.hidden = !hasRoutes;
    if (hasRoutes) this.routeKey.innerHTML = `<span class="map-route-key-solid"></span>${t('Ride', '乘车 / 骑行')}<span class="map-route-key-walk"></span>${t('Walk', '步行')}`;
  }
  // ---------- On the way: only the routes, the place and moving friends ----------
  /** routes: [{id, legs, color, mine}]; place: venue. Returns false without the Gaode map. */
  tripShow(routes, place, marks = []) {
    if (!this.amap) return false;
    if (this.tilted) this.set3D(false);
    this.trip ??= { faces: new Map(), lines: [] }; const AMap = window.AMap, T = this.trip;
    for (const slot of Object.keys(this.drawing || {})) { cancelAnimationFrame(this.drawing[slot].frame); try { this.amap.remove(this.drawing[slot].heads); } catch {} delete this.drawing[slot]; }
    this.pendingDraw = null; this.routeKey.hidden = true;
    if (this.overlays.length) this.amap.remove(this.overlays); this.overlays = []; this.focusOverlays = []; this.pins = [];
    for (const m of this.liveMarkers.values()) this.amap.remove(m); this.liveMarkers.clear();
    if (T.lines.length) this.amap.remove(T.lines); T.lines = [];
    for (const r of routes) for (const leg of r.legs) {
      if (leg.path.length < 2) continue;
      const walking = leg.type === 'walking', dash = walking ? [10, 7] : undefined, base = { path: leg.path, lineJoin: 'round', lineCap: walking ? 'butt' : 'round', strokeStyle: walking ? 'dashed' : 'solid', strokeDasharray: dash, bubble: true };
      if (r.mine) T.lines.push(new AMap.Polyline({ ...base, strokeColor: '#fff', strokeWeight: 13, strokeOpacity: 1, zIndex: 40 }));
      T.lines.push(new AMap.Polyline({ ...base, strokeColor: r.mine && leg.line ? lineSign(leg.line).color : r.color, showDir: r.mine && !walking, strokeWeight: r.mine ? 9 : 5, strokeOpacity: r.mine ? 1 : .45, zIndex: r.mine ? 41 : 32 }));
    }
    T.done = new AMap.Polyline({ path: [place.point, place.point], strokeColor: '#b9bfcc', strokeWeight: 9, strokeOpacity: 1, lineJoin: 'round', lineCap: 'round', zIndex: 42, bubble: true }); T.done.hide(); T.lines.push(T.done);
    for (const m of marks) {
      const html = m.kind === 'line' ? signHtml(m.sign, m.text) : m.kind === 'via' ? `<i class="mk-via" style="--line:${m.sign.color}"></i>`
        : `<div class="mk-stop ${m.side}" style="--line:${m.sign.color}"><i></i><span><b>${escapeHtml(m.name)}</b>${m.gate ? `<em class="${m.change ? 'change' : ''}">${escapeHtml(m.gate)}</em>` : ''}</span></div>`;
      T.lines.push(new AMap.Marker({ position: m.point, anchor: 'center', zIndex: m.kind === 'stop' ? 100 : m.kind === 'line' ? 95 : 60, bubble: true, content: html }));
    }
    const flag = new AMap.Marker({ position: place.point, anchor: 'bottom-center', zIndex: 110, bubble: false, title: venueName(place), content: `<div class="trip-pin">${pinHtml(place, '', true)}</div>` });
    flag.on('click', () => this.callbacks.place?.()); T.lines.push(flag);
    this.farAway();
    this.amap.add(T.lines); return true;
  }
  /** Station names appear when there is room for them; from far away only dots, exits and line signs stay. */
  farAway() { this.container.classList.toggle('far', !!this.amap && this.amap.getZoom() < 13.2); }
  tripDone(path) { const d = this.trip?.done; if (!d) return; if (!path || path.length < 2) { d.hide(); return; } d.setPath(path); d.show(); }
  /** faces: [{id, point, color, name, avatar, me, approx, arrived}] */
  tripMove(faces) {
    const T = this.trip; if (!this.amap || !T) return; const seen = new Set();
    for (const [i, f] of faces.entries()) {
      seen.add(f.id); const look = [f.me, f.approx, f.arrived, f.by].join(); let m = T.faces.get(f.id);
      if (!m) { m = { marker: new window.AMap.Marker({ position: f.point, anchor: 'center', bubble: true, zIndex: f.me ? 160 : 150 - i, title: f.name }) }; T.faces.set(f.id, m); this.amap.add(m.marker); }
      if (m.look !== look) { m.look = look; m.marker.setContent(`<div class="trip-walker ${f.approx || f.arrived ? '' : `go ${f.by}`} ${f.me ? 'me' : ''}"><div class="trip-face ${f.me ? 'me' : ''} ${f.approx ? 'approx' : ''} ${f.arrived ? 'arrived' : ''}" style="--person-color:${f.color}">${f.avatar ? avatarSvg(f.avatar) : `<b>${escapeHtml(initials(f.name))}</b>`}</div>${f.icon && !f.arrived ? `<i class="trip-by">${f.icon}</i>` : ''}</div>`); }
      this.tripTail(m, f);
      // Everyone who has arrived stands in a row under the name of the place.
      m.marker.setOffset(new window.AMap.Pixel(f.arrived ? (i - (faces.length - 1) / 2) * 30 : 0, f.arrived ? 20 : 0)); m.marker.setPosition(f.point);
    }
    for (const [id, m] of T.faces) if (!seen.has(id)) { this.amap.remove([m.marker, ...(m.tail || [])]); T.faces.delete(id); }
  }
  /** A glowing trail behind everyone who is moving: long and soft, short and bright. */
  tripTail(m, f) {
    if (calm()) return;
    if (!f.trail || f.trail.length < 2) { for (const l of m.tail || []) l.hide(); return; }
    m.tail ??= [['#ff6b5a', 15, .28], ['#ff8a4c', 9, .75], ['#ffd27a', 4, 1]].map(([strokeColor, strokeWeight, strokeOpacity], i) => { const l = new window.AMap.Polyline({ path: f.trail, strokeColor, strokeWeight, strokeOpacity, lineJoin: 'round', lineCap: 'round', zIndex: 70 + i, bubble: true }); this.amap.add(l); return l; });
    // About 95 points on the screen at any zoom, measured from the middle of the face.
    const all = pathLength(f.trail), unit = 156543 * .855 / 2 ** this.amap.getZoom() / 111195;
    m.tail.forEach((l, i) => { const long = Math.min(all, [95, 72, 50][i] * unit), path = tailPath(f.trail, all - long); if (path.length > 1 && long > 0) { l.setPath(path); l.show(); } else l.hide(); });
  }
  tripFit(id = null, zoom = 16) {
    const T = this.trip; if (!this.amap || !T) return; const one = id && T.faces.get(id)?.marker;
    this.setMoved(false);
    if (one) { // close to one person, in the middle of the free part of the screen
      const at = one.getPosition(), p = [at.lng ?? at[0], at.lat ?? at[1]], [top, bottom] = this.tripPad || [120, 260], perPixel = 156543 * Math.cos(p[1] * Math.PI / 180) / 2 ** zoom;
      this.amap.setZoomAndCenter(zoom, [p[0], p[1] - (bottom - top) / 2 * perPixel / 111195], false, 600); setTimeout(() => this.farAway(), 700); return;
    } this.amap.setFitView([...T.lines, ...[...T.faces.values()].map(m => m.marker)], false, this.tripPad || [120, 260, 40, 40], 17);
  }
  tripHide() {
    const T = this.trip; if (!T) return; this.trip = null; if (!this.amap) return;
    this.amap.remove([...T.lines, ...[...T.faces.values()].flatMap(m => [m.marker, ...(m.tail || [])])]); this.renderReal(); this.fitReal(true);
  }
  renderReal() {
    if (this.trip) return;
    const AMap = window.AMap;
    // Live markers are re-created after the map is rebuilt (e.g. switching data source).
    for (const m of this.liveMarkers.values()) { try { this.amap.remove(m); } catch {} }
    this.liveMarkers.clear(); queueMicrotask(() => { if (this.amap) { this.drawingLive = true; this.showLive(this.live); this.drawingLive = false; } });
    // Someone who shares their location is shown once: as the live dot, not also as a start icon.
    const sharing = new Set(this.live.map(l => l.personId));
    if (this.overlays.length) this.amap.remove(this.overlays);
    this.overlays = []; this.focusOverlays = []; this.pins = [];
    const chosen = this.data.ranked.find(r => r.venue.id === this.data.selected);
    this.showRouteKey(chosen);
    const segments = [];
    // Draw paths below markers; a pale outline keeps overlapping colored trips legible.
    if (chosen) for (const route of chosen.routes) {
      if (route.status !== 'ok') continue;
      const i = this.data.people.findIndex(p => p.id === route.participantId);
      for (const leg of route.legs || []) {
        if (leg.path.length < 2) continue;
        const walking = leg.type === 'walking';
        const color = colors[i] || '#2563eb';
        // A pale outline keeps lines readable on any map colour. Riding = solid, walking = bold dashes (same dash pattern on outline and line).
        const dash = walking ? [12, 8] : undefined;
        const casing = new AMap.Polyline({ path: leg.path, strokeColor: '#fff', strokeWeight: 11, strokeOpacity: .9, strokeStyle: walking ? 'dashed' : 'solid', strokeDasharray: dash, lineJoin: 'round', lineCap: walking ? 'butt' : 'round', zIndex: 34, bubble: true });
        this.overlays.push(casing); this.focusOverlays.push(casing);
        const line = new AMap.Polyline({ path: leg.path, strokeColor: color, strokeWeight: 7, strokeOpacity: 1,
          strokeStyle: walking ? 'dashed' : 'solid', strokeDasharray: dash,
          lineJoin: 'round', lineCap: walking ? 'butt' : 'round', zIndex: 35 });
        this.overlays.push(line); this.focusOverlays.push(line);
        segments.push({ group: i, path: leg.path, lines: [casing, line] });
        if (leg.line) { const s = lineSign(leg.line); this.overlays.push(new AMap.Marker({ position: leg.path[Math.floor(leg.path.length / 2)], anchor: 'center', zIndex: 80, bubble: true, content: `<div class="sign-in">${signHtml(s, lineName(leg.line, t))}</div>` })); }
      }
    }
    for (const [i,p] of this.data.people.entries()) {
      if (p.unset || sharing.has(p.id)) continue;
      const marker = new AMap.Marker({ position: p.point, anchor: 'center', bubble: false, content: `<div class="marker-person ${p.avatar ? 'has-av' : ''}" style="--person-color:${colors[i]}">${p.avatar ? avatarSvg(p.avatar) : escapeHtml(initials(p.name))}</div>`, title: p.name });
      marker.on('click', () => this.callbacks.person(p.id)); this.overlays.push(marker); this.focusOverlays.push(marker);
    }
    for (const [index,r] of this.data.ranked.entries()) {
      const selected = r.venue.id === this.data.selected;
      const marker = new AMap.Marker({ position: r.venue.point, anchor: selected ? 'bottom-center' : 'center', bubble: false, title:r.venue.name,
zIndex: selected ? 120 : 100 - index, content: pinHtml(r.venue, index + 1, selected) });
      this.pins.push({ marker, point: r.venue.point, selected }); marker.on('click', () => this.callbacks.venue(r.venue.id)); this.overlays.push(marker);
      if (selected) this.focusOverlays.push(marker);
    }
    this.amap.add(this.overlays); this.spread();
    this.pendingDraw = { segments, key: chosen ? `${chosen.venue.id}:${segments.map(x => x.path.length).join(',')}:${chosen.totalSeconds}` : '' };
    // After any camera fit (which needs the complete lines) has read their extent.
    queueMicrotask(() => { const d = this.pendingDraw; if (d && this.amap) { this.pendingDraw = null; this.lastPlan = d; this.drawIn('plan', d.segments, colors, d.key); } });
  }
  render() {
    if (this.amap) { this.renderReal(); return; }
    const { people, ranked, selected, center } = this.data;
    const width = Math.max(200, this.container.clientWidth), height = Math.max(200, this.container.clientHeight);
    const chosen = ranked.find(r => r.venue.id === selected);
    this.showRouteKey(chosen);
    const locations = [...people.map(p => p.point), ...ranked.map(r => r.venue.point),
      ...(chosen?.routes || []).flatMap(route => route.status === 'ok' ? (route.legs || []).flatMap(leg => leg.path) : []), center, ...(this.events || []).map(e => e.point),
      ...[...this.zones.values()].flatMap(({ zones, overlap }) => [...zones.flatMap(z => (z.rings || []).flatMap(p => p[0] || [])), ...(overlap?.rings || []).flatMap(p => p[0] || [])])];
    const lngs = locations.map(p => p[0]), lats = locations.map(p => p[1]);
    const midX = (Math.max(...lngs) + Math.min(...lngs)) / 2;
    const midY = (Math.max(...lats) + Math.min(...lats)) / 2;
    const spanX = Math.max(.03, (Math.max(...lngs) - Math.min(...lngs)) * 1.6) / this.zoom;
    const spanY = Math.max(.04, (Math.max(...lats) - Math.min(...lats)) * 2.2) / this.zoom;
    const project = p => [width/2 + (p[0]-midX)/spanX*width, height*.45 - (p[1]-midY)/spanY*height];
    this.inverse = ([x,y]) => [Number((midX+(x-width/2)/width*spanX).toFixed(6)), Number((midY-(y-height*.45)/height*spanY).toFixed(6))];
    let blocks = '';
    for (let row=-1; row<10; row++) for (let col=-1; col<8; col++) {
      const x = col*116 + (row%2)*15, y = row*112;
      blocks += `<rect x="${x+9}" y="${y+10}" width="${89+(col%2)*5}" height="${82+(row%2)*3}" rx="5" fill="${(row+col)%6===0?'#dcefd6':'#e9ecf0'}"/>`;
      if ((row+col)%6===0) blocks += `<circle cx="${x+50}" cy="${y+45}" r="15" fill="#c9e6c0"/><circle cx="${x+70}" cy="${y+63}" r="12" fill="#cfe9c6"/>`;
    }
    const road = (d,w=16) => `<path d="${d}" fill="none" stroke="#dde2e9" stroke-width="${w+3}"/><path d="${d}" fill="none" stroke="#ffffff" stroke-width="${w}"/>`;
    let routes = '', masks = '';
    const drawKey = chosen ? `${chosen.venue.id}:${chosen.totalSeconds}` : '';
    if (this.svgDraw?.key !== drawKey) this.svgDraw = { key: drawKey, start: performance.now() };
    const waited = Math.round(performance.now() - this.svgDraw.start), animate = !calm() && waited < DRAW_MS;
    if (chosen) for (const [n, route] of chosen.routes.entries()) {
      if (animate) {
        const all = (route.legs || []).flatMap(leg => leg.path).map(p => project(p).join(',')).join(' ');
        masks += `<mask id="draw${n}" maskUnits="userSpaceOnUse" x="-500" y="-500" width="4000" height="4000"><polyline points="${all}" pathLength="1" fill="none" stroke="#fff" stroke-width="16" stroke-linejoin="round" class="route-draw" style="animation-delay:-${waited}ms"/></mask>`;
        routes += `<g mask="url(#draw${n})">`;
      }
      const color = colors[people.findIndex(p => p.id === route.participantId)] || '#779e68';
      for (const leg of route.legs) {
        const pts = leg.path.map(p => project(p).join(',')).join(' ');
        const walk = leg.type === 'walking';
        routes += `<polyline points="${pts}" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="${walk ? 'butt' : 'round'}" stroke-linejoin="round" ${walk ? 'stroke-dasharray="12 8"' : ''}/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="7" stroke-linecap="${walk ? 'butt' : 'round'}" stroke-linejoin="round" ${walk ? 'stroke-dasharray="12 8"' : ''}/>`;
      }
      if (animate) routes += '</g>';
    }
    const venueSvg = ranked.map((result,index) => {
      const [x,y] = project(result.venue.point);
      const active = result.venue.id === selected;
      const displayName = venueName(result.venue);
      const name = escapeHtml(displayName);
      const pin = `<g role="button" tabindex="0" aria-label="${name}" data-venue="${escapeHtml(result.venue.id)}" transform="translate(${x},${y})" style="cursor:pointer"><title>${name}</title>
        ${active ? `<circle r="18" fill="#5b3df5" stroke="#fff" stroke-width="3"/><text y="5" text-anchor="middle" font-size="15" font-weight="800" fill="#fff">${result.venue.event ? '' : index+1}</text>`
          : `<circle r="13" fill="#fff" stroke="#151a2d" stroke-opacity=".12"/><text y="4.500" text-anchor="middle" font-size="12.5" font-weight="700" fill="#151a2d">${result.venue.event ? '' : index+1}</text>`}</g>`;
      return {active,pin};
    }).sort((a,b) => Number(a.active)-Number(b.active)).map(marker => marker.pin).join('');
    const CAT = { art: '#0ea5e9', music: '#db2777', show: '#8b5cf6', market: '#d97706', sport: '#16a34a' };
    const eventSvg = (this.events || []).map(e => { const [x, y] = project(e.point);
      return `<g role="button" tabindex="0" aria-label="${escapeHtml(e.title)}" data-event="${escapeHtml(e.key)}" transform="translate(${x},${y})" style="cursor:pointer"><title>${escapeHtml(e.title)}</title><circle r="${e.active ? 18 : 14}" fill="${CAT[e.cat]}" stroke="#fff" stroke-width="2.5"/><svg x="-8" y="-8" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${iconPath(e.cat)}</svg>${e.count > 1 ? `<circle cx="11" cy="-11" r="7" fill="#151a2d" stroke="#fff" stroke-width="1.5"/><text x="11" y="-7.800" text-anchor="middle" font-size="9" font-weight="800" fill="#fff">${e.count}</text>` : ''}</g>`; }).join('');
    const sharing = new Set(this.live.map(l => l.personId));
    const peopleSvg = people.map((p,i) => {
      if (p.unset) return '';
      if (sharing.has(p.id)) return '';
      const [x,y]=project(p.point); const active = p.id === this.data.activePerson;
      return `<g role="button" tabindex="0" aria-label="${t('Start','出发点')} · ${escapeHtml(p.name)}" data-person="${escapeHtml(p.id)}" transform="translate(${x},${y})" style="cursor:pointer"><circle r="${active?31:27}" fill="${colors[i]}" fill-opacity=".1"/><circle r="20" fill="${colors[i]}" stroke="#fff" stroke-width="4"/><text y="5" text-anchor="middle" fill="#fff" font-size="14" font-weight="600">${escapeHtml(initials(p.name))}</text><rect x="-39" y="28" width="78" height="23" rx="7" fill="#ffffffed"/><text y="43" text-anchor="middle" fill="#79836f" font-size="11">${escapeHtml(p.name.slice(0,10))}</text></g>`;
    }).join('');
    this.container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${t('Schematic of meeting places and starting points','见面地点和出发点示意图')}"><defs>${masks}<pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".65" fill="#9aa6b8" opacity=".13"/></pattern></defs><g transform="scale(${width/700} ${height/900})"><rect width="700" height="900" fill="#f2f4f7"/>${blocks}<rect width="700" height="900" fill="url(#dots)"/>${road('M-50 210 750 440',24)}${road('M-30 605 750 470',24)}${road('M300-50 430 950',20)}${road('M-50 790 750 720',12)}${road('M65-50 190 950',12)}${road('M565-50 540 950',13)}<path d="M660-40C560 140 705 250 635 400s120 260 20 540" fill="none" stroke="#bcd8f7" stroke-width="31"/></g><text x="35" y="${height*.2}" fill="#a9b3c2" font-size="11" transform="rotate(12 35 ${height*.2})">${t('SHANGHAI · SCHEMATIC','上海 · 示意图')}</text>${this.zonesSvg(project)}${routes}${eventSvg}${venueSvg}${peopleSvg}${this.liveSvg(project)}</svg>`;
    const svg = this.container.querySelector('svg');
    svg.addEventListener('click', event => {
      const ev = event.target.closest('[data-event]'); if (ev) { this.callbacks.events?.(ev.dataset.event); return; }
      const v = event.target.closest('[data-venue]'); if(v) { this.callbacks.venue(v.dataset.venue); return; }
      const p = event.target.closest('[data-person]'); if(p) { this.callbacks.person(p.dataset.person); return; }
      const rect=svg.getBoundingClientRect(); this.callbacks.pick(this.inverse([(event.clientX-rect.left)/rect.width*width,(event.clientY-rect.top)/rect.height*height]));
    });
    svg.addEventListener('keydown', event => {
      if(event.key!=='Enter' && event.key!==' ')return;
      const v=event.target.closest('[data-venue]'),p=event.target.closest('[data-person]');
      if(v||p){event.preventDefault();if(v)this.callbacks.venue(v.dataset.venue);else this.callbacks.person(p.dataset.person);}
    });
  }
}
