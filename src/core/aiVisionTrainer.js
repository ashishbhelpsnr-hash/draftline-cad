/**
 * Vektrym Local AI Vision & Few-Shot Pattern Trainer
 * Learns from user-demonstrated drawing examples (text/symbol + spatial context),
 * searches the drawing for remaining matches, and self-trains from ✓ / ✕ feedback.
 * Persists trained models locally in localStorage.
 */

import { dist } from './geometry.js';

const STORAGE_KEY = 'vektrym.visionModels.v1';

/**
 * Convert a text string into a structural token signature, e.g.:
 * "TB1-04" -> "AA0-00", "X12:3" -> "A00:0", "MTR_01" -> "AAA_00"
 */
export function getTokenSignature(str) {
  return (str || '')
    .trim()
    .replace(/[A-Z]/g, 'A')
    .replace(/[a-z]/g, 'a')
    .replace(/[0-9]/g, '0');
}

/**
 * Coarse case-insensitive pattern family (collapses run lengths of digits/letters):
 * "tb11 11a" and "TB12-04B" -> "L+0+ 0+L+" / "L+0+-0+L+"
 */
export function getPatternFamily(str) {
  return (str || '')
    .trim()
    .replace(/[A-Za-z]+/g, 'L+')
    .replace(/[0-9]+/g, '0+');
}

function getTextCenter(e) {
  return { x: e.x ?? 0, y: e.y ?? 0 };
}

function collectMultiLineDescription(anchorText, allTexts, excludeSigs) {
  const base = anchorText.text.trim();
  const ax = anchorText.x ?? 0;
  const ay = anchorText.y ?? 0;
  const lh = Math.max(8, anchorText.height || 10);
  const parts = [{ y: ay, text: base }];
  for (const cand of allTexts) {
    if (cand.id === anchorText.id) continue;
    const ct = cand.text.trim();
    if (!ct || excludeSigs.has(getTokenSignature(ct))) continue;
    const dy = (cand.y ?? 0) - ay;
    const dx = Math.abs((cand.x ?? 0) - ax);
    if (dy > 0 && dy <= lh * 2.2 && dx <= lh * 6) {
      parts.push({ y: cand.y ?? 0, text: ct });
    }
  }
  parts.sort((a, b) => a.y - b.y);
  return parts.map((p) => p.text).join(' ');
}

function hasNearbyBoxOrCircle(doc, pt, radius = 45) {
  for (const e of doc?.entities || []) {
    if (e.type === 'CIRCLE') {
      if (dist(pt, { x: e.cx, y: e.cy }) <= (e.r || 0) + radius) return true;
    } else if (e.type === 'LWPOLYLINE' && e.points?.length >= 3) {
      const p0 = e.points[0];
      if (dist(pt, p0) <= radius * 2.2) return true;
    } else if (e.type === 'LINE') {
      const mid = { x: (e.x1 + e.x2) * 0.5, y: (e.y1 + e.y2) * 0.5 };
      if (dist(pt, mid) <= radius) return true;
    }
  }
  return false;
}

export function createDefaultVisionModel(name = 'Terminal Numbers & Descriptions') {
  return {
    id: `vm_${Date.now()}`,
    name,
    version: 1,
    positives: [], // { keyText, descText, sig, family, layer, height, dx, dy, hasBox }
    negatives: [], // { keyText, sig, family, layer }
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
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {
    // ignore storage errors
  }
  return [createDefaultVisionModel()];
}

export function saveVisionModels(models) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(models));
  } catch {
    // ignore storage errors
  }
}

/**
 * Add a positive or negative example and adapt model weights (self-training).
 */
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

  if (isPositive) {
    // Avoid exact duplicate keyText in positives
    const exists = model.positives.some((p) => p.keyText === keyText);
    if (!exists) {
      model.positives.push({
        keyText,
        descText: (example.descText || '').trim(),
        sig,
        family,
        layer,
        height,
        dx,
        dy,
        hasBox,
      });
    }
    // Remove from negatives if user corrected it
    model.negatives = model.negatives.filter((n) => n.keyText !== keyText);
    // Boost weights for consistent features across positives
    if (model.positives.length >= 2) {
      const layersSame = model.positives.every((p) => p.layer === layer);
      const famSame = model.positives.every((p) => p.family === family);
      if (layersSame) model.weights.layerMatch = Math.min(0.30, model.weights.layerMatch + 0.03);
      if (famSame) model.weights.familyMatch = Math.min(0.35, model.weights.familyMatch + 0.03);
    }
  } else {
    if (!model.negatives.some((n) => n.keyText === keyText)) {
      model.negatives.push({ keyText, sig, family, layer });
    }
    model.positives = model.positives.filter((p) => p.keyText !== keyText);
    // Re-normalize slightly to favor stricter signature/layer matching
    model.weights.sigMatch = Math.min(0.50, model.weights.sigMatch + 0.04);
  }

  // Normalize weights to sum to 1
  const sum = Object.values(model.weights).reduce((a, b) => a + b, 0) || 1;
  for (const k of Object.keys(model.weights)) {
    model.weights[k] = Number((model.weights[k] / sum).toFixed(4));
  }

  model.version = (model.version || 1) + 1;
  model.updatedAt = Date.now();
  return model;
}

/**
 * Search the drawing using the trained Vision model and pair each detected key
 * with its associated description using the learned spatial (dx, dy) offset.
 */
export function findMatchesWithVisionModel(model, doc) {
  const texts = (doc?.entities || []).filter((e) => e.type === 'TEXT' && (e.text || '').trim());
  if (!model?.positives?.length || texts.length === 0) return [];

  const posList = model.positives;
  const negSet = new Set(model.negatives.map((n) => n.keyText));
  const negSigs = new Set(model.negatives.map((n) => n.sig));
  const posSigs = new Set(posList.map((p) => p.sig));
  const posFams = new Set(posList.map((p) => p.family));
  const posLayers = new Set(posList.map((p) => p.layer));
  const avgHeight = posList.reduce((a, p) => a + (p.height || 10), 0) / posList.length;

  // Learned spatial offset from key -> description (from positives that have a descText)
  const descPos = posList.filter((p) => p.descText && (Math.abs(p.dx) > 0.1 || Math.abs(p.dy) > 0.1));
  const avgDx = descPos.length ? descPos.reduce((a, p) => a + p.dx, 0) / descPos.length : null;
  const avgDy = descPos.length ? descPos.reduce((a, p) => a + p.dy, 0) / descPos.length : null;
  const expectedDist = avgDx != null ? Math.hypot(avgDx, avgDy) : 120;

  const results = [];
  const w = model.weights;

  for (const t of texts) {
    const raw = t.text.trim();
    if (negSet.has(raw)) continue;

    const sig = getTokenSignature(raw);
    const fam = getPatternFamily(raw);
    const pt = getTextCenter(t);
    const tHeight = t.height || 10;

    let score = 0;
    if (posSigs.has(sig)) score += w.sigMatch;
    else if (posFams.has(fam)) score += w.familyMatch * 0.9;

    if (posFams.has(fam)) score += w.familyMatch;
    if (posLayers.has(t.layer || '0')) score += w.layerMatch;

    const hRatio = Math.min(tHeight, avgHeight) / Math.max(tHeight, avgHeight, 1);
    if (hRatio >= 0.65) score += w.heightMatch * hRatio;

    const hasBox = hasNearbyBoxOrCircle(doc, pt, 45);
    if (hasBox) score += w.boxContext;

    // Penalize if exact signature was marked wrong and not in positives
    if (negSigs.has(sig) && !posSigs.has(sig)) score *= 0.45;

    // Must at least resemble the token family or signature, or be a verified positive
    const isTrainedPositive = posList.some((p) => p.keyText === raw);
    if (!isTrainedPositive && !posFams.has(fam) && !posSigs.has(sig) && score < 0.45) continue;
    if (score < 0.35 && !isTrainedPositive) continue;

    // Find best associated description text near learned (dx, dy) offset
    const maxDescDist = Math.max(500, (doc?.pageWidth || 842) * 0.45, expectedDist * 2.8);
    let bestDesc = null;
    let bestDescErr = Infinity;
    for (const cand of texts) {
      if (cand.id === t.id) continue;
      const cText = cand.text.trim();
      // Skip things that look like another terminal key if we already know the key family
      if (posSigs.has(getTokenSignature(cText)) || posFams.has(getPatternFamily(cText))) continue;
      const cpt = getTextCenter(cand);
      const cdx = cpt.x - pt.x;
      const cdy = cpt.y - pt.y;
      const d = Math.hypot(cdx, cdy);
      if (d > maxDescDist) continue;

      let err = d;
      if (avgDx != null && avgDy != null) {
        err = Math.hypot(cdx - avgDx, cdy - avgDy);
      }
      if (err < bestDescErr) {
        bestDescErr = err;
        bestDesc = cand;
      }
    }

    const fullDesc = bestDesc ? collectMultiLineDescription(bestDesc, texts, posSigs) : '—';
    const confidence = Math.min(99, Math.round(score * 100));
    results.push({
      id: t.id,
      keyText: raw,
      descText: fullDesc,
      descId: bestDesc?.id || null,
      layer: t.layer || '0',
      pt,
      height: tHeight,
      dx: bestDesc ? getTextCenter(bestDesc).x - pt.x : 0,
      dy: bestDesc ? getTextCenter(bestDesc).y - pt.y : 0,
      hasBox,
      confidence,
      status: isTrainedPositive ? 'verified' : 'predicted',
    });
  }

  // Sort: verified or highest confidence first, then natural alphanumeric order
  results.sort((a, b) => b.confidence - a.confidence || a.keyText.localeCompare(b.keyText, undefined, { numeric: true }));
  return results;
}
