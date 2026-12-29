/**
 * Draftline Core Geometry Engine
 * Exact 2D vector math, affine transforms, curve fitting, intersections, and topology helpers.
 */

export const EPS = 1e-6;
export const TAU = Math.PI * 2;

export function dist(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function distSq(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return dx * dx + dy * dy;
}

export function midpoint(a, b) {
  return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
}

export function normalizeAngle(rad) {
  let a = rad % TAU;
  if (a < 0) a += TAU;
  return a;
}

export function angleBetween(a, b) {
  return Math.atan2(b.y - a.y, b.x - a.x);
}

export function radToDeg(rad) {
  return (rad * 180) / Math.PI;
}

export function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

/** Affine 2D matrix: [a, b, c, d, e, f] */
export function matIdentity() {
  return [1, 0, 0, 1, 0, 0];
}

export function matMultiply(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

export function applyMat(m, x, y) {
  return {
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  };
}

export function matScale(m) {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return (sx + sy) * 0.5;
}

/** Distance from point p to segment ab, plus closest point and t in [0,1]. */
export function pointToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < EPS * EPS) {
    return { d: Math.hypot(p.x - a.x, p.y - a.y), closest: { x: a.x, y: a.y }, t: 0 };
  }
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const closest = { x: a.x + t * dx, y: a.y + t * dy };
  return { d: Math.hypot(p.x - closest.x, p.y - closest.y), closest, t };
}

/** Infinite line intersection of (p1, p2) and (p3, p4). */
export function lineLineIntersect(p1, p2, p3, p4, segmentOnly = true) {
  const x1 = p1.x, y1 = p1.y, x2 = p2.x, y2 = p2.y;
  const x3 = p3.x, y3 = p3.y, x4 = p4.x, y4 = p4.y;
  const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(denom) < 1e-10) return null;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
  const u = ((x1 - x3) * (y1 - y2) - (y1 - y3) * (x1 - x2)) / denom;
  if (segmentOnly && (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS)) return null;
  return {
    x: x1 + t * (x2 - x1),
    y: y1 + t * (y2 - y1),
    t,
    u,
  };
}

/** Circle-line intersection. */
export function lineCircleIntersect(p1, p2, c, r, segmentOnly = true) {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const fx = p1.x - c.x;
  const fy = p1.y - c.y;
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return [];
  const b = 2 * (fx * dx + fy * dy);
  const cc = fx * fx + fy * fy - r * r;
  let disc = b * b - 4 * a * cc;
  if (disc < 0) return [];
  disc = Math.sqrt(disc);
  const results = [];
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  for (const t of disc < 1e-9 ? [t1] : [t1, t2]) {
    if (!segmentOnly || (t >= -EPS && t <= 1 + EPS)) {
      results.push({ x: p1.x + t * dx, y: p1.y + t * dy, t });
    }
  }
  return results;
}

/** Circle-circle intersection. */
export function circleCircleIntersect(c1, r1, c2, r2) {
  const d = dist(c1, c2);
  if (d < EPS || d > r1 + r2 + EPS || d < Math.abs(r1 - r2) - EPS) return [];
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const hSq = Math.max(0, r1 * r1 - a * a);
  const h = Math.sqrt(hSq);
  const xm = c1.x + (a * (c2.x - c1.x)) / d;
  const ym = c1.y + (a * (c2.y - c1.y)) / d;
  if (h < EPS) return [{ x: xm, y: ym }];
  const rx = (-(c2.y - c1.y) * h) / d;
  const ry = ((c2.x - c1.x) * h) / d;
  return [
    { x: xm + rx, y: ym + ry },
    { x: xm - rx, y: ym - ry },
  ];
}

/** Check if angle theta lies within CCW sweep from startAngle to endAngle. */
export function isAngleInArc(theta, startAngle, endAngle, tol = 1e-4) {
  const s = normalizeAngle(startAngle);
  const e = normalizeAngle(endAngle);
  const t = normalizeAngle(theta);
  let sweep = e - s;
  if (sweep < 0) sweep += TAU;
  let rel = t - s;
  if (rel < 0) rel += TAU;
  return rel <= sweep + tol || rel >= TAU - tol;
}

/** Evaluate cubic Bezier at t. */
export function cubicBezierAt(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

/** Evaluate quadratic Bezier at t. */
export function quadBezierAt(p0, p1, p2, t) {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
  };
}

/** Adaptive sampling of cubic Bezier to polyline points (excluding p0). */
export function sampleCubicBezier(p0, p1, p2, p3, segments = 12) {
  const pts = [];
  for (let i = 1; i <= segments; i++) {
    pts.push(cubicBezierAt(p0, p1, p2, p3, i / segments));
  }
  return pts;
}

/** Check if cubic Bezier is effectively straight within tol. */
export function isCubicFlat(p0, p1, p2, p3, tol = 0.05) {
  const d1 = pointToSegment(p1, p0, p3).d;
  const d2 = pointToSegment(p2, p0, p3).d;
  return d1 <= tol && d2 <= tol;
}

/**
 * Pratt-improved algebraic least-squares circle fit.
 * Returns { cx, cy, r, rmsError, maxError } or null if degenerate.
 */
export function fitCircle(points) {
  const n = points.length;
  if (n < 3) return null;

  let meanX = 0, meanY = 0;
  for (const p of points) {
    meanX += p.x;
    meanY += p.y;
  }
  meanX /= n;
  meanY /= n;

  // Build shifted centered moments
  let Mxx = 0, Myy = 0, Mxy = 0, Mxz = 0, Myz = 0, Mzz = 0;
  for (const p of points) {
    const Xi = p.x - meanX;
    const Yi = p.y - meanY;
    const Zi = Xi * Xi + Yi * Yi;
    Mxy += Xi * Yi;
    Mxx += Xi * Xi;
    Myy += Yi * Yi;
    Mxz += Xi * Zi;
    Myz += Yi * Zi;
    Mzz += Zi * Zi;
  }

  Mxx /= n; Myy /= n; Mxy /= n; Mxz /= n; Myz /= n; Mzz /= n;

  // Kåsa / linear solve for centered circle: 2*a*X + 2*b*Y + c = X^2 + Y^2
  const det = Mxx * Myy - Mxy * Mxy;
  if (Math.abs(det) < 1e-12) return null;

  // RHS is 0.5 * [Mxz, Myz]
  const bx = 0.5 * Mxz;
  const by = 0.5 * Myz;
  const cxLocal = (bx * Myy - by * Mxy) / det;
  const cyLocal = (Mxx * by - Mxy * bx) / det;
  const rSq = cxLocal * cxLocal + cyLocal * cyLocal + Mxx + Myy;
  if (rSq <= 0 || !Number.isFinite(rSq)) return null;

  const r = Math.sqrt(rSq);
  const cx = cxLocal + meanX;
  const cy = cyLocal + meanY;
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(r) || r > 1e6) return null;

  let sumSq = 0;
  let maxErr = 0;
  for (const p of points) {
    const err = Math.abs(Math.hypot(p.x - cx, p.y - cy) - r);
    sumSq += err * err;
    if (err > maxErr) maxErr = err;
  }
  const rmsError = Math.sqrt(sumSq / n);
  return { cx, cy, r, rmsError, maxError: maxErr };
}

/**
 * Determine if ordered points along a circular arc form a full circle or partial CCW arc.
 */
export function fitArcOrCircle(points, tolerance = 0.25, isClosed = false) {
  if (points.length < 4) return null;
  const fit = fitCircle(points);
  if (!fit) return null;
  const relTol = Math.max(tolerance, fit.r * 0.018);
  if (fit.rmsError > relTol || fit.maxError > relTol * 2.2) return null;
  if (fit.r < 0.05) return null;

  // Check if closed (either explicitly via PDF closePath or geometrically)
  const closed = isClosed || dist(points[0], points[points.length - 1]) <= Math.max(tolerance * 2, fit.r * 0.05);

  // Measure signed angular sweep (include closing segment when explicitly closed)
  const angles = points.map((p) => Math.atan2(p.y - fit.cy, p.x - fit.cx));
  let totalSweep = 0;
  let posCount = 0;
  let negCount = 0;
  const count = closed ? angles.length : angles.length - 1;
  for (let i = 0; i < count; i++) {
    let da = angles[(i + 1) % angles.length] - angles[i];
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    totalSweep += da;
    if (da > 1e-4) posCount++;
    else if (da < -1e-4) negCount++;
  }

  // Must be consistently wound (not zigzagging)
  const dominant = Math.max(posCount, negCount);
  const minority = Math.min(posCount, negCount);
  if (dominant === 0 || minority > dominant * 0.15) return null;

  // Check coverage for closed circle
  if (closed && Math.abs(totalSweep) >= TAU * 0.9) {
    return { type: 'CIRCLE', cx: fit.cx, cy: fit.cy, r: fit.r, rmsError: fit.rmsError };
  }

  // Partial arc must cover at least ~12 degrees to avoid misclassifying nearly straight lines
  if (Math.abs(totalSweep) < degToRad(12)) return null;
  // Also make sure sagitta is meaningful
  const sagitta = fit.r * (1 - Math.cos(Math.min(Math.PI, Math.abs(totalSweep)) / 2));
  if (sagitta < tolerance * 0.8) return null;

  let startAngle, endAngle;
  if (totalSweep > 0) {
    startAngle = normalizeAngle(angles[0]);
    endAngle = normalizeAngle(angles[angles.length - 1]);
  } else {
    startAngle = normalizeAngle(angles[angles.length - 1]);
    endAngle = normalizeAngle(angles[0]);
  }
  return {
    type: 'ARC',
    cx: fit.cx,
    cy: fit.cy,
    r: fit.r,
    startAngle,
    endAngle,
    sweep: Math.abs(totalSweep),
    rmsError: fit.rmsError,
  };
}

/** Douglas-Peucker polyline simplification. */
export function douglasPeucker(pts, epsilon = 0.5) {
  if (pts.length <= 2) return pts.slice();
  let maxD = 0;
  let idx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointToSegment(pts[i], first, last).d;
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD > epsilon) {
    const left = douglasPeucker(pts.slice(0, idx + 1), epsilon);
    const right = douglasPeucker(pts.slice(idx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [first, last];
}

/** Signed area of polygon (positive if CCW). */
export function signedPolygonArea(pts) {
  let sum = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonArea(pts) {
  return Math.abs(signedPolygonArea(pts));
}

export function polygonPerimeter(pts, closed = true) {
  let p = 0;
  for (let i = 1; i < pts.length; i++) p += dist(pts[i - 1], pts[i]);
  if (closed && pts.length > 2) p += dist(pts[pts.length - 1], pts[0]);
  return p;
}

export function polygonCentroid(pts) {
  const n = pts.length;
  if (n === 0) return { x: 0, y: 0 };
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < n; i++) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    const cross = p0.x * p1.y - p1.x * p0.y;
    a += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }
  if (Math.abs(a) < EPS) {
    return {
      x: pts.reduce((s, p) => s + p.x, 0) / n,
      y: pts.reduce((s, p) => s + p.y, 0) / n,
    };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

export function pointInPolygon(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x, yi = pts[i].y;
    const xj = pts[j].x, yj = pts[j].y;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + EPS) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Merge/expand bounding box. */
export function emptyBBox() {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

export function expandBBox(bb, x, y) {
  if (x < bb.minX) bb.minX = x;
  if (y < bb.minY) bb.minY = y;
  if (x > bb.maxX) bb.maxX = x;
  if (y > bb.maxY) bb.maxY = y;
  return bb;
}

export function bboxValid(bb) {
  return bb && Number.isFinite(bb.minX) && Number.isFinite(bb.maxX) && bb.maxX >= bb.minX;
}

export function bboxIntersects(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function bboxContains(outer, inner) {
  return (
    inner.minX >= outer.minX &&
    inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY &&
    inner.maxY <= outer.maxY
  );
}

/** Hex / RGB color utilities */
export function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    clamp(r).toString(16).padStart(2, '0') +
    clamp(g).toString(16).padStart(2, '0') +
    clamp(b).toString(16).padStart(2, '0')
  ).toUpperCase();
}

export function hexToRgb(hex) {
  if (!hex || typeof hex !== 'string') return [200, 200, 200];
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  if (Number.isNaN(n)) return [200, 200, 200];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function colorDistance(hexA, hexB) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** Map RGB hex to nearest standard AutoCAD Color Index (ACI 1..9 or 250..255). */
const ACI_TABLE = [
  { aci: 1, hex: '#FF0000' },
  { aci: 2, hex: '#FFFF00' },
  { aci: 3, hex: '#00FF00' },
  { aci: 4, hex: '#00FFFF' },
  { aci: 5, hex: '#0000FF' },
  { aci: 6, hex: '#FF00FF' },
  { aci: 7, hex: '#FFFFFF' },
  { aci: 8, hex: '#808080' },
  { aci: 9, hex: '#C0C0C0' },
  { aci: 30, hex: '#FF7F00' },
  { aci: 40, hex: '#FFBF00' },
  { aci: 92, hex: '#3FB34F' },
  { aci: 140, hex: '#48A9E6' },
  { aci: 150, hex: '#007FFF' },
  { aci: 251, hex: '#555555' },
  { aci: 252, hex: '#7A7A7A' },
  { aci: 253, hex: '#A0A0A0' },
  { aci: 254, hex: '#CCCCCC' },
];

export function hexToACI(hex) {
  if (!hex) return 7;
  let best = 7;
  let bestD = Infinity;
  for (const row of ACI_TABLE) {
    const d = colorDistance(hex, row.hex);
    if (d < bestD) {
      bestD = d;
      best = row.aci;
    }
  }
  return best;
}

export function normalizeHex(raw) {
  if (!raw) return '#E8EAEF';
  if (typeof raw === 'string') {
    if (raw.startsWith('#')) {
      if (raw.length === 4) {
        return ('#' + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3]).toUpperCase();
      }
      return raw.slice(0, 7).toUpperCase();
    }
    const m = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
    if (m) return rgbToHex(+m[1], +m[2], +m[3]);
    return '#E8EAEF';
  }
  if (Array.isArray(raw) || raw instanceof Uint8ClampedArray || raw instanceof Float32Array) {
    if (raw.length >= 3) {
      const scale = raw[0] <= 1 && raw[1] <= 1 && raw[2] <= 1 ? 255 : 1;
      return rgbToHex(raw[0] * scale, raw[1] * scale, raw[2] * scale);
    }
    if (raw.length === 1) {
      const g = raw[0] <= 1 ? raw[0] * 255 : raw[0];
      return rgbToHex(g, g, g);
    }
  }
  return '#E8EAEF';
}
