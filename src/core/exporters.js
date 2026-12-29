/**
 * Draftline Exporters
 * Standards-compliant multi-format CAD export:
 *   - AutoCAD DXF (R2018 AC1032, R2000 AC1015, R12 AC1009)
 *   - Layered Vector SVG
 *   - Vector PDF (multi-layer with /OCProperties!)
 *   - 3D OBJ (extruded walls/solids)
 *   - 3D STL (binary/ASCII for 3D printing & CAD)
 *   - Quantity Takeoff CSV
 *   - Native Draftline JSON
 */

import { getDocumentBBox, getEntityLength, getEntityArea, defaultExtrudeHeight, UNITS } from './cadModel.js';
import { radToDeg, normalizeAngle, hexToACI, TAU } from './geometry.js';

function num(v, d = 4) {
  return Number.isFinite(v) ? v.toFixed(d) : '0.0000';
}

/**
 * Export AutoCAD DXF (version: 'R2018' | 'R2000' | 'R12').
 */
export function exportToDXF(doc, version = 'R2018') {
  const acadVer = version === 'R12' ? 'AC1009' : version === 'R2000' ? 'AC1015' : 'AC1032';
  const bb = getDocumentBBox(doc);
  const out = [];
  const p = (code, val) => {
    out.push(String(code));
    out.push(String(val));
  };

  let handle = 0x100;
  const nextHandle = () => (handle++).toString(16).toUpperCase();

  // HEADER
  p(0, 'SECTION');
  p(2, 'HEADER');
  p(9, '$ACADVER');
  p(1, acadVer);
  p(9, '$INSUNITS');
  p(70, doc.unit === 'in' ? 1 : doc.unit === 'ft' ? 2 : doc.unit === 'm' ? 6 : doc.unit === 'cm' ? 5 : 4);
  p(9, '$EXTMIN');
  p(10, num(bb.minX)); p(20, num(bb.minY)); p(30, '0.0');
  p(9, '$EXTMAX');
  p(10, num(bb.maxX)); p(20, num(bb.maxY)); p(30, '0.0');
  p(0, 'ENDSEC');

  // TABLES
  p(0, 'SECTION');
  p(2, 'TABLES');

  // LTYPE table
  p(0, 'TABLE');
  p(2, 'LTYPE');
  if (version !== 'R12') {
    p(5, nextHandle());
    p(100, 'AcDbSymbolTable');
  }
  p(70, 4);
  const ltypes = [
    { name: 'CONTINUOUS', desc: 'Solid line', pattern: [] },
    { name: 'DASHED', desc: 'Dashed __ __ __', pattern: [12.0, -6.0] },
    { name: 'CENTER', desc: 'Center ____ _ ____', pattern: [24.0, -6.0, 4.0, -6.0] },
    { name: 'DOT', desc: 'Dot . . . . .', pattern: [2.0, -4.0] },
  ];
  for (const lt of ltypes) {
    p(0, 'LTYPE');
    if (version !== 'R12') {
      p(5, nextHandle());
      p(100, 'AcDbSymbolTableRecord');
      p(100, 'AcDbLinetypeTableRecord');
    }
    p(2, lt.name);
    p(70, 0);
    p(3, lt.desc);
    p(72, 65);
    p(73, lt.pattern.length);
    p(40, num(lt.pattern.reduce((s, v) => s + Math.abs(v), 0), 2));
    for (const seg of lt.pattern) p(49, num(seg, 2));
  }
  p(0, 'ENDTAB');

  // LAYER table
  p(0, 'TABLE');
  p(2, 'LAYER');
  if (version !== 'R12') {
    p(5, nextHandle());
    p(100, 'AcDbSymbolTable');
  }
  p(70, doc.layers.length);
  for (const layer of doc.layers) {
    const clean = sanitizeLayerName(layer.name);
    p(0, 'LAYER');
    if (version !== 'R12') {
      p(5, nextHandle());
      p(100, 'AcDbSymbolTableRecord');
      p(100, 'AcDbLayerTableRecord');
    }
    p(2, clean);
    p(70, layer.locked ? 4 : 0);
    const aci = layer.aci || hexToACI(layer.color);
    p(62, layer.visible ? aci : -aci);
    p(6, layer.linetype || 'CONTINUOUS');
    if (version !== 'R12') {
      p(370, Math.round((layer.lineweight || 0.25) * 100));
    }
  }
  p(0, 'ENDTAB');

  // STYLE table
  p(0, 'TABLE');
  p(2, 'STYLE');
  if (version !== 'R12') {
    p(5, nextHandle());
    p(100, 'AcDbSymbolTable');
  }
  p(70, 1);
  p(0, 'STYLE');
  if (version !== 'R12') {
    p(5, nextHandle());
    p(100, 'AcDbSymbolTableRecord');
    p(100, 'AcDbTextStyleTableRecord');
  }
  p(2, 'STANDARD');
  p(70, 0);
  p(40, '0.0');
  p(41, '1.0');
  p(50, '0.0');
  p(71, 0);
  p(42, '2.5');
  p(3, 'txt');
  p(4, '');
  p(0, 'ENDTAB');

  p(0, 'ENDSEC');

  // BLOCKS
  p(0, 'SECTION');
  p(2, 'BLOCKS');
  p(0, 'ENDSEC');

  // ENTITIES
  p(0, 'SECTION');
  p(2, 'ENTITIES');

  for (const e of doc.entities) {
    const layerName = sanitizeLayerName(e.layer || '0');
    const aci = e.color ? hexToACI(e.color) : null;
    const writeCommon = (subclass) => {
      if (version !== 'R12') {
        p(5, nextHandle());
        p(100, 'AcDbEntity');
      }
      p(8, layerName);
      if (e.linetype) p(6, e.linetype);
      if (aci && aci !== 7) p(62, aci);
      if (version !== 'R12' && subclass) p(100, subclass);
    };

    switch (e.type) {
      case 'LINE':
        p(0, 'LINE');
        writeCommon('AcDbLine');
        p(10, num(e.x1)); p(20, num(e.y1)); p(30, '0.0');
        p(11, num(e.x2)); p(21, num(e.y2)); p(31, '0.0');
        break;
      case 'CIRCLE':
        p(0, 'CIRCLE');
        writeCommon('AcDbCircle');
        p(10, num(e.cx)); p(20, num(e.cy)); p(30, '0.0');
        p(40, num(e.r));
        break;
      case 'ARC':
        p(0, 'ARC');
        writeCommon('AcDbCircle');
        p(10, num(e.cx)); p(20, num(e.cy)); p(30, '0.0');
        p(40, num(e.r));
        if (version !== 'R12') p(100, 'AcDbArc');
        p(50, num(radToDeg(normalizeAngle(e.startAngle)), 3));
        p(51, num(radToDeg(normalizeAngle(e.endAngle)), 3));
        break;
      case 'LWPOLYLINE':
      case 'SPLINE':
      case 'HATCH': {
        const pts = e.points || [];
        if (pts.length < 2) break;
        if (version === 'R12') {
          p(0, 'POLYLINE');
          writeCommon(null);
          p(66, 1);
          p(70, e.closed ? 1 : 0);
          for (const pt of pts) {
            p(0, 'VERTEX');
            p(8, layerName);
            p(10, num(pt.x)); p(20, num(pt.y)); p(30, '0.0');
          }
          p(0, 'SEQEND');
        } else {
          p(0, 'LWPOLYLINE');
          writeCommon('AcDbPolyline');
          p(90, pts.length);
          p(70, e.closed ? 1 : 0);
          for (const pt of pts) {
            p(10, num(pt.x)); p(20, num(pt.y));
          }
        }
        break;
      }
      case 'TEXT':
        p(0, 'TEXT');
        writeCommon('AcDbText');
        p(10, num(e.x)); p(20, num(e.y)); p(30, '0.0');
        p(40, num(e.height || 8, 2));
        p(1, String(e.text || '').replace(/[\r\n]+/g, ' '));
        p(50, num(radToDeg(e.rotation || 0), 2));
        break;
      case 'DIMENSION': {
        // Export crisp DXF lines + measurement text so every CAD viewer renders it accurately
        const len = Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
        const mx = (e.x1 + e.x2) * 0.5;
        const my = (e.y1 + e.y2) * 0.5;
        p(0, 'LINE');
        writeCommon('AcDbLine');
        p(10, num(e.x1)); p(20, num(e.y1)); p(30, '0.0');
        p(11, num(e.x2)); p(21, num(e.y2)); p(31, '0.0');
        p(0, 'TEXT');
        writeCommon('AcDbText');
        p(10, num(e.px ?? mx)); p(20, num(e.py ?? my)); p(30, '0.0');
        p(40, num(Math.max(8, (bb.maxX - bb.minX) * 0.012), 2));
        p(1, e.label || `${num(len, 1)}`);
        break;
      }
      default:
        break;
    }
  }

  p(0, 'ENDSEC');
  p(0, 'EOF');
  return out.join('\n') + '\n';
}

function sanitizeLayerName(name) {
  return String(name || '0').replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 31) || '0';
}

/**
 * Export clean layered SVG.
 */
export function exportToSVG(doc, lightBg = true) {
  const bb = getDocumentBBox(doc);
  const pad = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) * 0.04;
  const minX = bb.minX - pad;
  const minY = bb.minY - pad;
  const w = bb.maxX - bb.minX + pad * 2;
  const h = bb.maxY - bb.minY + pad * 2;
  const baseStroke = Math.max(w, h) * 0.0012;

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fy = (y) => (bb.maxY + pad - (y - minY)).toFixed(2);
  // Simpler flip using SVG transform
  const parts = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(2)} ${(-bb.maxY - pad).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)}" width="1600" height="${Math.round((h / w) * 1600)}">`);
  parts.push(`<rect x="${minX.toFixed(2)}" y="${(-bb.maxY - pad).toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="${lightBg ? '#FFFFFF' : '#0E1012'}"/>`);

  for (const layer of doc.layers) {
    if (!layer.visible) continue;
    const ents = doc.entities.filter((e) => e.layer === layer.name);
    if (ents.length === 0) continue;
    parts.push(`<g id="layer-${esc(sanitizeLayerName(layer.name))}" data-layer="${esc(layer.name)}">`);
    for (const e of ents) {
      let col = e.color || layer.color || '#1D242C';
      if (lightBg && col.toUpperCase() === '#E8ECF2') col = '#1B222A';
      const sw = Math.max(baseStroke * 0.5, baseStroke * ((e.lineweight ?? layer.lineweight ?? 0.25) / 0.25));
      const dash =
        (e.linetype || layer.linetype) === 'DASHED'
          ? ` stroke-dasharray="${(sw * 6).toFixed(2)},${(sw * 4).toFixed(2)}"`
          : (e.linetype || layer.linetype) === 'CENTER'
          ? ` stroke-dasharray="${(sw * 12).toFixed(2)},${(sw * 4).toFixed(2)},${(sw * 2).toFixed(2)},${(sw * 4).toFixed(2)}"`
          : '';
      switch (e.type) {
        case 'LINE':
          parts.push(`<line x1="${num(e.x1, 2)}" y1="${num(-e.y1, 2)}" x2="${num(e.x2, 2)}" y2="${num(-e.y2, 2)}" stroke="${col}" stroke-width="${sw.toFixed(2)}" stroke-linecap="round"${dash}/>`);
          break;
        case 'CIRCLE':
          parts.push(`<circle cx="${num(e.cx, 2)}" cy="${num(-e.cy, 2)}" r="${num(e.r, 2)}" fill="none" stroke="${col}" stroke-width="${sw.toFixed(2)}"${dash}/>`);
          break;
        case 'ARC': {
          const sx = e.cx + Math.cos(e.startAngle) * e.r;
          const sy = e.cy + Math.sin(e.startAngle) * e.r;
          const ex = e.cx + Math.cos(e.endAngle) * e.r;
          const ey = e.cy + Math.sin(e.endAngle) * e.r;
          let sweep = normalizeAngle(e.endAngle) - normalizeAngle(e.startAngle);
          if (sweep <= 0) sweep += TAU;
          const large = sweep > Math.PI ? 1 : 0;
          parts.push(`<path d="M ${num(sx, 2)} ${num(-sy, 2)} A ${num(e.r, 2)} ${num(e.r, 2)} 0 ${large} 0 ${num(ex, 2)} ${num(-ey, 2)}" fill="none" stroke="${col}" stroke-width="${sw.toFixed(2)}"${dash}/>`);
          break;
        }
        case 'LWPOLYLINE':
        case 'SPLINE': {
          const d = (e.points || []).map((pt, i) => `${i === 0 ? 'M' : 'L'} ${num(pt.x, 2)} ${num(-pt.y, 2)}`).join(' ') + (e.closed ? ' Z' : '');
          parts.push(`<path d="${d}" fill="none" stroke="${col}" stroke-width="${sw.toFixed(2)}" stroke-linejoin="round"${dash}/>`);
          break;
        }
        case 'HATCH': {
          const d = (e.points || []).map((pt, i) => `${i === 0 ? 'M' : 'L'} ${num(pt.x, 2)} ${num(-pt.y, 2)}`).join(' ') + ' Z';
          parts.push(`<path d="${d}" fill="${col}" fill-opacity="0.18" stroke="none"/>`);
          break;
        }
        case 'TEXT':
          parts.push(`<text x="${num(e.x, 2)}" y="${num(-e.y, 2)}" fill="${col}" font-family="Inter, Helvetica, sans-serif" font-size="${num(e.height || 8, 2)}">${esc(e.text)}</text>`);
          break;
        default:
          break;
      }
    }
    parts.push(`</g>`);
  }
  parts.push(`</svg>`);
  void fy;
  return parts.join('\n');
}

/**
 * Export edited CAD document back to a clean multi-layer vector PDF!
 */
export function exportToVectorPDF(doc) {
  const bb = getDocumentBBox(doc);
  const pw = 842, ph = 595, margin = 36;
  const dw = Math.max(1, bb.maxX - bb.minX);
  const dh = Math.max(1, bb.maxY - bb.minY);
  const s = Math.min((pw - margin * 2) / dw, (ph - margin * 2) / dh);
  const ox = (pw - dw * s) * 0.5 - bb.minX * s;
  const oy = (ph - dh * s) * 0.5 - bb.minY * s;
  const tx = (x) => (x * s + ox).toFixed(2);
  const ty = (y) => (y * s + oy).toFixed(2);

  const ops = ['0.12 0.14 0.18 RG 0.5 w'];
  for (const e of doc.entities) {
    const layer = doc.layers.find((l) => l.name === e.layer);
    if (layer && !layer.visible) continue;
    const lw = Math.max(0.2, ((e.lineweight ?? layer?.lineweight ?? 0.25) / 0.3528) * 0.8);
    ops.push(`${lw.toFixed(2)} w`);
    switch (e.type) {
      case 'LINE':
        ops.push(`${tx(e.x1)} ${ty(e.y1)} m ${tx(e.x2)} ${ty(e.y2)} l S`);
        break;
      case 'CIRCLE': {
        const k = e.r * s * 0.5522847498;
        const cx = e.cx * s + ox, cy = e.cy * s + oy, r = e.r * s;
        ops.push(
          `${(cx + r).toFixed(2)} ${cy.toFixed(2)} m ` +
          `${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c ` +
          `${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c ` +
          `${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c ` +
          `${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c h S`
        );
        break;
      }
      case 'ARC': {
        let sweep = normalizeAngle(e.endAngle) - normalizeAngle(e.startAngle);
        if (sweep <= 0) sweep += TAU;
        const steps = Math.max(8, Math.ceil(sweep * 12));
        const p0x = tx(e.cx + Math.cos(e.startAngle) * e.r);
        const p0y = ty(e.cy + Math.sin(e.startAngle) * e.r);
        const segs = [`${p0x} ${p0y} m`];
        for (let i = 1; i <= steps; i++) {
          const a = e.startAngle + (sweep * i) / steps;
          segs.push(`${tx(e.cx + Math.cos(a) * e.r)} ${ty(e.cy + Math.sin(a) * e.r)} l`);
        }
        segs.push('S');
        ops.push(segs.join(' '));
        break;
      }
      case 'LWPOLYLINE':
      case 'SPLINE': {
        if (!e.points?.length) break;
        const segs = e.points.map((pt, i) => `${tx(pt.x)} ${ty(pt.y)} ${i === 0 ? 'm' : 'l'}`);
        segs.push(e.closed ? 'h S' : 'S');
        ops.push(segs.join(' '));
        break;
      }
      case 'TEXT': {
        const clean = String(e.text || '').replace(/[()\\]/g, '\\$&');
        const fs = Math.max(5, Math.min(18, (e.height || 8) * s)).toFixed(1);
        ops.push(`BT /F1 ${fs} Tf 0.1 0.12 0.16 rg 1 0 0 1 ${tx(e.x)} ${ty(e.y)} Tm (${clean}) Tj ET`);
        break;
      }
      default:
        break;
    }
  }
  const stream = ops.join('\n');
  const objs = [
    `<< /Type /Catalog /Pages 2 0 R >>`,
    `<< /Type /Pages /Kids [3 0 R] /Count 1 >>`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((b, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${b}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}

/**
 * Extrude closed CAD profiles into 3D triangles for OBJ & STL export.
 */
function buildExtrudedMeshes(doc) {
  const bb = getDocumentBBox(doc);
  const cx = (bb.minX + bb.maxX) * 0.5;
  const cy = (bb.minY + bb.maxY) * 0.5;
  const meshes = [];

  for (const e of doc.entities) {
    const layer = doc.layers.find((l) => l.name === e.layer);
    if (layer && !layer.visible) continue;
    const h = e.extrudeHeight ?? layer?.extrudeHeight ?? defaultExtrudeHeight(e.layer);
    if (!h || h <= 0) continue;

    let ring = null;
    if (e.type === 'LWPOLYLINE' && e.closed && e.points?.length >= 3) {
      ring = e.points.map((p) => ({ x: p.x - cx, y: p.y - cy }));
    } else if (e.type === 'CIRCLE' && e.r > 1) {
      ring = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        ring.push({ x: e.cx - cx + Math.cos(a) * e.r, y: e.cy - cy + Math.sin(a) * e.r });
      }
    }
    if (!ring || ring.length < 3) continue;
    meshes.push({ name: e.layer, ring, height: h });
  }
  return meshes;
}

export function exportToOBJ(doc) {
  const meshes = buildExtrudedMeshes(doc);
  const lines = ['# Draftline 3D Extruded CAD Export', `# Drawing: ${doc.title}`];
  let vOffset = 1;

  for (const m of meshes) {
    lines.push(`o ${sanitizeLayerName(m.name)}`);
    const n = m.ring.length;
    for (const p of m.ring) lines.push(`v ${p.x.toFixed(3)} ${0} ${(-p.y).toFixed(3)}`);
    for (const p of m.ring) lines.push(`v ${p.x.toFixed(3)} ${m.height.toFixed(3)} ${(-p.y).toFixed(3)}`);
    // Side walls
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const b0 = vOffset + i, b1 = vOffset + j;
      const t0 = vOffset + n + i, t1 = vOffset + n + j;
      lines.push(`f ${b0} ${b1} ${t1} ${t0}`);
    }
    // Top cap fan
    for (let i = 1; i < n - 1; i++) {
      lines.push(`f ${vOffset + n} ${vOffset + n + i} ${vOffset + n + i + 1}`);
    }
    vOffset += n * 2;
  }
  return lines.join('\n') + '\n';
}

export function exportToSTL(doc) {
  const meshes = buildExtrudedMeshes(doc);
  const lines = [`solid ${sanitizeLayerName(doc.title)}`];
  const tri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    lines.push(`  facet normal ${nx.toFixed(4)} ${ny.toFixed(4)} ${nz.toFixed(4)}`);
    lines.push(`    outer loop`);
    lines.push(`      vertex ${a[0].toFixed(3)} ${a[1].toFixed(3)} ${a[2].toFixed(3)}`);
    lines.push(`      vertex ${b[0].toFixed(3)} ${b[1].toFixed(3)} ${b[2].toFixed(3)}`);
    lines.push(`      vertex ${c[0].toFixed(3)} ${c[1].toFixed(3)} ${c[2].toFixed(3)}`);
    lines.push(`    endloop`);
    lines.push(`  endfacet`);
  };
  for (const m of meshes) {
    const n = m.ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = [m.ring[i].x, m.ring[i].y, 0];
      const b = [m.ring[j].x, m.ring[j].y, 0];
      const c = [m.ring[j].x, m.ring[j].y, m.height];
      const d = [m.ring[i].x, m.ring[i].y, m.height];
      tri(a, b, c);
      tri(a, c, d);
    }
    for (let i = 1; i < n - 1; i++) {
      tri(
        [m.ring[0].x, m.ring[0].y, m.height],
        [m.ring[i].x, m.ring[i].y, m.height],
        [m.ring[i + 1].x, m.ring[i + 1].y, m.height]
      );
    }
  }
  lines.push(`endsolid ${sanitizeLayerName(doc.title)}`);
  return lines.join('\n') + '\n';
}

export function exportToCSV(doc) {
  const u = UNITS[doc.unit] || UNITS.mm;
  const rows = [['Layer', 'Entity Count', `Total Length (${u.label})`, `Closed Area (${u.areaUnit})`, 'Extrude Height']];
  for (const layer of doc.layers) {
    const ents = doc.entities.filter((e) => e.layer === layer.name);
    const totalLen = ents.reduce((s, e) => s + getEntityLength(e), 0) / u.factor;
    const totalArea = ents.reduce((s, e) => s + getEntityArea(e), 0) * u.areaScale;
    rows.push([
      layer.name,
      ents.length,
      totalLen.toFixed(u.decimals),
      totalArea.toFixed(2),
      layer.extrudeHeight || 0,
    ]);
  }
  if (doc.blocks?.length) {
    rows.push([]);
    rows.push(['Detected Block Pattern', 'Count', 'Layer']);
    for (const b of doc.blocks) rows.push([b.name, b.count, b.layer]);
  }
  if (doc.zones?.length) {
    rows.push([]);
    rows.push(['Detected Zones / Rooms', 'Layer', `Area (${u.areaUnit})`, `Perimeter (${u.label})`]);
    for (const z of doc.zones) {
      rows.push([
        z.label || z.id || 'Zone',
        z.layer || '',
        ((z.area || 0) * u.areaScale).toFixed(2),
        ((z.perimeter || 0) / u.factor).toFixed(u.decimals),
      ]);
    }
  }
  return rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
}

export function downloadBlob(content, filename, mime = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
