/**
 * Vektrym Local AI Vision & Hybrid Terminal Extraction Engine
 * Safety-Critical Multi-Archetype Engine:
 *  - Tesseract.js v7 ({ blocks: true }) + 90° rotated strip OCR for outlined-path PDFs
 *  - Native PDF text + AutoCAD SHX Text annotations + %%U formatting cleanup
 *  - Structural Table Grid, Horizontal Strip Grid (X10/X11/XE), Wire-Path Graph,
 *    EPLAN Inline (-TB1 + pin), and Multi-Block Marshalling (TB-1..TB-7)
 *  - Per-sheet/archetype few-shot learning with Zone/Column Box & Edit propagation
 */

import { dist } from './geometry.js';

const STORAGE_KEY = 'vektrym.visionModels.v3';
const LEGACY_STORAGE_KEY = 'vektrym.visionModels.v2';
const API_KEY_STORAGE = 'vektrym.visionApiKey';

let tesseractWorkerPromise = null;

async function getOcrWorker() {
  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng');
      return worker;
    })();
  }
  return tesseractWorkerPromise;
}

export function getSavedVisionApiKey() {
  try {
    return localStorage.getItem(API_KEY_STORAGE) || '';
  } catch {
    return '';
  }
}

export function saveVisionApiKey(key) {
  try {
    if (key && key.trim()) localStorage.setItem(API_KEY_STORAGE, key.trim());
    else localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    // ignore
  }
}

export function cleanCadText(str) {
  return (str || '')
    .replace(/%%[uUoOkK]/g, '')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getTokenSignature(str) {
  return cleanCadText(str)
    .replace(/[A-Z]/g, 'A')
    .replace(/[a-z]/g, 'a')
    .replace(/[0-9]/g, '0');
}

export function getPatternFamily(str) {
  return cleanCadText(str)
    .replace(/[A-Za-z]+/g, 'L+')
    .replace(/[0-9]+/g, '0+');
}

function getTextCenter(e) {
  return { x: e.x ?? 0, y: e.y ?? 0 };
}

function hasNearbyBoxOrCircle(doc, pt, radius = 45) {
  for (const e of doc?.entities || []) {
    if (e.type === 'CIRCLE') {
      if (dist(pt, { x: e.cx, y: e.cy }) <= (e.r || 0) + radius) return true;
    } else if (e.type === 'LWPOLYLINE' && e.points?.length >= 3) {
      if (dist(pt, e.points[0]) <= radius * 2.2) return true;
    } else if (e.type === 'LINE') {
      const mid = { x: (e.x1 + e.x2) * 0.5, y: (e.y1 + e.y2) * 0.5 };
      if (dist(pt, mid) <= radius) return true;
    }
  }
  return false;
}

/**
 * Tesseract.js v7 returns words inside data.blocks[].paragraphs[].lines[].words[]
 * when { blocks: true } is passed (data.words is undefined in v7).
 */
function extractTesseractWords(data) {
  if (!data) return [];
  if (Array.isArray(data.words) && data.words.length > 0) return data.words;
  const out = [];
  for (const blk of data.blocks || []) {
    for (const para of blk.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const w of line.words || []) {
          out.push(w);
        }
      }
    }
  }
  return out;
}

/**
 * Run offline Tesseract.js v7 OCR on a rendered sheet canvas and map words into CAD bottom-up coords.
 * Includes optional 90°-clockwise rotated pass for vertical labels in pure outlined-path PDFs.
 */
export async function runSheetOcr(canvas, pageWidth, pageHeight, opts = {}) {
  if (!canvas) return [];
  const worker = await getOcrWorker();
  const pw = pageWidth || canvas.width;
  const ph = pageHeight || canvas.height;
  const scaleX = pw / canvas.width;
  const scaleY = ph / canvas.height;
  const words = [];

  const pushWords = (rawWords, mapCoord, rotated = false) => {
    for (const w of rawWords) {
      const txt = cleanCadText(w.text || '');
      if (!txt || (w.confidence || 0) < 22) continue;
      if (/^[^A-Za-z0-9]+$/.test(txt)) continue;
      const bx = w.bbox || {};
      const cx = ((bx.x0 ?? 0) + (bx.x1 ?? 0)) * 0.5;
      const cy = ((bx.y0 ?? 0) + (bx.y1 ?? 0)) * 0.5;
      const { x, y, h } = mapCoord(cx, cy, bx);
      const dup = words.some(
        (e) => Math.hypot(e.x - x, e.y - y) < 12 && e.text.toUpperCase() === txt.toUpperCase()
      );
      if (dup) continue;
      words.push({
        id: `ocr_${words.length}`,
        text: txt,
        x,
        y,
        height: h,
        layer: rotated ? 'OCR-90' : 'OCR-SHX',
        source: 'ocr',
        rotated,
        confidence: Math.round(w.confidence || 70),
      });
    }
  };

  // Pass 1: Upright scan
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  pushWords(
    extractTesseractWords(data),
    (cx, cy, bx) => ({
      x: cx * scaleX,
      y: ph - cy * scaleY,
      h: Math.max(6, ((bx.y1 ?? 10) - (bx.y0 ?? 0)) * scaleY),
    }),
    false
  );

  // Pass 2: 90° clockwise rotation for bottom-to-top vertical text on pure vector-path PDFs
  if (opts.includeRotated90 && typeof document !== 'undefined') {
    const rot = document.createElement('canvas');
    rot.width = canvas.height;
    rot.height = canvas.width;
    const rctx = rot.getContext('2d');
    if (rctx) {
      rctx.fillStyle = '#ffffff';
      rctx.fillRect(0, 0, rot.width, rot.height);
      rctx.translate(canvas.height, 0);
      rctx.rotate(Math.PI / 2);
      rctx.drawImage(canvas, 0, 0);
      const rotRes = await worker.recognize(rot, {}, { blocks: true });
      pushWords(
        extractTesseractWords(rotRes?.data),
        (rx, ry, bx) => {
          const origX = ry;
          const origY = canvas.height - rx;
          return {
            x: origX * scaleX,
            y: ph - origY * scaleY,
            h: Math.max(6, ((bx.x1 ?? 10) - (bx.x0 ?? 0)) * scaleX),
          };
        },
        true
      );
    }
  }

  return words;
}

/**
 * Optional external Gemini Vision API call for ultra-dense sheets when user provides an API key.
 */
export async function runExternalVisionApi(canvas, apiKey, sheetNum) {
  if (!canvas || !apiKey) return [];
  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64 = dataUrl.split(',')[1];
  const prompt = `Extract all electrical terminal numbers and their associated signal descriptions from this CAD schematic sheet (Sheet ${sheetNum}).
Return ONLY a JSON array of objects with keys: "terminal" (e.g. "TBOP1-01", "TBF-31", "TB11-31A", "X10-1" — write paired terminals on separate rows with the same description), "description" (e.g. "DEWATERING PUMP-A CMD OFF/ON", "SPARE", "LP AIR COMPRESSOR-1 ON", "TAIL RACE LEVEL SENSOR"), and "status" ("SPARE" or "ACTIVE").`;

  const resp = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: 'image/jpeg', data: base64 } },
            ],
          },
        ],
      }),
    }
  );
  if (!resp.ok) throw new Error(`Vision API HTTP ${resp.status}`);
  const json = await resp.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) return [];
  const arr = JSON.parse(match[0]);
  return arr
    .filter((it) => it && it.terminal)
    .map((it, idx) => ({
      id: `vapi_${sheetNum}_${idx}`,
      keyText: String(it.terminal).trim().toUpperCase(),
      descText: String(it.description || '—').trim(),
      layer: 'VISION-API',
      sheetNum,
      basis: 'VISION_API',
      statusTag: /spare/i.test(String(it.status || it.description || '')) ? 'SPARE' : 'ACTIVE',
      confidence: 96,
      needsReview: false,
      status: 'predicted',
    }));
}

/**
 * Run offline OCR on a small cropped region around a clicked point (for pure-path or SHX picking).
 */
export async function ocrRegionAroundPoint(canvas, worldPt, pageWidth, pageHeight, boxW = 220, boxH = 70) {
  if (!canvas || !worldPt) return '';
  const ph = pageHeight || canvas.height;
  const sx = canvas.width / (pageWidth || canvas.width);
  const sy = canvas.height / ph;
  const cx = worldPt.x * sx;
  const cy = (ph - worldPt.y) * sy;
  const rw = Math.round(boxW * sx);
  const rh = Math.round(boxH * sy);
  const x0 = Math.max(0, Math.round(cx - rw * 0.5));
  const y0 = Math.max(0, Math.round(cy - rh * 0.5));
  const w = Math.min(canvas.width - x0, rw);
  const h = Math.min(canvas.height - y0, rh);
  if (w <= 4 || h <= 4) return '';

  const off = document.createElement('canvas');
  off.width = w * 2;
  off.height = h * 2;
  const ctx = off.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, off.width, off.height);
  ctx.drawImage(canvas, x0, y0, w, h, 0, 0, off.width, off.height);

  const worker = await getOcrWorker();
  const { data } = await worker.recognize(off, {}, { blocks: true });
  const rawTxt = cleanCadText(data?.text || '');
  if (rawTxt) return rawTxt;
  return extractTesseractWords(data).map((wd) => wd.text).join(' ').trim();
}

/**
 * Detect primary Terminal Block prefix (e.g. TBF, TBOP1, TB11, TB1, X10) from sheet metadata/body.
 */
export function detectSheetTbPrefix(doc, ocrWords = []) {
  const all = [...(doc?.entities || []).filter((e) => e.type === 'TEXT'), ...ocrWords];
  for (const t of all) {
    const s = cleanCadText(t.text || '');
    const cmp = s.match(/=(?:CMP|RP)-([A-Z0-9_-]+)/i);
    if (cmp) return cmp[1].toUpperCase();
  }
  const tbCounts = new Map();
  for (const t of all) {
    const s = cleanCadText(t.text || '').toUpperCase().replace(/^-/, '');
    const m = s.match(/\b(TB[A-Z0-9-]{1,7}|X\d{1,3}|XE)\b/);
    if (m && !/^TB(REL|FPS|-?UB)/i.test(m[1]) && !/^TB-?(1 TO 5|6 TO 7)$/i.test(m[1])) {
      tbCounts.set(m[1], (tbCounts.get(m[1]) || 0) + 1);
    }
  }
  let best = '';
  let bestC = 0;
  for (const [k, v] of tbCounts) {
    if (v > bestC) {
      best = k;
      bestC = v;
    }
  }
  return best;
}

export function createDefaultVisionModel(name = 'Terminal Numbers & Signal Descriptions') {
  return {
    id: `vm_${Date.now()}`,
    name,
    version: 1,
    positives: [],
    negatives: [],
    corrections: {}, // `${sheetNum}:${keyText}` or keyText -> { keyText, descText }
    sheetPrefixes: {}, // sheetNum -> 'TBOP1'
    sheetRules: {}, // sheetNum -> { descColXMin, descColXMax, archetype }
    weights: {
      sigMatch: 0.40,
      familyMatch: 0.25,
      layerMatch: 0.15,
      heightMatch: 0.10,
      boxContext: 0.10,
    },
    updatedAt: Date.now(),
  };
}

export function loadVisionModels() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return [createDefaultVisionModel()];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((m) => ({
        ...createDefaultVisionModel(m.name),
        ...m,
        corrections: m.corrections || {},
        sheetPrefixes: m.sheetPrefixes || {},
        sheetRules: m.sheetRules || {},
      }));
    }
  } catch {
    // ignore
  }
  return [createDefaultVisionModel()];
}

export function saveVisionModels(models) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(models));
  } catch {
    // ignore
  }
}

export function trainVisionModel(model, example, isPositive, doc) {
  const keyText = cleanCadText(example.keyText || '');
  if (!keyText) return model;

  const sig = getTokenSignature(keyText);
  const family = getPatternFamily(keyText);
  const layer = example.layer || '0';
  const height = Number(example.height) || 10;
  const dx = Number(example.dx) || 0;
  const dy = Number(example.dy) || 0;
  const hasBox = example.hasBox ?? (example.pt ? hasNearbyBoxOrCircle(doc, example.pt) : false);
  const sheetNum = example.sheetNum || doc?.activePage || 1;

  if (isPositive) {
    const existing = model.positives.find((p) => p.keyText === keyText && (p.sheetNum || 1) === sheetNum);
    const entry = {
      sheetNum,
      keyText,
      descText: cleanCadText(example.descText || ''),
      sig,
      family,
      layer,
      height,
      dx,
      dy,
      hasBox,
    };
    if (existing) {
      Object.assign(existing, entry);
    } else {
      model.positives.push(entry);
    }
    model.negatives = model.negatives.filter((n) => n.keyText !== keyText);
    if (model.positives.length >= 2) {
      model.weights.familyMatch = Math.min(0.35, model.weights.familyMatch + 0.03);
      model.weights.layerMatch = Math.min(0.28, model.weights.layerMatch + 0.02);
    }
    if (example.descPt && example.pt) {
      model.sheetRules = model.sheetRules || {};
      const prev = model.sheetRules[sheetNum] || {};
      model.sheetRules[sheetNum] = {
        ...prev,
        descColX: example.descPt.x,
        dx,
        dy,
      };
    }
  } else {
    if (!model.negatives.some((n) => n.keyText === keyText)) {
      model.negatives.push({ keyText, sig, family, layer });
    }
    model.positives = model.positives.filter((p) => !(p.keyText === keyText && (p.sheetNum || 1) === sheetNum));
    model.weights.sigMatch = Math.min(0.50, model.weights.sigMatch + 0.04);
  }

  const sum = Object.values(model.weights).reduce((a, b) => a + b, 0) || 1;
  for (const k of Object.keys(model.weights)) {
    model.weights[k] = Number((model.weights[k] / sum).toFixed(4));
  }

  model.version = (model.version || 1) + 1;
  model.updatedAt = Date.now();
  return model;
}

// =========================================================================
// Token Ingestion & Boilerplate Filtering
// =========================================================================

function mergePdfAndOcrTokens(doc, ocrWords = []) {
  const native = (doc?.entities || [])
    .filter((e) => e.type === 'TEXT' && cleanCadText(e.text))
    .map((e) => ({
      id: e.id,
      text: cleanCadText(e.text),
      x: e.x ?? 0,
      y: e.y ?? 0,
      height: e.height || 10,
      layer: e.layer || '0',
      source: e.hiddenOverlay ? 'shx-annot' : 'pdf',
    }));

  // Deduplicate exact same text at the exact same location (common in EPLAN PDFs)
  const deduped = [];
  for (const n of native) {
    const dup = deduped.some(
      (d) => Math.hypot(d.x - n.x, d.y - n.y) < 5 && d.text.toUpperCase() === n.text.toUpperCase()
    );
    if (!dup) deduped.push(n);
  }

  for (const ow of ocrWords) {
    const txt = cleanCadText(ow.text);
    if (!txt) continue;
    const dup = deduped.some(
      (n) => Math.hypot(n.x - ow.x, n.y - ow.y) < 18 && n.text.toUpperCase() === txt.toUpperCase()
    );
    if (!dup) deduped.push({ ...ow, text: txt });
  }
  return deduped;
}

function isTitleBlockBoilerplate(str, x, y, pageW, pageH) {
  const ph = pageH || 842;
  const pw = pageW || 1191;
  const s = cleanCadText(str);
  // Bottom title block: up to 270pt on A0 (2384pt), or 16.5% on A3/A4 (842pt)
  const tbY = Math.min(ph * 0.165, 270);
  if (y < tbY) return true;
  if (y > ph - 36 || x < 55 || x > pw * 0.955) return true;
  if (/^\(?\d+_\d+\)?$/.test(s)) return true; // Sheet cross-refs like (2_01), 6_10
  return /^(DIMENSIONS|ARE|IN|mm\)|FIRST|ANGLE|PROJECTION|DRG\.?|SHEET|SHEETS|BHARAT|HEAVY|ELECTRICALS|LIMITED\.?|LTD\.?|ELECTRONICS|DIVISION,?|BANGALORE|BHOPAL|APPROVED|CHECKED|DRAWN|DATE|SIGN|NAME|TITLE:|SIZE|A3|A0|COPYRIGHT|REV\.?|ALTERED|LIST|OF|TERMINALS|=RP-TBOP1|SHT\.?REF\.?|EXTERNAL|PARTICULARS|TB|TERMINAL|MODULE|DESCRIPTION|TO|ZONE|CKT\.?)$/i.test(
    s
  );
}

// =========================================================================
// Geometry Index (Table Grid Detector + Wire-Path Tracing Graph)
// =========================================================================

function extractSegments(doc) {
  const segs = [];
  for (const e of doc?.entities || []) {
    if (e.type === 'LINE') {
      if (Math.hypot(e.x2 - e.x1, e.y2 - e.y1) >= 1) {
        segs.push({ x1: e.x1, y1: e.y1, x2: e.x2, y2: e.y2 });
      }
    } else if (e.type === 'LWPOLYLINE' && e.points?.length >= 2) {
      const pts = e.points;
      const n = pts.length;
      for (let i = 0; i < n - 1; i++) {
        if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) >= 1) {
          segs.push({ x1: pts[i].x, y1: pts[i].y, x2: pts[i + 1].x, y2: pts[i + 1].y });
        }
      }
      if (e.closed && n > 2 && Math.hypot(pts[0].x - pts[n - 1].x, pts[0].y - pts[n - 1].y) >= 1) {
        segs.push({ x1: pts[n - 1].x, y1: pts[n - 1].y, x2: pts[0].x, y2: pts[0].y });
      }
    }
  }
  return segs;
}

function buildTableGrid(segments, allTokens, pageW, pageH) {
  const hLines = segments.filter(
    (s) => Math.abs(s.y1 - s.y2) <= 1.8 && Math.abs(s.x2 - s.x1) >= 24 && Math.min(s.y1, s.y2) > Math.min(pageH * 0.165, 270)
  );
  const vLines = segments.filter(
    (s) => Math.abs(s.x1 - s.x2) <= 1.8 && Math.abs(s.y2 - s.y1) >= 60
  );

  // Cluster unique X positions of tall vertical column lines
  const xs = [];
  for (const v of vLines) {
    const vx = (v.x1 + v.x2) * 0.5;
    if (!xs.some((x) => Math.abs(x - vx) < 5)) xs.push(vx);
  }
  xs.sort((a, b) => a - b);

  // Find column headers like PARTICULARS / DESCRIPTION / EXTERNAL / TB
  const descHeaders = allTokens.filter((t) =>
    /^(PARTICULARS|DESCRIPTION|SIGNALS?)$/i.test(t.text) && t.y > pageH * 0.7
  );

  return { hLines, vLines, colXs: xs, descHeaders };
}

function findRowBoundsForTerminal(tok, grid) {
  if (!grid || !grid.hLines.length) return null;
  // Find nearest horizontal lines directly above and below tok within the TB column X span
  let aboveY = Infinity;
  let belowY = -Infinity;
  for (const h of grid.hLines) {
    const hxMin = Math.min(h.x1, h.x2);
    const hxMax = Math.max(h.x1, h.x2);
    if (tok.x < hxMin - 15 || tok.x > hxMax + 15) continue;
    const hy = (h.y1 + h.y2) * 0.5;
    if (hy > tok.y + 2 && hy < aboveY && hy - tok.y <= 32) aboveY = hy;
    if (hy < tok.y - 2 && hy > belowY && tok.y - hy <= 32) belowY = hy;
  }
  if (!Number.isFinite(aboveY) && !Number.isFinite(belowY)) return null;
  const top = Number.isFinite(aboveY) ? aboveY : tok.y + 16;
  const bot = Number.isFinite(belowY) ? belowY : tok.y - 16;
  return { top, bot, height: top - bot };
}

function buildWireGraph(segments) {
  const CELL = 6;
  const grid = new Map();
  const keyOf = (x, y) => `${Math.round(x / CELL)},${Math.round(y / CELL)}`;

  const addPt = (x, y, segIdx) => {
    const cx = Math.round(x / CELL);
    const cy = Math.round(y / CELL);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const k = `${cx + dx},${cy + dy}`;
        let arr = grid.get(k);
        if (!arr) {
          arr = [];
          grid.set(k, arr);
        }
        arr.push(segIdx);
      }
    }
  };

  // Skip giant border frames (> 900pt) or tiny dot noise (< 3pt)
  const wireSegs = [];
  for (const s of segments) {
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
    if (len < 3 || len > 800) continue;
    const idx = wireSegs.length;
    wireSegs.push(s);
    addPt(s.x1, s.y1, idx);
    addPt(s.x2, s.y2, idx);
  }

  return {
    wireSegs,
    queryNear(pt, radius = 14) {
      const hits = new Set();
      const range = Math.ceil(radius / CELL);
      const cx = Math.round(pt.x / CELL);
      const cy = Math.round(pt.y / CELL);
      for (let dx = -range; dx <= range; dx++) {
        for (let dy = -range; dy <= range; dy++) {
          const arr = grid.get(`${cx + dx},${cy + dy}`);
          if (!arr) continue;
          for (const idx of arr) {
            const s = wireSegs[idx];
            if (Math.hypot(s.x1 - pt.x, s.y1 - pt.y) <= radius || Math.hypot(s.x2 - pt.x, s.y2 - pt.y) <= radius) {
              hits.add(idx);
            }
          }
        }
      }
      return [...hits];
    },
    traceFrom(startPt, maxHops = 18) {
      const visitedSegs = new Set();
      const visitedPts = [startPt];
      const queue = [];
      for (const idx of this.queryNear(startPt, 18)) {
        visitedSegs.add(idx);
        const s = wireSegs[idx];
        queue.push({ pt: { x: s.x1, y: s.y1 }, hops: 1 });
        queue.push({ pt: { x: s.x2, y: s.y2 }, hops: 1 });
      }
      while (queue.length > 0 && visitedPts.length < 60) {
        const { pt, hops } = queue.shift();
        visitedPts.push(pt);
        if (hops >= maxHops) continue;
        const near = this.queryNear(pt, 5);
        // Stop branching wildly at dense power buses
        if (near.length > 6) continue;
        for (const idx of near) {
          if (visitedSegs.has(idx)) continue;
          visitedSegs.add(idx);
          const s = wireSegs[idx];
          const d1 = Math.hypot(s.x1 - pt.x, s.y1 - pt.y);
          const farPt = d1 < 6 ? { x: s.x2, y: s.y2 } : { x: s.x1, y: s.y1 };
          queue.push({ pt: farPt, hops: hops + 1 });
        }
      }
      return visitedPts;
    },
  };
}

// =========================================================================
// Phrase Builder & Sheet Archetype Detector
// =========================================================================

function buildPhraseNear(anchor, allTokens, excludeIds, maxRight = 240) {
  const ax = anchor.x;
  const ay = anchor.y;
  const isPureNum = (s) => /^\d{1,3}[A-H]?$/.test(s.trim());
  const lineTokens = allTokens.filter(
    (t) =>
      !excludeIds.has(t.id) &&
      !isPureNum(t.text) &&
      Math.abs(t.y - ay) <= 5.5 &&
      t.x >= ax - 90 &&
      t.x <= ax + maxRight
  );
  lineTokens.sort((a, b) => a.x - b.x);
  const aIdx = Math.max(0, lineTokens.findIndex((t) => t.id === anchor.id));
  let start = aIdx;
  while (start > 0 && lineTokens[start].x - lineTokens[start - 1].x <= 85) start--;
  let end = aIdx;
  while (end < lineTokens.length - 1 && lineTokens[end + 1].x - lineTokens[end].x <= 85) end++;
  const clusterLine = lineTokens.slice(start, end + 1);
  const clusterLeftX = clusterLine[0]?.x ?? ax;

  const lines = [];
  const lineStr = clusterLine.map((t) => t.text).join(' ');
  const above =
    lineStr.length <= 24
      ? allTokens.filter(
          (t) =>
            !excludeIds.has(t.id) &&
            !isPureNum(t.text) &&
            t.y - ay > 5.5 &&
            t.y - ay <= 21 &&
            t.x >= clusterLeftX - 25 &&
            t.x <= clusterLeftX + 170
        )
      : [];
  if (above.length) {
    above.sort((a, b) => a.x - b.x);
    lines.push(above);
  }

  lines.push(clusterLine);

  const below = allTokens.filter(
    (t) =>
      !excludeIds.has(t.id) &&
      !isPureNum(t.text) &&
      !/^SPARE$/i.test(t.text.trim()) &&
      ay - t.y > 5.5 &&
      ay - t.y <= 15 &&
      Math.abs(t.x - clusterLeftX) <= 35
  );
  if (below.length) {
    below.sort((a, b) => a.x - b.x);
    lines.push(below);
  }

  return lines
    .flat()
    .map((t) => t.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectSheetArchetype(doc, allTokens = []) {
  const joined = allTokens.map((t) => t.text).join(' ');
  const tbDashMarkers = allTokens.filter((t) => /^-(TB|X)\d+[A-Z0-9]*$/i.test(t.text.trim()));
  if (tbDashMarkers.length >= 2) return 'EPLAN_SCHEMATIC';

  const multiTbHeaders = allTokens.filter((t) => /^(TB-\d+|TERMINAL BOX-?\d+)$/i.test(t.text.trim()));
  if (multiTbHeaders.length >= 3) return 'MULTI_BLOCK_MARSHALLING';

  if (
    (/\b(LIST OF TERMINALS|EXTERNAL|PARTICULARS)\b/i.test(joined) && /\b(TB|TERMINAL)\b/i.test(joined)) ||
    (/\bTAG NAME\/SHEET REF\b/i.test(joined) && /\bTERMINAL\b/i.test(joined) && /\bDESCRIPTION\b/i.test(joined))
  ) {
    return 'TABLE_SCHEDULE';
  }

  if (/\b(LEGEND\s*\/\s*GRAPHIC|LIST OF PARTS|LIST OF DI SIGNAL|LIST OF AI SIGNAL|INDEX OF DRAWINGS|TABLE OF CONTENTS)\b/i.test(joined)) {
    return 'NON_TERMINAL';
  }

  // Check for horizontal numbered strip (e.g. X10: 1,2,3,4,5...)
  const stripStrips = detectHorizontalStripGroups(allTokens);
  if (stripStrips.length > 0 && !/LIST OF TERMINALS/i.test(joined)) {
    return 'STRIP_GRID';
  }

  const hasTbTokens = allTokens.some((t) => /\b(TB[A-Z0-9-]{1,8}|X\d{1,3}|XE)\b/i.test(t.text));
  if (!hasTbTokens && allTokens.length < 15) return 'NEEDS_OCR';
  if (!hasTbTokens) return 'NON_TERMINAL';
  return 'SCHEMATIC';
}

function detectHorizontalStripGroups(allTokens) {
  const nums = allTokens.filter((t) => /^\d{1,3}$/.test(t.text.trim()));
  const byRow = new Map();
  for (const n of nums) {
    const ry = Math.round(n.y / 6) * 6;
    let arr = byRow.get(ry);
    if (!arr) {
      arr = [];
      byRow.set(ry, arr);
    }
    arr.push(n);
  }
  const groups = [];
  for (const [, arr] of byRow) {
    if (arr.length < 6) continue;
    arr.sort((a, b) => a.x - b.x);
    let run = [arr[0]];
    for (let i = 1; i < arr.length; i++) {
      const dx = arr[i].x - arr[i - 1].x;
      if (dx >= 4 && dx <= 36) run.push(arr[i]);
      else {
        if (run.length >= 6) groups.push(run);
        run = [arr[i]];
      }
    }
    if (run.length >= 6) groups.push(run);
  }
  return groups;
}

function looksLikeTerminalPin(str) {
  const s = cleanCadText(str);
  if (/^TB[A-Z0-9-]{1,10}$/i.test(s) && !/^TB(REL|FPS|UB)$/i.test(s)) return true;
  if (/^\d{2}[A-H]?$/i.test(s)) return true; // 01..99, 11A, 31A
  if (/^\d{1,2}[A-H]$/i.test(s)) return true;
  if (/^X\d{1,3}-\d{1,3}$/i.test(s)) return true; // X10-67
  return false;
}

/**
 * Locate where a user-typed/edited description appears on the sheet (PDF or OCR)
 * relative to anchorPt so the model learns the true (dx, dy) spatial offset and column X.
 */
export function findDescriptionLocation(descText, anchorPt, doc, ocrWords = []) {
  if (!descText || !anchorPt) return null;
  const allTokens = mergePdfAndOcrTokens(doc, ocrWords);
  if (!allTokens.length) return null;

  const targetWords = cleanCadText(descText)
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length >= 2);
  if (!targetWords.length) return null;

  const pageW = doc?.pageWidth || 1191;
  const pageH = doc?.pageHeight || 842;

  let best = null;
  let bestScore = -1;

  for (const tok of allTokens) {
    if (isTitleBlockBoilerplate(tok.text, tok.x, tok.y, pageW, pageH)) continue;
    const tUpper = tok.text.toUpperCase();
    const directHit = targetWords.some((w) => tUpper === w || tUpper.includes(w) || (tUpper.length >= 3 && w.includes(tUpper)));
    if (!directHit) continue;

    const lh = Math.max(8, tok.height || 10);
    const nearby = allTokens.filter(
      (n) => Math.abs(n.y - tok.y) <= lh * 2.5 && Math.abs(n.x - tok.x) <= 220
    );
    const nearbyText = nearby.map((n) => n.text.toUpperCase()).join(' ');
    let hits = 0;
    for (const w of targetWords) {
      if (nearbyText.includes(w)) hits++;
    }
    const overlap = hits / targetWords.length;
    const d = Math.hypot(tok.x - anchorPt.x, tok.y - anchorPt.y);
    const score = overlap * 1000 - d * 0.25;
    if (score > bestScore) {
      bestScore = score;
      best = tok;
    }
  }

  if (!best) return null;
  return {
    x: best.x,
    y: best.y,
    dx: best.x - anchorPt.x,
    dy: best.y - anchorPt.y,
    matchedText: best.text,
  };
}

// =========================================================================
// Unified Hybrid + Structural Extraction Engine
// =========================================================================

export function findMatchesWithVisionModel(model, doc, ocrWords = [], sheetNum = 1) {
  const allTokens = mergePdfAndOcrTokens(doc, ocrWords);
  if (allTokens.length === 0) return [];

  const pageW = doc?.pageWidth || 1191;
  const pageH = doc?.pageHeight || 842;
  const overridePrefix = model?.sheetPrefixes?.[sheetNum];
  const detectedPrefix = overridePrefix || detectSheetTbPrefix(doc, ocrWords);
  const archetype = model?.sheetRules?.[sheetNum]?.archetype || detectSheetArchetype(doc, allTokens);

  if (archetype === 'NON_TERMINAL' && !(model?.positives || []).some((p) => (p.sheetNum || 1) === sheetNum)) {
    return [];
  }

  const negSet = new Set((model?.negatives || []).map((n) => n.keyText));
  const segments = extractSegments(doc);
  const wireGraph = segments.length ? buildWireGraph(segments) : null;
  const tableGrid = segments.length ? buildTableGrid(segments, allTokens, pageW, pageH) : null;

  const isDescCandidateText = (txt) => {
    const t = txt.trim();
    if (t.length < 2) return false;
    if (/^(FC|KO|CH|K|R|S|X|M|L|N)\b[-.\d()]*$/i.test(t)) return false;
    if (/^(TBREL|TBFPS|TB-UB|DII\d+|CH\.\d+|NO)/i.test(t)) return false;
    if (/^\/?\d+\.\w+$/.test(t)) return false;
    return /[A-Za-z]{3,}/.test(t);
  };

  // ---------------- 1. EPLAN Inline Schematics (CHILLA-GRP_schematics.pdf) ----------------
  if (archetype === 'EPLAN_SCHEMATIC') {
    const markers = allTokens.filter(
      (t) => !isTitleBlockBoilerplate(t.text, t.x, t.y, pageW, pageH) && /^-(TB|X)\d+[A-Z0-9]*$/i.test(t.text)
    );
    const results = [];
    const seen = new Set();

    for (const mk of markers) {
      const tbBlock = mk.text.replace(/^-/, '').toUpperCase();
      // Find pin number directly beside marker (same horizontal line ±12pt, 8..65pt right)
      const pinTok = allTokens.find(
        (t) =>
          t.id !== mk.id &&
          Math.abs(t.y - mk.y) <= 12 &&
          t.x > mk.x + 8 &&
          t.x <= mk.x + 65 &&
          /^[A-Z0-9]{1,5}$/i.test(t.text) &&
          !/^-(TB|X)/i.test(t.text)
      );
      if (!pinTok) continue;
      const fullKey = `${tbBlock}-${pinTok.text.toUpperCase()}`;
      if (negSet.has(fullKey) || seen.has(fullKey)) continue;
      seen.add(fullKey);

      const rowTokens = allTokens.filter(
        (t) =>
          t.id !== mk.id &&
          t.id !== pinTok.id &&
          !isTitleBlockBoilerplate(t.text, t.x, t.y, pageW, pageH) &&
          Math.abs(t.y - mk.y) <= 22 &&
          Math.abs(t.x - pinTok.x) <= 280
      );
      const devTok = rowTokens.find((t) => /^-[A-Z][A-Z0-9-]+$/i.test(t.text) && !/^-(TB|X)/i.test(t.text));
      const refTok = rowTokens.find((t) => /^\/\d+\.[A-Z]\d+$/i.test(t.text));
      const wireToks = rowTokens.filter((t) => /^[A-Z]\d{2,4}[A-Z]?$/i.test(t.text));
      const otherText = rowTokens.filter(
        (t) => t !== devTok && t !== refTok && !wireToks.includes(t) && /[A-Za-z]{3,}/.test(t.text)
      );

      const parts = [];
      if (devTok) parts.push(devTok.text);
      if (wireToks.length) parts.push(`Wire ${[...new Set(wireToks.map((w) => w.text))].join('/')}`);
      if (refTok) parts.push(`[${refTok.text}]`);
      if (otherText.length && !devTok) parts.push(otherText.map((o) => o.text).join(' '));

      const descAnchor = devTok || refTok || wireToks[0] || otherText[0] || null;
      let descText = parts.length ? parts.join(' · ') : '—';
      const corr = model?.corrections?.[`${sheetNum}:${fullKey}`] || model?.corrections?.[fullKey];
      if (corr) descText = corr.descText || descText;

      results.push({
        id: pinTok.id,
        keyText: fullKey,
        rawText: `${mk.text} ${pinTok.text}`,
        descText,
        descId: descAnchor?.id || null,
        layer: mk.layer,
        sheetNum,
        pt: getTextCenter(pinTok),
        descPt: descAnchor ? getTextCenter(descAnchor) : getTextCenter(pinTok),
        basis: 'EPLAN_INLINE',
        dx: descAnchor ? descAnchor.x - pinTok.x : 0,
        dy: descAnchor ? descAnchor.y - pinTok.y : 0,
        confidence: parts.length ? 94 : 50,
        needsReview: !parts.length,
        status: corr ? 'verified' : 'predicted',
        statusTag: /\bSPARE\b/i.test(descText) ? 'SPARE' : 'ACTIVE',
        prefixUsed: tbBlock,
      });
    }
    results.sort((a, b) => a.keyText.localeCompare(b.keyText, undefined, { numeric: true }));
    return results;
  }

  // ---------------- 2. Multi-Block Marshalling (GMB_DRAWING.pdf) ----------------
  if (archetype === 'MULTI_BLOCK_MARSHALLING') {
    const tbHeaders = allTokens.filter(
      (t) => !isTitleBlockBoilerplate(t.text, t.x, t.y, pageW, pageH) && /^TB-\d+$/i.test(t.text)
    );
    const excludeSet = new Set(tbHeaders.map((t) => t.id));
    const pinToks = allTokens.filter((t) => {
      if (excludeSet.has(t.id) || isTitleBlockBoilerplate(t.text, t.x, t.y, pageW, pageH)) return false;
      if (!/^\d{1,3}[A-H]?$/i.test(t.text)) return false;
      const numVal = Number(t.text.replace(/[A-H]/i, ''));
      if (numVal < 1 || numVal > 600) return false;
      // Must be horizontally within 110pt of a TB block header and vertically near its strip (y 520..1200)
      return tbHeaders.some((h) => Math.abs(t.x - h.x) <= 95 && Math.abs(t.y - h.y) <= 520);
    });

    const results = [];
    const seen = new Set();
    for (const tok of pinToks) {
      let nearestTb = tbHeaders[0];
      let bestColScore = Infinity;
      for (const h of tbHeaders) {
        const score = Math.abs(h.x - tok.x) * 3.0 + Math.abs(h.y - tok.y) * 0.2;
        if (score < bestColScore) {
          bestColScore = score;
          nearestTb = h;
        }
      }
      const prefix = nearestTb ? nearestTb.text.toUpperCase() : detectedPrefix || 'TB';
      const fullKey = `${prefix}-${tok.text.toUpperCase()}`;
      if (negSet.has(fullKey)) continue;

      const candidates = allTokens.filter(
        (c) =>
          !excludeSet.has(c.id) &&
          !/^\d{1,3}$/.test(c.text) &&
          !isTitleBlockBoilerplate(c.text, c.x, c.y, pageW, pageH) &&
          Math.abs(c.y - tok.y) <= 16 &&
          c.x > tok.x &&
          c.x <= tok.x + 220 &&
          isDescCandidateText(c.text)
      );
      candidates.sort((a, b) => a.x - b.x);
      const bestDescTok = candidates[0] || null;
      if (!bestDescTok) continue; // On dense multi-block sheets, skip numeric noise without adjacent signal labels
      if (seen.has(`${fullKey}:${bestDescTok.text}`)) continue;
      seen.add(`${fullKey}:${bestDescTok.text}`);

      let descText = buildPhraseNear(bestDescTok, allTokens, excludeSet, 160);
      const corr = model?.corrections?.[`${sheetNum}:${fullKey}`] || model?.corrections?.[fullKey];
      if (corr) descText = corr.descText || descText;

      results.push({
        id: tok.id,
        keyText: fullKey,
        rawText: tok.text,
        descText,
        descId: bestDescTok.id,
        layer: tok.layer,
        sheetNum,
        pt: getTextCenter(tok),
        descPt: getTextCenter(bestDescTok),
        basis: 'BLOCK_SCOPE',
        dx: bestDescTok.x - tok.x,
        dy: bestDescTok.y - tok.y,
        confidence: 95,
        needsReview: false,
        status: corr ? 'verified' : 'predicted',
        statusTag: /\bSPARE\b/i.test(descText) ? 'SPARE' : 'ACTIVE',
        prefixUsed: prefix,
      });
    }
    results.sort((a, b) => a.keyText.localeCompare(b.keyText, undefined, { numeric: true }));
    return results;
  }

  // ---------------- 3. Horizontal Terminal Strip Grid (GT_COMMON_KIOSK P3/P5 X10/X11/X12/X13) ----------------
  if (archetype === 'STRIP_GRID') {
    const groups = detectHorizontalStripGroups(allTokens);
    const results = [];
    const seen = new Set();
    const excludeSet = new Set(groups.flat().map((g) => g.id));

    for (const run of groups) {
      const stripY = run.reduce((a, g) => a + g.y, 0) / run.length;
      const minX = run[0].x;
      const maxX = run[run.length - 1].x;
      // Find block marker (e.g. X10, X11, X12, X13, XE) at start/above/near the strip
      const blkTok = allTokens.find(
        (t) =>
          /^(X\d{1,3}|XE|TB[A-Z0-9-]*)$/i.test(t.text.trim()) &&
          t.x >= minX - 160 &&
          t.x <= maxX + 80 &&
          Math.abs(t.y - stripY) <= 45
      );
      const blkPrefix = blkTok ? blkTok.text.trim().toUpperCase() : detectedPrefix || 'X10';

      for (const tok of run) {
        const fullKey = `${blkPrefix}-${tok.text.trim()}`;
        if (negSet.has(fullKey) || seen.has(fullKey)) continue;
        seen.add(fullKey);

        // Look vertically above/below the pin for strip labels & 90°-rotated signal descriptions
        let bestDescTok = null;
        let bestErr = Infinity;
        for (const c of allTokens) {
          if (excludeSet.has(c.id) || isTitleBlockBoilerplate(c.text, c.x, c.y, pageW, pageH)) continue;
          if (!isDescCandidateText(c.text)) continue;
          const dx = Math.abs(c.x - tok.x);
          const dy = Math.abs(c.y - tok.y);
          if (dx > 55 || dy < 14 || dy > 210) continue;
          const err = dx * 2.5 + dy * 0.3;
          if (err < bestErr) {
            bestErr = err;
            bestDescTok = c;
          }
        }
        let descText = bestDescTok ? buildPhraseNear(bestDescTok, allTokens, excludeSet, 180) : '—';
        const corr = model?.corrections?.[`${sheetNum}:${fullKey}`] || model?.corrections?.[fullKey];
        if (corr) descText = corr.descText || descText;

        results.push({
          id: tok.id,
          keyText: fullKey,
          rawText: tok.text,
          descText,
          descId: bestDescTok?.id || null,
          descPt: bestDescTok ? getTextCenter(bestDescTok) : getTextCenter(tok),
          basis: 'STRIP_GRID',
          layer: tok.layer,
          sheetNum,
          pt: getTextCenter(tok),
          dx: bestDescTok ? bestDescTok.x - tok.x : 0,
          dy: bestDescTok ? bestDescTok.y - tok.y : 0,
          confidence: bestDescTok ? 86 : 45,
          needsReview: true, // Strip OCR / vertical labels always flagged for human visual confirmation
          status: corr ? 'verified' : 'predicted',
          statusTag: /\bSPARE\b/i.test(descText) ? 'SPARE' : 'ACTIVE',
          prefixUsed: blkPrefix,
        });
      }
    }
    if (results.length > 0) {
      results.sort((a, b) => a.keyText.localeCompare(b.keyText, undefined, { numeric: true }));
      return results;
    }
  }

  // ---------------- 4. Standard & Hybrid Archetypes (TABLE_SCHEDULE, SCHEMATIC) ----------------
  const posList = model?.positives || [];
  const posSigs = new Set(posList.map((p) => p.sig));
  const posFams = new Set(posList.map((p) => p.family));
  const posLayers = new Set(posList.map((p) => p.layer));
  const w = model?.weights || createDefaultVisionModel().weights;

  const offsetPos = posList.filter(
    (p) => (p.sheetNum || 1) === sheetNum && p.descText && (Math.abs(p.dx) > 1 || Math.abs(p.dy) > 1)
  );
  const avgDx = offsetPos.length ? offsetPos.reduce((a, p) => a + p.dx, 0) / offsetPos.length : null;
  const avgDy = offsetPos.length ? offsetPos.reduce((a, p) => a + p.dy, 0) / offsetPos.length : null;
  const isVerticalOffset = avgDy != null && Math.abs(avgDy) > 40;
  const isTable = archetype === 'TABLE_SCHEDULE';

  // On schematic sheets, collect explicit TB / =EP2-TB / X-strip row markers so we ignore relay coil numbers (10..14)
  const tbAnchors = allTokens.filter(
    (t) =>
      !isTitleBlockBoilerplate(t.text, t.x, t.y, pageW, pageH) &&
      /\b(TB[A-Z0-9-]{1,8}|X\d{1,3}|XE)\b/i.test(t.text) &&
      !/^TB(REL|FPS|-?UB)/i.test(t.text)
  );

  const terminalTokens = [];
  const terminalIds = new Set();

  for (const tok of allTokens) {
    if (isTitleBlockBoilerplate(tok.text, tok.x, tok.y, pageW, pageH)) continue;
    if (negSet.has(tok.text)) continue;

    const sig = getTokenSignature(tok.text);
    const fam = getPatternFamily(tok.text);
    const isTrained = posList.some((p) => p.keyText === tok.text && (p.sheetNum || 1) === sheetNum);
    const matchesTrained = posSigs.has(sig) || posFams.has(fam);
    const isPin = looksLikeTerminalPin(tok.text);

    if (!isTrained && !matchesTrained && !isPin) continue;

    // On schematic sheets (not tables), filter out stray relay coil numbers unless near a TB marker row (<= 45pt Y) or repeated across 3+ relays on exact same Y row
    if (!isTable && !isTrained && !/^(TB|X\d+|XE)/i.test(tok.text)) {
      if (tbAnchors.length > 0 && !tbAnchors.some((a) => Math.abs(a.y - tok.y) <= 45)) continue;
      const sameRowRepeats = allTokens.filter(
        (o) => o.text === tok.text && Math.abs(o.y - tok.y) <= 3 && Math.abs(o.x - tok.x) > 40
      ).length;
      if (sameRowRepeats >= 2) continue;
    }

    let score = 0.62;
    if (isTrained) score = 0.99;
    else {
      if (posSigs.has(sig)) score += w.sigMatch;
      else if (posFams.has(fam)) score += w.familyMatch;
      if (posLayers.has(tok.layer)) score += w.layerMatch;
      if (hasNearbyBoxOrCircle(doc, tok, 45)) score += w.boxContext;
    }

    terminalIds.add(tok.id);
    terminalTokens.push({ tok, score: Math.min(0.99, score), isTrained });
  }

  // Skip bare TB block header (e.g. "TB14", "TBOP1") when individual pins also exist
  const filteredTerminals =
    terminalTokens.length > 1 && detectedPrefix
      ? terminalTokens.filter(
          ({ tok }) =>
            tok.text.trim().toUpperCase() !== detectedPrefix &&
            !/^=?(EP\d+|CMP|RP)-TB/i.test(tok.text.trim())
        )
      : terminalTokens;

  // Expand grouped sub-pins (e.g. "09" + vertical "A","B","C","D" -> "09A,B", "09C,D")
  const subLetters = allTokens.filter(
    (t) =>
      !isTitleBlockBoilerplate(t.text, t.x, t.y, pageW, pageH) &&
      /^[A-H]$/i.test(t.text.trim()) &&
      !terminalIds.has(t.id)
  );
  const expandedTerminals = [];
  for (const item of filteredTerminals) {
    const { tok } = item;
    if (/^\d{2}$/.test(tok.text.trim()) && subLetters.length) {
      const nextLower = filteredTerminals
        .filter(
          (o) =>
            o !== item &&
            /^\d{2}$/.test(o.tok.text.trim()) &&
            Math.abs(o.tok.x - tok.x) <= 35 &&
            o.tok.y < tok.y - 12
        )
        .sort((a, b) => b.tok.y - a.tok.y)[0];
      const minY = nextLower ? nextLower.tok.y + 10 : tok.y - 260;
      const children = subLetters
        .filter((s) => Math.abs(s.x - tok.x) <= 35 && s.y <= tok.y + 8 && s.y >= minY)
        .sort((a, b) => b.y - a.y);
      if (children.length >= 1) {
        const pairMap = { A: 'B', C: 'D', E: 'F', G: 'H' };
        const grp = tok.text.trim();
        for (let i = 0; i < children.length; i++) {
          const ch = children[i];
          const L = ch.text.trim().toUpperCase();
          terminalIds.add(ch.id);
          const next = children[i + 1];
          const nextL = next?.text.trim().toUpperCase();
          if (pairMap[L] && nextL === pairMap[L]) {
            terminalIds.add(next.id);
            expandedTerminals.push({
              ...item,
              tok: { ...ch, text: `${grp}${L},${nextL}`, altPt: { x: next.x, y: next.y } },
            });
            i++;
          } else {
            expandedTerminals.push({ ...item, tok: { ...ch, text: `${grp}${L}` } });
          }
        }
        continue;
      }
    }
    expandedTerminals.push(item);
  }

  const results = [];
  const seenKeyPts = new Map();
  const nonTermTokens = allTokens.filter(
    (c) => !terminalIds.has(c.id) && !isTitleBlockBoilerplate(c.text, c.x, c.y, pageW, pageH) && c.text.length >= 2
  );

  for (const { tok, score, isTrained } of expandedTerminals) {
    // Scope prefix per nearest TB anchor on schematic sheets if available (e.g. TBOP1 vs =EP2-TB14)
    let localPrefix = detectedPrefix;
    if (!isTable && tbAnchors.length > 0 && !/^(TB|X\d+|XE)/i.test(tok.text)) {
      const nearAnc = [...tbAnchors].sort((a, b) => Math.hypot(a.x - tok.x, a.y - tok.y) - Math.hypot(b.x - tok.x, b.y - tok.y))[0];
      if (nearAnc && Math.hypot(nearAnc.x - tok.x, nearAnc.y - tok.y) <= 140) {
        const m = nearAnc.text.toUpperCase().match(/(TB[A-Z0-9]{1,7}|X\d{1,3}|XE)/);
        if (m) localPrefix = m[1];
      }
    }

    let fullKey = tok.text.toUpperCase();
    if (!/^(TB|X\d+|XE)/i.test(fullKey) && localPrefix) {
      fullKey = `${localPrefix}-${fullKey}`;
    }
    if (negSet.has(fullKey)) continue;
    const prevPts = seenKeyPts.get(`${sheetNum}:${fullKey}`) || [];
    if (prevPts.some((p) => Math.hypot(p.x - tok.x, p.y - tok.y) < 40)) continue;
    prevPts.push({ x: tok.x, y: tok.y });
    seenKeyPts.set(`${sheetNum}:${fullKey}`, prevPts);

    let bestDescTok = null;
    let bestErr = Infinity;
    let basis = isTable ? 'TABLE_CELL' : 'SCHEMATIC';
    let wirePts = null;

    const rule = model?.sheetRules?.[sheetNum];
    const rowBounds = isTable && tableGrid ? findRowBoundsForTerminal(tok, tableGrid) : null;

    let wireHitIds = null;
    if (!isTable && wireGraph && avgDx == null) {
      const wPts = wireGraph.traceFrom(tok, 16);
      if (wPts.length >= 2) {
        wireHitIds = new Set();
        for (const nt of nonTermTokens) {
          if (isDescCandidateText(nt.text) && wPts.some((wp) => Math.hypot(wp.x - nt.x, wp.y - nt.y) <= 36)) {
            wireHitIds.add(nt.id);
          }
        }
        if (wireHitIds.size > 0) wirePts = wPts;
      }
    }

    for (const c of nonTermTokens) {
      if (!isDescCandidateText(c.text)) continue; // Never pair stray code/relay tags (KO-01, TBREL, DII8P24) as descriptions
      const cdx = c.x - tok.x;
      const cdy = c.y - tok.y;
      const d = Math.hypot(cdx, cdy);

      if (avgDx != null && avgDy != null) {
        if (isVerticalOffset) {
          if (Math.abs(cdy - avgDy) > 65 || Math.abs(cdx - avgDx) > 105) continue;
        } else {
          if (Math.abs(cdy - avgDy) > 18 || Math.abs(cdx - avgDx) > 140) continue;
        }
      } else if (isTable) {
        const yTol = rowBounds ? Math.max(20, rowBounds.height * 0.72) : 20;
        if (Math.abs(cdy) > yTol || cdx < -150 || d > 520) continue;
      } else {
        const sameRow = Math.abs(cdy) <= 18 && cdx >= -150 && d <= 280;
        const sameCol = Math.abs(cdx) <= 95 && Math.abs(cdy) >= 20 && Math.abs(cdy) <= 340;
        const onWire = wireHitIds?.has(c.id);
        if (!sameRow && !sameCol && !onWire) continue;
      }

      // Strongly prefer true column headers (above, high Y, non-SPARE when top label exists)
      const colBonus = rule?.descColX != null && Math.abs(c.x - rule.descColX) < 120 ? -40 : 0;
      const wireBonus = wireHitIds?.has(c.id) ? -45 : 0;
      const dirPenalty = !isTable && avgDx == null && cdy < 0 && !wireHitIds?.has(c.id) ? 340 : 0;
      const spatialDist =
        !isTable && avgDx == null && cdy > 40
          ? Math.abs(cdx) * 2.2 + Math.abs(cdy) * 0.45
          : d;
      const err =
        avgDx != null && avgDy != null
          ? Math.hypot(cdx - avgDx, cdy - avgDy) * 0.95 + d * 0.05 + colBonus
          : spatialDist + colBonus + wireBonus + dirPenalty;

      if (err < bestErr) {
        bestErr = err;
        bestDescTok = c;
      }
    }

    if (avgDx != null && bestDescTok) basis = 'LEARNED_OFFSET';
    else if (wireHitIds?.has(bestDescTok?.id)) basis = 'WIRE_TRACE';
    else if (tok.source === 'ocr' || bestDescTok?.source === 'ocr') basis = 'OCR';

    let descText = bestDescTok ? buildPhraseNear(bestDescTok, nonTermTokens, terminalIds) : '—';
    const corr = model?.corrections?.[`${sheetNum}:${fullKey}`] || model?.corrections?.[fullKey];
    if (corr) {
      fullKey = corr.keyText || fullKey;
      descText = corr.descText || descText;
      basis = 'USER_VERIFIED';
    }

    const finalConf =
      isTrained || corr
        ? 99
        : descText === '—'
        ? 45
        : basis === 'OCR'
        ? Math.min(88, Math.round(score * 90))
        : Math.round(score * 100);

    results.push({
      id: tok.id,
      keyText: fullKey,
      rawText: tok.text,
      descText,
      descId: bestDescTok?.id || null,
      descPt: bestDescTok ? getTextCenter(bestDescTok) : getTextCenter(tok),
      wirePts,
      basis,
      layer: tok.layer,
      sheetNum,
      pt: getTextCenter(tok),
      height: tok.height,
      dx: bestDescTok ? bestDescTok.x - tok.x : 0,
      dy: bestDescTok ? bestDescTok.y - tok.y : 0,
      hasBox: hasNearbyBoxOrCircle(doc, tok, 45),
      confidence: finalConf,
      needsReview: !isTrained && !corr && (finalConf < 92 || descText === '—' || basis === 'OCR'),
      status: isTrained || corr ? 'verified' : 'predicted',
      statusTag: /\bSPARE\b/i.test(descText) ? 'SPARE' : 'ACTIVE',
      prefixUsed: detectedPrefix,
    });
  }

  results.sort((a, b) => a.keyText.localeCompare(b.keyText, undefined, { numeric: true }));
  return results;
}
