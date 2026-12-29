/**
 * Draftline CAD Data Model
 * Document, layers, entity factories, bounding boxes, transformations, and undo/redo history.
 */

import {
  emptyBBox,
  expandBBox,
  dist,
  polygonArea,
  polygonPerimeter,
  pointToSegment,
  normalizeAngle,
  isAngleInArc,
  TAU,
  hexToACI,
} from './geometry.js';

let _nextId = 1;
export function uid(prefix = 'e') {
  return `${prefix}_${_nextId++}`;
}

export const UNITS = {
  mm: { label: 'mm', factor: 1, decimals: 1, areaUnit: 'm²', areaScale: 1e-6 },
  cm: { label: 'cm', factor: 10, decimals: 2, areaUnit: 'm²', areaScale: 1e-4 },
  m: { label: 'm', factor: 1000, decimals: 3, areaUnit: 'm²', areaScale: 1 },
  in: { label: 'in', factor: 25.4, decimals: 2, areaUnit: 'ft²', areaScale: 1 / 144 },
  ft: { label: 'ft', factor: 304.8, decimals: 3, areaUnit: 'ft²', areaScale: 1 },
};

export const LINETYPES = ['CONTINUOUS', 'DASHED', 'CENTER', 'HIDDEN', 'PHANTOM', 'DOT'];

export function createLayer(name, opts = {}) {
  return {
    id: opts.id || name,
    name,
    color: opts.color || '#E8EAEF',
    lineweight: opts.lineweight ?? 0.25,
    linetype: opts.linetype || 'CONTINUOUS',
    visible: opts.visible ?? true,
    locked: opts.locked ?? false,
    extrudeHeight: opts.extrudeHeight ?? defaultExtrudeHeight(name),
    aci: opts.aci ?? hexToACI(opts.color || '#E8EAEF'),
  };
}

export function defaultExtrudeHeight(layerName) {
  const n = String(layerName).toUpperCase();
  if (n.includes('WALL') || n.includes('CORE')) return 2800;
  if (n.includes('COL') || n.includes('STRUCT') || n.includes('STR')) return 3000;
  if (n.includes('DOOR')) return 2100;
  if (n.includes('WIND') || n.includes('GLAZ')) return 1400;
  if (n.includes('FURN') || n.includes('CASE')) return 750;
  if (n.includes('GEAR') || n.includes('BODY') || n.includes('MECH')) return 32;
  if (n.includes('SHAFT') || n.includes('HUB') || n.includes('BOLT')) return 48;
  return 0;
}

export function createEmptyDocument(title = 'Untitled Drawing') {
  return {
    title,
    unit: 'mm',
    scaleFactor: 1, // world mm per PDF pt (updated on import or calibration)
    pageWidth: 842,
    pageHeight: 595,
    pageCount: 1,
    activePage: 1,
    activeLayer: '0',
    sourceType: 'PDF',
    layers: [createLayer('0', { color: '#E8EAEF', lineweight: 0.25 })],
    entities: [],
    blocks: [], // auto-detected or user-defined repeating groups
    zones: [],  // auto-detected closed room/zone areas
    pins: [],   // non-destructive review markup pins (like AutoCAD Trace)
    rawEntities: [], // original extracted vectors before reconstruction
    audit: {
      rawCount: 0,
      finalCount: 0,
      duplicatesRemoved: 0,
      microRemoved: 0,
      collinearMerged: 0,
      arcsFitted: 0,
      circlesFitted: 0,
      polylinesChained: 0,
      hatchesDetected: 0,
      closedLoops: 0,
      openGaps: 0,
      textCount: 0,
      blocksFound: 0,
      fidelityScore: 100,
      extractionMode: 'VECTOR',
      hasOCGLayers: false,
      issues: [],
    },
    pdfMeta: {
      producer: '',
      creator: '',
      pages: 1,
      hasVectors: true,
    },
  };
}

export function cloneDocument(doc) {
  return structuredClone({
    title: doc.title,
    unit: doc.unit,
    scaleFactor: doc.scaleFactor,
    pageWidth: doc.pageWidth,
    pageHeight: doc.pageHeight,
    pageCount: doc.pageCount,
    activePage: doc.activePage,
    activeLayer: doc.activeLayer,
    sourceType: doc.sourceType,
    layers: doc.layers,
    entities: doc.entities,
    blocks: doc.blocks,
    zones: doc.zones || [],
    pins: doc.pins || [],
    audit: doc.audit,
  });
}

export function getLayer(doc, name) {
  return doc.layers.find((l) => l.name === name) || doc.layers[0];
}

export function ensureLayer(doc, name, opts = {}) {
  let l = doc.layers.find((x) => x.name === name);
  if (!l) {
    l = createLayer(name, opts);
    doc.layers.push(l);
  }
  return l;
}

export function resolveEntityStyle(doc, entity) {
  const layer = getLayer(doc, entity.layer);
  return {
    color: entity.color || layer?.color || '#E8EAEF',
    lineweight: entity.lineweight ?? layer?.lineweight ?? 0.25,
    linetype: entity.linetype || layer?.linetype || 'CONTINUOUS',
    visible: layer ? layer.visible : true,
    locked: layer ? layer.locked : false,
  };
}

export function getEntityBBox(e) {
  const bb = emptyBBox();
  switch (e.type) {
    case 'LINE':
      expandBBox(bb, e.x1, e.y1);
      expandBBox(bb, e.x2, e.y2);
      break;
    case 'CIRCLE':
      expandBBox(bb, e.cx - e.r, e.cy - e.r);
      expandBBox(bb, e.cx + e.r, e.cy + e.r);
      break;
    case 'ARC': {
      expandBBox(bb, e.cx + Math.cos(e.startAngle) * e.r, e.cy + Math.sin(e.startAngle) * e.r);
      expandBBox(bb, e.cx + Math.cos(e.endAngle) * e.r, e.cy + Math.sin(e.endAngle) * e.r);
      for (const ang of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
        if (isAngleInArc(ang, e.startAngle, e.endAngle)) {
          expandBBox(bb, e.cx + Math.cos(ang) * e.r, e.cy + Math.sin(ang) * e.r);
        }
      }
      break;
    }
    case 'LWPOLYLINE':
    case 'HATCH':
    case 'SPLINE':
      if (e.points) {
        for (const p of e.points) expandBBox(bb, p.x, p.y);
      }
      break;
    case 'TEXT': {
      const h = e.height || 10;
      const w = Math.max(h * 0.6 * (e.text?.length || 1), h);
      expandBBox(bb, e.x, e.y);
      expandBBox(bb, e.x + w, e.y + h);
      break;
    }
    case 'DIMENSION':
      expandBBox(bb, e.x1, e.y1);
      expandBBox(bb, e.x2, e.y2);
      if (e.px != null && e.py != null) expandBBox(bb, e.px, e.py);
      break;
    default:
      break;
  }
  return bb;
}

export function getDocumentBBox(doc) {
  const bb = emptyBBox();
  for (const e of doc.entities) {
    const eb = getEntityBBox(e);
    if (Number.isFinite(eb.minX)) {
      expandBBox(bb, eb.minX, eb.minY);
      expandBBox(bb, eb.maxX, eb.maxY);
    }
  }
  if (!Number.isFinite(bb.minX)) {
    return { minX: 0, minY: 0, maxX: doc.pageWidth || 1000, maxY: doc.pageHeight || 700 };
  }
  return bb;
}

export function getEntityLength(e) {
  switch (e.type) {
    case 'LINE':
      return Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    case 'CIRCLE':
      return TAU * e.r;
    case 'ARC': {
      let sweep = normalizeAngle(e.endAngle) - normalizeAngle(e.startAngle);
      if (sweep <= 0) sweep += TAU;
      return sweep * e.r;
    }
    case 'LWPOLYLINE':
    case 'SPLINE':
      return e.points ? polygonPerimeter(e.points, !!e.closed) : 0;
    case 'DIMENSION':
      return Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    default:
      return 0;
  }
}

export function getEntityArea(e) {
  if (e.type === 'CIRCLE') return Math.PI * e.r * e.r;
  if ((e.type === 'LWPOLYLINE' || e.type === 'HATCH') && e.closed && e.points?.length >= 3) {
    return polygonArea(e.points);
  }
  return 0;
}

/** Hit-test an entity at world point p with tolerance tol. */
export function hitTestEntity(e, p, tol) {
  switch (e.type) {
    case 'LINE':
      return pointToSegment(p, { x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }).d <= tol;
    case 'CIRCLE':
      return Math.abs(Math.hypot(p.x - e.cx, p.y - e.cy) - e.r) <= tol;
    case 'ARC': {
      const dr = Math.abs(Math.hypot(p.x - e.cx, p.y - e.cy) - e.r);
      if (dr > tol) return false;
      const ang = Math.atan2(p.y - e.cy, p.x - e.cx);
      return isAngleInArc(ang, e.startAngle, e.endAngle, 0.08);
    }
    case 'LWPOLYLINE':
    case 'SPLINE': {
      const pts = e.points || [];
      const count = e.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < count; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (pointToSegment(p, a, b).d <= tol) return true;
      }
      return false;
    }
    case 'HATCH': {
      const pts = e.points || [];
      if (pts.length < 3) return false;
      for (let i = 0; i < pts.length; i++) {
        if (pointToSegment(p, pts[i], pts[(i + 1) % pts.length]).d <= tol) return true;
      }
      return false;
    }
    case 'TEXT': {
      const bb = getEntityBBox(e);
      return p.x >= bb.minX - tol && p.x <= bb.maxX + tol && p.y >= bb.minY - tol && p.y <= bb.maxY + tol;
    }
    case 'DIMENSION': {
      const d1 = pointToSegment(p, { x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }).d;
      if (d1 <= tol) return true;
      if (e.px != null && e.py != null) {
        return Math.hypot(p.x - e.px, p.y - e.py) <= tol * 3;
      }
      return false;
    }
    default:
      return false;
  }
}

/** In-place transform helpers for editing commands. */
export function translateEntity(e, dx, dy) {
  switch (e.type) {
    case 'LINE':
      e.x1 += dx; e.y1 += dy; e.x2 += dx; e.y2 += dy; break;
    case 'CIRCLE':
    case 'ARC':
      e.cx += dx; e.cy += dy; break;
    case 'LWPOLYLINE':
    case 'HATCH':
    case 'SPLINE':
      if (e.points) for (const p of e.points) { p.x += dx; p.y += dy; }
      break;
    case 'TEXT':
      e.x += dx; e.y += dy; break;
    case 'DIMENSION':
      e.x1 += dx; e.y1 += dy; e.x2 += dx; e.y2 += dy;
      if (e.px != null) e.px += dx;
      if (e.py != null) e.py += dy;
      break;
  }
}

export function rotatePoint(x, y, cx, cy, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

export function rotateEntity(e, cx, cy, angle) {
  switch (e.type) {
    case 'LINE': {
      const p1 = rotatePoint(e.x1, e.y1, cx, cy, angle);
      const p2 = rotatePoint(e.x2, e.y2, cx, cy, angle);
      e.x1 = p1.x; e.y1 = p1.y; e.x2 = p2.x; e.y2 = p2.y;
      break;
    }
    case 'CIRCLE': {
      const c = rotatePoint(e.cx, e.cy, cx, cy, angle);
      e.cx = c.x; e.cy = c.y;
      break;
    }
    case 'ARC': {
      const c = rotatePoint(e.cx, e.cy, cx, cy, angle);
      e.cx = c.x; e.cy = c.y;
      e.startAngle = normalizeAngle(e.startAngle + angle);
      e.endAngle = normalizeAngle(e.endAngle + angle);
      break;
    }
    case 'LWPOLYLINE':
    case 'HATCH':
    case 'SPLINE':
      if (e.points) {
        for (const p of e.points) {
          const np = rotatePoint(p.x, p.y, cx, cy, angle);
          p.x = np.x; p.y = np.y;
        }
      }
      break;
    case 'TEXT': {
      const p = rotatePoint(e.x, e.y, cx, cy, angle);
      e.x = p.x; e.y = p.y;
      e.rotation = (e.rotation || 0) + angle;
      break;
    }
    case 'DIMENSION': {
      const p1 = rotatePoint(e.x1, e.y1, cx, cy, angle);
      const p2 = rotatePoint(e.x2, e.y2, cx, cy, angle);
      e.x1 = p1.x; e.y1 = p1.y; e.x2 = p2.x; e.y2 = p2.y;
      if (e.px != null && e.py != null) {
        const pp = rotatePoint(e.px, e.py, cx, cy, angle);
        e.px = pp.x; e.py = pp.y;
      }
      break;
    }
  }
}

export function scaleEntity(e, cx, cy, s) {
  const sx = (v, c) => c + (v - c) * s;
  switch (e.type) {
    case 'LINE':
      e.x1 = sx(e.x1, cx); e.y1 = sx(e.y1, cy);
      e.x2 = sx(e.x2, cx); e.y2 = sx(e.y2, cy);
      break;
    case 'CIRCLE':
    case 'ARC':
      e.cx = sx(e.cx, cx); e.cy = sx(e.cy, cy);
      e.r = Math.abs(e.r * s);
      break;
    case 'LWPOLYLINE':
    case 'HATCH':
    case 'SPLINE':
      if (e.points) {
        for (const p of e.points) {
          p.x = sx(p.x, cx);
          p.y = sx(p.y, cy);
        }
      }
      break;
    case 'TEXT':
      e.x = sx(e.x, cx); e.y = sx(e.y, cy);
      e.height = Math.abs((e.height || 10) * s);
      break;
    case 'DIMENSION':
      e.x1 = sx(e.x1, cx); e.y1 = sx(e.y1, cy);
      e.x2 = sx(e.x2, cx); e.y2 = sx(e.y2, cy);
      if (e.px != null) e.px = sx(e.px, cx);
      if (e.py != null) e.py = sx(e.py, cy);
      e.value = dist({ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 });
      break;
  }
}

export function mirrorPoint(x, y, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return { x, y };
  const t = ((x - a.x) * dx + (y - a.y) * dy) / lenSq;
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  return { x: 2 * px - x, y: 2 * py - y };
}

export function mirrorEntity(e, a, b) {
  switch (e.type) {
    case 'LINE': {
      const p1 = mirrorPoint(e.x1, e.y1, a, b);
      const p2 = mirrorPoint(e.x2, e.y2, a, b);
      e.x1 = p1.x; e.y1 = p1.y; e.x2 = p2.x; e.y2 = p2.y;
      break;
    }
    case 'CIRCLE': {
      const c = mirrorPoint(e.cx, e.cy, a, b);
      e.cx = c.x; e.cy = c.y;
      break;
    }
    case 'ARC': {
      const c = mirrorPoint(e.cx, e.cy, a, b);
      const sPt = mirrorPoint(
        e.cx + Math.cos(e.startAngle) * e.r,
        e.cy + Math.sin(e.startAngle) * e.r,
        a, b
      );
      const ePt = mirrorPoint(
        e.cx + Math.cos(e.endAngle) * e.r,
        e.cy + Math.sin(e.endAngle) * e.r,
        a, b
      );
      e.cx = c.x; e.cy = c.y;
      // Reflection reverses winding, so swap start & end
      e.startAngle = normalizeAngle(Math.atan2(ePt.y - c.y, ePt.x - c.x));
      e.endAngle = normalizeAngle(Math.atan2(sPt.y - c.y, sPt.x - c.x));
      break;
    }
    case 'LWPOLYLINE':
    case 'HATCH':
    case 'SPLINE':
      if (e.points) {
        e.points = e.points.map((p) => mirrorPoint(p.x, p.y, a, b));
      }
      break;
    case 'TEXT': {
      const p = mirrorPoint(e.x, e.y, a, b);
      e.x = p.x; e.y = p.y;
      break;
    }
    case 'DIMENSION': {
      const p1 = mirrorPoint(e.x1, e.y1, a, b);
      const p2 = mirrorPoint(e.x2, e.y2, a, b);
      e.x1 = p1.x; e.y1 = p1.y; e.x2 = p2.x; e.y2 = p2.y;
      if (e.px != null && e.py != null) {
        const pp = mirrorPoint(e.px, e.py, a, b);
        e.px = pp.x; e.py = pp.y;
      }
      break;
    }
  }
}

export class HistoryStack {
  constructor(limit = 80) {
    this.limit = limit;
    this.past = [];
    this.future = [];
  }
  push(snapshot) {
    this.past.push(snapshot);
    if (this.past.length > this.limit) this.past.shift();
    this.future.length = 0;
  }
  canUndo() { return this.past.length > 0; }
  canRedo() { return this.future.length > 0; }
  undo(current) {
    if (!this.canUndo()) return null;
    this.future.push(current);
    return this.past.pop();
  }
  redo(current) {
    if (!this.canRedo()) return null;
    this.past.push(current);
    return this.future.pop();
  }
  clear() {
    this.past.length = 0;
    this.future.length = 0;
  }
}
