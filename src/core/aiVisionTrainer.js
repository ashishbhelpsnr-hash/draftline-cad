/**
 * Vektrym Local AI Vision & Hybrid Terminal Extraction Engine
 * Combines native PDF vector text + offline Tesseract.js OCR (for AutoCAD SHX stroke fonts)
 * + optional Vision AI API key, with few-shot self-training (✓ / ✕ / Inline Edit).
 */

import { dist } from './geometry.js';

const STORAGE_KEY = 'vektrym.visionModels.v2';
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

export function getTokenSignature(str) {
  return (str || '')
    .trim()
    .replace(/[A-Z]/g, 'A')
    .replace(/[a-z]/g, 'a')
    .replace(/[0-9]/g, '0');
}

export function getPatternFamily(str) {
  return (str || '')
    .trim()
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
 * Run offline Tesseract OCR on a rendered sheet canvas and map words into PDF world coords.
 */
export async function runSheetOcr(canvas, pageWidth, pageHeight) {
  if (!canvas) return [];
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(canvas);
  const ph = pageHeight || canvas.height;
  const scaleX = (pageWidth || canvas.width) / canvas.width;
  const scaleY = ph / canvas.height;
  const words = [];
  for (const w of data?.words || []) {
    const txt = (w.text || '').trim();
    if (!txt || (w.confidence || 0) < 20) continue;
    if (/^[^A-Za-z0-9]+$/.test(txt)) continue;
    const bx = w.bbox || {};
    const x = ((bx.x0 ?? 0) + (bx.x1 ?? 0)) * 0.5 * scaleX;
    const y = ph - ((bx.y0 ?? 0) + (bx.y1 ?? 0)) * 0.5 * scaleY;
    const h = Math.max(6, ((bx.y1 ?? 10) - (bx.y0 ?? 0)) * scaleY);
    words.push({
      id: `ocr_${words.length}`,
      text: txt,
      x,
      y,
      height: h,
      layer: 'OCR-SHX',
      source: 'ocr',
      confidence: Math.round(w.confidence || 70),
    });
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
Return ONLY a JSON array of objects with keys: "terminal" (e.g. "TBOP1-01", "TBF-31", "TB11-31A" — write paired terminals on separate rows with the same description), "description" (e.g. "DEWATERING PUMP-A CMD OFF/ON", "SPARE", "LP AIR COMPRESSOR-1 ON", "TAIL RACE LEVEL SENSOR"), and "status" ("SPARE" or "ACTIVE").`;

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
      statusTag: /spare/i.test(String(it.status || it.description || '')) ? 'SPARE' : 'ACTIVE',
      confidence: 96,
      status: 'predicted',
    }));
}

/**
 * Detect Terminal Block prefix (e.g. TBF, TBOP1, TB11) from title block (=CMP-TBF) or body text/OCR.
 */
export function detectSheetTbPrefix(doc, ocrWords = []) {
  const all = [...(doc?.entities || []).filter((e) => e.type === 'TEXT'), ...ocrWords];
  for (const t of all) {
    const s = (t.text || '').trim();
    const cmp = s.match(/=CMP-([A-Z0-9_-]+)/i);
    if (cmp) return cmp[1].toUpperCase();
  }
  const tbCounts = new Map();
  for (const t of all) {
    const s = (t.text || '').trim().toUpperCase();
    const m = s.match(/\b(TB[A-Z0-9]{1,6})\b/);
    if (m && !/^TB(REL|FPS|UB)$/i.test(m[1])) {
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
    corrections: {}, // originalKey -> { keyText, descText }
    sheetPrefixes: {}, // sheetNum -> 'TBOP1'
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
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [createDefaultVisionModel()];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map((m) => ({
        ...createDefaultVisionModel(m.name),
        ...m,
        corrections: m.corrections || {},
        sheetPrefixes: m.sheetPrefixes || {},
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
  const keyText = (example.keyText || '').trim();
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
      descText: (example.descText || '').trim(),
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
  } else {
    if (!model.negatives.some((n) => n.keyText === keyText)) {
      model.negatives.push({ keyText, sig, family, layer });
    }
    model.positives = model.positives.filter((p) => p.keyText !== keyText);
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

/**
 * Merge native PDF TEXT entities and OCR words, deduplicating overlapping words.
 */
function mergePdfAndOcrTokens(doc, ocrWords = []) {
  const native = (doc?.entities || [])
    .filter((e) => e.type === 'TEXT' && (e.text || '').trim())
    .map((e) => ({
      id: e.id,
      text: e.text.trim(),
      x: e.x ?? 0,
      y: e.y ?? 0,
      height: e.height || 10,
      layer: e.layer || '0',
      source: 'pdf',
    }));

  const merged = [...native];
  for (const ow of ocrWords) {
    const dup = native.some(
      (n) => Math.hypot(n.x - ow.x, n.y - ow.y) < 18 && n.text.toLowerCase() === ow.text.toLowerCase()
    );
    if (!dup) merged.push(ow);
  }
  return merged;
}

/**
 * Group nearby horizontal/vertical words into readable phrases (e.g., "DEWATERING PUMP-A CMD OFF/ON").
 */
function buildPhraseNear(anchor, allTokens, excludeIds) {
  const ax = anchor.x;
  const ay = anchor.y;
  const lh = Math.max(8, anchor.height || 10);
  const lineTokens = allTokens.filter(
    (t) =>
      !excludeIds.has(t.id) &&
      Math.abs(t.y - ay) <= 5 &&
      t.x >= ax - 40 &&
      t.x <= ax + 240
  );
  lineTokens.sort((a, b) => a.x - b.x);
  // Keep only the contiguous word cluster containing anchor (split if horizontal gap > 65pt)
  const aIdx = Math.max(0, lineTokens.findIndex((t) => t.id === anchor.id));
  let start = aIdx;
  while (start > 0 && lineTokens[start].x - lineTokens[start - 1].x <= 80) start--;
  let end = aIdx;
  while (end < lineTokens.length - 1 && lineTokens[end + 1].x - lineTokens[end].x <= 80) end++;
  const clusterLine = lineTokens.slice(start, end + 1);

  const lines = [];
  const lineStr = clusterLine.map((t) => t.text).join(' ');
  // Check if anchor is line 2 (e.g. "OFF/ON CMD", "FAULTS") with a tightly-paired header line 6-14pt directly above
  const above =
    lineStr.length <= 18
      ? allTokens.filter(
          (t) =>
            !excludeIds.has(t.id) &&
            t.y - ay > 5 &&
            t.y - ay <= 14 &&
            t.x >= ax - 40 &&
            t.x <= ax + 240
        )
      : [];
  if (above.length) {
    above.sort((a, b) => a.x - b.x);
    lines.push(above);
  }

  lines.push(clusterLine);

  // Check at most 1 wrapped continuation line directly below (decreasing Y in CAD coords)
  const below = allTokens.filter(
    (t) =>
      !excludeIds.has(t.id) &&
      ay - t.y > 5 &&
      ay - t.y <= 19 &&
      t.x >= ax - 35 &&
      t.x <= ax + 85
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

function isTitleBlockBoilerplate(str, x, y, pageW, pageH) {
  const ph = pageH || 842;
  const pw = pageW || 1191;
  const s = str.trim();
  // CAD coords: y=0 is bottom (title block), y=pageH is top (border header)
  if (y < ph * 0.165) return true;
  if (y > ph - 36 || x < 55 || x > pw * 0.95) return true;
  if (/^\(?\d+_\d+\)?$/.test(s)) return true; // Sheet cross-references like (2_01), 6_10, 6_11
  return /^(DIMENSIONS|ARE|IN|mm\)|FIRST|ANGLE|PROJECTION|DRG\.|SHEET|SHEETS|BHARAT|HEAVY|ELECTRICALS|LIMITED\.?|ELECTRONICS|DIVISION,?|BANGALORE|APPROVED|CHECKED|DRAWN|DATE|SIGN|NAME|TITLE:|SIZE|A3|COPYRIGHT|REV\.?|ALTERED|LIST|OF|TERMINALS|=RP-TBOP1|SHT\.?REF\.?|EXTERNAL|PARTICULARS|TB|TERMINAL|MODULE|DESCRIPTION|TO)$/i.test(
    s
  );
}

function looksLikeTerminalPin(str) {
  const s = str.trim();
  if (/^TB[A-Z0-9-]{1,10}$/i.test(s)) return true;
  if (/^\d{2}[A-H]?$/i.test(s)) return true; // 01..99, 11A, 31A, 31B
  if (/^\d{1,2}[A-H]$/i.test(s)) return true; // 1A, 11A
  return false;
}

/**
 * Run offline OCR on a small cropped region around a clicked point (for SHX vector-stroke picking).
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
  const { data } = await worker.recognize(off);
  return (data?.text || '').replace(/\s+/g, ' ').trim();
}

/**
 * Locate where a user-typed/edited description appears on the sheet (PDF or OCR)
 * relative to anchorPt so the model learns the true (dx, dy) spatial offset.
 */
export function findDescriptionLocation(descText, anchorPt, doc, ocrWords = []) {
  if (!descText || !anchorPt) return null;
  const allTokens = mergePdfAndOcrTokens(doc, ocrWords);
  if (!allTokens.length) return null;

  const targetWords = descText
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
    // Check if this token matches any target word
    const directHit = targetWords.some((w) => tUpper === w || tUpper.includes(w) || (tUpper.length >= 3 && w.includes(tUpper)));
    if (!directHit) continue;

    // Gather nearby words on the same/next line to score phrase overlap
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
    // Prefer high word overlap, then closer to anchorPt (important for repeated labels like SPARE)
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

/**
 * Hybrid search: finds terminal numbers (via trained Vision examples + structural terminal pin rules + OCR)
 * and pairs each individual terminal with its associated signal description using learned spatial (dx, dy) offset.
 */
export function findMatchesWithVisionModel(model, doc, ocrWords = [], sheetNum = 1) {
  const allTokens = mergePdfAndOcrTokens(doc, ocrWords);
  if (allTokens.length === 0) return [];

  const pageW = doc?.pageWidth || 1191;
  const pageH = doc?.pageHeight || 842;
  const overridePrefix = model?.sheetPrefixes?.[sheetNum];
  const detectedPrefix = overridePrefix || detectSheetTbPrefix(doc, ocrWords);

  const posList = model?.positives || [];
  const negSet = new Set((model?.negatives || []).map((n) => n.keyText));
  const posSigs = new Set(posList.map((p) => p.sig));
  const posFams = new Set(posList.map((p) => p.family));
  const posLayers = new Set(posList.map((p) => p.layer));
  const w = model?.weights || createDefaultVisionModel().weights;

  // Learned spatial offset (dx, dy) from terminal -> description (strictly per-sheet so layouts never cross-pollute)
  const offsetPos = posList.filter(
    (p) => (p.sheetNum || 1) === sheetNum && p.descText && (Math.abs(p.dx) > 1 || Math.abs(p.dy) > 1)
  );
  const avgDx = offsetPos.length ? offsetPos.reduce((a, p) => a + p.dx, 0) / offsetPos.length : null;
  const avgDy = offsetPos.length ? offsetPos.reduce((a, p) => a + p.dy, 0) / offsetPos.length : null;
  const isVerticalOffset = avgDy != null && Math.abs(avgDy) > 40;

  // Detect whether this sheet is a Terminal List (vertical columns of terminals) or a Schematic (horizontal row of terminals)
  const isTerminalListSheet = allTokens.some((t) =>
    /^(LIST OF TERMINALS|EXTERNAL|PARTICULARS|SHT\.?REF\.?|TERMINAL)$/i.test(t.text.trim())
  );

  const terminalTokens = [];
  const terminalIds = new Set();

  for (const tok of allTokens) {
    if (isTitleBlockBoilerplate(tok.text, tok.x, tok.y, pageW, pageH)) continue;
    if (negSet.has(tok.text)) continue;

    const sig = getTokenSignature(tok.text);
    const fam = getPatternFamily(tok.text);
    const isTrained = posList.some((p) => p.keyText === tok.text);
    const matchesTrained = posSigs.has(sig) || posFams.has(fam);
    const isPin = looksLikeTerminalPin(tok.text);

    if (!isTrained && !matchesTrained && !isPin) continue;

    let score = 0.55;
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

  // Skip bare TB block header (e.g. "TB14") when individual pins also exist
  const filteredTerminals =
    terminalTokens.length > 1 && detectedPrefix
      ? terminalTokens.filter(({ tok }) => tok.text.trim().toUpperCase() !== detectedPrefix)
      : terminalTokens;

  // Expand grouped sub-pins (e.g. "11" + vertical sub-pins "A".."H" -> "11A".."11H")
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
      // Find next lower 2-digit group number in the same column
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
        for (let i = 0; i < children.length; i++) {
          const ch = children[i];
          const L = ch.text.trim().toUpperCase();
          terminalIds.add(ch.id);
          const next = children[i + 1];
          const nextL = next?.text.trim().toUpperCase();
          const grp = tok.text.trim();
          if (pairMap[L] && nextL === pairMap[L]) {
            terminalIds.add(next.id);
            expandedTerminals.push({
              ...item,
              tok: { ...ch, text: `${grp}${L},${nextL}`, altPt: { x: next.x, y: next.y } },
            });
            i++;
          } else {
            expandedTerminals.push({
              ...item,
              tok: { ...ch, text: `${grp}${L}` },
            });
          }
        }
        continue;
      }
    }
    expandedTerminals.push(item);
  }

  const results = [];
  const seenKeyPts = new Map();

  for (const { tok, score, isTrained } of expandedTerminals) {
    let fullKey = tok.text.toUpperCase();
    if (!/^TB/i.test(fullKey) && detectedPrefix) {
      fullKey = `${detectedPrefix}-${fullKey}`;
    }
    if (negSet.has(fullKey)) continue;
    const prevPts = seenKeyPts.get(`${sheetNum}:${fullKey}`) || [];
    if (prevPts.some((p) => Math.hypot(p.x - tok.x, p.y - tok.y) < 40)) continue;
    prevPts.push({ x: tok.x, y: tok.y });
    seenKeyPts.set(`${sheetNum}:${fullKey}`, prevPts);

    // Find best non-terminal description token using learned (avgDx, avgDy) spatial vector when available,
    // constrained to the local row/neighborhood so blank terminals don't steal distant rows or other columns.
    const nonTermTokens = allTokens.filter(
      (c) => !terminalIds.has(c.id) && !isTitleBlockBoilerplate(c.text, c.x, c.y, pageW, pageH) && c.text.length >= 2
    );
    let bestDescTok = null;
    let bestErr = Infinity;
    for (const c of nonTermTokens) {
      const cdx = c.x - tok.x;
      const cdy = c.y - tok.y;
      const d = Math.hypot(cdx, cdy);
      if (avgDx != null && avgDy != null) {
        if (isVerticalOffset) {
          if (Math.abs(cdy - avgDy) > 65 || Math.abs(cdx - avgDx) > 105) continue;
        } else {
          if (Math.abs(cdy - avgDy) > 18 || Math.abs(cdx - avgDx) > 140) continue;
        }
      } else if (isTerminalListSheet) {
        if (Math.abs(cdy) > 18 || cdx < -150 || d > 520) continue;
      } else {
        // Schematic sheet: match either same-row label OR vertical column header above/below
        const sameRow = Math.abs(cdy) <= 18 && cdx >= -150 && d <= 280;
        const sameCol = Math.abs(cdx) <= 95 && Math.abs(cdy) >= 20 && Math.abs(cdy) <= 320;
        if (!sameRow && !sameCol) continue;
      }
      const txt = c.text.trim();
      const isCodeTag = /^(FC|TB|KO|CH|K|R|S|X|M)\b[-.\d]*$/i.test(txt) || /^TBREL/i.test(txt);
      const isDescWord = /[A-Za-z]{4,}/.test(txt) && !isCodeTag;
      const wordPenalty = isDescWord ? 0 : 600;
      const dirPenalty = !isTerminalListSheet && avgDx == null && cdy < 0 ? 320 : 0; // prefer header above on schematics
      const err =
        avgDx != null && avgDy != null
          ? Math.hypot(cdx - avgDx, cdy - avgDy) * 0.95 + d * 0.05 + wordPenalty
          : d + wordPenalty + dirPenalty;
      if (err < bestErr) {
        bestErr = err;
        bestDescTok = c;
      }
    }

    let descText = bestDescTok ? buildPhraseNear(bestDescTok, nonTermTokens, terminalIds) : '—';
    const corr = model?.corrections?.[fullKey];
    if (corr) {
      fullKey = corr.keyText || fullKey;
      descText = corr.descText || descText;
    }

    const statusTag = /\bSPARE\b/i.test(descText) ? 'SPARE' : 'ACTIVE';
    results.push({
      id: tok.id,
      keyText: fullKey,
      rawText: tok.text,
      descText,
      descId: bestDescTok?.id || null,
      layer: tok.layer,
      sheetNum,
      pt: getTextCenter(tok),
      height: tok.height,
      dx: bestDescTok ? bestDescTok.x - tok.x : 0,
      dy: bestDescTok ? bestDescTok.y - tok.y : 0,
      hasBox: hasNearbyBoxOrCircle(doc, tok, 45),
      confidence: Math.round(score * 100),
      status: isTrained || corr ? 'verified' : 'predicted',
      statusTag,
      prefixUsed: detectedPrefix,
    });
  }

  results.sort((a, b) => a.keyText.localeCompare(b.keyText, undefined, { numeric: true }));
  return results;
}
