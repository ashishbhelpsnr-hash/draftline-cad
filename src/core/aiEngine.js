/**
 * Vektrym Local AI CAD Intelligence Engine
 * Zero-latency, offline geometric analysis, smart layer classification,
 * and natural-language command copilot for novice & pro CAD workflows.
 */

import { ensureLayer, getEntityArea, getEntityLength, UNITS } from './cadModel.js';
import { dist } from './geometry.js';

export function analyzeDrawingWithAI(doc) {
  const entities = doc?.entities || [];
  const u = UNITS[doc?.unit] || UNITS.mm;
  const scale = doc?.scaleFactor || 1;
  const factor = scale / u.factor;

  let lines = 0;
  let polylines = 0;
  let circles = 0;
  let arcs = 0;
  let texts = 0;
  let hatches = 0;
  let zeroLen = 0;
  let totalLen = 0;
  let totalArea = 0;
  let layer0Count = 0;
  let orthogonalLines = 0;

  for (const e of entities) {
    if ((e.layer || '0') === '0') layer0Count++;
    if (e.type === 'LINE') {
      lines++;
      const l = dist({ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 });
      if (l <= 1e-3) zeroLen++;
      totalLen += l * factor;
      const dx = Math.abs(e.x2 - e.x1);
      const dy = Math.abs(e.y2 - e.y1);
      if (dx < 0.5 || dy < 0.5) orthogonalLines++;
    } else if (e.type === 'LWPOLYLINE') {
      polylines++;
      totalLen += getEntityLength(e) * factor;
      totalArea += getEntityArea(e) * factor * factor;
    } else if (e.type === 'CIRCLE') {
      circles++;
      if ((e.r || 0) <= 1e-3) zeroLen++;
      totalLen += getEntityLength(e) * factor;
      totalArea += getEntityArea(e) * factor * factor;
    } else if (e.type === 'ARC') {
      arcs++;
      totalLen += getEntityLength(e) * factor;
    } else if (e.type === 'TEXT') {
      texts++;
    } else if (e.type === 'HATCH') {
      hatches++;
    }
  }

  // Classify drawing discipline
  let discipline = 'General Technical Drawing';
  const orthoRatio = lines > 0 ? orthogonalLines / lines : 0;
  if (circles + arcs > lines * 0.4 && circles >= 4) {
    discipline = 'Mechanical / Part Engineering';
  } else if (orthoRatio > 0.65 && (doc.zones?.length > 0 || polylines >= 3)) {
    discipline = 'Architectural Floor Plan';
  } else if (texts > 10 && lines > 20) {
    discipline = 'Schematic / P&ID / Electrical';
  }

  // Detect actionable issues
  const issues = [];
  if (entities.length === 0) {
    issues.push({ id: 'empty', severity: 'info', text: 'Canvas is empty — draw shapes or drop a PDF/DXF to analyze.' });
  } else {
    if (zeroLen > 0) {
      issues.push({ id: 'zero', severity: 'warn', text: `${zeroLen} zero-length entities detected (can be purged).` });
    }
    if (layer0Count > Math.max(12, entities.length * 0.7) && doc.layers.length <= 2) {
      issues.push({ id: 'layers', severity: 'tip', text: `${layer0Count} objects are dumped on Layer "0" — AI Smart Classify can organize them.` });
    }
    if ((doc.scaleFactor || 1) === 1 && doc.sourceType === 'PDF') {
      issues.push({ id: 'scale', severity: 'tip', text: 'Scale is still 1:1 PDF points — use Calibrate (CAL) on one known wall for exact real-world units.' });
    }
    if (lines > 25 && polylines === 0) {
      issues.push({ id: 'join', severity: 'tip', text: 'Drawing has disconnected lines — Smart Optimize can heal gaps and chain closed rooms.' });
    }
  }

  return {
    discipline,
    counts: { total: entities.length, lines, polylines, circles, arcs, texts, hatches },
    totalLen: totalLen.toFixed(1),
    totalArea: totalArea.toFixed(1),
    unitLabel: u.label,
    areaUnit: u.areaUnit,
    roomCount: doc?.zones?.length || 0,
    layerCount: doc?.layers?.length || 1,
    issues,
  };
}

export function autoClassifyLayersWithAI(doc) {
  const entities = doc?.entities || [];
  let moved = 0;

  for (const e of entities) {
    let target = null;
    if (e.type === 'TEXT') {
      target = 'A-ANNO-TEXT';
      ensureLayer(doc, target, '#D9A05B', 0.18);
    } else if (e.type === 'DIMENSION') {
      target = 'A-DIM';
      ensureLayer(doc, target, '#52B788', 0.15);
    } else if (e.type === 'HATCH') {
      target = 'A-PATT';
      ensureLayer(doc, target, '#8C95A4', 0.13);
    } else if (e.type === 'ARC') {
      target = 'A-DOOR';
      ensureLayer(doc, target, '#E07A5F', 0.18);
    } else if (e.type === 'CIRCLE') {
      target = 'M-HOLE';
      ensureLayer(doc, target, '#48A9E6', 0.25);
    } else if (e.type === 'LWPOLYLINE' && e.closed) {
      target = 'A-AREA';
      ensureLayer(doc, target, '#52B788', 0.25);
    } else if (e.type === 'LINE') {
      const l = dist({ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 });
      const dx = Math.abs(e.x2 - e.x1);
      const dy = Math.abs(e.y2 - e.y1);
      if ((dx < 0.5 || dy < 0.5) && l > 40) {
        target = 'A-WALL';
        ensureLayer(doc, target, '#ECEEF2', 0.35);
      }
    }
    if (target && e.layer !== target) {
      e.layer = target;
      moved++;
    }
  }
  return moved;
}

export function interpretNaturalCommand(rawQuery) {
  const q = (rawQuery || '').toLowerCase().trim();
  if (!q) return null;

  if (/\b(clean|fix|optimize|straighten|heal|repair)\b/.test(q)) return { action: 'optimize', label: 'Run Smart Optimize & Cleanup' };
  if (/\b(layer|classify|organize|sort)\b/.test(q)) return { action: 'ai_layers', label: 'AI Smart Layer Classification' };
  if (/\b(purge|unused|zero|empty)\b/.test(q)) return { action: 'purge', label: 'Purge Unused Layers & Zero Geometry' };
  if (/\b(takeoff|boq|quantity|schedule|csv|length|area|count)\b/.test(q)) return { action: 'takeoff', label: 'Export Quantity Takeoff (CSV)' };
  if (/\b(3d|extrude|model|solid)\b/.test(q)) return { action: '3d', label: 'Switch to 3D Extrusion View' };
  if (/\b(compare|diff|overlay|curtain|verify)\b/.test(q)) return { action: 'compare', label: 'Compare PDF vs CAD' };
  if (/\b(2d|draft|flat)\b/.test(q)) return { action: '2d', label: 'Switch to 2D Drafting View' };
  if (/\b(export|dxf|autocad|dwg|save|download)\b/.test(q)) return { action: 'export', label: 'Open Export Hub (DXF / SVG / 3D)' };
  if (/\b(calibrate|scale|resize|1:1)\b/.test(q)) return { action: 'calibrate', label: 'Calibrate Drawing Scale (CAL)' };
  if (/\b(similar|same|matching|select all)\b/.test(q)) return { action: 'select_similar', label: 'Select Similar Entities (SS)' };
  if (/\b(zone|room|rooms)\b/.test(q)) return { action: 'toggle_zones', label: 'Toggle Room / Zone Area Labels' };
  if (/\b(maximize|fullscreen|zen|expand)\b/.test(q)) return { action: 'maximize', label: 'Maximize Page (Zen View)' };
  if (/\b(minimize|hide page|dock)\b/.test(q)) return { action: 'minimize', label: 'Minimize Current Page' };
  if (/\b(close|exit tab)\b/.test(q)) return { action: 'close', label: 'Close Current Page' };
  if (/\b(zoom|fit|center|extents)\b/.test(q)) return { action: 'fit', label: 'Zoom to Fit Sheet' };
  if (/\b(line|wall)\b/.test(q)) return { action: 'tool:line', label: 'Draw Line (L)' };
  if (/\b(circle|hole|round)\b/.test(q)) return { action: 'tool:circle', label: 'Draw Circle (C)' };
  if (/\b(rect|rectangle|box|square)\b/.test(q)) return { action: 'tool:rect', label: 'Draw Rectangle (REC)' };
  if (/\b(dim|dimension|measure)\b/.test(q)) return { action: 'tool:dim', label: 'Add Dimension (DI)' };

  return null;
}
