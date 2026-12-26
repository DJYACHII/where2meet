// Geometry for reach zones. Coordinates are GCJ-02 [lng, lat] as Gaode returns them.
// A zone is a multipolygon: Polygon[] where Polygon = [outerRing, ...holeRings].
import { AppError } from '../validation.ts';

export type Pt = [number, number];
export type Ring = Pt[];
export type Polygon = Ring[];
export type MultiPolygon = Polygon[];

const MAX_VERTICES = 50000;

function ringArea(ring: Ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(a / 2);
}

/** Strictly validates provider or mock geometry. Throws instead of guessing. */
export function validateMultiPolygon(raw: unknown): MultiPolygon {
  const bad = (why: string) => new AppError(`Invalid reach-zone geometry: ${why}.`, 502, 'QIANYU_BAD_GEOMETRY');
  if (!Array.isArray(raw) || !raw.length) throw bad('no polygons');
  let vertices = 0;
  const out: MultiPolygon = [];
  for (const polygon of raw) {
    if (!Array.isArray(polygon) || !polygon.length) throw bad('empty polygon');
    const rings: Polygon = [];
    for (const ring of polygon) {
      if (!Array.isArray(ring)) throw bad('ring is not a list');
      const pts: Ring = [];
      for (const p of ring) {
        if (!Array.isArray(p) || p.length !== 2) throw bad('point is not [lng, lat]');
        const [x, y] = p;
        if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) throw bad('non-numeric coordinate');
        if (x < 73 || x > 136 || y < 3 || y > 54) throw bad('coordinate outside China');
        pts.push([x, y]);
      }
      const first = pts[0], last = pts[pts.length - 1];
      if (pts.length && (first[0] !== last[0] || first[1] !== last[1])) pts.push([first[0], first[1]]);
      if (pts.length < 4) throw bad('ring has fewer than 3 distinct points');
      if (ringArea(pts) <= 0) throw bad('ring has zero area');
      vertices += pts.length;
      if (vertices > MAX_VERTICES) throw bad('too many vertices');
      rings.push(pts);
    }
    // Topology: no ring crosses itself or another ring of the same polygon, and every hole vertex lies
    // strictly inside the outer ring. Touching/collinear degenerate cases are rejected too (unsupported).
    for (const ring of rings) if (crossings(segments([ring]), null)) throw bad('ring crosses itself');
    const outer = rings[0];
    for (const [i, hole] of rings.slice(1).entries()) {
      if (!hole.every(p => inRing(p, outer))) throw bad('hole lies outside its polygon');
      if (crossings(segments([outer]), segments([hole]))) throw bad('hole crosses its polygon');
      for (const other of rings.slice(i + 2)) if (crossings(segments([hole]), segments([other]))) throw bad('holes cross each other');
    }
    out.push(rings);
  }
  return out;
}

type Seg = [number, number, number, number];
function segments(rings: Ring[]): Seg[] {
  const out: Seg[] = [];
  for (const ring of rings) for (let i = 0; i + 1 < ring.length; i++) out.push([ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]]);
  return out;
}
const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax));
/** Segments intersect (proper crossing, touching or collinear overlap), excluding shared endpoints of adjacent edges within one ring. */
function segHit(a: Seg, b: Seg, sameRing: boolean) {
  const shared = (a[0] === b[0] && a[1] === b[1]) || (a[0] === b[2] && a[1] === b[3]) || (a[2] === b[0] && a[3] === b[1]) || (a[2] === b[2] && a[3] === b[3]);
  if (sameRing && shared) return false;
  const o1 = orient(a[0], a[1], a[2], a[3], b[0], b[1]), o2 = orient(a[0], a[1], a[2], a[3], b[2], b[3]);
  const o3 = orient(b[0], b[1], b[2], b[3], a[0], a[1]), o4 = orient(b[0], b[1], b[2], b[3], a[2], a[3]);
  if (o1 !== o2 && o3 !== o4) return true;
  const on = (p: number[], q: Seg) => Math.min(q[0], q[2]) <= p[0] && p[0] <= Math.max(q[0], q[2]) && Math.min(q[1], q[3]) <= p[1] && p[1] <= Math.max(q[1], q[3]);
  return (o1 === 0 && on([b[0], b[1]], a)) || (o2 === 0 && on([b[2], b[3]], a)) || (o3 === 0 && on([a[0], a[1]], b)) || (o4 === 0 && on([a[2], a[3]], b));
}
/** Any intersection between two segment sets (or within one set when `b` is null), using a spatial hash. */
function crossings(a: Seg[], b: Seg[] | null): boolean { return findCrossing(a, b) !== null; }
function findCrossing(a: Seg[], b: Seg[] | null): [Seg, Seg] | null {
  const all = b ? [...a, ...b] : a;
  if (!all.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of all) { minX = Math.min(minX, s[0], s[2]); maxX = Math.max(maxX, s[0], s[2]); minY = Math.min(minY, s[1], s[3]); maxY = Math.max(maxY, s[1], s[3]); }
  const n = Math.max(1, Math.ceil(Math.sqrt(all.length)));
  const cw = (maxX - minX) / n || 1, ch = (maxY - minY) / n || 1;
  const grid = new Map<number, number[]>();
  const cells = (s: Seg) => {
    const out: number[] = [];
    const x0 = Math.floor((Math.min(s[0], s[2]) - minX) / cw), x1 = Math.floor((Math.max(s[0], s[2]) - minX) / cw);
    const y0 = Math.floor((Math.min(s[1], s[3]) - minY) / ch), y1 = Math.floor((Math.max(s[1], s[3]) - minY) / ch);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push(x * 100003 + y);
    return out;
  };
  const owner = (i: number) => (b && i >= a.length ? 1 : 0);
  for (let i = 0; i < all.length; i++) {
    const seen = new Set<number>();
    for (const c of cells(all[i])) {
      const list = grid.get(c) ?? [];
      for (const j of list) {
        if (seen.has(j)) continue; seen.add(j);
        if (b && owner(i) === owner(j)) continue;
        if (!b && Math.abs(i - j) === 1) continue;
        if (!b && ((i === all.length - 1 && j === 0) || (j === all.length - 1 && i === 0))) continue;
        if (segHit(all[i], all[j], !b)) return [all[i], all[j]];
      }
      list.push(i); grid.set(c, list);
    }
  }
  return null;
}

export function inRing([x, y]: Pt, ring: Ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function inPolygon(p: Pt, polygon: Polygon) {
  return inRing(p, polygon[0]) && !polygon.slice(1).some(hole => inRing(p, hole));
}
export function inZone(p: Pt, zone: MultiPolygon) { return zone.some(polygon => inPolygon(p, polygon)); }

function bbox(zone: MultiPolygon) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const polygon of zone) for (const [x, y] of polygon[0]) {
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

// 'ok': a point inside every zone was found (cells or a witness point). 'empty': proven — the zones' bounding boxes
// do not meet, or some pair of zones has no boundary contact and neither contains a vertex of the other.
// 'inconclusive': neither could be shown (e.g. a sliver thinner than the grid, or 3+ zones that meet pairwise).
export type Overlap = { status: 'ok' | 'empty' | 'inconclusive'; rings: MultiPolygon; cellMeters: number; cells: number; anchors: Pt[]; witness?: boolean };

const allRings = (z: MultiPolygon) => z.flat();
const vertices = (z: MultiPolygon) => z.flatMap(p => p.flatMap(r => r.slice(0, -1)));
/** Exact test: true only when the two zones provably share no point. */
export function provablyDisjoint(a: MultiPolygon, b: MultiPolygon) {
  if (findCrossing(segments(allRings(a)), segments(allRings(b)))) return false;
  if (vertices(a).some(p => inZone(p, b)) || vertices(b).some(p => inZone(p, a))) return false;
  return true;
}
/** Looks for one point inside every zone: ring centroids, then points next to boundary crossings. */
function witness(zones: MultiPolygon[]): Pt | null {
  const inAll = (p: Pt) => zones.every(z => inZone(p, z));
  for (const z of zones) for (const polygon of z) {
    const ring = polygon[0].slice(0, -1);
    const c: Pt = [ring.reduce((t, p) => t + p[0], 0) / ring.length, ring.reduce((t, p) => t + p[1], 0) / ring.length];
    if (inAll(c)) return c;
  }
  // Vertices nudged in 8 directions catch thin overlaps along shared or nearby edges.
  let budget = 4000;
  for (const z of zones) for (const p of vertices(z)) {
    if (--budget < 0) break;
    for (const eps of [1e-6, 1e-7]) for (let k = 0; k < 8; k++) {
      const a = (k + .5) / 8 * Math.PI * 2, c: Pt = [p[0] + eps * Math.cos(a), p[1] + eps * Math.sin(a)];
      if (inAll(c)) return c;
    }
  }
  for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++) {
    const hit = findCrossing(segments(allRings(zones[i])), segments(allRings(zones[j])));
    if (!hit) continue;
    const [p, q] = hit;
    const d = (p[0] - p[2]) * (q[1] - q[3]) - (p[1] - p[3]) * (q[0] - q[2]);
    const x = d ? ((p[0] * p[3] - p[1] * p[2]) * (q[0] - q[2]) - (p[0] - p[2]) * (q[0] * q[3] - q[1] * q[2])) / d : p[2];
    const y = d ? ((p[0] * p[3] - p[1] * p[2]) * (q[1] - q[3]) - (p[1] - p[3]) * (q[0] * q[3] - q[1] * q[2])) / d : p[3];
    for (const eps of [1e-5, 1e-6]) for (let k = 0; k < 8; k++) {
      const a = k / 8 * Math.PI * 2, c: Pt = [x + eps * Math.cos(a), y + eps * Math.sin(a)];
      if (inAll(c)) return c;
    }
  }
  return null;
}

/**
 * Shared area of all zones, approximated on a grid (default ~150 m cells, coarser for big areas).
 * A cell counts only if its centre lies inside every zone (holes respected). The result is a set of
 * rectangles, honest about its resolution; venue membership is always tested exactly per zone instead.
 */
export function intersectZones(zones: MultiPolygon[], targetMeters = 150, maxCells = 60000): Overlap {
  if (zones.length < 2) throw new AppError('Need at least two zones to compare.', 400);
  const boxes = zones.map(bbox);
  const box = { minX: Math.max(...boxes.map(b => b.minX)), minY: Math.max(...boxes.map(b => b.minY)),
    maxX: Math.min(...boxes.map(b => b.maxX)), maxY: Math.min(...boxes.map(b => b.maxY)) };
  const none: Overlap = { status: 'empty', rings: [], cellMeters: targetMeters, cells: 0, anchors: [] };
  if (box.minX > box.maxX || box.minY > box.maxY) return none;
  const midLat = (box.minY + box.maxY) / 2;
  const mPerLng = 111320 * Math.cos(midLat * Math.PI / 180), mPerLat = 110574;
  let cellMeters = targetMeters;
  const count = (m: number) => Math.ceil((box.maxX - box.minX) * mPerLng / m) * Math.ceil((box.maxY - box.minY) * mPerLat / m);
  while (count(cellMeters) > maxCells) cellMeters *= 1.5;
  const dx = cellMeters / mPerLng, dy = cellMeters / mPerLat;
  const cols = Math.ceil((box.maxX - box.minX) / dx), rows = Math.ceil((box.maxY - box.minY) / dy);
  const rects: MultiPolygon = [];
  const centres: Pt[] = [];
  let cells = 0;
  // Row runs merged vertically into rectangles when the run is identical to the run above.
  let open = new Map<string, { c0: number; c1: number; r0: number }>();
  const flush = (key: string, run: { c0: number; c1: number; r0: number }, rEnd: number) => {
    const x0 = box.minX + run.c0 * dx, x1 = box.minX + (run.c1 + 1) * dx;
    const y0 = box.minY + run.r0 * dy, y1 = box.minY + rEnd * dy;
    const r = (v: number) => Number(v.toFixed(6));
    rects.push([[[r(x0), r(y0)], [r(x1), r(y0)], [r(x1), r(y1)], [r(x0), r(y1)], [r(x0), r(y0)]]]);
  };
  for (let row = 0; row < rows; row++) {
    const y = box.minY + (row + .5) * dy;
    const runs: [number, number][] = [];
    let start = -1;
    for (let col = 0; col <= cols; col++) {
      const inside = col < cols && zones.every(z => inZone([box.minX + (col + .5) * dx, y], z));
      if (inside) { cells++; centres.push([box.minX + (col + .5) * dx, y]); if (start < 0) start = col; }
      else if (start >= 0) { runs.push([start, col - 1]); start = -1; }
    }
    const next = new Map<string, { c0: number; c1: number; r0: number }>();
    for (const [c0, c1] of runs) {
      const key = `${c0}:${c1}`;
      next.set(key, open.get(key) ?? { c0, c1, r0: row });
    }
    for (const [key, run] of open) if (!next.has(key)) flush(key, run, row);
    open = next;
  }
  for (const [key, run] of open) flush(key, run, rows);
  if (!cells) {
    const w = witness(zones);
    const round = (p: Pt): Pt => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];
    // Keep a usable search anchor: the rounded point if it is still inside every zone, else full precision.
    if (w) return { status: 'ok', rings: [], cellMeters: Math.round(cellMeters), cells: 0, anchors: [zones.every(z => inZone(round(w), z)) ? round(w) : w], witness: true };
    for (let i = 0; i < zones.length; i++) for (let j = i + 1; j < zones.length; j++)
      if (provablyDisjoint(zones[i], zones[j])) return { ...none, cellMeters: Math.round(cellMeters) };
    return { status: 'inconclusive', rings: [], cellMeters: Math.round(cellMeters), cells: 0, anchors: [] };
  }
  return { status: 'ok', rings: rects, cellMeters: Math.round(cellMeters), cells, anchors: anchorsOf(centres, zones) };
}

/** Up to two search anchors: the overlap cell closest to the overlap centroid, then the cell farthest from it. */
function anchorsOf(centres: Pt[], zones: MultiPolygon[]): Pt[] {
  const cx = centres.reduce((s, p) => s + p[0], 0) / centres.length;
  const cy = centres.reduce((s, p) => s + p[1], 0) / centres.length;
  const d = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const first = centres.reduce((best, p) => d(p, [cx, cy]) < d(best, [cx, cy]) ? p : best);
  const far = centres.reduce((best, p) => d(p, first) > d(best, first) ? p : best);
  const round = (p: Pt): Pt => [Number(p[0].toFixed(6)), Number(p[1].toFixed(6))];
  // A second anchor is only useful if it is well away from the first (> ~2 km).
  return d(far, first) * 100000 > 2000 && zones.every(z => inZone(far, z)) ? [round(first), round(far)] : [round(first)];
}
