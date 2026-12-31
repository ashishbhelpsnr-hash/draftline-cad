/**
 * Vektrym High-DPI 2D CAD Viewport
 * - Smooth pan/zoom with zoom-to-cursor
 * - Architectural dual-scale adaptive grid
 * - Full OSNAP engine (Endpoint, Midpoint, Center, Quadrant, Intersection)
 * - Window (L->R) vs Crossing (R->L) marquee selection
 * - Interactive Compare Mode: draggable split-curtain slider + PDF opacity + Deviation Diff Heatmap
 * - Crisp live rubber-band previews for drawing, modifying, measuring, and scale calibration
 */

import {
  getDocumentBBox,
  getEntityBBox,
  resolveEntityStyle,
  hitTestEntity,
  UNITS,
} from '../core/cadModel.js';
import {
  bboxIntersects,
  bboxContains,
  normalizeAngle,
  pointToSegment,
  TAU,
} from '../core/geometry.js';

export class Viewport2D {
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cb = callbacks;

    this.doc = null;
    this.refCanvas = null; // Rendered original PDF page for Compare Mode
    this.selectedIds = new Set();
    this.hoveredId = null;

    // Camera state (world coords -> screen coords: sx = (wx - camX) * zoom + w/2)
    this.camX = 0;
    this.camY = 0;
    this.zoom = 1;

    // Modes & toggles
    this.theme = 'dark';       // 'dark' | 'light'
    this.viewMode = '2d';      // '2d' | 'compare'
    this.compareStyle = 'curtain'; // 'curtain' | 'blend' | 'diff'
    this.curtainPos = 0.5;     // 0..1 screen fraction
    this.pdfOpacity = 0.48;
    this.showGrid = true;
    this.showLineweights = true;
    this.showZones = false;
    this.osnap = true;
    this.ortho = false;
    this.polar = false;
    this.gridSnap = false;

    // Pointer / Interaction state
    this.width = 1;
    this.height = 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.mouseScreen = { x: 0, y: 0 };
    this.mouseWorld = { x: 0, y: 0 };
    this.activeSnap = null;
    this.isPanning = false;
    this.isDraggingCurtain = false;
    this.spaceDown = false;
    this.panStart = { x: 0, y: 0, camX: 0, camY: 0 };
    this.marquee = null; // { startScreen, curScreen }
    this.preview = null; // transient tool preview geometry
    this.visionTethers = []; // AI extraction verification tethers [{ id, pt, descPt, keyText, descText, status, confidence, needsReview }]
    this.activeTetherId = null;
    this.dirty = true;

    this._bindEvents();
    this.resize();
    this._loop();
  }

  setDocument(doc, refCanvas = null, fit = true) {
    this.doc = doc;
    this.refCanvas = refCanvas;
    if (fit) this.zoomExtents();
    this.requestRender();
  }

  setVisionTethers(tethers = [], activeId = null) {
    this.visionTethers = Array.isArray(tethers) ? tethers : [];
    this.activeTetherId = activeId;
    this.requestRender();
  }

  focusBounds(pt1, pt2 = null) {
    if (!pt1) return;
    const sf = this.doc?.scaleFactor || 1;
    const p1 = { x: pt1.x * sf, y: pt1.y * sf };
    const p2 = pt2 ? { x: pt2.x * sf, y: pt2.y * sf } : p1;
    this.camX = (p1.x + p2.x) * 0.5;
    this.camY = (p1.y + p2.y) * 0.5;
    const spanX = Math.max(180 * sf, Math.abs(p2.x - p1.x) * 1.85);
    const spanY = Math.max(130 * sf, Math.abs(p2.y - p1.y) * 1.85);
    const targetZoom = Math.min((this.width * 0.72) / spanX, (this.height * 0.72) / spanY);
    this.zoom = Math.max(0.25, Math.min(4.5, targetZoom));
    this.requestRender();
  }

  setTheme(theme) {
    this.theme = theme;
    this.requestRender();
  }

  requestRender() {
    this.dirty = true;
  }

  resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect) return;
    this.width = Math.max(1, rect.width);
    this.height = Math.max(1, rect.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.requestRender();
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.camX) * this.zoom + this.width * 0.5,
      y: -(wy - this.camY) * this.zoom + this.height * 0.5,
    };
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width * 0.5) / this.zoom + this.camX,
      y: -(sy - this.height * 0.5) / this.zoom + this.camY,
    };
  }

  zoomExtents(padding = 0.88) {
    if (!this.doc) return;
    const bb = getDocumentBBox(this.doc);
    const dw = Math.max(10, bb.maxX - bb.minX);
    const dh = Math.max(10, bb.maxY - bb.minY);
    this.camX = (bb.minX + bb.maxX) * 0.5;
    this.camY = (bb.minY + bb.maxY) * 0.5;
    this.zoom = Math.min((this.width * padding) / dw, (this.height * padding) / dh);
    this.zoom = Math.max(0.001, Math.min(this.zoom, 80));
    this.requestRender();
  }

  zoomBy(factor, centerScreen = null) {
    const cx = centerScreen ? centerScreen.x : this.width * 0.5;
    const cy = centerScreen ? centerScreen.y : this.height * 0.5;
    const before = this.screenToWorld(cx, cy);
    this.zoom = Math.max(0.0008, Math.min(120, this.zoom * factor));
    const after = this.screenToWorld(cx, cy);
    this.camX += before.x - after.x;
    this.camY += before.y - after.y;
    this.requestRender();
  }

  /** Compute effective world coordinate applying OSNAP, Ortho, Polar, or Grid Snap. */
  resolvePoint(rawWorld, anchor = null) {
    let pt = { x: rawWorld.x, y: rawWorld.y };
    this.activeSnap = null;

    if (this.osnap && this.doc) {
      const snap = this.findOsnap(rawWorld, 12 / this.zoom);
      if (snap) {
        this.activeSnap = snap;
        return { x: snap.x, y: snap.y, snap };
      }
    }

    if (anchor) {
      const dx = pt.x - anchor.x;
      const dy = pt.y - anchor.y;
      if (this.ortho) {
        if (Math.abs(dx) >= Math.abs(dy)) pt.y = anchor.y;
        else pt.x = anchor.x;
      } else if (this.polar) {
        const ang = Math.atan2(dy, dx);
        const step = Math.PI / 4; // 45 deg polar tracking
        const snapped = Math.round(ang / step) * step;
        if (Math.abs(ang - snapped) < 0.08) {
          const d = Math.hypot(dx, dy);
          pt.x = anchor.x + Math.cos(snapped) * d;
          pt.y = anchor.y + Math.sin(snapped) * d;
        }
      }
    }

    if (this.gridSnap) {
      const g = this._gridSpacing();
      pt.x = Math.round(pt.x / g) * g;
      pt.y = Math.round(pt.y / g) * g;
    }

    return pt;
  }

  findOsnap(p, tol) {
    if (!this.doc) return null;
    let best = null;
    let bestD = tol;

    const consider = (x, y, kind) => {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < bestD) {
        bestD = d;
        best = { x, y, kind };
      }
    };

    for (const e of this.doc.entities) {
      const style = resolveEntityStyle(this.doc, e);
      if (!style.visible) continue;
      const eb = getEntityBBox(e);
      if (p.x < eb.minX - tol || p.x > eb.maxX + tol || p.y < eb.minY - tol || p.y > eb.maxY + tol) continue;

      if (e.type === 'LINE') {
        consider(e.x1, e.y1, 'END');
        consider(e.x2, e.y2, 'END');
        consider((e.x1 + e.x2) * 0.5, (e.y1 + e.y2) * 0.5, 'MID');
      } else if (e.type === 'CIRCLE') {
        consider(e.cx, e.cy, 'CEN');
        consider(e.cx + e.r, e.cy, 'QUA');
        consider(e.cx - e.r, e.cy, 'QUA');
        consider(e.cx, e.cy + e.r, 'QUA');
        consider(e.cx, e.cy - e.r, 'QUA');
      } else if (e.type === 'ARC') {
        consider(e.cx, e.cy, 'CEN');
        consider(e.cx + Math.cos(e.startAngle) * e.r, e.cy + Math.sin(e.startAngle) * e.r, 'END');
        consider(e.cx + Math.cos(e.endAngle) * e.r, e.cy + Math.sin(e.endAngle) * e.r, 'END');
      } else if (e.type === 'LWPOLYLINE' && e.points) {
        for (let i = 0; i < e.points.length; i++) {
          const a = e.points[i];
          consider(a.x, a.y, 'END');
          const b = e.points[(i + 1) % e.points.length];
          if (i < e.points.length - 1 || e.closed) {
            consider((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, 'MID');
          }
        }
      }
    }
    return best;
  }

  pickEntity(worldPt) {
    if (!this.doc) return null;
    const tol = 7 / this.zoom;
    for (let i = this.doc.entities.length - 1; i >= 0; i--) {
      const e = this.doc.entities[i];
      const st = resolveEntityStyle(this.doc, e);
      if (!st.visible || st.locked) continue;
      if (hitTestEntity(e, worldPt, tol)) return e;
    }
    return null;
  }

  selectInMarquee(startScreen, endScreen, additive = false) {
    if (!this.doc) return;
    const crossing = endScreen.x < startScreen.x; // R->L crossing, L->R window
    const a = this.screenToWorld(startScreen.x, startScreen.y);
    const b = this.screenToWorld(endScreen.x, endScreen.y);
    const box = {
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    };
    if (!additive) this.selectedIds.clear();
    for (const e of this.doc.entities) {
      const st = resolveEntityStyle(this.doc, e);
      if (!st.visible || st.locked) continue;
      const eb = getEntityBBox(e);
      if (!Number.isFinite(eb.minX)) continue;
      if (crossing ? bboxIntersects(eb, box) : bboxContains(box, eb)) {
        this.selectedIds.add(e.id);
      }
    }
    this.cb.onSelectionChange?.(this.selectedIds);
    this.requestRender();
  }

  _bindEvents() {
    this.canvas.addEventListener('pointerdown', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      this.mouseScreen = { x: sx, y: sy };
      const rawWorld = this.screenToWorld(sx, sy);

      // Curtain drag handle in compare mode
      if (this.viewMode === 'compare' && this.compareStyle === 'curtain' && this.refCanvas) {
        const cx = this.curtainPos * this.width;
        if (Math.abs(sx - cx) <= 10) {
          this.isDraggingCurtain = true;
          this.canvas.setPointerCapture(ev.pointerId);
          return;
        }
      }

      // Middle click or Space+Left click or Pan tool
      if (ev.button === 1 || (ev.button === 0 && (this.spaceDown || this.cb.getTool?.() === 'pan'))) {
        this.isPanning = true;
        this.panStart = { x: sx, y: sy, camX: this.camX, camY: this.camY };
        this.canvas.style.cursor = 'grabbing';
        this.canvas.setPointerCapture(ev.pointerId);
        return;
      }

      if (ev.button === 2) {
        this.cb.onRightClick?.(rawWorld);
        return;
      }

      if (ev.button === 0) {
        this.cb.onPointerDown?.(rawWorld, { x: sx, y: sy }, ev);
      }
    });

    this.canvas.addEventListener('pointermove', (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      this.mouseScreen = { x: sx, y: sy };

      if (this.isDraggingCurtain) {
        this.curtainPos = Math.max(0.05, Math.min(0.95, sx / this.width));
        this.requestRender();
        return;
      }

      if (this.isPanning) {
        const dx = sx - this.panStart.x;
        const dy = sy - this.panStart.y;
        this.camX = this.panStart.camX - dx / this.zoom;
        this.camY = this.panStart.camY + dy / this.zoom;
        this.requestRender();
        return;
      }

      const rawWorld = this.screenToWorld(sx, sy);
      const anchor = this.cb.getAnchor?.() || null;
      const resolved = this.resolvePoint(rawWorld, anchor);
      this.mouseWorld = resolved;

      // Update cursor feedback for curtain handle
      if (this.viewMode === 'compare' && this.compareStyle === 'curtain' && Math.abs(sx - this.curtainPos * this.width) <= 10) {
        this.canvas.style.cursor = 'ew-resize';
      } else if (this.spaceDown || this.cb.getTool?.() === 'pan') {
        this.canvas.style.cursor = 'grab';
      } else {
        this.canvas.style.cursor = this.cb.getTool?.() === 'select' ? 'default' : 'crosshair';
      }

      // Hover highlight in select / trim / erase mode
      const tool = this.cb.getTool?.();
      if (tool === 'select' || tool === 'trim' || tool === 'erase') {
        const hit = this.pickEntity(rawWorld);
        this.hoveredId = hit?.id || null;
      } else {
        this.hoveredId = null;
      }

      this.cb.onPointerMove?.(resolved, { x: sx, y: sy }, ev);
      this.requestRender();
    });

    const endDrag = (ev) => {
      if (this.isDraggingCurtain) {
        this.isDraggingCurtain = false;
        this.canvas.style.cursor = 'default';
      }
      if (this.isPanning) {
        this.isPanning = false;
        this.canvas.style.cursor = this.spaceDown || this.cb.getTool?.() === 'pan' ? 'grab' : 'default';
      }
      this.cb.onPointerUp?.(this.mouseWorld, this.mouseScreen, ev);
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);

    this.shiftDown = false;
    this.altDown = false;
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.shiftDown = true;
      if (e.key === 'Alt') this.altDown = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Shift') this.shiftDown = false;
      if (e.key === 'Alt') this.altDown = false;
    });
    window.addEventListener('blur', () => {
      this.shiftDown = false;
      this.altDown = false;
      this.spaceDown = false;
    });

    this.canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (ev.shiftKey || ev.altKey || this.shiftDown || this.altDown) {
        const delta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
        if (Math.abs(delta) > 2) {
          this.cb.onSheetScroll?.(delta > 0 ? 1 : -1);
        }
        return;
      }
      const rect = this.canvas.getBoundingClientRect();
      const factor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
      this.zoomBy(factor, { x: ev.clientX - rect.left, y: ev.clientY - rect.top });
      this.cb.onZoomChange?.(this.zoom);
    }, { passive: false });

    this.canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
    window.addEventListener('resize', () => this.resize());
  }

  _gridSpacing() {
    const targetPx = 48;
    const raw = targetPx / this.zoom;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / pow;
    if (norm < 2) return pow;
    if (norm < 5) return pow * 2;
    return pow * 5;
  }

  _loop() {
    if (this.dirty) {
      this.dirty = false;
      this.render();
    }
    requestAnimationFrame(() => this._loop());
  }

  render() {
    const ctx = this.ctx;
    const isLight = this.theme === 'light';
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Background fill
    ctx.fillStyle = isLight ? '#F7F6F2' : '#0E1012';
    ctx.fillRect(0, 0, this.width, this.height);

    if (this.showGrid) this._drawGrid(ctx, isLight);
    if (!this.doc) return;

    const sf = this.doc.scaleFactor || 1;
    const sheetW = (this.doc.pageWidth || 842) * sf;
    const sheetH = (this.doc.pageHeight || 595) * sf;

    // Subtle paper boundary sheet guide
    const p0 = this.worldToScreen(0, sheetH);
    const p1 = this.worldToScreen(sheetW, 0);
    ctx.save();
    ctx.strokeStyle = isLight ? 'rgba(25,30,38,0.12)' : 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
    ctx.restore();

    const drawPdfBackdrop = (alpha = 1) => {
      if (!this.refCanvas) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      // Draw exact PDF page aligned to (0,0)-(sheetW, sheetH)
      ctx.drawImage(this.refCanvas, p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
      ctx.restore();
    };

    if (this.viewMode === 'compare' && this.refCanvas) {
      if (this.compareStyle === 'curtain') {
        const splitX = this.curtainPos * this.width;
        // Left side: original PDF
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, splitX, this.height);
        ctx.clip();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
        drawPdfBackdrop(1);
        ctx.restore();

        // Right side: reconstructed CAD
        ctx.save();
        ctx.beginPath();
        ctx.rect(splitX, 0, this.width - splitX, this.height);
        ctx.clip();
        this._drawEntities(ctx, isLight, false);
        ctx.restore();

        // Sleek curtain divider bar
        ctx.save();
        ctx.strokeStyle = '#D9A05B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(splitX, 0);
        ctx.lineTo(splitX, this.height);
        ctx.stroke();

        // Center grab handle
        const hy = this.height * 0.5;
        ctx.fillStyle = '#15181C';
        ctx.strokeStyle = '#D9A05B';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(splitX, hy, 14, 0, TAU);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#E8EAEF';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(splitX - 5, hy - 3); ctx.lineTo(splitX - 8, hy); ctx.lineTo(splitX - 5, hy + 3);
        ctx.moveTo(splitX + 5, hy - 3); ctx.lineTo(splitX + 8, hy); ctx.lineTo(splitX + 5, hy + 3);
        ctx.stroke();

        // Subtle labels on either side
        ctx.font = '600 10px Inter, sans-serif';
        ctx.fillStyle = 'rgba(14,16,18,0.72)';
        ctx.fillRect(splitX - 96, 18, 84, 22);
        ctx.fillStyle = '#F3F4F6';
        ctx.fillText('ORIGINAL PDF', splitX - 88, 33);

        ctx.fillStyle = 'rgba(14,16,18,0.72)';
        ctx.fillRect(splitX + 12, 18, 108, 22);
        ctx.fillStyle = '#48A9E6';
        ctx.fillText('VECTORIZED CAD', splitX + 20, 33);
        ctx.restore();
      } else if (this.compareStyle === 'blend') {
        drawPdfBackdrop(this.pdfOpacity);
        this._drawEntities(ctx, isLight, false);
      } else if (this.compareStyle === 'diff') {
        drawPdfBackdrop(0.28);
        this._drawEntities(ctx, isLight, true);
        // Highlight detected micro-gaps in amber
        if (this.doc.audit?.issues?.length) {
          for (const iss of this.doc.audit.issues) {
            const sp = this.worldToScreen(iss.x, iss.y);
            ctx.save();
            ctx.strokeStyle = iss.kind === 'HEALED' ? '#52B788' : '#E07A5F';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, 10, 0, TAU);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    } else {
      this._drawEntities(ctx, isLight, false);
    }

    // Live room/zone area pill badges
    if (this.showZones && this.zoom > 0.025 && this.doc?.zones?.length) {
      this._drawZones(ctx, isLight);
    }

    // Active tool rubber-band preview
    if (this.preview) this._drawPreview(ctx, isLight);

    // Selection marquee box
    if (this.marquee) {
      const a = this.marquee.startScreen;
      const b = this.marquee.curScreen;
      const crossing = b.x < a.x;
      ctx.save();
      ctx.fillStyle = crossing ? 'rgba(82, 183, 136, 0.10)' : 'rgba(72, 169, 230, 0.10)';
      ctx.strokeStyle = crossing ? '#52B788' : '#48A9E6';
      ctx.lineWidth = 1;
      if (crossing) ctx.setLineDash([4, 3]);
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.restore();
    }

    // OSNAP marker glyph
    if (this.activeSnap && this.osnap) {
      this._drawSnapGlyph(ctx, this.activeSnap);
    }

    // Crisp CAD crosshair when drawing
    const tool = this.cb.getTool?.();
    if (tool && tool !== 'select' && tool !== 'pan') {
      const sp = this.worldToScreen(this.mouseWorld.x, this.mouseWorld.y);
      ctx.save();
      ctx.strokeStyle = isLight ? 'rgba(20,24,30,0.32)' : 'rgba(232,234,239,0.28)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(sp.x - 16, sp.y); ctx.lineTo(sp.x + 16, sp.y);
      ctx.moveTo(sp.x, sp.y - 16); ctx.lineTo(sp.x, sp.y + 16);
      ctx.stroke();
      ctx.restore();
    }

    // Clean cursor coordinate / length HUD pill during active preview
    if (this.preview) {
      this._drawCursorHud(ctx, isLight);
    }

    // Non-destructive review markup pins (Trace layer)
    if (this.doc?.pins?.length) {
      this._drawPins(ctx, isLight);
    }

    // Live AI Vision verification tethers
    if (this.visionTethers?.length) {
      this._drawVisionTethers(ctx, isLight);
    }

    // Small architectural origin tri-axis marker
    this._drawOrigin(ctx, isLight);
  }

  _drawPins(ctx, isLight) {
    for (let i = 0; i < this.doc.pins.length; i++) {
      const pin = this.doc.pins[i];
      if (pin.resolved) continue;
      const sp = this.worldToScreen(pin.x, pin.y);
      ctx.save();
      ctx.fillStyle = '#D9A05B';
      ctx.strokeStyle = isLight ? '#FFFFFF' : '#0E1012';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y - 12, 9.5, 0, TAU);
      ctx.fill();
      ctx.stroke();
      // Pin tip
      ctx.beginPath();
      ctx.moveTo(sp.x - 4.5, sp.y - 4);
      ctx.lineTo(sp.x, sp.y);
      ctx.lineTo(sp.x + 4.5, sp.y - 4);
      ctx.closePath();
      ctx.fill();
      // Number inside pin
      ctx.fillStyle = '#0E1012';
      ctx.font = '700 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), sp.x, sp.y - 12);
      // Clean callout bubble beside pin
      if (pin.note) {
        ctx.textAlign = 'left';
        ctx.font = '500 10.5px Inter, sans-serif';
        const txt = pin.note.length > 28 ? pin.note.slice(0, 27) + '…' : pin.note;
        const tw = ctx.measureText(txt).width + 12;
        ctx.fillStyle = isLight ? 'rgba(255,255,255,0.95)' : 'rgba(21,24,28,0.94)';
        ctx.strokeStyle = 'rgba(217,160,91,0.55)';
        ctx.lineWidth = 1;
        ctx.fillRect(sp.x + 12, sp.y - 22, tw, 20);
        ctx.strokeRect(sp.x + 12, sp.y - 22, tw, 20);
        ctx.fillStyle = isLight ? '#181C22' : '#ECEEF2';
        ctx.fillText(txt, sp.x + 18, sp.y - 12);
      }
      ctx.restore();
    }
  }

  _drawGrid(ctx, isLight) {
    const step = this._gridSpacing();
    const tl = this.screenToWorld(0, 0);
    const br = this.screenToWorld(this.width, this.height);
    const startX = Math.floor(tl.x / step) * step;
    const endX = Math.ceil(br.x / step) * step;
    const startY = Math.floor(br.y / step) * step;
    const endY = Math.ceil(tl.y / step) * step;

    ctx.save();
    // Minor grid
    ctx.strokeStyle = isLight ? 'rgba(20,24,32,0.05)' : 'rgba(255,255,255,0.032)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    let count = 0;
    for (let x = startX; x <= endX && count++ < 160; x += step) {
      const sx = Math.round(this.worldToScreen(x, 0).x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, this.height);
    }
    count = 0;
    for (let y = startY; y <= endY && count++ < 160; y += step) {
      const sy = Math.round(this.worldToScreen(0, y).y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(this.width, sy);
    }
    ctx.stroke();

    // Major grid every 5 steps
    const major = step * 5;
    ctx.strokeStyle = isLight ? 'rgba(20,24,32,0.095)' : 'rgba(255,255,255,0.062)';
    ctx.beginPath();
    count = 0;
    for (let x = Math.floor(tl.x / major) * major; x <= endX && count++ < 50; x += major) {
      const sx = Math.round(this.worldToScreen(x, 0).x) + 0.5;
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, this.height);
    }
    count = 0;
    for (let y = Math.floor(br.y / major) * major; y <= endY && count++ < 50; y += major) {
      const sy = Math.round(this.worldToScreen(0, y).y) + 0.5;
      ctx.moveTo(0, sy);
      ctx.lineTo(this.width, sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawOrigin(ctx, isLight) {
    const o = this.worldToScreen(0, 0);
    if (o.x < -40 || o.x > this.width + 40 || o.y < -40 || o.y > this.height + 40) return;
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(224, 122, 95, 0.72)';
    ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x + 26, o.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(82, 183, 136, 0.72)';
    ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x, o.y - 26); ctx.stroke();
    ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.28)' : 'rgba(255,255,255,0.3)';
    ctx.strokeRect(o.x - 3, o.y - 3, 6, 6);
    ctx.restore();
  }

  _drawEntities(ctx, isLight, diffMode) {
    const u = UNITS[this.doc.unit] || UNITS.mm;
    for (const e of this.doc.entities) {
      const st = resolveEntityStyle(this.doc, e);
      if (!st.visible) continue;
      const isSelected = this.selectedIds.has(e.id);
      const isHover = this.hoveredId === e.id;

      let stroke = st.color;
      if (diffMode) {
        if (e.reconstructed || e.type === 'ARC' || e.type === 'CIRCLE') stroke = '#48A9E6';
        else if (e.type === 'HATCH') stroke = '#52B788';
        else stroke = '#65C18C';
      } else if (isLight && (stroke.toUpperCase() === '#E8ECF2' || stroke.toUpperCase() === '#E8EAEF')) {
        stroke = '#1A1E24';
      }

      if (isSelected) stroke = '#48A9E6';
      else if (isHover) stroke = '#D9A05B';

      const lw = this.showLineweights
        ? Math.max(0.45, Math.min(4.2, (st.lineweight || 0.25) * 4.2))
        : 1.1;

      ctx.save();
      if (!isSelected && !isHover && String(e.layer).toUpperCase().includes('HATCH') && e.type !== 'HATCH') {
        ctx.globalAlpha = 0.55;
      }
      ctx.strokeStyle = stroke;
      ctx.fillStyle = stroke;
      ctx.lineWidth = isSelected ? lw + 1.1 : isHover ? lw + 0.6 : lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (st.linetype === 'DASHED' || st.linetype === 'HIDDEN') {
        ctx.setLineDash([7, 4]);
      } else if (st.linetype === 'CENTER') {
        ctx.setLineDash([14, 4, 2, 4]);
      } else if (st.linetype === 'DOT') {
        ctx.setLineDash([2, 4]);
      }

      switch (e.type) {
        case 'LINE': {
          const a = this.worldToScreen(e.x1, e.y1);
          const b = this.worldToScreen(e.x2, e.y2);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          break;
        }
        case 'CIRCLE': {
          const c = this.worldToScreen(e.cx, e.cy);
          const r = e.r * this.zoom;
          if (r < 0.3) break;
          ctx.beginPath();
          ctx.arc(c.x, c.y, r, 0, TAU);
          ctx.stroke();
          break;
        }
        case 'ARC': {
          const c = this.worldToScreen(e.cx, e.cy);
          const r = e.r * this.zoom;
          if (r < 0.3) break;
          // Screen y is inverted, so negate angles and draw anticlockwise
          ctx.beginPath();
          ctx.arc(c.x, c.y, r, -e.startAngle, -e.endAngle, true);
          ctx.stroke();
          break;
        }
        case 'LWPOLYLINE':
        case 'SPLINE': {
          const pts = e.points;
          if (!pts || pts.length < 2) break;
          ctx.beginPath();
          const p0 = this.worldToScreen(pts[0].x, pts[0].y);
          ctx.moveTo(p0.x, p0.y);
          for (let i = 1; i < pts.length; i++) {
            const pi = this.worldToScreen(pts[i].x, pts[i].y);
            ctx.lineTo(pi.x, pi.y);
          }
          if (e.closed) ctx.closePath();
          ctx.stroke();
          break;
        }
        case 'HATCH': {
          const pts = e.points;
          if (!pts || pts.length < 3) break;
          ctx.beginPath();
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          const spts = pts.map((pt) => {
            const sp = this.worldToScreen(pt.x, pt.y);
            if (sp.x < minX) minX = sp.x;
            if (sp.y < minY) minY = sp.y;
            if (sp.x > maxX) maxX = sp.x;
            if (sp.y > maxY) maxY = sp.y;
            return sp;
          });
          ctx.moveTo(spts[0].x, spts[0].y);
          for (let i = 1; i < spts.length; i++) ctx.lineTo(spts[i].x, spts[i].y);
          ctx.closePath();

          if (e.pattern === 'ANSI31' || e.pattern === 'CROSS') {
            ctx.save();
            ctx.clip();
            ctx.globalAlpha = isSelected ? 0.65 : 0.42;
            ctx.lineWidth = 1;
            const step = 8;
            const span = (maxX - minX) + (maxY - minY);
            ctx.beginPath();
            for (let d = -span; d < span; d += step) {
              ctx.moveTo(minX + d, minY);
              ctx.lineTo(minX + d - (maxY - minY), maxY);
              if (e.pattern === 'CROSS') {
                ctx.moveTo(minX + d, minY);
                ctx.lineTo(minX + d + (maxY - minY), maxY);
              }
            }
            ctx.stroke();
            ctx.restore();
          } else {
            ctx.globalAlpha = isSelected ? 0.32 : e.opacity ?? 0.16;
            ctx.fill();
          }
          break;
        }
        case 'TEXT': {
          if ((e.hiddenOverlay || e.sourceKind === 'shx-annot') && !isSelected) break;
          const pos = this.worldToScreen(e.x, e.y);
          const px = Math.max(5, (e.height || 8) * this.zoom);
          if (px < 4.5 && !isSelected) break;
          ctx.font = `500 ${Math.min(48, px).toFixed(1)}px Inter, sans-serif`;
          ctx.translate(pos.x, pos.y);
          if (e.rotation) ctx.rotate(-e.rotation);
          ctx.fillStyle = isSelected ? '#48A9E6' : isLight && stroke === '#D8C79B' ? '#5C4D26' : stroke;
          ctx.fillText(e.text || '', 0, 0);
          break;
        }
        case 'DIMENSION': {
          const a = this.worldToScreen(e.x1, e.y1);
          const b = this.worldToScreen(e.x2, e.y2);
          ctx.strokeStyle = isSelected ? '#48A9E6' : '#48A9E6';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          // Ticks
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          const nx = Math.cos(ang + Math.PI / 4) * 5;
          const ny = Math.sin(ang + Math.PI / 4) * 5;
          ctx.beginPath();
          ctx.moveTo(a.x - nx, a.y - ny); ctx.lineTo(a.x + nx, a.y + ny);
          ctx.moveTo(b.x - nx, b.y - ny); ctx.lineTo(b.x + nx, b.y + ny);
          ctx.stroke();
          const val = Math.hypot(e.x2 - e.x1, e.y2 - e.y1) / u.factor;
          const txt = e.label || `${val.toFixed(u.decimals)} ${u.label}`;
          const mx = (a.x + b.x) * 0.5;
          const my = (a.y + b.y) * 0.5;
          ctx.font = '600 10.5px "JetBrains Mono", monospace';
          const tw = ctx.measureText(txt).width;
          ctx.fillStyle = isLight ? 'rgba(247,246,242,0.92)' : 'rgba(14,16,18,0.92)';
          ctx.fillRect(mx - tw * 0.5 - 4, my - 14, tw + 8, 16);
          ctx.fillStyle = '#48A9E6';
          ctx.fillText(txt, mx - tw * 0.5, my - 2);
          break;
        }
      }

      // Crisp selection grip points
      if (isSelected) {
        ctx.setLineDash([]);
        ctx.fillStyle = '#48A9E6';
        ctx.strokeStyle = isLight ? '#FFFFFF' : '#0E1012';
        ctx.lineWidth = 1;
        const grips = [];
        if (e.type === 'LINE') grips.push([e.x1, e.y1], [e.x2, e.y2], [(e.x1 + e.x2) * 0.5, (e.y1 + e.y2) * 0.5]);
        else if (e.type === 'CIRCLE') grips.push([e.cx, e.cy], [e.cx + e.r, e.cy]);
        else if (e.type === 'ARC') grips.push([e.cx, e.cy]);
        else if (e.type === 'LWPOLYLINE' && e.points?.length <= 20) {
          for (const pt of e.points) grips.push([pt.x, pt.y]);
        }
        for (const [gx, gy] of grips) {
          const gp = this.worldToScreen(gx, gy);
          ctx.fillRect(gp.x - 3, gp.y - 3, 6, 6);
          ctx.strokeRect(gp.x - 3, gp.y - 3, 6, 6);
        }
      }

      ctx.restore();
    }
  }

  _drawPreview(ctx, isLight) {
    const pv = this.preview;
    ctx.save();
    ctx.strokeStyle = pv.color || '#48A9E6';
    ctx.fillStyle = pv.color || '#48A9E6';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([5, 3]);

    if (pv.type === 'LINE') {
      const a = this.worldToScreen(pv.x1, pv.y1);
      const b = this.worldToScreen(pv.x2, pv.y2);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      if (pv.label) this._drawHudLabel(ctx, (a.x + b.x) * 0.5, (a.y + b.y) * 0.5 - 12, pv.label, isLight);
    } else if (pv.type === 'RECT') {
      const a = this.worldToScreen(pv.x1, pv.y1);
      const b = this.worldToScreen(pv.x2, pv.y2);
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      if (pv.label) this._drawHudLabel(ctx, (a.x + b.x) * 0.5, Math.min(a.y, b.y) - 10, pv.label, isLight);
    } else if (pv.type === 'CIRCLE') {
      const c = this.worldToScreen(pv.cx, pv.cy);
      ctx.beginPath(); ctx.arc(c.x, c.y, pv.r * this.zoom, 0, TAU); ctx.stroke();
      if (pv.label) this._drawHudLabel(ctx, c.x, c.y - pv.r * this.zoom - 12, pv.label, isLight);
    } else if (pv.type === 'POLYLINE' && pv.points?.length >= 2) {
      ctx.beginPath();
      const p0 = this.worldToScreen(pv.points[0].x, pv.points[0].y);
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < pv.points.length; i++) {
        const pi = this.worldToScreen(pv.points[i].x, pv.points[i].y);
        ctx.lineTo(pi.x, pi.y);
      }
      ctx.stroke();
    } else if (pv.type === 'ARC') {
      const c = this.worldToScreen(pv.cx, pv.cy);
      ctx.beginPath();
      ctx.arc(c.x, c.y, pv.r * this.zoom, -pv.startAngle, -pv.endAngle, true);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawHudLabel(ctx, x, y, text, isLight) {
    ctx.setLineDash([]);
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    const w = ctx.measureText(text).width + 10;
    ctx.fillStyle = isLight ? 'rgba(255,255,255,0.92)' : 'rgba(21,24,28,0.92)';
    ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 1;
    ctx.fillRect(x - w * 0.5, y - 10, w, 18);
    ctx.strokeRect(x - w * 0.5, y - 10, w, 18);
    ctx.fillStyle = isLight ? '#181C22' : '#E8EAEF';
    ctx.fillText(text, x - w * 0.5 + 5, y + 2.5);
  }

  _roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  _drawZones(ctx, isLight) {
    const zones = this.doc?.zones;
    if (!zones?.length) return;
    const u = UNITS[this.doc.unit] || UNITS.mm;
    ctx.save();
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';

    for (const z of zones) {
      if (!z?.centroid || !Number.isFinite(z.centroid.x) || !Number.isFinite(z.centroid.y)) continue;
      if (!Number.isFinite(z.area) || z.area <= 0) continue;
      const sp = this.worldToScreen(z.centroid.x, z.centroid.y);
      if (sp.x < -80 || sp.x > this.width + 80 || sp.y < -30 || sp.y > this.height + 30) continue;

      const areaVal = z.area * u.areaScale;
      const text = `${areaVal.toFixed(1)} ${u.areaUnit}`;
      const tw = ctx.measureText(text).width;
      const pw = tw + 14;
      const ph = 18;
      const px = sp.x - pw * 0.5;
      const py = sp.y - ph * 0.5;

      this._roundRectPath(ctx, px, py, pw, ph, 9);
      ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.82)' : 'rgba(21, 24, 28, 0.78)';
      ctx.fill();
      ctx.strokeStyle = isLight ? 'rgba(82, 183, 136, 0.48)' : 'rgba(82, 183, 136, 0.36)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = isLight ? '#1E5B42' : '#8CE0B3';
      ctx.fillText(text, sp.x, sp.y + 0.5);
    }
    ctx.restore();
  }

  _drawCursorHud(ctx, isLight) {
    const pv = this.preview;
    if (!pv) return;
    const u = UNITS[this.doc?.unit] || UNITS.mm;
    const wx = (this.mouseWorld.x / u.factor).toFixed(u.decimals);
    const wy = (this.mouseWorld.y / u.factor).toFixed(u.decimals);

    let dimPart = pv.label || '';
    if (!dimPart && pv.type === 'POLYLINE' && pv.points?.length >= 2) {
      const a = pv.points[pv.points.length - 2];
      const b = pv.points[pv.points.length - 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y) / u.factor;
      dimPart = `${segLen.toFixed(u.decimals)}${u.label}`;
    } else if (!dimPart && pv.type === 'ARC' && Number.isFinite(pv.r)) {
      dimPart = `R ${(pv.r / u.factor).toFixed(u.decimals)}${u.label}`;
    }

    const coordPart = `${wx}, ${wy}`;
    const text = dimPart ? `${dimPart}  ·  ${coordPart}` : `${coordPart} ${u.label}`;

    const sp = this.worldToScreen(this.mouseWorld.x, this.mouseWorld.y);
    ctx.save();
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const tw = ctx.measureText(text).width;
    const pw = tw + 14;
    const ph = 20;
    const x = Math.max(8, Math.min(this.width - pw - 8, sp.x + 14));
    const y = Math.max(8, Math.min(this.height - ph - 8, sp.y + 16));

    this._roundRectPath(ctx, x, y, pw, ph, 10);
    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.94)' : 'rgba(18, 21, 26, 0.92)';
    ctx.fill();
    ctx.strokeStyle = isLight ? 'rgba(72, 169, 230, 0.45)' : 'rgba(72, 169, 230, 0.40)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isLight ? '#181C22' : '#E8EAEF';
    ctx.fillText(text, x + 7, y + ph * 0.5 + 0.5);
    ctx.restore();
  }

  _drawSnapGlyph(ctx, snap) {
    const sp = this.worldToScreen(snap.x, snap.y);
    ctx.save();
    ctx.strokeStyle = '#D9A05B';
    ctx.lineWidth = 1.6;
    const s = 5.5;
    if (snap.kind === 'END') {
      ctx.strokeRect(sp.x - s, sp.y - s, s * 2, s * 2);
    } else if (snap.kind === 'MID') {
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - s - 1);
      ctx.lineTo(sp.x - s - 1, sp.y + s);
      ctx.lineTo(sp.x + s + 1, sp.y + s);
      ctx.closePath();
      ctx.stroke();
    } else if (snap.kind === 'CEN') {
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, s, 0, TAU);
      ctx.stroke();
    } else if (snap.kind === 'QUA') {
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - s - 1);
      ctx.lineTo(sp.x + s + 1, sp.y);
      ctx.lineTo(sp.x, sp.y + s + 1);
      ctx.lineTo(sp.x - s - 1, sp.y);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.font = '600 9px "JetBrains Mono", monospace';
    ctx.fillStyle = '#D9A05B';
    ctx.fillText(snap.kind, sp.x + 9, sp.y - 7);
    ctx.restore();
  }

  _drawVisionTethers(ctx, isLight) {
    const sf = this.doc?.scaleFactor || 1;
    const hasActive = !!this.activeTetherId;
    // Draw non-active first, active on top
    const ordered = hasActive
      ? [
          ...this.visionTethers.filter((t) => t.id !== this.activeTetherId),
          ...this.visionTethers.filter((t) => t.id === this.activeTetherId),
        ]
      : this.visionTethers;

    for (const t of ordered) {
      if (!t?.pt) continue;
      const isAct = hasActive && t.id === this.activeTetherId;
      const p1 = this.worldToScreen(t.pt.x * sf, t.pt.y * sf);
      const p2 = t.descPt ? this.worldToScreen(t.descPt.x * sf, t.descPt.y * sf) : p1;
      const missing = !t.descText || t.descText === '—';
      const color = missing
        ? '#F87171'
        : t.status === 'verified' || (!t.needsReview && (t.confidence || 0) >= 92)
        ? '#34D399'
        : '#F59E0B';

      ctx.save();
      ctx.globalAlpha = hasActive && !isAct ? 0.22 : isAct ? 1.0 : 0.68;

      // Tether line from terminal -> description
      if (Math.hypot(p2.x - p1.x, p2.y - p1.y) > 4) {
        ctx.strokeStyle = color;
        ctx.lineWidth = isAct ? 2.4 : 1.1;
        ctx.setLineDash(isAct ? [] : [4, 3]);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        const mx = (p1.x + p2.x) * 0.5;
        const my = (p1.y + p2.y) * 0.5 - Math.min(28, Math.hypot(p2.x - p1.x, p2.y - p1.y) * 0.14);
        ctx.quadraticCurveTo(mx, my, p2.x, p2.y);
        ctx.stroke();

        // Target endpoint diamond
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(p2.x, p2.y, isAct ? 5.5 : 3.2, 0, TAU);
        ctx.fill();
      }

      // Terminal pin halo
      ctx.setLineDash([]);
      ctx.strokeStyle = color;
      ctx.lineWidth = isAct ? 2.5 : 1.3;
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, isAct ? 9 : 5, 0, TAU);
      ctx.stroke();

      if (isAct) {
        const lbl = `${t.keyText} → ${missing ? 'UNASSIGNED' : t.descText.slice(0, 38)}`;
        ctx.font = '600 10.5px "JetBrains Mono", monospace';
        const tw = ctx.measureText(lbl).width;
        const bx = Math.max(8, Math.min(this.width - tw - 22, p1.x - tw * 0.5 - 7));
        const by = Math.max(8, p1.y - 30);
        this._roundRectPath(ctx, bx, by, tw + 14, 20, 6);
        ctx.fillStyle = isLight ? 'rgba(255,255,255,0.96)' : 'rgba(14,16,20,0.94)';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, bx + 7, by + 10);
      }

      ctx.restore();
    }
  }
}
