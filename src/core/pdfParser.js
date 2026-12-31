/**
 * Vektrym PDF-to-CAD Parser
 * Powered by pdfjs-dist v6 with full vector operator extraction, Form XObjects,
 * graphics state stack, Optional Content Group (/OCG AutoCAD Layer) recovery,
 * embedded text extraction, PDF raster reference rendering for Compare Mode,
 * and an automatic Raster-to-Vector contour tracer fallback for scanned blueprints.
 */

import * as pdfjsLib from 'pdfjs-dist';
import * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs';
import {
  matIdentity,
  matMultiply,
  applyMat,
  matScale,
  sampleCubicBezier,
  isCubicFlat,
  quadBezierAt,
  normalizeHex,
  rgbToHex,
  douglasPeucker,
} from './geometry.js';

// Register bundled PDF.js worker handler so zero external worker fetch is needed
globalThis.pdfjsWorker = pdfjsWorker;
pdfjsLib.GlobalWorkerOptions.workerSrc = `${import.meta.env?.BASE_URL || '/'}pdf.worker.min.mjs`;

const OPS = pdfjsLib.OPS;
const DrawOPS = {
  moveTo: 0,
  lineTo: 1,
  curveTo: 2,
  quadraticCurveTo: 3,
  closePath: 4,
};

/**
 * Load a PDF from ArrayBuffer / Uint8Array.
 * Returns { pdfDoc, numPages, metadata }
 */
export async function loadPdfDocument(data) {
  const bytes = data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
  const loadingTask = pdfjsLib.getDocument({ data: bytes, verbosity: 0 });
  const pdfDoc = await loadingTask.promise;
  let meta = { producer: '', creator: '', title: '' };
  try {
    const info = await pdfDoc.getMetadata();
    if (info?.info) {
      meta.producer = info.info.Producer || '';
      meta.creator = info.info.Creator || '';
      meta.title = info.info.Title || '';
    }
  } catch {
    // ignore missing metadata
  }
  return { pdfDoc, numPages: pdfDoc.numPages, meta };
}

/**
 * Extract vector primitives, OCG layers, text, and reference canvas from a specific PDF page.
 */
export async function parsePdfPage(pdfDoc, pageNum = 1, renderScale = 2.0) {
  const page = await pdfDoc.getPage(pageNum);
  const viewport1 = page.getViewport({ scale: 1.0 });
  const pageWidth = viewport1.width;
  const pageHeight = viewport1.height;

  // Render pixel-accurate reference canvas for Compare Curtain & Diff Mode
  const refViewport = page.getViewport({ scale: renderScale });
  const refCanvas = document.createElement('canvas');
  refCanvas.width = Math.max(1, Math.floor(refViewport.width));
  refCanvas.height = Math.max(1, Math.floor(refViewport.height));
  const refCtx = refCanvas.getContext('2d');
  await page.render({ canvasContext: refCtx, viewport: refViewport }).promise;

  // Read Optional Content Groups (AutoCAD PDF exports encode layers as /OCGs!)
  const ocgNameById = new Map();
  let ocConfig = null;
  let hasOCGLayers = false;
  try {
    ocConfig = await pdfDoc.getOptionalContentConfig();
    if (ocConfig) {
      const registerOrder = (node) => {
        if (!node) return;
        if (Array.isArray(node)) {
          for (const item of node) registerOrder(item);
        } else if (typeof node === 'string' && typeof ocConfig.getGroup === 'function') {
          const g = ocConfig.getGroup(node);
          if (g?.name) {
            ocgNameById.set(node, g.name);
            hasOCGLayers = true;
          }
        }
      };
      if (typeof ocConfig.getOrder === 'function') registerOrder(ocConfig.getOrder());
      if (typeof ocConfig.getGroups === 'function') {
        const groups = ocConfig.getGroups();
        if (groups) {
          for (const [id, g] of Object.entries(groups)) {
            if (g?.name) {
              ocgNameById.set(id, g.name);
              ocgNameById.set(String(g.id || id), g.name);
              hasOCGLayers = true;
            }
          }
        }
      }
    }
  } catch {
    // PDF has no OCGs
  }

  // Extract operator stream
  const opList = await page.getOperatorList();
  const rawEntities = [];

  // Graphics state stack
  const makeState = () => ({
    ctm: matIdentity(),
    lineWidth: 0.72,
    dashArray: [],
    strokeColor: '#1E242B',
    fillColor: '#1E242B',
    fillAlpha: 1,
    strokeAlpha: 1,
    ocgStack: [],
  });

  let state = makeState();
  const stack = [];
  let pendingSubpaths = [];
  let currentSubpath = null;
  let currentHasCurves = false;
  let sawImageXObject = false;

  const currentOCG = () => {
    for (let i = state.ocgStack.length - 1; i >= 0; i--) {
      if (state.ocgStack[i]) return state.ocgStack[i];
    }
    return null;
  };

  const toCadCoord = (x, y) => {
    const p = applyMat(state.ctm, x, y);
    const vp = applyMat(viewport1.transform, p.x, p.y);
    return { x: vp.x, y: pageHeight - vp.y };
  };

  const toCadRaw = (x, y) => {
    const vp = applyMat(viewport1.transform, x, y);
    return { x: vp.x, y: pageHeight - vp.y };
  };

  const classifyDash = (dashArray) => {
    if (!dashArray || dashArray.length === 0) return 'CONTINUOUS';
    if (dashArray.length >= 4) return 'CENTER';
    if (dashArray[0] <= 2.5 && dashArray.length >= 2) return 'DOT';
    return 'DASHED';
  };

  const flushPath = (paintOp) => {
    const isStroke =
      paintOp === OPS.stroke ||
      paintOp === OPS.closeStroke ||
      paintOp === OPS.fillStroke ||
      paintOp === OPS.eoFillStroke ||
      paintOp === OPS.closeFillStroke ||
      paintOp === OPS.closeEOFillStroke;
    const isFill =
      paintOp === OPS.fill ||
      paintOp === OPS.eoFill ||
      paintOp === OPS.fillStroke ||
      paintOp === OPS.eoFillStroke ||
      paintOp === OPS.closeFillStroke ||
      paintOp === OPS.closeEOFillStroke;
    const forceClose =
      paintOp === OPS.closeStroke ||
      paintOp === OPS.closeFillStroke ||
      paintOp === OPS.closeEOFillStroke;

    if (currentSubpath) {
      pendingSubpaths.push(currentSubpath);
      currentSubpath = null;
    }

    if (isStroke || isFill) {
      const scale = matScale(state.ctm) || 1;
      const lwPts = Math.max(0.15, state.lineWidth * scale);
      // Convert pt lineweight to approximate CAD mm (1 pt = 0.3528 mm)
      const lwMm = Math.min(2.0, Math.max(0.09, lwPts * 0.3528));
      const linetype = classifyDash(state.dashArray);
      const ocgLayer = currentOCG();

      for (const sp of pendingSubpaths) {
        if (!sp.points || sp.points.length < 2) continue;
        // Skip full-page background rectangle fills
        const isPageFrame =
          isFill &&
          !isStroke &&
          sp.points.length >= 4 &&
          sp.points.every((p) => p.x <= 4 || p.x >= pageWidth - 4 || p.y <= 4 || p.y >= pageHeight - 4);
        if (isPageFrame) continue;

        const closed = sp.closed || forceClose;
        rawEntities.push({
          type: 'PATH',
          points: sp.points,
          closed,
          hasCurves: sp.hasCurves,
          stroked: isStroke,
          filled: isFill && !isStroke ? true : isFill && sp.points.length >= 3 && closed,
          color: normalizeStrokeForCAD(isStroke ? state.strokeColor : state.fillColor),
          fillColor: state.fillColor,
          lineweight: lwMm,
          linetype,
          ocgLayer,
          opacity: isFill ? Math.min(0.45, state.fillAlpha * 0.32) : state.strokeAlpha,
          sourceKind: 'vector',
        });
      }
    }

    pendingSubpaths = [];
    currentSubpath = null;
    currentHasCurves = false;
  };

  const consumeDrawOPS = (data) => {
    if (!data) return;
    let curPt = { x: 0, y: 0 };
    for (let i = 0; i < data.length; ) {
      const cmd = data[i++];
      switch (cmd) {
        case DrawOPS.moveTo: {
          if (currentSubpath) pendingSubpaths.push(currentSubpath);
          const x = data[i++], y = data[i++];
          curPt = { x, y };
          currentSubpath = { points: [toCadCoord(x, y)], closed: false, hasCurves: false };
          break;
        }
        case DrawOPS.lineTo: {
          const x = data[i++], y = data[i++];
          if (!currentSubpath) currentSubpath = { points: [toCadCoord(curPt.x, curPt.y)], closed: false, hasCurves: false };
          currentSubpath.points.push(toCadCoord(x, y));
          curPt = { x, y };
          break;
        }
        case DrawOPS.curveTo: {
          const x1 = data[i++], y1 = data[i++];
          const x2 = data[i++], y2 = data[i++];
          const x3 = data[i++], y3 = data[i++];
          const p0 = toCadCoord(curPt.x, curPt.y);
          const p1 = toCadCoord(x1, y1);
          const p2 = toCadCoord(x2, y2);
          const p3 = toCadCoord(x3, y3);
          if (!currentSubpath) currentSubpath = { points: [p0], closed: false, hasCurves: false };
          if (isCubicFlat(p0, p1, p2, p3, 0.08)) {
            currentSubpath.points.push(p3);
          } else {
            currentSubpath.hasCurves = true;
            currentHasCurves = true;
            const segs = sampleCubicBezier(p0, p1, p2, p3, 10);
            for (const s of segs) currentSubpath.points.push(s);
          }
          curPt = { x: x3, y: y3 };
          break;
        }
        case DrawOPS.quadraticCurveTo: {
          const x1 = data[i++], y1 = data[i++];
          const x2 = data[i++], y2 = data[i++];
          const p0 = toCadCoord(curPt.x, curPt.y);
          const p1 = toCadCoord(x1, y1);
          const p2 = toCadCoord(x2, y2);
          if (!currentSubpath) currentSubpath = { points: [p0], closed: false, hasCurves: false };
          currentSubpath.hasCurves = true;
          for (let k = 1; k <= 8; k++) {
            currentSubpath.points.push(quadBezierAt(p0, p1, p2, k / 8));
          }
          curPt = { x: x2, y: y2 };
          break;
        }
        case DrawOPS.closePath: {
          if (currentSubpath) {
            currentSubpath.closed = true;
            pendingSubpaths.push(currentSubpath);
            currentSubpath = null;
          }
          break;
        }
        default:
          // Prevent infinite loop on unknown op
          return;
      }
    }
  };

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];

    switch (fn) {
      case OPS.save:
        stack.push({
          ...state,
          ctm: state.ctm.slice(),
          dashArray: state.dashArray.slice(),
          ocgStack: state.ocgStack.slice(),
        });
        break;
      case OPS.restore:
        if (stack.length > 0) state = stack.pop();
        break;
      case OPS.transform:
        if (args && args.length >= 6) {
          state.ctm = matMultiply(state.ctm, args);
        }
        break;
      case OPS.paintFormXObjectBegin:
        stack.push({
          ...state,
          ctm: state.ctm.slice(),
          dashArray: state.dashArray.slice(),
          ocgStack: state.ocgStack.slice(),
        });
        if (args && args[0] && args[0].length >= 6) {
          state.ctm = matMultiply(state.ctm, args[0]);
        }
        break;
      case OPS.paintFormXObjectEnd:
        if (stack.length > 0) state = stack.pop();
        break;
      case OPS.beginMarkedContentProps: {
        const tag = args?.[0];
        const props = args?.[1];
        let layerName = null;
        if (tag === 'OC' && props) {
          if (typeof props === 'string') {
            layerName = ocgNameById.get(props) || props;
          } else if (props.id) {
            const idStr = String(props.id);
            layerName = ocgNameById.get(idStr) || ocConfig?.getGroup?.(idStr)?.name || props.name || null;
          } else if (props.name) {
            layerName = props.name;
          }
          if (layerName) hasOCGLayers = true;
        }
        state.ocgStack.push(layerName);
        break;
      }
      case OPS.beginMarkedContent:
        state.ocgStack.push(null);
        break;
      case OPS.endMarkedContent:
        if (state.ocgStack.length > 0) state.ocgStack.pop();
        break;
      case OPS.setLineWidth:
        if (args?.[0] != null) state.lineWidth = args[0];
        break;
      case OPS.setDash:
        state.dashArray = Array.isArray(args?.[0]) ? args[0].slice() : [];
        break;
      case OPS.setStrokeRGBColor:
        state.strokeColor = normalizeHex(args?.[0] != null ? (args.length >= 3 ? args : args[0]) : '#E8EAEF');
        break;
      case OPS.setFillRGBColor:
        state.fillColor = normalizeHex(args?.[0] != null ? (args.length >= 3 ? args : args[0]) : '#8C95A4');
        break;
      case OPS.setStrokeGray:
        if (args?.[0] != null) {
          const g = Math.round(args[0] * (args[0] <= 1 ? 255 : 1));
          state.strokeColor = rgbToHex(g, g, g);
        }
        break;
      case OPS.setFillGray:
        if (args?.[0] != null) {
          const g = Math.round(args[0] * (args[0] <= 1 ? 255 : 1));
          state.fillColor = rgbToHex(g, g, g);
        }
        break;
      case OPS.setStrokeCMYKColor:
        if (args?.length >= 4) {
          const [c, m, y, k] = args;
          state.strokeColor = rgbToHex(
            255 * (1 - c) * (1 - k),
            255 * (1 - m) * (1 - k),
            255 * (1 - y) * (1 - k)
          );
        }
        break;
      case OPS.setFillCMYKColor:
        if (args?.length >= 4) {
          const [c, m, y, k] = args;
          state.fillColor = rgbToHex(
            255 * (1 - c) * (1 - k),
            255 * (1 - m) * (1 - k),
            255 * (1 - y) * (1 - k)
          );
        }
        break;
      case OPS.setGState:
        if (Array.isArray(args?.[0])) {
          for (const [k, v] of args[0]) {
            if (k === 'ca' && typeof v === 'number') state.fillAlpha = v;
            if (k === 'CA' && typeof v === 'number') state.strokeAlpha = v;
            if (k === 'LW' && typeof v === 'number') state.lineWidth = v;
          }
        }
        break;
      case OPS.constructPath: {
        // pdfjs-dist v6 format: [paintOp, dataArray, minMax]
        const paintOp = args?.[0];
        const dataArr = args?.[1];
        if (dataArr && dataArr[0]) {
          consumeDrawOPS(dataArr[0]);
          if (paintOp !== OPS.clip && paintOp !== OPS.eoClip && paintOp !== OPS.endPath) {
            flushPath(paintOp);
          } else {
            pendingSubpaths = [];
            currentSubpath = null;
          }
        }
        break;
      }
      // Legacy fallback ops
      case OPS.moveTo:
        if (currentSubpath) pendingSubpaths.push(currentSubpath);
        currentSubpath = { points: [toCadCoord(args[0], args[1])], closed: false, hasCurves: false };
        break;
      case OPS.lineTo:
        if (currentSubpath) currentSubpath.points.push(toCadCoord(args[0], args[1]));
        break;
      case OPS.rectangle: {
        const [rx, ry, rw, rh] = args;
        pendingSubpaths.push({
          points: [
            toCadCoord(rx, ry),
            toCadCoord(rx + rw, ry),
            toCadCoord(rx + rw, ry + rh),
            toCadCoord(rx, ry + rh),
          ],
          closed: true,
          hasCurves: false,
        });
        break;
      }
      case OPS.closePath:
        if (currentSubpath) {
          currentSubpath.closed = true;
          pendingSubpaths.push(currentSubpath);
          currentSubpath = null;
        }
        break;
      case OPS.stroke:
      case OPS.closeStroke:
      case OPS.fill:
      case OPS.eoFill:
      case OPS.fillStroke:
      case OPS.eoFillStroke:
      case OPS.closeFillStroke:
      case OPS.closeEOFillStroke:
      case OPS.endPath:
      case OPS.clip:
      case OPS.eoClip:
        flushPath(fn);
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
        sawImageXObject = true;
        break;
      default:
        break;
    }
  }

  // Extract embedded PDF text
  try {
    const tc = await page.getTextContent();
    if (tc?.items) {
      for (const item of tc.items) {
        const str = item.str?.trim();
        if (!str) continue;
        const t = item.transform; // [a, b, c, d, e, f]
        const pos = toCadRaw(t[4], t[5]);
        const dupNative = rawEntities.some(
          (e) => e.type === 'TEXT' && Math.hypot(e.x - pos.x, e.y - pos.y) < 3 && e.text === str
        );
        if (dupNative) continue;
        const height = Math.max(4, Math.hypot(t[2], t[3]) || item.height || 8);
        const rotation = Math.atan2(t[1], t[0]);
        rawEntities.push({
          type: 'TEXT',
          text: str,
          x: pos.x,
          y: pos.y,
          height,
          rotation,
          color: '#D8C79B',
          lineweight: 0.15,
          ocgLayer: hasOCGLayers ? 'A-ANNO' : null,
          sourceKind: 'text',
        });
      }
    }
  } catch {
    // ignore text extraction issues
  }

  // Extract AutoCAD SHX Text annotations (exported by AutoCAD DWG-to-PDF as PDF comments/annotations)
  try {
    const annots = await page.getAnnotations();
    const isRot90 = page.rotate === 90 || page.rotate === 270;
    for (const a of annots || []) {
      const str = (a.contentsObj?.str || a.contents || '').trim();
      if (!str) continue;
      const rect = a.rect;
      if (!rect || rect.length < 4) continue;
      const ax = (rect[0] + rect[2]) * 0.5;
      const ay = (rect[1] + rect[3]) * 0.5;
      const pos = toCadRaw(ax, ay);
      const rawH = isRot90 ? Math.abs(rect[2] - rect[0]) : Math.abs(rect[3] - rect[1]);
      const height = Math.max(6, rawH * 0.72);
      const dup = rawEntities.some(
        (e) =>
          e.type === 'TEXT' &&
          Math.hypot(e.x - pos.x, e.y - pos.y) < 10 &&
          e.text.toUpperCase() === str.toUpperCase()
      );
      if (dup) continue;
      rawEntities.push({
        type: 'TEXT',
        text: str,
        x: pos.x,
        y: pos.y,
        height,
        rotation: 0,
        color: '#D8C79B',
        lineweight: 0.15,
        ocgLayer: hasOCGLayers ? 'A-ANNO-SHX' : null,
        sourceKind: 'shx-annot',
      });
    }
  } catch {
    // ignore annotation extraction issues
  }

  // Also run Raster-to-Vector fallback automatically if PDF has zero/few vectors and contains an image!
  let extractionMode = 'VECTOR';
  const vectorCount = rawEntities.filter((e) => e.type === 'PATH').length;
  if (vectorCount < 6 && sawImageXObject) {
    const traced = vectorizeCanvas(refCanvas, pageWidth, pageHeight);
    rawEntities.push(...traced);
    extractionMode = 'RASTER_TRACE';
  }

  return {
    rawEntities,
    pageWidth,
    pageHeight,
    refCanvas,
    hasOCGLayers,
    extractionMode,
  };
}

/**
 * Normalize very dark PDF pen colors (black ink on white paper) for crisp CAD dark-theme visibility,
 * while retaining true chromatic AutoCAD colors (cyan, green, amber, red, etc.).
 */
function normalizeStrokeForCAD(hex) {
  const h = (hex || '#1E242B').toUpperCase();
  const r = parseInt(h.slice(1, 3), 16) || 0;
  const g = parseInt(h.slice(3, 5), 16) || 0;
  const b = parseInt(h.slice(5, 7), 16) || 0;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = Math.max(r, g, b) - Math.min(r, g, b);
  if (lum < 48 && sat < 24) return '#E8ECF2';
  return h;
}

/**
 * In-browser Raster-to-Vector fallback for scanned blueprint PDFs.
 * Uses adaptive luminance edge detection + contour tracing + Douglas-Peucker simplification.
 */
export function vectorizeCanvas(canvas, pageWidth, pageHeight) {
  const w = Math.min(canvas.width, 480);
  const h = Math.max(1, Math.round((canvas.height / canvas.width) * w));
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d');
  ctx.drawImage(canvas, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h).data;

  // Compute binary dark-ink mask
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const lum = 0.299 * img[i * 4] + 0.587 * img[i * 4 + 1] + 0.114 * img[i * 4 + 2];
    mask[i] = lum < 165 ? 1 : 0;
  }

  // Extract boundary pixels
  const visited = new Uint8Array(w * h);
  const sx = pageWidth / w;
  const sy = pageHeight / h;
  const out = [];

  const isEdge = (x, y) => {
    if (!mask[y * w + x]) return false;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return true;
    return !mask[(y - 1) * w + x] || !mask[(y + 1) * w + x] || !mask[y * w + (x - 1)] || !mask[y * w + (x + 1)];
  };

  const dirs = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (visited[idx] || !isEdge(x, y)) continue;
      const chain = [];
      let cx = x, cy = y;
      let guard = 0;
      while (guard++ < 400) {
        visited[cy * w + cx] = 1;
        chain.push({ x: cx * sx, y: (h - cy) * sy });
        let found = false;
        for (const [dx, dy] of dirs) {
          const nx = cx + dx, ny = cy + dy;
          if (nx <= 0 || ny <= 0 || nx >= w - 1 || ny >= h - 1) continue;
          const nidx = ny * w + nx;
          if (!visited[nidx] && isEdge(nx, ny)) {
            cx = nx; cy = ny;
            found = true;
            break;
          }
        }
        if (!found) break;
      }
      if (chain.length >= 6) {
        const simp = douglasPeucker(chain, Math.max(sx, sy) * 1.1);
        if (simp.length >= 2) {
          out.push({
            type: 'PATH',
            points: simp,
            closed: false,
            hasCurves: false,
            stroked: true,
            filled: false,
            color: '#E8ECF2',
            lineweight: 0.25,
            linetype: 'CONTINUOUS',
            ocgLayer: 'TRACED-VECTOR',
            sourceKind: 'raster',
          });
        }
      }
    }
  }
  return out;
}
