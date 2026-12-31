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

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'what', 'which', 'where', 'who', 'how',
  'many', 'much', 'all', 'every', 'any', 'find', 'search', 'look', 'for', 'give', 'me',
  'show', 'list', 'get', 'tell', 'about', 'in', 'on', 'at', 'of', 'to', 'from', 'with',
  'and', 'or', 'across', 'pages', 'page', 'sheets', 'sheet', 'drawing', 'drawings',
  'associated', 'their', 'please', 'can', 'you', 'i', 'want', 'need', 'data', 'info',
]);

const TERMINAL_NOISE_WORDS = new Set([
  'terminal', 'terminals', 'pin', 'pins', 'wire', 'wires', 'tag', 'tags',
  'signal', 'signals', 'description', 'descriptions', 'schedule', 'termination',
  'terminations', 'block', 'blocks', 'audit', 'verify', 'check', 'conflict', 'conflicts',
]);

function extractQueryTerms(raw) {
  return (raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\-_.:/\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function findNearestCompanionText(target, allTexts) {
  let best = null;
  let bestScore = Infinity;
  const tx = target.x ?? 0;
  const ty = target.y ?? 0;
  for (const cand of allTexts) {
    if (cand.id === target.id) continue;
    const cx = cand.x ?? 0;
    const cy = cand.y ?? 0;
    const dx = cx - tx;
    const dy = cy - ty;
    const d = Math.hypot(dx, dy);
    if (d > 480) continue;
    const dirBonus = (dx > 0 && Math.abs(dy) < 24) || (dy > 0 && Math.abs(dx) < 24) ? 0.75 : 1.0;
    const score = d * dirBonus;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return best ? best.text.trim() : '';
}

function normalizeDescForCompare(str) {
  return (str || '')
    .toUpperCase()
    .replace(/\bCMD\b/g, '')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/**
 * Cross-sheet safety audit comparing extracted terminals across schematic and list-of-terminals sheets.
 */
export function runTerminationAudit(pageDocs, visionMatcher) {
  const allRows = [];
  const byKey = new Map();

  for (const entry of pageDocs || []) {
    if (!entry?.doc || !visionMatcher) continue;
    const hits = visionMatcher(entry.doc, entry) || [];
    for (const h of hits) {
      const row = {
        ...h,
        tabId: entry.tabId,
        sheetNum: entry.sheetNum,
        pageLabel: entry.pageLabel,
        auditStatus: 'OK',
        auditNote: '',
      };
      allRows.push(row);
      const normKey = (h.keyText || '').toUpperCase().replace(/\s+/g, '');
      if (!byKey.has(normKey)) byKey.set(normKey, []);
      byKey.get(normKey).push(row);
    }
  }

  let conflictCount = 0;
  let missingCount = 0;
  let reviewCount = 0;
  let verifiedCount = 0;
  const conflicts = [];

  for (const [k, list] of byKey) {
    const distinctDescs = new Map();
    for (const r of list) {
      if (!r.descText || r.descText === '—') continue;
      const normD = normalizeDescForCompare(r.descText);
      if (normD) distinctDescs.set(normD, r.descText);
    }
    const hasConflict = distinctDescs.size > 1;
    if (hasConflict) {
      conflictCount++;
      conflicts.push({ keyText: k, variants: list });
    }
    for (const r of list) {
      if (!r.descText || r.descText === '—') {
        r.auditStatus = 'MISSING_DESC';
        r.auditNote = 'No description detected';
        missingCount++;
      } else if (hasConflict) {
        r.auditStatus = 'CONFLICT';
        r.auditNote = `Differs across sheets (${[...distinctDescs.values()].join(' vs ')})`;
      } else if (r.needsReview) {
        r.auditStatus = 'REVIEW_REQUIRED';
        r.auditNote = `Basis: ${r.basis || 'AI'} (${r.confidence}%)`;
        reviewCount++;
      } else {
        r.auditStatus = 'VERIFIED_OK';
        verifiedCount++;
      }
    }
  }

  return {
    total: allRows.length,
    verifiedCount,
    reviewCount,
    conflictCount,
    missingCount,
    conflicts,
    rows: allRows,
  };
}

/**
 * Sift through all sheets/pages and answer a plain-English question with structured data.
 */
export function askAcrossAllPages(question, pageDocs, visionMatcher = null) {
  const q = (question || '').trim();
  const ql = q.toLowerCase();
  const terms = extractQueryTerms(q);
  const filterTerms = terms.filter((t) => !TERMINAL_NOISE_WORDS.has(t));
  const matches = [];
  const perPageCounts = new Map();

  const wantsAudit = /\b(audit|conflict|conflicts|missing|unassigned|verify|mismatch)\b/.test(ql);
  const wantsRooms = /\b(room|rooms|zone|zones|area|areas|floor\s*plan|space|spaces)\b/.test(ql);
  const wantsTerminals = /\b(terminal|terminals|tb\d*|x1\d|xe|wire|wires|tag|tags|pin|pins|breaker|relay|spare|pump|compressor|level|heater|fault)\b/.test(ql);
  const wantsCircles = /\b(circle|circles|hole|holes|bolt|bolts|arc|arcs)\b/.test(ql);
  const wantsSummary = /\b(summary|overview|how many|count|total|totals|everything|all text|all labels)\b/.test(ql);

  // 0. Cross-Sheet Safety Audit query
  if (wantsAudit && visionMatcher) {
    const audit = runTerminationAudit(pageDocs, visionMatcher);
    const flagged = audit.rows.filter((r) => r.auditStatus !== 'VERIFIED_OK');
    const chosen = flagged.length ? flagged : audit.rows;
    for (const r of chosen.slice(0, 250)) {
      matches.push({
        tabId: r.tabId,
        sheetNum: r.sheetNum,
        pageLabel: r.pageLabel,
        primary: r.keyText,
        secondary: r.auditNote ? `${r.descText} · ${r.auditNote}` : r.descText,
        layer: r.layer,
        entityId: r.id,
        pt: r.pt,
        descPt: r.descPt,
        badge: r.auditStatus,
      });
      perPageCounts.set(r.pageLabel, (perPageCounts.get(r.pageLabel) || 0) + 1);
    }
    return {
      answer: `Safety Audit across ${pageDocs.length} sheet(s): ${audit.total} terminals (${audit.verifiedCount} OK · ${audit.reviewCount} review · ${audit.missingCount} missing · ${audit.conflictCount} cross-sheet conflicts).`,
      matches,
      audit,
      pageCount: pageDocs.length,
    };
  }

  for (const entry of pageDocs) {
    const doc = entry.doc;
    if (!doc) continue;
    const ents = doc.entities || [];
    const texts = ents.filter((e) => e.type === 'TEXT' && (e.text || '').trim());
    let pageHits = 0;

    // 1. Structured Terminal Search (filtered cleanly by specific keywords when provided!)
    if (wantsTerminals && visionMatcher) {
      const vHits = visionMatcher(doc, entry) || [];
      for (const vh of vHits) {
        if (filterTerms.length > 0) {
          const hay = `${vh.keyText} ${vh.descText} ${vh.statusTag || ''}`.toLowerCase();
          const allMatch = filterTerms.every((ft) => hay.includes(ft));
          if (!allMatch) continue;
        }
        matches.push({
          tabId: entry.tabId,
          sheetNum: entry.sheetNum,
          pageLabel: entry.pageLabel,
          primary: vh.keyText,
          secondary: vh.descText && vh.descText !== '—' ? vh.descText : `Layer ${vh.layer} (Review Required)`,
          layer: vh.layer,
          entityId: vh.id,
          pt: vh.pt,
          descPt: vh.descPt,
          badge: `${vh.confidence}%`,
        });
        pageHits++;
      }
    }

    // 2. Room / Zone Area queries
    if (wantsRooms && doc.zones?.length) {
      const u = UNITS[doc.unit] || UNITS.mm;
      for (const z of doc.zones) {
        const areaVal = (z.area * u.areaScale).toFixed(1);
        matches.push({
          tabId: entry.tabId,
          sheetNum: entry.sheetNum,
          pageLabel: entry.pageLabel,
          primary: `Zone / Room (${areaVal} ${u.areaUnit})`,
          secondary: z.label || `${z.points?.length || 4}-sided closed loop`,
          layer: z.layer || 'A-AREA',
          entityId: null,
          badge: `${areaVal} ${u.areaUnit}`,
        });
        pageHits++;
      }
    }

    // 3. Circle / Hole queries
    if (wantsCircles) {
      const u = UNITS[doc.unit] || UNITS.mm;
      const factor = (doc.scaleFactor || 1) / u.factor;
      const circles = ents.filter((e) => e.type === 'CIRCLE');
      if (circles.length > 0) {
        const radii = circles.slice(0, 5).map((c) => `Ø${(2 * (c.r || 0) * factor).toFixed(1)}`).join(', ');
        matches.push({
          tabId: entry.tabId,
          sheetNum: entry.sheetNum,
          pageLabel: entry.pageLabel,
          primary: `${circles.length} Circles / Holes`,
          secondary: `Sample diameters (${u.label}): ${radii}${circles.length > 5 ? '…' : ''}`,
          layer: circles[0].layer || '0',
          entityId: circles[0].id,
          badge: `${circles.length}×`,
        });
        pageHits++;
      }
    }

    // 4. Plain-English keyword search across all text labels + layers + companion descriptions
    if (terms.length > 0 && !(wantsTerminals && pageHits > 0)) {
      for (const te of texts) {
        const txt = te.text.trim();
        const txtLow = txt.toLowerCase();
        const layerLow = (te.layer || '').toLowerCase();
        const companion = findNearestCompanionText(te, texts);
        const compLow = companion.toLowerCase();

        const matchedTerm = terms.every(
          (term) => txtLow.includes(term) || layerLow.includes(term) || compLow.includes(term)
        );
        if (matchedTerm) {
          matches.push({
            tabId: entry.tabId,
            sheetNum: entry.sheetNum,
            pageLabel: entry.pageLabel,
            primary: txt,
            secondary: companion || `Layer ${te.layer || '0'}`,
            layer: te.layer || '0',
            entityId: te.id,
            pt: { x: te.x ?? 0, y: te.y ?? 0 },
            badge: te.layer || '0',
          });
          pageHits++;
        }
      }
    }

    // 5. General summary / fallback
    if ((wantsSummary || (terms.length === 0 && !wantsRooms && !wantsCircles && !wantsTerminals)) && pageHits === 0) {
      const report = analyzeDrawingWithAI(doc);
      matches.push({
        tabId: entry.tabId,
        sheetNum: entry.sheetNum,
        pageLabel: entry.pageLabel,
        primary: `${report.discipline} (${report.counts.total} objects)`,
        secondary: `${report.counts.lines} lines, ${report.counts.circles} circles, ${report.counts.texts} labels · ${report.layerCount} layers`,
        layer: 'SUMMARY',
        entityId: null,
        badge: `${report.counts.texts} txt`,
      });
      pageHits++;
    }

    if (pageHits > 0) perPageCounts.set(entry.pageLabel, pageHits);
  }

  const pageBreakdown = [...perPageCounts.entries()].slice(0, 8).map(([lbl, cnt]) => `${lbl}: ${cnt}`).join(' · ');
  const answer =
    matches.length === 0
      ? `Searched ${pageDocs.length} page${pageDocs.length === 1 ? '' : 's'} — no matching data found for "${q}". Try keywords from your drawing, "audit", "spare", or train AI Vision on an example first.`
      : `Sifted through ${pageDocs.length} page${pageDocs.length === 1 ? '' : 's'} and found ${matches.length} matching item${matches.length === 1 ? '' : 's'}${pageBreakdown ? ` (${pageBreakdown})` : ''}.`;

  return { answer, matches, pageCount: pageDocs.length };
}


