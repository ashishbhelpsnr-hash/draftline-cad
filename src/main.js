/**
 * Draftline — PDF to CAD Precision Studio
 * Main application controller wiring PDF vector parsing, geometric reconstruction,
 * 2D drafting viewport, Compare/Diff curtain, Three.js 3D extrusion, AutoCAD command line,
 * and multi-format CAD exports.
 */

import './styles/app.css';
import { ICONS } from './ui/icons.js';
import { Viewport2D } from './ui/viewport2d.js';
import { Viewport3D } from './ui/viewport3d.js';
import { renderInspector } from './ui/inspector.js';
import {
  openExportModal,
  openSamplesModal,
  openShortcutsModal,
  openNewDrawingModal,
  openCommandPalette,
  openArrayModal,
} from './ui/modals.js';
import { openUserGuideModal } from './ui/guideModal.js';

import {
  createEmptyDocument,
  cloneDocument,
  ensureLayer,
  uid,
  HistoryStack,
  UNITS,
  translateEntity,
  rotateEntity,
  scaleEntity,
  mirrorEntity,
  getEntityArea,
  getEntityLength,
} from './core/cadModel.js';
import { loadPdfDocument, parsePdfPage } from './core/pdfParser.js';
import {
  reconstructDrawing,
  DEFAULT_RECON_OPTIONS,
  analyzeAndHealGaps,
  smartCleanupDrawing,
} from './core/reconstructor.js';
import { SAMPLE_DRAWINGS } from './core/samplePdf.js';
import { parseDXF, parseSVG } from './core/dxfParser.js';
import { exportToCSV, exportToDXF, downloadBlob } from './core/exporters.js';
import {
  dist,
  angleBetween,
  lineLineIntersect,
  pointToSegment,
  normalizeAngle,
  fitCircle,
  pointInPolygon,
  polygonCentroid,
} from './core/geometry.js';

// ---------------- Application State ----------------
const state = {
  doc: createEmptyDocument('Loading...'),
  pdfDoc: null,
  refCanvas: null,
  rawCache: null,
  hasOCGLayers: false,
  extractionMode: 'VECTOR',
  reconOpts: { ...DEFAULT_RECON_OPTIONS },
  activeTab: 'convert',
  inspectorOpen: true,
  theme: 'dark',
  viewMode: '2d', // '2d' | 'compare' | '3d'
  tool: 'select',
  selectedIds: new Set(),
  history: new HistoryStack(80),
  // Transient tool interaction state
  pts: [],
  anchor: null,
  marqueeStart: null,
  dragPrompt: '',
};

// ---------------- Build Minimalistic DOM Shell ----------------
const app = document.querySelector('#app');
app.innerHTML = `
  <div class="app-shell">
    <!-- Top Header -->
    <header class="topbar">
      <div class="topbar-left">
        <div class="brand" title="Draftline — PDF to CAD Studio">
          ${ICONS.logo}
          <span>Draftline</span>
        </div>
        <div class="divider-v"></div>
        <div class="file-menu-wrap" id="file-menu-wrap">
          <button class="btn-ghost" id="btn-file-menu" aria-haspopup="menu" aria-expanded="false" title="File menu">
            <span>File</span>${ICONS.chevronDown}
          </button>
          <div class="file-menu" id="file-menu" role="menu">
            <button class="menu-item" data-menu="new" role="menuitem">
              <span class="menu-item-left">${ICONS.filePlus}New Drawing…</span>
              <span class="menu-kbd">⌘N</span>
            </button>
            <button class="menu-item" data-menu="open" role="menuitem">
              <span class="menu-item-left">${ICONS.folder}Open File…</span>
              <span class="menu-kbd">⌘O</span>
            </button>
            <button class="menu-item" data-menu="samples" role="menuitem">
              <span class="menu-item-left">${ICONS.file}Sample PDFs…</span>
              <span class="menu-kbd"></span>
            </button>
            <div class="menu-sep"></div>
            <button class="menu-item" data-menu="save" role="menuitem">
              <span class="menu-item-left">${ICONS.save}Save Project (.json)</span>
              <span class="menu-kbd">⌘S</span>
            </button>
            <button class="menu-item" data-menu="export" role="menuitem">
              <span class="menu-item-left">${ICONS.download}Export Drawing…</span>
              <span class="menu-kbd">⌘E</span>
            </button>
            <div class="menu-sep"></div>
            <button class="menu-item" data-menu="rename" role="menuitem">
              <span class="menu-item-left">${ICONS.text}Rename Drawing…</span>
              <span class="menu-kbd"></span>
            </button>
            <button class="menu-item" data-menu="calibrate" role="menuitem">
              <span class="menu-item-left">${ICONS.calibrate}Calibrate Scale</span>
              <span class="menu-kbd">CAL</span>
            </button>
            <div class="menu-sep"></div>
            <button class="menu-item" data-menu="guide" role="menuitem">
              <span class="menu-item-left">${ICONS.book}User Guide</span>
              <span class="menu-kbd">F1</span>
            </button>
          </div>
        </div>
        <button class="btn-ghost" id="btn-new" title="New blank drawing (Cmd/Ctrl+N)">${ICONS.filePlus}<span>New</span></button>
        <button class="btn-ghost" id="btn-import" title="Open PDF, DXF, SVG, or JSON (Cmd/Ctrl+O)">${ICONS.folder}<span>Open</span></button>
        <div class="divider-v"></div>
        <div class="doc-title-wrap" id="doc-title-wrap" title="Click to rename drawing">
          <span class="doc-title" id="doc-title">Draftline</span>
          <span class="doc-meta" id="doc-meta">—</span>
        </div>
      </div>

      <div class="topbar-center">
        <div class="segmented" role="tablist" aria-label="View Mode">
          <button class="seg-btn active" data-view="2d" title="2D CAD Drafting (1)">2D</button>
          <button class="seg-btn" data-view="compare" title="PDF vs CAD Compare & Diff (2)">${ICONS.compare} Compare</button>
          <button class="seg-btn" data-view="3d" title="3D Extrusion View (3)">${ICONS.cube} 3D</button>
        </div>
      </div>

      <div class="topbar-right">
        <button class="btn-ghost" id="btn-palette" title="Quick Action Search — type what you want in plain English (Cmd/Ctrl+K)">${ICONS.search}<span>Find</span></button>
        <button class="btn-ghost" id="btn-guide" title="Beginner-Friendly User Guide (F1)">${ICONS.book}<span>Guide</span></button>
        <div class="divider-v"></div>
        <button class="btn-icon" id="btn-undo" title="Undo (Cmd/Ctrl+Z)" disabled>${ICONS.undo}</button>
        <button class="btn-icon" id="btn-redo" title="Redo (Cmd/Ctrl+Shift+Z)" disabled>${ICONS.redo}</button>
        <button class="btn-icon" id="btn-fit" title="Zoom Extents (Z)">${ICONS.fit}</button>
        <button class="btn-icon" id="btn-shortcuts" title="Shortcuts & Aliases (?)">${ICONS.keyboard}</button>
        <button class="btn-icon" id="btn-theme" title="Toggle Dark / Vellum Light Theme">${ICONS.sun}</button>
        <button class="btn-icon active" id="btn-inspector-toggle" title="Toggle Inspector">${ICONS.panelRight}</button>
        <div class="divider-v"></div>
        <button class="btn-primary" id="btn-export" title="Export DXF, SVG, PDF, OBJ, STL, CSV (Cmd/Ctrl+E)">${ICONS.download}<span>Export</span></button>
      </div>
    </header>

    <!-- Main Workspace -->
    <main class="workspace">
      <section class="viewport-area" id="viewport-area">
        <canvas id="cad-canvas"></canvas>
        <div id="viewport-3d"></div>

        <!-- Floating Left Tool Rail -->
        <aside class="tool-rail" id="tool-rail" aria-label="CAD Drafting Tools"></aside>

        <!-- Contextual Compare Controls -->
        <div class="floating-bar" id="compare-bar" style="display:none;">
          <div class="segmented" style="padding:1px;">
            <button class="seg-btn active" data-cmp="curtain" style="height:22px;padding:0 8px;font-size:11px;">Split</button>
            <button class="seg-btn" data-cmp="blend" style="height:22px;padding:0 8px;font-size:11px;">Overlay</button>
            <button class="seg-btn" data-cmp="diff" style="height:22px;padding:0 8px;font-size:11px;">Diff Map</button>
          </div>
          <div id="cmp-opacity-wrap" style="display:none;align-items:center;gap:6px;">
            <span style="font-size:10.5px;color:var(--text-secondary)">PDF</span>
            <input type="range" class="ctrl-range" id="cmp-opacity" min="0.08" max="0.92" step="0.02" value="0.48" style="width:76px;" />
          </div>
          <span id="cmp-fidelity" style="font-family:var(--font-mono);font-size:10.5px;color:var(--emerald);padding:0 4px;"></span>
        </div>

        <!-- Contextual 3D Controls -->
        <div class="floating-bar" id="view3d-bar" style="display:none;">
          <div class="segmented" style="padding:1px;">
            <button class="seg-btn active" data-3dstyle="clay" style="height:22px;padding:0 8px;font-size:11px;">Clay</button>
            <button class="seg-btn" data-3dstyle="blueprint" style="height:22px;padding:0 8px;font-size:11px;">Blueprint</button>
            <button class="seg-btn" data-3dstyle="wireframe" style="height:22px;padding:0 8px;font-size:11px;">Wireframe</button>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:10.5px;color:var(--text-secondary)">Height</span>
            <input type="range" class="ctrl-range" id="v3d-height" min="0.2" max="2.5" step="0.1" value="1.0" style="width:66px;" />
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span style="font-size:10.5px;color:var(--text-secondary)">Section</span>
            <input type="range" class="ctrl-range" id="v3d-section" min="0.08" max="1.0" step="0.02" value="1.0" style="width:66px;" title="Slice 3D model horizontally" />
          </div>
        </div>

        <!-- Floating Tool Hint -->
        <div class="floating-prompt" id="tool-prompt" style="display:none;"></div>

        <!-- Multi-page PDF Sheet Selector -->
        <div class="sheet-pills" id="sheet-pills" style="display:none;"></div>
      </section>

      <!-- Collapsible Right Inspector -->
      <aside class="inspector" id="inspector"></aside>
    </main>

    <!-- Bottom Command Line & Status Bar -->
    <footer class="statusbar">
      <div class="cmdline-wrap">
        <span class="cmd-prefix" id="cmd-prefix">CMD &gt;</span>
        <input
          type="text"
          class="cmd-input"
          id="cmd-input"
          placeholder="Type command or alias (L, C, REC, DI, M, RO, O, TR, CAL, 3D, EXPORT) or @dx,dy..."
          autocomplete="off"
          spellcheck="false"
        />
      </div>
      <div class="status-right">
        <span class="coord-readout" id="coord-readout">0.0, 0.0</span>
        <button class="status-toggle on" id="tog-osnap" title="Object Snap">OSNAP</button>
        <button class="status-toggle" id="tog-ortho" title="Ortho Mode (F8)">ORTHO</button>
        <button class="status-toggle" id="tog-polar" title="Polar 45° Tracking">POLAR</button>
        <button class="status-toggle on" id="tog-grid" title="Display Grid">GRID</button>
        <button class="status-toggle on" id="tog-lwt" title="Display Lineweights">LWT</button>
        <button class="status-toggle on" id="tog-zones" title="Show Detected Room / Zone Areas">ZONES</button>
        <select class="unit-select" id="unit-select" title="Drawing Units">
          <option value="mm">mm</option>
          <option value="cm">cm</option>
          <option value="m">m</option>
          <option value="in">in</option>
          <option value="ft">ft</option>
        </select>
      </div>
    </footer>
  </div>

  <!-- Hidden file input -->
  <input type="file" id="file-input" accept=".pdf,.dxf,.svg,.json" style="display:none" />

  <!-- Drag & Drop Overlay -->
  <div class="drop-overlay" id="drop-overlay">
    <div class="drop-card">
      <div style="color:var(--accent)">${ICONS.upload}</div>
      <h3>Drop AutoCAD PDF to Convert</h3>
      <p>Supports vector PDFs with layers, scanned blueprint PDFs, .DXF, .SVG, and .JSON</p>
    </div>
  </div>

  <!-- Toast Container -->
  <div class="toast-container" id="toast-container"></div>
`;

// ---------------- Left Tool Rail Definition ----------------
const TOOL_GROUPS = [
  [
    { id: 'select', label: 'Select & Inspect Area (V)', icon: ICONS.select },
    { id: 'pan', label: 'Pan View (Space)', icon: ICONS.pan },
  ],
  [
    { id: 'line', label: 'Line (L)', icon: ICONS.line },
    { id: 'polyline', label: 'Connected Shape / Polyline (PL)', icon: ICONS.polyline },
    { id: 'rect', label: 'Rectangle (REC)', icon: ICONS.rect },
    { id: 'polygon', label: 'Regular Polygon (POL)', icon: ICONS.polygon },
    { id: 'circle', label: 'Circle (C)', icon: ICONS.circle },
    { id: 'arc', label: '3-Point Arc (A)', icon: ICONS.arc },
    { id: 'hatch', label: 'Fill / Hatch Area (H)', icon: ICONS.hatch },
    { id: 'text', label: 'Text Label (T)', icon: ICONS.text },
  ],
  [
    { id: 'dim', label: 'Add Dimension (DI)', icon: ICONS.dim },
    { id: 'measure', label: 'Measure Distance (ME)', icon: ICONS.measure },
    { id: 'calibrate', label: 'Fix Scale / 2-Point Calibrate (CAL)', icon: ICONS.calibrate },
    { id: 'pin', label: 'Drop Review Note Pin (PIN)', icon: ICONS.pin },
  ],
  [
    { id: 'move', label: 'Move (M)', icon: ICONS.move },
    { id: 'copy', label: 'Copy (CO)', icon: ICONS.copy },
    { id: 'rotate', label: 'Rotate (RO)', icon: ICONS.rotate },
    { id: 'mirror', label: 'Mirror (MI)', icon: ICONS.mirror },
    { id: 'scale', label: 'Scale Size (SC)', icon: ICONS.scale },
    { id: 'array', label: 'Repeat Pattern / Array (AR)', icon: ICONS.array },
    { id: 'offset', label: 'Parallel Offset (O)', icon: ICONS.offset },
    { id: 'trim', label: 'Trim Segment (TR)', icon: ICONS.trim },
    { id: 'fillet', label: 'Round Corner / Fillet (F)', icon: ICONS.fillet },
    { id: 'join', label: 'Join Lines into Shape (J)', icon: ICONS.join },
    { id: 'explode', label: 'Explode Shape into Lines (X)', icon: ICONS.explode },
    { id: 'erase', label: 'Erase (E / Del)', icon: ICONS.erase },
  ],
];

const toolRail = document.querySelector('#tool-rail');
toolRail.innerHTML = TOOL_GROUPS.map((grp, gi) => {
  const btns = grp
    .map(
      (t) => `<button class="tool-btn ${t.id === 'select' ? 'active' : ''}" data-tool="${t.id}" title="${t.label}" aria-label="${t.label}">${t.icon}</button>`
    )
    .join('');
  return gi > 0 ? `<div class="rail-sep"></div>${btns}` : btns;
}).join('');

toolRail.querySelectorAll('[data-tool]').forEach((btn) => {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
});

// ---------------- Initialize Viewports ----------------
const vp2d = new Viewport2D(document.querySelector('#cad-canvas'), {
  getTool: () => state.tool,
  getAnchor: () => state.anchor,
  onPointerDown: handlePointerDown,
  onPointerMove: handlePointerMove,
  onPointerUp: handlePointerUp,
  onRightClick: handleRightClick,
  onSheetScroll: stepSheet,
  onSelectionChange: (ids) => {
    state.selectedIds = new Set(ids);
    if (ids.size > 0 && state.activeTab === 'props') refreshInspector();
    else if (ids.size > 0 && state.tool === 'select') {
      updatePrompt(`<strong>${ids.size}</strong> selected · M to move, RO rotate, MI mirror, DEL erase`);
    }
  },
});

const vp3d = new Viewport3D(document.querySelector('#viewport-3d'));

// ---------------- Toast Helper ----------------
function toast(msg, kind = 'info') {
  const tc = document.querySelector('#toast-container');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  tc.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

// ---------------- History Helpers ----------------
function pushUndo() {
  state.history.push(cloneDocument(state.doc));
  updateUndoButtons();
}

function updateUndoButtons() {
  document.querySelector('#btn-undo').disabled = !state.history.canUndo();
  document.querySelector('#btn-redo').disabled = !state.history.canRedo();
}

function doUndo() {
  const prev = state.history.undo(cloneDocument(state.doc));
  if (!prev) return;
  state.doc = prev;
  state.selectedIds.clear();
  vp2d.selectedIds.clear();
  vp2d.setDocument(state.doc, state.refCanvas, false);
  if (state.viewMode === '3d') vp3d.loadDocument(state.doc, false);
  refreshAll();
  toast('Undo');
}

function doRedo() {
  const next = state.history.redo(cloneDocument(state.doc));
  if (!next) return;
  state.doc = next;
  state.selectedIds.clear();
  vp2d.selectedIds.clear();
  vp2d.setDocument(state.doc, state.refCanvas, false);
  if (state.viewMode === '3d') vp3d.loadDocument(state.doc, false);
  refreshAll();
  toast('Redo');
}

// ---------------- UI Sync ----------------
function refreshHeader() {
  document.querySelector('#doc-title').textContent = state.doc.title;
  const a = state.doc.audit || {};
  document.querySelector('#doc-meta').textContent = `${state.doc.entities.length} entities · ${state.doc.layers.length} layers`;
  document.querySelector('#cmp-fidelity').textContent = `${a.fidelityScore ?? 99.1}% fidelity`;
  document.querySelector('#unit-select').value = state.doc.unit;
  updateUndoButtons();
}

function refreshInspector() {
  const el = document.querySelector('#inspector');
  el.classList.toggle('collapsed', !state.inspectorOpen);
  renderInspector(el, state, inspectorActions);
}

let lastSheetScrollAt = 0;
let sheetLoadSeq = 0;

function getVisiblePages(cur, count) {
  if (count <= 9) {
    return Array.from({ length: count }, (_, i) => i + 1);
  }
  const pages = [1];
  let start = Math.max(2, cur - 2);
  let end = Math.min(count - 1, cur + 2);
  if (cur <= 4) {
    start = 2;
    end = 6;
  } else if (cur >= count - 3) {
    start = count - 5;
    end = count - 1;
  }
  if (start > 2) pages.push('…');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < count - 1) pages.push('…');
  pages.push(count);
  return pages;
}

async function stepSheet(delta, fromWheel = false) {
  if (fromWheel) {
    const now = performance.now();
    if (now - lastSheetScrollAt < 180) return;
    lastSheetScrollAt = now;
  }

  const count = state.doc.pageCount || 1;
  if (count <= 1) {
    toast("Single-sheet PDF · Open 'Complete Drawing Set — 3 Sheets' in Samples to test sheet scrolling", 'info');
    return;
  }

  const next = (state.doc.activePage || 1) + delta;
  if (next < 1 || next > count) {
    toast(next < 1 ? 'Already on first sheet (P1)' : `Already on last sheet (P${count})`);
    return;
  }

  await loadPdfSheet(next);
  toast(`Sheet ${next} / ${count}`, 'ok');
}

function refreshSheets() {
  const el = document.querySelector('#sheet-pills');
  const count = state.doc.pageCount || 1;
  if (count <= 1) {
    el.style.display = 'none';
    return;
  }
  el.style.display = 'flex';
  el.title = 'Click ‹ ›, scroll here, Shift+Wheel on canvas, or mouse Back/Forward to switch sheets';
  const cur = Math.max(1, Math.min(count, state.doc.activePage || 1));
  const items = getVisiblePages(cur, count);
  const pageBtns = items
    .map((p) => {
      if (p === '…') return `<span class="sheet-ellipsis">…</span>`;
      return `<button class="sheet-btn ${cur === p ? 'active' : ''}" data-page="${p}">P${p}</button>`;
    })
    .join('');
  el.innerHTML = `
    <button class="sheet-btn sheet-nav" data-sheet-step="-1" ${cur <= 1 ? 'disabled' : ''} title="Previous sheet (Shift+Scroll Up)">‹</button>
    ${pageBtns}
    <button class="sheet-btn sheet-nav" data-sheet-step="1" ${cur >= count ? 'disabled' : ''} title="Next sheet (Shift+Scroll Down)">›</button>
    <button class="sheet-counter" id="sheet-jump" title="Click to jump to a sheet number">${cur} / ${count}</button>
  `;
  el.querySelectorAll('[data-page]').forEach((b) => {
    b.addEventListener('click', () => loadPdfSheet(Number(b.dataset.page)));
  });
  el.querySelectorAll('[data-sheet-step]').forEach((b) => {
    b.addEventListener('click', () => stepSheet(Number(b.dataset.sheetStep), false));
  });
  el.querySelector('#sheet-jump')?.addEventListener('click', () => {
    const inp = prompt(`Jump to sheet (1–${count}):`, String(cur));
    const n = parseInt(inp, 10);
    if (Number.isFinite(n) && n >= 1 && n <= count) {
      loadPdfSheet(n);
      toast(`Sheet ${n} / ${count}`, 'ok');
    }
  });
}

function refreshAll() {
  refreshHeader();
  refreshInspector();
  refreshSheets();
  vp2d.requestRender();
}

function updatePrompt(html) {
  const el = document.querySelector('#tool-prompt');
  if (!html) {
    el.style.display = 'none';
    el.innerHTML = '';
  } else {
    el.style.display = 'flex';
    el.innerHTML = html;
  }
}

// ---------------- Tool & Mode Switching ----------------
function setTool(tool) {
  if (tool === 'array') {
    runArrayAction();
    return;
  }
  if (tool === 'join') {
    runJoinAction();
    return;
  }
  if (tool === 'explode') {
    runExplodeAction();
    return;
  }

  state.tool = tool;
  state.pts = [];
  state.anchor = null;
  vp2d.preview = null;
  vp2d.requestRender();

  toolRail.querySelectorAll('[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === tool);
  });

  const prefix = document.querySelector('#cmd-prefix');
  prefix.textContent = tool === 'select' ? 'CMD >' : `${tool.toUpperCase()} >`;

  const prompts = {
    select: '',
    pan: '<strong>PAN</strong> · Drag anywhere to move around the sheet',
    line: '<strong>LINE</strong> · Click start point, then click end points · Esc to finish',
    polyline: '<strong>POLYLINE</strong> · Click corners of a connected shape · Right-click to finish',
    rect: '<strong>RECTANGLE</strong> · Click first corner, then opposite corner',
    polygon: '<strong>POLYGON</strong> · Click center point, then click radius edge',
    circle: '<strong>CIRCLE</strong> · Click center, then click edge for radius',
    arc: '<strong>ARC</strong> · Click 3 points along the curve (1/3)',
    hatch: '<strong>HATCH / FILL</strong> · Click inside any closed shape or room to fill it',
    text: '<strong>TEXT</strong> · Click where you want to place a label',
    dim: '<strong>DIMENSION</strong> · Click two points to place a live measurement',
    measure: '<strong>MEASURE</strong> · Click two points to check distance',
    calibrate: '<strong>FIX SCALE</strong> · Click two ends of a wall with a known measurement',
    pin: '<strong>REVIEW PIN</strong> · Click anywhere to leave a note without changing the DXF',
    move: state.selectedIds.size ? '<strong>MOVE</strong> · Click starting point, then destination' : '<strong>MOVE</strong> · Click an object first, then base & destination',
    copy: state.selectedIds.size ? '<strong>COPY</strong> · Click starting point, then paste location' : '<strong>COPY</strong> · Click an object first',
    rotate: state.selectedIds.size ? '<strong>ROTATE</strong> · Click pivot point, then angle direction' : '<strong>ROTATE</strong> · Click an object first',
    mirror: state.selectedIds.size ? '<strong>MIRROR</strong> · Click two points to define the mirror line' : '<strong>MIRROR</strong> · Click an object first',
    scale: state.selectedIds.size ? '<strong>SCALE</strong> · Click base point, then drag size' : '<strong>SCALE</strong> · Click an object first',
    offset: '<strong>OFFSET</strong> · Click a line or circle to make a parallel copy',
    trim: '<strong>TRIM</strong> · Click the part of a line you want to snip off',
    fillet: '<strong>ROUND CORNER</strong> · Click the first line (1/2)',
    erase: '<strong>ERASE</strong> · Click any object to delete it',
  };
  updatePrompt(prompts[tool] || '');
}

function showSelectionReadout() {
  if (state.selectedIds.size !== 1) return;
  const id = Array.from(state.selectedIds)[0];
  const e = state.doc.entities.find((x) => x.id === id);
  if (!e) return;
  const u = UNITS[state.doc.unit] || UNITS.mm;
  const area = getEntityArea(e) * u.areaScale;
  const len = getEntityLength(e) / u.factor;
  if (area > 0.001) {
    updatePrompt(`<strong>${e.type}</strong> · Area <strong>${area.toFixed(2)} ${u.areaUnit}</strong> · Perimeter ${len.toFixed(1)} ${u.label}`);
  } else if (len > 0.1) {
    updatePrompt(`<strong>${e.type}</strong> · Length ${len.toFixed(u.decimals)} ${u.label} · Layer <code>${e.layer}</code>`);
  }
}

function setViewMode(mode) {
  state.viewMode = mode;
  document.querySelectorAll('[data-view]').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === mode);
  });

  const compareBar = document.querySelector('#compare-bar');
  const v3dBar = document.querySelector('#view3d-bar');
  const v3dEl = document.querySelector('#viewport-3d');

  compareBar.style.display = mode === 'compare' ? 'flex' : 'none';
  v3dBar.style.display = mode === '3d' ? 'flex' : 'none';
  v3dEl.classList.toggle('active', mode === '3d');

  if (mode === '3d') {
    vp3d.setActive(true, state.doc);
    updatePrompt('<strong>3D VIEW</strong> · Drag to orbit · Scroll to zoom · Right-drag to pan');
  } else {
    vp3d.setActive(false);
    vp2d.viewMode = mode;
    vp2d.resize();
    vp2d.requestRender();
    if (mode === 'compare') {
      updatePrompt(state.refCanvas ? '<strong>COMPARE</strong> · Drag amber curtain to verify PDF → CAD fidelity' : 'Import a PDF to enable original backdrop comparison');
    } else {
      updatePrompt('');
    }
  }
}

// ---------------- Pointer Interaction Handlers ----------------
function handlePointerDown(rawWorld, screenPt, ev) {
  const pt = vp2d.resolvePoint(rawWorld, state.anchor);
  const t = state.tool;

  if (t === 'select') {
    const hit = vp2d.pickEntity(rawWorld);
    if (hit) {
      if (ev.shiftKey) {
        if (state.selectedIds.has(hit.id)) state.selectedIds.delete(hit.id);
        else state.selectedIds.add(hit.id);
      } else {
        state.selectedIds = new Set([hit.id]);
      }
      vp2d.selectedIds = new Set(state.selectedIds);
      vp2d.requestRender();
      showSelectionReadout();
      if (state.activeTab === 'props') refreshInspector();
    } else {
      state.marqueeStart = screenPt;
      vp2d.marquee = { startScreen: screenPt, curScreen: screenPt };
    }
    return;
  }

  if (t === 'erase') {
    const hit = vp2d.pickEntity(rawWorld);
    if (hit) {
      pushUndo();
      state.doc.entities = state.doc.entities.filter((e) => e.id !== hit.id);
      state.selectedIds.delete(hit.id);
      vp2d.selectedIds.delete(hit.id);
      refreshAll();
    }
    return;
  }

  if (t === 'offset') {
    const hit = vp2d.pickEntity(rawWorld);
    if (!hit) return;
    const dStr = prompt(`Offset distance (${state.doc.unit}):`, '200');
    const d = parseFloat(dStr);
    if (!Number.isFinite(d) || d === 0) return;
    const u = UNITS[state.doc.unit] || UNITS.mm;
    const distWorld = d * u.factor;
    pushUndo();
    if (hit.type === 'LINE') {
      const ang = angleBetween({ x: hit.x1, y: hit.y1 }, { x: hit.x2, y: hit.y2 });
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      const side = (rawWorld.x - hit.x1) * nx + (rawWorld.y - hit.y1) * ny >= 0 ? 1 : -1;
      state.doc.entities.push({
        ...structuredClone(hit),
        id: uid('l'),
        x1: hit.x1 + nx * distWorld * side,
        y1: hit.y1 + ny * distWorld * side,
        x2: hit.x2 + nx * distWorld * side,
        y2: hit.y2 + ny * distWorld * side,
      });
    } else if (hit.type === 'CIRCLE') {
      const side = Math.hypot(rawWorld.x - hit.cx, rawWorld.y - hit.cy) >= hit.r ? 1 : -1;
      const nr = hit.r + distWorld * side;
      if (nr > 0.5) state.doc.entities.push({ ...structuredClone(hit), id: uid('c'), r: nr });
    }
    refreshAll();
    toast('Offset created', 'ok');
    return;
  }

  if (t === 'trim') {
    performTrim(rawWorld);
    return;
  }

  if (t === 'pin') {
    const note = prompt('Review note (kept separate from CAD DXF export):', 'Check dimension here');
    if (note && note.trim()) {
      pushUndo();
      if (!Array.isArray(state.doc.pins)) state.doc.pins = [];
      state.doc.pins.push({ id: uid('pin'), x: pt.x, y: pt.y, note: note.trim(), resolved: false });
      state.activeTab = 'audit';
      state.inspectorOpen = true;
      refreshAll();
      toast('Dropped review pin', 'ok');
      setTool('select');
    }
    return;
  }

  if (t === 'hatch') {
    const hit = vp2d.pickEntity(rawWorld);
    let targetPoly = null;
    if (hit && hit.type === 'LWPOLYLINE' && hit.closed && hit.points?.length >= 3) {
      targetPoly = hit.points;
    } else if (hit && hit.type === 'CIRCLE' && hit.r > 0.5) {
      targetPoly = Array.from({ length: 32 }, (_, i) => {
        const a = (i / 32) * Math.PI * 2;
        return { x: hit.cx + Math.cos(a) * hit.r, y: hit.cy + Math.sin(a) * hit.r };
      });
    } else {
      // Check if user clicked INSIDE any closed polyline or circle
      let bestArea = Infinity;
      for (const e of state.doc.entities) {
        if (e.type === 'LWPOLYLINE' && e.closed && e.points?.length >= 3 && pointInPolygon(rawWorld, e.points)) {
          const a = getEntityArea(e);
          if (a < bestArea) {
            bestArea = a;
            targetPoly = e.points;
          }
        } else if (e.type === 'CIRCLE' && Math.hypot(rawWorld.x - e.cx, rawWorld.y - e.cy) <= e.r) {
          const a = getEntityArea(e);
          if (a < bestArea) {
            bestArea = a;
            targetPoly = Array.from({ length: 32 }, (_, i) => {
              const ang = (i / 32) * Math.PI * 2;
              return { x: e.cx + Math.cos(ang) * e.r, y: e.cy + Math.sin(ang) * e.r };
            });
          }
        }
      }
    }
    if (!targetPoly) {
      toast('Click inside a closed room, rectangle, or circle to hatch', 'warn');
      return;
    }
    const patInput = prompt('Hatch pattern (ANSI31, CROSS, or SOLID):', 'ANSI31');
    if (!patInput) return;
    const pat = patInput.trim().toUpperCase();
    pushUndo();
    state.doc.entities.push({
      id: uid('h'),
      type: 'HATCH',
      layer: ensureLayer(state.doc, 'A-HATCH', { color: '#5C6675', lineweight: 0.12 }).name,
      points: targetPoly.map((p) => ({ x: p.x, y: p.y })),
      closed: true,
      pattern: ['ANSI31', 'CROSS', 'SOLID'].includes(pat) ? pat : 'ANSI31',
      opacity: pat === 'SOLID' ? 0.22 : 0.4,
    });
    refreshAll();
    toast(`Added ${pat} hatch fill`, 'ok');
    return;
  }

  if (t === 'fillet') {
    const hit = vp2d.pickEntity(rawWorld);
    if (!hit || hit.type !== 'LINE') {
      toast('Click a straight LINE to round its corner', 'warn');
      return;
    }
    if (state.pts.length === 0) {
      state.pts.push({ lineId: hit.id, clickPt: rawWorld });
      updatePrompt('<strong>ROUND CORNER</strong> · Click the second intersecting line (2/2)');
    } else {
      const first = state.pts[0];
      state.pts = [];
      if (first.lineId === hit.id) {
        updatePrompt('<strong>ROUND CORNER</strong> · Pick a different second line');
        return;
      }
      const l1 = state.doc.entities.find((e) => e.id === first.lineId);
      if (l1) performFillet(l1, first.clickPt, hit, rawWorld);
    }
    return;
  }

  if (t === 'polygon') {
    if (state.pts.length === 0) {
      const sidesInp = prompt('Number of polygon sides (3–24):', '6');
      const sides = Math.max(3, Math.min(24, parseInt(sidesInp, 10) || 6));
      state.polySides = sides;
      state.pts.push(pt);
      state.anchor = pt;
      updatePrompt(`<strong>POLYGON (${sides})</strong> · Click edge to set radius`);
    } else {
      const c = state.pts[0];
      const r = dist(c, pt);
      const startAng = angleBetween(c, pt);
      const n = state.polySides || 6;
      if (r > 0.2) {
        pushUndo();
        const points = Array.from({ length: n }, (_, i) => {
          const a = startAng + (i / n) * Math.PI * 2;
          return { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
        });
        state.doc.entities.push({
          id: uid('pl'),
          type: 'LWPOLYLINE',
          layer: state.doc.activeLayer,
          closed: true,
          points,
        });
        refreshAll();
        toast(`Created ${n}-sided polygon`, 'ok');
      }
      state.pts = [];
      state.anchor = null;
      vp2d.preview = null;
    }
    return;
  }

  if (t === 'text') {
    const str = prompt('Enter CAD text note:', 'NOTE');
    if (str && str.trim()) {
      pushUndo();
      const bbSpan = Math.max(state.doc.pageWidth, state.doc.pageHeight) * (state.doc.scaleFactor || 1);
      state.doc.entities.push({
        id: uid('t'),
        type: 'TEXT',
        layer: ensureLayer(state.doc, 'A-ANNO', { color: '#D8C79B' }).name,
        text: str.trim(),
        x: pt.x,
        y: pt.y,
        height: Math.max(10, bbSpan * 0.015),
        rotation: 0,
      });
      refreshAll();
    }
    return;
  }

  if (t === 'line') {
    if (state.pts.length === 0) {
      state.pts.push(pt);
      state.anchor = pt;
      updatePrompt('<strong>LINE</strong> · Click next point (Esc/Right-click to end)');
    } else {
      const prev = state.pts[state.pts.length - 1];
      if (dist(prev, pt) > 0.01) {
        pushUndo();
        state.doc.entities.push({
          id: uid('l'),
          type: 'LINE',
          layer: state.doc.activeLayer,
          x1: prev.x, y1: prev.y, x2: pt.x, y2: pt.y,
        });
        state.pts.push(pt);
        state.anchor = pt;
        refreshHeader();
      }
    }
    return;
  }

  if (t === 'polyline') {
    state.pts.push(pt);
    state.anchor = pt;
    updatePrompt(`<strong>PLINE</strong> · ${state.pts.length} vertices · Right-click or Enter to finish`);
    return;
  }

  if (t === 'rect') {
    if (state.pts.length === 0) {
      state.pts.push(pt);
      state.anchor = pt;
      updatePrompt('<strong>RECT</strong> · Click opposite corner');
    } else {
      const a = state.pts[0];
      pushUndo();
      state.doc.entities.push({
        id: uid('pl'),
        type: 'LWPOLYLINE',
        layer: state.doc.activeLayer,
        closed: true,
        points: [
          { x: a.x, y: a.y },
          { x: pt.x, y: a.y },
          { x: pt.x, y: pt.y },
          { x: a.x, y: pt.y },
        ],
      });
      state.pts = [];
      state.anchor = null;
      vp2d.preview = null;
      refreshAll();
    }
    return;
  }

  if (t === 'circle') {
    if (state.pts.length === 0) {
      state.pts.push(pt);
      state.anchor = pt;
      updatePrompt('<strong>CIRCLE</strong> · Click point on radius');
    } else {
      const c = state.pts[0];
      const r = dist(c, pt);
      if (r > 0.1) {
        pushUndo();
        state.doc.entities.push({
          id: uid('c'),
          type: 'CIRCLE',
          layer: state.doc.activeLayer,
          cx: c.x, cy: c.y, r,
        });
      }
      state.pts = [];
      state.anchor = null;
      vp2d.preview = null;
      refreshAll();
    }
    return;
  }

  if (t === 'arc') {
    state.pts.push(pt);
    if (state.pts.length < 3) {
      state.anchor = pt;
      updatePrompt(`<strong>ARC</strong> · Click point ${state.pts.length + 1}/3`);
    } else {
      const [p1, p2, p3] = state.pts;
      const fit = fitCircle([p1, p2, p3]);
      if (fit) {
        pushUndo();
        state.doc.entities.push({
          id: uid('a'),
          type: 'ARC',
          layer: state.doc.activeLayer,
          cx: fit.cx, cy: fit.cy, r: fit.r,
          startAngle: normalizeAngle(Math.atan2(p1.y - fit.cy, p1.x - fit.cx)),
          endAngle: normalizeAngle(Math.atan2(p3.y - fit.cy, p3.x - fit.cx)),
        });
      }
      state.pts = [];
      state.anchor = null;
      vp2d.preview = null;
      refreshAll();
    }
    return;
  }

  if (t === 'dim' || t === 'measure' || t === 'calibrate') {
    if (state.pts.length === 0) {
      state.pts.push(pt);
      state.anchor = pt;
      updatePrompt(`<strong>${t.toUpperCase()}</strong> · Click second point`);
    } else {
      const a = state.pts[0];
      const d = dist(a, pt);
      const u = UNITS[state.doc.unit] || UNITS.mm;
      if (t === 'dim' && d > 0.1) {
        pushUndo();
        state.doc.entities.push({
          id: uid('d'),
          type: 'DIMENSION',
          layer: ensureLayer(state.doc, 'A-DIM', { color: '#48A9E6', lineweight: 0.13 }).name,
          x1: a.x, y1: a.y, x2: pt.x, y2: pt.y,
          px: (a.x + pt.x) * 0.5, py: (a.y + pt.y) * 0.5,
        });
        refreshAll();
      } else if (t === 'measure') {
        toast(`Distance: ${(d / u.factor).toFixed(u.decimals)} ${u.label}`, 'ok');
      } else if (t === 'calibrate' && d > 0.1) {
        const currentVal = (d / u.factor).toFixed(1);
        const inp = prompt(`Measured ${currentVal} ${u.label}.\nEnter TRUE real-world distance in ${u.label}:`, currentVal);
        const trueVal = parseFloat(inp);
        if (Number.isFinite(trueVal) && trueVal > 0) {
          const ratio = (trueVal * u.factor) / d;
          pushUndo();
          for (const e of state.doc.entities) scaleEntity(e, 0, 0, ratio);
          state.doc.scaleFactor = (state.doc.scaleFactor || 1) * ratio;
          state.reconOpts.scaleFactor = state.doc.scaleFactor;
          vp2d.zoomExtents();
          refreshAll();
          toast(`Calibrated drawing 1:${(1 / ratio).toFixed(2)}× to ${trueVal} ${u.label}`, 'ok');
        }
        setTool('select');
      }
      state.pts = [];
      state.anchor = null;
      vp2d.preview = null;
    }
    return;
  }

  // Transform tools (move, copy, rotate, mirror, scale)
  if (['move', 'copy', 'rotate', 'mirror', 'scale'].includes(t)) {
    if (state.selectedIds.size === 0) {
      const hit = vp2d.pickEntity(rawWorld);
      if (hit) {
        state.selectedIds.add(hit.id);
        vp2d.selectedIds = new Set(state.selectedIds);
        vp2d.requestRender();
        updatePrompt(`<strong>${t.toUpperCase()}</strong> · Click base point`);
      }
      return;
    }
    if (state.pts.length === 0) {
      state.pts.push(pt);
      state.anchor = pt;
      updatePrompt(`<strong>${t.toUpperCase()}</strong> · Click target / second point`);
    } else {
      const base = state.pts[0];
      pushUndo();
      const targets = state.doc.entities.filter((e) => state.selectedIds.has(e.id));
      if (t === 'move') {
        for (const e of targets) translateEntity(e, pt.x - base.x, pt.y - base.y);
      } else if (t === 'copy') {
        const copies = targets.map((e) => {
          const c = structuredClone(e);
          c.id = uid(e.type.toLowerCase().slice(0, 2));
          translateEntity(c, pt.x - base.x, pt.y - base.y);
          return c;
        });
        state.doc.entities.push(...copies);
      } else if (t === 'rotate') {
        const ang = angleBetween(base, pt);
        for (const e of targets) rotateEntity(e, base.x, base.y, ang);
      } else if (t === 'mirror') {
        const copies = targets.map((e) => {
          const c = structuredClone(e);
          c.id = uid(e.type.toLowerCase().slice(0, 2));
          mirrorEntity(c, base, pt);
          return c;
        });
        state.doc.entities.push(...copies);
      } else if (t === 'scale') {
        const d = dist(base, pt);
        const factor = Math.max(0.05, d / 100);
        for (const e of targets) scaleEntity(e, base.x, base.y, factor);
      }
      state.pts = [];
      state.anchor = null;
      vp2d.preview = null;
      refreshAll();
    }
  }
}

function handlePointerMove(pt, screenPt) {
  const u = UNITS[state.doc.unit] || UNITS.mm;
  document.querySelector('#coord-readout').textContent =
    `${(pt.x / u.factor).toFixed(u.decimals)}, ${(pt.y / u.factor).toFixed(u.decimals)}`;

  if (state.marqueeStart) {
    vp2d.marquee = { startScreen: state.marqueeStart, curScreen: screenPt };
    vp2d.requestRender();
    return;
  }

  const t = state.tool;
  if (state.pts.length === 0) return;
  const a = state.pts[state.pts.length - 1];
  const d = dist(a, pt) / u.factor;
  const angDeg = ((angleBetween(a, pt) * 180) / Math.PI).toFixed(1);

  if (['line', 'dim', 'measure', 'calibrate', 'move', 'copy', 'mirror', 'rotate', 'scale'].includes(t)) {
    vp2d.preview = {
      type: 'LINE',
      x1: a.x, y1: a.y, x2: pt.x, y2: pt.y,
      color: t === 'calibrate' ? '#D9A05B' : '#48A9E6',
      label: `${d.toFixed(u.decimals)}${u.label}  ${angDeg}°`,
    };
  } else if (t === 'polyline') {
    vp2d.preview = { type: 'POLYLINE', points: [...state.pts, pt] };
  } else if (t === 'rect') {
    const w = Math.abs(pt.x - state.pts[0].x) / u.factor;
    const h = Math.abs(pt.y - state.pts[0].y) / u.factor;
    vp2d.preview = {
      type: 'RECT',
      x1: state.pts[0].x, y1: state.pts[0].y, x2: pt.x, y2: pt.y,
      label: `${w.toFixed(u.decimals)} × ${h.toFixed(u.decimals)}`,
    };
  } else if (t === 'circle') {
    vp2d.preview = {
      type: 'CIRCLE',
      cx: state.pts[0].x, cy: state.pts[0].y, r: dist(state.pts[0], pt),
      label: `R ${(dist(state.pts[0], pt) / u.factor).toFixed(u.decimals)}${u.label}`,
    };
  } else if (t === 'polygon') {
    const c = state.pts[0];
    const r = dist(c, pt);
    const startAng = angleBetween(c, pt);
    const n = state.polySides || 6;
    const pts = Array.from({ length: n + 1 }, (_, i) => {
      const a = startAng + (i / n) * Math.PI * 2;
      return { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r };
    });
    vp2d.preview = { type: 'POLYLINE', points: pts };
  }
}

function handlePointerUp(_pt, screenPt, ev) {
  if (state.marqueeStart) {
    const dx = Math.abs(screenPt.x - state.marqueeStart.x);
    const dy = Math.abs(screenPt.y - state.marqueeStart.y);
    if (dx > 4 || dy > 4) {
      vp2d.selectInMarquee(state.marqueeStart, screenPt, ev.shiftKey);
    } else if (!ev.shiftKey) {
      state.selectedIds.clear();
      vp2d.selectedIds.clear();
      vp2d.requestRender();
      if (state.activeTab === 'props') refreshInspector();
    }
    state.marqueeStart = null;
    vp2d.marquee = null;
    vp2d.requestRender();
  }
}

function handleRightClick() {
  if (state.tool === 'polyline' && state.pts.length >= 2) {
    pushUndo();
    state.doc.entities.push({
      id: uid('pl'),
      type: 'LWPOLYLINE',
      layer: state.doc.activeLayer,
      closed: false,
      points: state.pts.map((p) => ({ ...p })),
    });
    state.pts = [];
    state.anchor = null;
    vp2d.preview = null;
    refreshAll();
    return;
  }
  setTool('select');
}

function performTrim(clickPt) {
  const hit = vp2d.pickEntity(clickPt);
  if (!hit || hit.type !== 'LINE') {
    toast('Click a LINE segment to trim', 'warn');
    return;
  }
  const p1 = { x: hit.x1, y: hit.y1 };
  const p2 = { x: hit.x2, y: hit.y2 };
  const ts = [0, 1];
  for (const other of state.doc.entities) {
    if (other.id === hit.id || other.type !== 'LINE') continue;
    const inter = lineLineIntersect(p1, p2, { x: other.x1, y: other.y1 }, { x: other.x2, y: other.y2 }, true);
    if (inter && inter.t > 0.01 && inter.t < 0.99) ts.push(inter.t);
  }
  ts.sort((a, b) => a - b);
  const clickT = pointToSegment(clickPt, p1, p2).t;
  if (ts.length <= 2) {
    pushUndo();
    state.doc.entities = state.doc.entities.filter((e) => e.id !== hit.id);
    refreshAll();
    return;
  }
  let segStart = 0, segEnd = 1;
  for (let i = 0; i < ts.length - 1; i++) {
    if (clickT >= ts[i] && clickT <= ts[i + 1]) {
      segStart = ts[i];
      segEnd = ts[i + 1];
      break;
    }
  }
  pushUndo();
  state.doc.entities = state.doc.entities.filter((e) => e.id !== hit.id);
  const lerp = (t) => ({ x: p1.x + (p2.x - p1.x) * t, y: p1.y + (p2.y - p1.y) * t });
  if (segStart > 0.01) {
    const a = lerp(0), b = lerp(segStart);
    state.doc.entities.push({ ...structuredClone(hit), id: uid('l'), x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  if (segEnd < 0.99) {
    const a = lerp(segEnd), b = lerp(1);
    state.doc.entities.push({ ...structuredClone(hit), id: uid('l'), x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
  refreshAll();
  toast('Segment trimmed', 'ok');
}

// ---------------- Inspector Actions ----------------
const inspectorActions = {
  setTab(tab) {
    state.activeTab = tab;
    refreshInspector();
  },
  updateReconOpt(key, val) {
    state.reconOpts[key] = val;
    refreshInspector();
  },
  reconvert() {
    if (!state.rawCache) {
      toast('Re-reconstruction requires a loaded PDF source', 'warn');
      return;
    }
    pushUndo();
    const res = reconstructDrawing(
      state.rawCache,
      state.reconOpts,
      state.doc.layers,
      state.hasOCGLayers,
      state.extractionMode
    );
    state.doc.entities = res.entities;
    state.doc.layers = res.layers;
    state.doc.blocks = res.blocks;
    state.doc.zones = res.zones || [];
    state.doc.audit = res.audit;
    if (!state.doc.layers.some((l) => l.name === state.doc.activeLayer)) {
      state.doc.activeLayer = state.doc.layers[0]?.name || '0';
    }
    vp2d.setDocument(state.doc, state.refCanvas, false);
    if (state.viewMode === '3d') vp3d.loadDocument(state.doc, false);
    refreshAll();
    toast(`Reconstructed ${res.audit.finalCount} clean entities (${res.audit.arcsFitted + res.audit.circlesFitted} curves fit)`, 'ok');
  },
  setTool,
  setViewMode,
  setActiveLayer(name) {
    state.doc.activeLayer = name;
    refreshInspector();
  },
  addLayer(name) {
    ensureLayer(state.doc, name, { color: '#48A9E6' });
    state.doc.activeLayer = name;
    refreshAll();
  },
  isolateLayer(name) {
    for (const l of state.doc.layers) l.visible = l.name === name;
    state.doc.activeLayer = name;
    vp2d.requestRender();
    refreshInspector();
    toast(`Isolated layer ${name}`);
  },
  showAllLayers() {
    for (const l of state.doc.layers) l.visible = true;
    vp2d.requestRender();
    refreshInspector();
  },
  toggleLayerVis(name) {
    const l = state.doc.layers.find((x) => x.name === name);
    if (l) l.visible = !l.visible;
    vp2d.requestRender();
    if (state.viewMode === '3d') vp3d.loadDocument(state.doc, false);
    refreshInspector();
  },
  toggleLayerLock(name) {
    const l = state.doc.layers.find((x) => x.name === name);
    if (l) l.locked = !l.locked;
    refreshInspector();
  },
  updateLayer(name, patch) {
    const l = state.doc.layers.find((x) => x.name === name);
    if (!l) return;
    Object.assign(l, patch);
    vp2d.requestRender();
    if (state.viewMode === '3d' && patch.extrudeHeight != null) vp3d.loadDocument(state.doc, false);
    refreshInspector();
  },
  updateSelected(patch) {
    if (state.selectedIds.size === 0) return;
    pushUndo();
    for (const e of state.doc.entities) {
      if (state.selectedIds.has(e.id)) Object.assign(e, patch);
    }
    vp2d.requestRender();
    if (state.viewMode === '3d') vp3d.loadDocument(state.doc, false);
    refreshAll();
  },
  deleteSelected() {
    if (state.selectedIds.size === 0) return;
    pushUndo();
    state.doc.entities = state.doc.entities.filter((e) => !state.selectedIds.has(e.id));
    state.selectedIds.clear();
    vp2d.selectedIds.clear();
    refreshAll();
    toast('Deleted selection');
  },
  autoHeal() {
    inspectorActions.smartOptimize();
  },
  smartOptimize() {
    pushUndo();
    const res = smartCleanupDrawing(state.doc, 4.0);
    vp2d.setDocument(state.doc, state.refCanvas, false);
    if (state.viewMode === '3d') vp3d.loadDocument(state.doc, false);
    refreshAll();
    const summary =
      res.totalFixes > 0
        ? `Optimized: ${res.duplicatesRemoved} dups removed, ${res.straightened} lines straightened, ${res.gapsHealed} gaps healed`
        : 'Drawing is already clean & watertight!';
    toast(summary, 'ok');
  },
  removePin(id) {
    pushUndo();
    state.doc.pins = (state.doc.pins || []).filter((p) => p.id !== id);
    refreshAll();
    toast('Resolved review pin', 'ok');
  },
  selectBlock(sig) {
    const b = state.doc.blocks?.find((x) => x.signature === sig);
    if (!b) return;
    state.selectedIds = new Set(b.ids);
    vp2d.selectedIds = new Set(b.ids);
    vp2d.requestRender();
    toast(`Selected ${b.count}× ${b.name}`);
  },
  exportCSV() {
    const slug = (state.doc.title || 'drawing').replace(/\s+/g, '_').toLowerCase();
    downloadBlob(exportToCSV(state.doc), `${slug}_takeoff.csv`, 'text/csv');
    toast('Exported takeoff CSV', 'ok');
  },
};

function performFillet(l1, click1, l2, click2) {
  const inter = lineLineIntersect(
    { x: l1.x1, y: l1.y1 },
    { x: l1.x2, y: l1.y2 },
    { x: l2.x1, y: l2.y1 },
    { x: l2.x2, y: l2.y2 },
    false
  );
  if (!inter) {
    toast('Selected lines are parallel and do not meet', 'warn');
    return;
  }
  const u = UNITS[state.doc.unit] || UNITS.mm;
  const rStr = prompt(`Corner fillet radius (${u.label}, 0 for sharp corner):`, '250');
  const r = Math.max(0, (parseFloat(rStr) || 0) * u.factor);

  const farEnd = (line, click) => {
    const d1 = dist({ x: line.x1, y: line.y1 }, click);
    const d2 = dist({ x: line.x2, y: line.y2 }, click);
    const pA = { x: line.x1, y: line.y1 };
    const pB = { x: line.x2, y: line.y2 };
    // Keep the endpoint furthest from intersection on the clicked side
    const len1 = dist(pA, inter);
    const len2 = dist(pB, inter);
    if (d1 < d2 && len1 > 0.5) return pA;
    return len2 > 0.5 ? pB : pA;
  };

  const e1 = farEnd(l1, click1);
  const e2 = farEnd(l2, click2);
  const v1 = { x: e1.x - inter.x, y: e1.y - inter.y };
  const v2 = { x: e2.x - inter.x, y: e2.y - inter.y };
  const m1 = Math.hypot(v1.x, v1.y);
  const m2 = Math.hypot(v2.x, v2.y);
  if (m1 < 1e-3 || m2 < 1e-3) return;
  const u1 = { x: v1.x / m1, y: v1.y / m1 };
  const u2 = { x: v2.x / m2, y: v2.y / m2 };
  const dot = Math.max(-0.999, Math.min(0.999, u1.x * u2.x + u1.y * u2.y));
  const halfAng = Math.acos(dot) * 0.5;
  const tanDist = r > 0 ? r / Math.tan(halfAng) : 0;

  pushUndo();
  const t1 = { x: inter.x + u1.x * tanDist, y: inter.y + u1.y * tanDist };
  const t2 = { x: inter.x + u2.x * tanDist, y: inter.y + u2.y * tanDist };
  l1.x1 = t1.x; l1.y1 = t1.y; l1.x2 = e1.x; l1.y2 = e1.y;
  l2.x1 = t2.x; l2.y1 = t2.y; l2.x2 = e2.x; l2.y2 = e2.y;

  if (r > 0.1) {
    const bis = { x: u1.x + u2.x, y: u1.y + u2.y };
    const bm = Math.hypot(bis.x, bis.y) || 1;
    const cDist = r / Math.sin(halfAng);
    const cx = inter.x + (bis.x / bm) * cDist;
    const cy = inter.y + (bis.y / bm) * cDist;
    let a1 = normalizeAngle(Math.atan2(t1.y - cy, t1.x - cx));
    let a2 = normalizeAngle(Math.atan2(t2.y - cy, t2.x - cx));
    let sweep = normalizeAngle(a2 - a1);
    if (sweep > Math.PI) {
      const tmp = a1; a1 = a2; a2 = tmp;
    }
    state.doc.entities.push({
      id: uid('a'),
      type: 'ARC',
      layer: l1.layer,
      cx, cy, r,
      startAngle: a1,
      endAngle: a2,
    });
  }
  refreshAll();
  toast(r > 0.1 ? `Rounded corner (R${(r / u.factor).toFixed(1)}${u.label})` : 'Joined sharp corner', 'ok');
  setTool('select');
}

function runArrayAction() {
  if (state.selectedIds.size === 0) {
    toast('Select one or more objects first, then click Array', 'warn');
    return;
  }
  const u = UNITS[state.doc.unit] || UNITS.mm;
  openArrayModal(u.label, (cfg) => {
    const targets = state.doc.entities.filter((e) => state.selectedIds.has(e.id));
    if (!targets.length) return;
    pushUndo();
    let created = 0;
    if (cfg.mode === 'rect') {
      for (let r = 0; r < cfg.rows; r++) {
        for (let c = 0; c < cfg.cols; c++) {
          if (r === 0 && c === 0) continue;
          for (const src of targets) {
            const copy = structuredClone(src);
            copy.id = uid(src.type.toLowerCase().slice(0, 2));
            translateEntity(copy, c * cfg.dx * u.factor, r * cfg.dy * u.factor);
            state.doc.entities.push(copy);
            created++;
          }
        }
      }
    } else {
      // Polar array around offset center
      const first = targets[0];
      const cx = (first.cx ?? first.x1 ?? first.x ?? 0) - cfg.radius * u.factor;
      const cy = first.cy ?? first.y1 ?? first.y ?? 0;
      const stepRad = ((cfg.totalAngle * Math.PI) / 180) / (cfg.totalAngle >= 360 ? cfg.count : Math.max(1, cfg.count - 1));
      for (let i = 1; i < cfg.count; i++) {
        for (const src of targets) {
          const copy = structuredClone(src);
          copy.id = uid(src.type.toLowerCase().slice(0, 2));
          rotateEntity(copy, cx, cy, i * stepRad);
          state.doc.entities.push(copy);
          created++;
        }
      }
    }
    refreshAll();
    toast(`Created ${created} pattern copies`, 'ok');
  });
}

function runJoinAction() {
  const selLines = state.doc.entities.filter((e) => state.selectedIds.has(e.id) && e.type === 'LINE');
  if (selLines.length < 2) {
    toast('Select 2 or more connected lines to join into a shape', 'warn');
    return;
  }
  const tol = 3.0 * Math.max(1, (state.doc.scaleFactor || 1) * 0.25);
  const used = new Set();
  const chain = [{ x: selLines[0].x1, y: selLines[0].y1 }, { x: selLines[0].x2, y: selLines[0].y2 }];
  used.add(selLines[0].id);

  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const l of selLines) {
      if (used.has(l.id)) continue;
      const head = chain[0];
      const tail = chain[chain.length - 1];
      const a = { x: l.x1, y: l.y1 };
      const b = { x: l.x2, y: l.y2 };
      if (dist(tail, a) <= tol) { chain.push(b); used.add(l.id); progressed = true; }
      else if (dist(tail, b) <= tol) { chain.push(a); used.add(l.id); progressed = true; }
      else if (dist(head, b) <= tol) { chain.unshift(a); used.add(l.id); progressed = true; }
      else if (dist(head, a) <= tol) { chain.unshift(b); used.add(l.id); progressed = true; }
    }
  }
  if (used.size < 2) {
    toast('Selected lines do not touch end-to-end', 'warn');
    return;
  }
  const closed = chain.length >= 4 && dist(chain[0], chain[chain.length - 1]) <= tol;
  if (closed) chain.pop();
  pushUndo();
  state.doc.entities = state.doc.entities.filter((e) => !used.has(e.id));
  const poly = { id: uid('pl'), type: 'LWPOLYLINE', layer: selLines[0].layer, closed, points: chain };
  state.doc.entities.push(poly);
  state.selectedIds = new Set([poly.id]);
  vp2d.selectedIds = new Set([poly.id]);
  refreshAll();
  toast(`Joined ${used.size} lines into ${closed ? 'closed' : 'open'} polyline`, 'ok');
}

function runExplodeAction() {
  const polys = state.doc.entities.filter((e) => state.selectedIds.has(e.id) && e.type === 'LWPOLYLINE' && e.points?.length >= 2);
  if (polys.length === 0) {
    toast('Select a connected polyline / rectangle to explode into lines', 'warn');
    return;
  }
  pushUndo();
  const ids = new Set(polys.map((p) => p.id));
  state.doc.entities = state.doc.entities.filter((e) => !ids.has(e.id));
  let created = 0;
  for (const pl of polys) {
    const count = pl.closed ? pl.points.length : pl.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = pl.points[i];
      const b = pl.points[(i + 1) % pl.points.length];
      state.doc.entities.push({ id: uid('l'), type: 'LINE', layer: pl.layer, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
      created++;
    }
  }
  state.selectedIds.clear();
  vp2d.selectedIds.clear();
  refreshAll();
  toast(`Exploded into ${created} individual lines`, 'ok');
}

// ---------------- Real PDF / DXF / SVG / JSON Loading Pipeline ----------------
async function loadPdfBytes(bytes, title, suggestedScale = 1, pageScales = null) {
  try {
    const { pdfDoc, numPages, meta } = await loadPdfDocument(bytes);
    state.pdfDoc = pdfDoc;
    state.pageScales = pageScales;
    state.doc = createEmptyDocument(title || meta.title || 'Imported PDF');
    state.doc.pageCount = numPages;
    state.doc.pdfMeta = { ...meta, pages: numPages };
    const initialScale = pageScales?.[0] ?? suggestedScale;
    state.reconOpts.scaleFactor = initialScale;
    state.doc.scaleFactor = initialScale;
    await loadPdfSheet(1);
    toast(`Converted ${numPages > 1 ? `sheet 1/${numPages}` : 'PDF'} — ${state.doc.entities.length} CAD entities (${state.doc.audit.arcsFitted + state.doc.audit.circlesFitted} curves fit)`, 'ok');
  } catch (err) {
    console.error('PDF load error:', err);
    toast(`Failed to parse PDF: ${err.message}`, 'warn');
  }
}

async function loadPdfSheet(pageNum) {
  if (!state.pdfDoc) return;
  const count = state.doc.pageCount || state.pdfDoc.numPages || 1;
  const target = Math.max(1, Math.min(count, Number(pageNum) || 1));
  const seq = ++sheetLoadSeq;

  // Immediately highlight target pill & slide window for snappy feedback
  state.doc.activePage = target;
  refreshSheets();

  if (state.pageScales && state.pageScales[target - 1] != null) {
    state.reconOpts.scaleFactor = state.pageScales[target - 1];
    state.doc.scaleFactor = state.pageScales[target - 1];
  }

  try {
    const parsed = await parsePdfPage(state.pdfDoc, target, 2.0);
    if (seq !== sheetLoadSeq) return; // Discard stale response from rapid clicks
    state.rawCache = parsed.rawEntities;
    state.refCanvas = parsed.refCanvas;
    state.hasOCGLayers = parsed.hasOCGLayers;
    state.extractionMode = parsed.extractionMode;

    const res = reconstructDrawing(
      parsed.rawEntities,
      state.reconOpts,
      [],
      parsed.hasOCGLayers,
      parsed.extractionMode
    );

    state.doc.activePage = target;
    state.doc.pageWidth = parsed.pageWidth;
    state.doc.pageHeight = parsed.pageHeight;
    state.doc.layers = res.layers;
    state.doc.entities = res.entities;
    state.doc.blocks = res.blocks;
    state.doc.zones = res.zones || [];
    state.doc.audit = res.audit;
    state.doc.activeLayer = res.layers[0]?.name || '0';
    state.selectedIds.clear();
    state.history.clear();

    vp2d.selectedIds.clear();
    vp2d.setDocument(state.doc, state.refCanvas, true);
    if (state.viewMode === '3d') vp3d.loadDocument(state.doc, true);
    refreshAll();
  } catch (err) {
    console.error(`Failed to load sheet ${target}:`, err);
    toast(`Failed to load sheet P${target}: ${err.message}`, 'warn');
  }
}

async function handleImportFile(file) {
  const name = file.name;
  const ext = name.split('.').pop().toLowerCase();
  const baseTitle = name.replace(/\.[^.]+$/, '');

  if (ext === 'pdf') {
    const buf = await file.arrayBuffer();
    await loadPdfBytes(new Uint8Array(buf), baseTitle, 1);
  } else if (ext === 'dxf') {
    const txt = await file.text();
    const res = parseDXF(txt);
    state.doc = createEmptyDocument(baseTitle);
    state.doc.sourceType = 'DXF';
    state.doc.layers = res.layers;
    state.doc.entities = res.entities;
    state.doc.activeLayer = res.layers[0]?.name || '0';
    state.rawCache = null;
    state.refCanvas = null;
    vp2d.setDocument(state.doc, null, true);
    refreshAll();
    toast(`Opened DXF (${res.entities.length} entities)`, 'ok');
  } else if (ext === 'svg') {
    const txt = await file.text();
    const res = parseSVG(txt);
    state.doc = createEmptyDocument(baseTitle);
    state.doc.sourceType = 'SVG';
    state.doc.layers = res.layers;
    state.doc.entities = res.entities;
    state.doc.activeLayer = res.layers[0]?.name || '0';
    state.rawCache = null;
    state.refCanvas = null;
    vp2d.setDocument(state.doc, null, true);
    refreshAll();
    toast(`Imported SVG (${res.entities.length} entities)`, 'ok');
  } else if (ext === 'json') {
    const txt = await file.text();
    const data = JSON.parse(txt);
    if (data && Array.isArray(data.entities)) {
      state.doc = { ...createEmptyDocument(baseTitle), ...data };
      vp2d.setDocument(state.doc, null, true);
      refreshAll();
      toast('Opened Draftline project', 'ok');
    }
  } else {
    toast('Unsupported file format. Drop a PDF, DXF, SVG, or JSON.', 'warn');
  }
}

// ---------------- AutoCAD Command Line Engine ----------------
function runCommand(raw) {
  const cmd = raw.trim();
  if (!cmd) return;

  // Support coordinate entry during active drawing tool: x,y or @dx,dy or @dist<ang
  if (state.pts.length > 0 && /^@?[-+]?\d/.test(cmd)) {
    const u = UNITS[state.doc.unit] || UNITS.mm;
    const base = state.pts[state.pts.length - 1];
    let target = null;
    const polar = cmd.match(/^@([-+]?\d*\.?\d+)<([-+]?\d*\.?\d+)$/);
    const rel = cmd.match(/^@([-+]?\d*\.?\d+)[,\s]+([-+]?\d*\.?\d+)$/);
    const abs = cmd.match(/^([-+]?\d*\.?\d+)[,\s]+([-+]?\d*\.?\d+)$/);
    if (polar) {
      const len = parseFloat(polar[1]) * u.factor;
      const ang = (parseFloat(polar[2]) * Math.PI) / 180;
      target = { x: base.x + Math.cos(ang) * len, y: base.y + Math.sin(ang) * len };
    } else if (rel) {
      target = { x: base.x + parseFloat(rel[1]) * u.factor, y: base.y + parseFloat(rel[2]) * u.factor };
    } else if (abs) {
      target = { x: parseFloat(abs[1]) * u.factor, y: parseFloat(abs[2]) * u.factor };
    }
    if (target) {
      handlePointerDown(target, vp2d.worldToScreen(target.x, target.y), { shiftKey: false });
      return;
    }
  }

  const up = cmd.toUpperCase();
  const aliases = {
    L: 'line', LINE: 'line',
    PL: 'polyline', PLINE: 'polyline',
    REC: 'rect', RECT: 'rect', RECTANG: 'rect',
    POL: 'polygon', POLYGON: 'polygon',
    C: 'circle', CIRCLE: 'circle',
    A: 'arc', ARC: 'arc',
    H: 'hatch', HATCH: 'hatch', FILL: 'hatch',
    T: 'text', TEXT: 'text',
    DI: 'dim', DIM: 'dim',
    ME: 'measure', DIST: 'measure',
    M: 'move', MOVE: 'move',
    CO: 'copy', COPY: 'copy',
    RO: 'rotate', ROTATE: 'rotate',
    MI: 'mirror', MIRROR: 'mirror',
    SC: 'scale', SCALE: 'scale',
    AR: 'array', ARRAY: 'array',
    O: 'offset', OFFSET: 'offset',
    TR: 'trim', TRIM: 'trim',
    F: 'fillet', FILLET: 'fillet',
    J: 'join', JOIN: 'join',
    X: 'explode', EXPLODE: 'explode',
    PIN: 'pin', TRACE: 'pin', NOTE: 'pin',
    E: 'erase', ERASE: 'erase',
    CAL: 'calibrate', CALIBRATE: 'calibrate',
    V: 'select', SELECT: 'select',
  };

  if (aliases[up]) return setTool(aliases[up]);
  if (up === 'Z' || up === 'ZE' || up === 'Z E' || up === 'ZOOM E') {
    vp2d.zoomExtents();
    return toast('Zoomed to extents');
  }
  if (up === 'U' || up === 'UNDO') return doUndo();
  if (up === 'REDO') return doRedo();
  if (up === '3D') return setViewMode('3d');
  if (up === '2D') return setViewMode('2d');
  if (up === 'COMPARE' || up === 'DIFF') return setViewMode('compare');
  if (up === 'LA' || up === 'LAYER') {
    state.activeTab = 'layers';
    state.inspectorOpen = true;
    return refreshInspector();
  }
  if (up === 'AUDIT' || up === 'HEAL' || up === 'CLEAN' || up === 'OPTIMIZE') return inspectorActions.smartOptimize();
  if (up === 'RECONVERT' || up === 'CONVERT') return inspectorActions.reconvert();
  if (up === 'EXPORT' || up === 'DXF') return openExportHub();
  if (up === 'NEW') return createBlankDrawing();
  if (up === 'OPEN') return document.querySelector('#file-input').click();
  if (up === 'SAVE') return saveProjectJSON();
  if (up === 'SAMPLES') return openSamples();
  if (up === 'GUIDE' || up === 'HELP') return openGuide();
  if (up === 'DEL' || up === 'DELETE') return inspectorActions.deleteSelected();

  toast(`Unknown command: ${cmd}`, 'warn');
}

// ---------------- File Actions ----------------
function createBlankDrawing() {
  openNewDrawingModal(({ title, unit, pageWidth, pageHeight }) => {
    sheetLoadSeq++;
    state.pdfDoc = null;
    state.refCanvas = null;
    state.rawCache = null;
    state.pageScales = null;
    state.doc = createEmptyDocument(title);
    state.doc.unit = unit;
    state.doc.pageWidth = pageWidth;
    state.doc.pageHeight = pageHeight;
    state.doc.pageCount = 1;
    state.doc.activePage = 1;
    state.doc.scaleFactor = 1;
    state.doc.sourceType = 'NEW';
    state.selectedIds.clear();
    state.history.clear();
    vp2d.selectedIds.clear();
    setViewMode('2d');
    vp2d.setDocument(state.doc, null, true);
    refreshAll();
    toast(`Created blank drawing: ${title}`, 'ok');
  });
}

function saveProjectJSON() {
  const slug = (state.doc.title || 'drawing').replace(/[^a-zA-Z0-9_\-]+/g, '_').toLowerCase();
  downloadBlob(JSON.stringify(state.doc, null, 2), `${slug}.draftline.json`, 'application/json');
  toast(`Saved ${slug}.draftline.json`, 'ok');
}

function renameDrawing() {
  const next = prompt('Rename drawing:', state.doc.title);
  if (next && next.trim()) {
    state.doc.title = next.trim();
    refreshHeader();
  }
}

function openSamples() {
  openSamplesModal(async (sample) => {
    const bytes = sample.buildPdf();
    await loadPdfBytes(bytes, sample.name, sample.suggestedScale, sample.pageScales || null);
  }, toast);
}

// ---------------- Event Wiring ----------------
const fileMenuBtn = document.querySelector('#btn-file-menu');
const fileMenu = document.querySelector('#file-menu');
const closeFileMenu = () => {
  fileMenu.classList.remove('open');
  fileMenuBtn.setAttribute('aria-expanded', 'false');
};
fileMenuBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const open = fileMenu.classList.toggle('open');
  fileMenuBtn.setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (e) => {
  if (!e.target.closest('#file-menu-wrap')) closeFileMenu();
});
fileMenu.querySelectorAll('[data-menu]').forEach((item) => {
  item.addEventListener('click', () => {
    closeFileMenu();
    const act = item.dataset.menu;
    if (act === 'new') createBlankDrawing();
    else if (act === 'open') document.querySelector('#file-input').click();
    else if (act === 'samples') openSamples();
    else if (act === 'save') saveProjectJSON();
    else if (act === 'export') openExportHub();
    else if (act === 'rename') renameDrawing();
    else if (act === 'calibrate') setTool('calibrate');
    else if (act === 'guide') openGuide();
  });
});

async function batchExportAllSheetsDXF(version = 'R2018') {
  if (!state.pdfDoc || (state.doc.pageCount || 1) <= 1) {
    const slug = (state.doc.title || 'drawing').replace(/[^a-zA-Z0-9_\-]+/g, '_').toLowerCase();
    downloadBlob(exportToDXF(state.doc, version), `${slug}_${version.toLowerCase()}.dxf`, 'application/dxf');
    toast(`Exported ${slug}_${version.toLowerCase()}.dxf`, 'ok');
    return;
  }
  const total = state.doc.pageCount;
  const slug = (state.doc.title || 'drawing').replace(/[^a-zA-Z0-9_\-]+/g, '_').toLowerCase();
  toast(`Batch converting ${total} sheets to DXF ${version}…`, 'info');
  for (let p = 1; p <= total; p++) {
    const parsed = await parsePdfPage(state.pdfDoc, p, 1.0);
    const scale = state.pageScales?.[p - 1] ?? state.reconOpts.scaleFactor ?? 1;
    const res = reconstructDrawing(
      parsed.rawEntities,
      { ...state.reconOpts, scaleFactor: scale },
      [],
      parsed.hasOCGLayers,
      parsed.extractionMode
    );
    const tempDoc = { ...createEmptyDocument(`${state.doc.title} P${p}`), unit: state.doc.unit, layers: res.layers, entities: res.entities };
    downloadBlob(exportToDXF(tempDoc, version), `${slug}_sheet_${p}_${version.toLowerCase()}.dxf`, 'application/dxf');
  }
  toast(`Batch exported ${total} DXF sheets!`, 'ok');
}

function openExportHub() {
  openExportModal(state.doc, state.theme, toast, batchExportAllSheetsDXF);
}

function openGuide() {
  openUserGuideModal({
    compare: () => setViewMode('compare'),
    '3d': () => setViewMode('3d'),
    optimize: () => inspectorActions.smartOptimize(),
    palette: () => openPalette(),
    new: () => createBlankDrawing(),
    export: () => openExportHub(),
    samples: () => openSamples(),
  });
}

function openPalette() {
  openCommandPalette([
    { title: 'Smart Optimize & Cleanup', desc: 'Remove duplicates, straighten crooked walls & heal micro-gaps', keywords: 'clean fix optimize audit heal', key: 'CLEAN', run: () => inspectorActions.smartOptimize() },
    { title: 'Compare PDF vs CAD (Split Curtain)', desc: 'Drag divider to verify conversion accuracy visually', keywords: 'diff overlay verify proof', key: '2', run: () => setViewMode('compare') },
    { title: 'Open 3D Extrusion View', desc: 'Orbit extruded walls, windows, columns & parts', keywords: '3d model solid extrude orbit', key: '3', run: () => setViewMode('3d') },
    { title: 'User Guide (Beginner Friendly)', desc: 'Step-by-step instructions & AutoCAD comparison', keywords: 'help tutorial learn novice docs', key: 'F1', run: () => openGuide() },
    { title: 'New Blank Drawing', desc: 'Start fresh with custom units & sheet size', keywords: 'create file blank sheet', key: '⌘N', run: () => createBlankDrawing() },
    { title: 'Open PDF / DXF / SVG / JSON', desc: 'Convert a new AutoCAD PDF or CAD file', keywords: 'import upload file load', key: '⌘O', run: () => document.querySelector('#file-input').click() },
    { title: 'Browse Sample AutoCAD PDFs', desc: 'Load 3-sheet set, Floor Plan, Gearset, or P&ID', keywords: 'example demo template', run: () => openSamples() },
    { title: 'Export Drawing (DXF, SVG, PDF, 3D)', desc: 'Download AutoCAD-ready DXF or 3D OBJ/STL', keywords: 'download autocad dwg save stl obj', key: '⌘E', run: () => openExportModal(state.doc, state.theme, toast) },
    { title: 'Save Project (.json)', desc: 'Save lossless editable project with layers & pins', keywords: 'backup save', key: '⌘S', run: () => saveProjectJSON() },
    { title: 'Calibrate Drawing Scale', desc: 'Click a known wall length to rescale 1:1', keywords: 'scale resize units calibrate', key: 'CAL', run: () => setTool('calibrate') },
    { title: 'Draw Line', desc: 'Point-to-point straight segment', keywords: 'wall draw straight', key: 'L', run: () => setTool('line') },
    { title: 'Draw Connected Shape (Polyline)', desc: 'Multi-segment outline for rooms or parts', keywords: 'shape outline room', key: 'PL', run: () => setTool('polyline') },
    { title: 'Draw Rectangle', desc: 'Two-corner closed box', keywords: 'box square rect', key: 'REC', run: () => setTool('rect') },
    { title: 'Draw Regular Polygon', desc: 'Triangle, hexagon, octagon, or any N-gon', keywords: 'hex oct shape', key: 'POL', run: () => setTool('polygon') },
    { title: 'Draw Circle', desc: 'Center point and radius', keywords: 'round hole ring', key: 'C', run: () => setTool('circle') },
    { title: 'Draw 3-Point Arc', desc: 'Curved arc through three clicks', keywords: 'curve bend swing', key: 'A', run: () => setTool('arc') },
    { title: 'Fill / Hatch Area', desc: 'Add ANSI31 stripes, crosshatch, or solid shading', keywords: 'shade fill pattern room', key: 'H', run: () => setTool('hatch') },
    { title: 'Round Corner (Fillet)', desc: 'Smooth tangent arc between two lines', keywords: 'corner curve smooth bevel', key: 'F', run: () => setTool('fillet') },
    { title: 'Repeat Pattern (Array)', desc: 'Clone selection in a grid or circular bolt pattern', keywords: 'repeat duplicate grid polar copy', key: 'AR', run: () => runArrayAction() },
    { title: 'Parallel Offset', desc: 'Create a parallel wall or concentric circle', keywords: 'wall thickness parallel copy', key: 'O', run: () => setTool('offset') },
    { title: 'Trim Segment', desc: 'Snip line sticking past an intersection', keywords: 'cut snip shorten', key: 'TR', run: () => setTool('trim') },
    { title: 'Join Lines into Closed Shape', desc: 'Fuse touching segments into one polyline', keywords: 'merge combine connect', key: 'J', run: () => runJoinAction() },
    { title: 'Explode Shape into Lines', desc: 'Split polyline back into individual segments', keywords: 'break ungroup split', key: 'X', run: () => runExplodeAction() },
    { title: 'Drop Review Note Pin', desc: 'Non-destructive comment pin (excluded from DXF)', keywords: 'comment feedback markup trace', key: 'PIN', run: () => setTool('pin') },
    { title: 'Add Dimension', desc: 'Place live measurement annotation', keywords: 'measure length size', key: 'DI', run: () => setTool('dim') },
    { title: 'Measure Distance', desc: 'Quick point-to-point distance readout', keywords: 'ruler check', key: 'ME', run: () => setTool('measure') },
    { title: 'Add Text Label', desc: 'Place editable note on the drawing', keywords: 'label annotate write', key: 'T', run: () => setTool('text') },
    { title: 'Switch Theme (Dark / Vellum Light)', desc: 'Toggle Obsidian Dark or archival paper mode', keywords: 'light dark mode color', run: () => document.querySelector('#btn-theme').click() },
    { title: 'Zoom to Fit Sheet', desc: 'Center the entire drawing on screen', keywords: 'fit extents center reset view', key: 'Z', run: () => vp2d.zoomExtents() },
  ]);
}

document.querySelector('#btn-new').addEventListener('click', createBlankDrawing);
document.querySelector('#btn-import').addEventListener('click', () => document.querySelector('#file-input').click());
document.querySelector('#file-input').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleImportFile(file);
  e.target.value = '';
});

document.querySelector('#btn-palette').addEventListener('click', openPalette);
document.querySelector('#btn-guide').addEventListener('click', openGuide);
document.querySelector('#doc-title-wrap').addEventListener('click', renameDrawing);

document.querySelector('#btn-undo').addEventListener('click', doUndo);
document.querySelector('#btn-redo').addEventListener('click', doRedo);
document.querySelector('#btn-fit').addEventListener('click', () => vp2d.zoomExtents());
document.querySelector('#btn-shortcuts').addEventListener('click', openShortcutsModal);
document.querySelector('#btn-export').addEventListener('click', openExportHub);

document.querySelector('#btn-inspector-toggle').addEventListener('click', (e) => {
  state.inspectorOpen = !state.inspectorOpen;
  e.currentTarget.classList.toggle('active', state.inspectorOpen);
  refreshInspector();
  setTimeout(() => { vp2d.resize(); vp3d.resize(); }, 210);
});

document.querySelector('#btn-theme').addEventListener('click', (e) => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  e.currentTarget.innerHTML = state.theme === 'dark' ? ICONS.sun : ICONS.moon;
  vp2d.setTheme(state.theme);
  vp3d.setTheme(state.theme);
});

document.querySelectorAll('[data-view]').forEach((b) => {
  b.addEventListener('click', () => setViewMode(b.dataset.view));
});

// Compare mode sub-controls
document.querySelectorAll('[data-cmp]').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-cmp]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    vp2d.compareStyle = b.dataset.cmp;
    document.querySelector('#cmp-opacity-wrap').style.display = b.dataset.cmp === 'blend' ? 'flex' : 'none';
    vp2d.requestRender();
  });
});
document.querySelector('#cmp-opacity').addEventListener('input', (e) => {
  vp2d.pdfOpacity = parseFloat(e.target.value);
  vp2d.requestRender();
});

// 3D mode sub-controls
document.querySelectorAll('[data-3dstyle]').forEach((b) => {
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-3dstyle]').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    vp3d.setStyle(b.dataset['3dstyle']);
  });
});
document.querySelector('#v3d-height').addEventListener('input', (e) => {
  vp3d.setHeightScale(parseFloat(e.target.value));
});
document.querySelector('#v3d-section').addEventListener('input', (e) => {
  vp3d.setSectionCut(parseFloat(e.target.value));
});

// Status bar toggles
const bindStatusToggle = (id, key, label) => {
  document.querySelector(`#${id}`).addEventListener('click', (e) => {
    vp2d[key] = !vp2d[key];
    e.currentTarget.classList.toggle('on', vp2d[key]);
    vp2d.requestRender();
    void label;
  });
};
bindStatusToggle('tog-osnap', 'osnap', 'OSNAP');
bindStatusToggle('tog-ortho', 'ortho', 'ORTHO');
bindStatusToggle('tog-polar', 'polar', 'POLAR');
bindStatusToggle('tog-grid', 'showGrid', 'GRID');
bindStatusToggle('tog-lwt', 'showLineweights', 'LWT');
bindStatusToggle('tog-zones', 'showZones', 'ZONES');

document.querySelector('#unit-select').addEventListener('change', (e) => {
  state.doc.unit = e.target.value;
  refreshAll();
});

// Command line input
const cmdInput = document.querySelector('#cmd-input');
cmdInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    runCommand(cmdInput.value);
    cmdInput.value = '';
    cmdInput.blur();
  } else if (e.key === 'Escape') {
    cmdInput.value = '';
    cmdInput.blur();
    setTool('select');
  }
});

// Global keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') {
    vp2d.spaceDown = true;
    e.preventDefault();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey) {
    const mk = e.key.toLowerCase();
    if (mk === 'k') { e.preventDefault(); return openPalette(); }
    if (mk === 'n') { e.preventDefault(); return createBlankDrawing(); }
    if (mk === 'o') { e.preventDefault(); return document.querySelector('#file-input').click(); }
    if (mk === 's') { e.preventDefault(); return saveProjectJSON(); }
    if (mk === 'e') { e.preventDefault(); return openExportHub(); }
  }
  if (e.key === 'F1') {
    e.preventDefault();
    return openGuide();
  }
  if (e.key === 'Escape') {
    closeFileMenu();
    return setTool('select');
  }
  if (e.key === 'Delete' || e.key === 'Backspace') return inspectorActions.deleteSelected();
  if (e.key === 'F8') {
    vp2d.ortho = !vp2d.ortho;
    document.querySelector('#tog-ortho').classList.toggle('on', vp2d.ortho);
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    cmdInput.focus();
    return;
  }
  if (e.key === '?') return openShortcutsModal();
  if (e.key === '1') return setViewMode('2d');
  if (e.key === '2') return setViewMode('compare');
  if (e.key === '3') return setViewMode('3d');
  if (e.key === 'PageDown' || e.key === ']') {
    e.preventDefault();
    return stepSheet(1, false);
  }
  if (e.key === 'PageUp' || e.key === '[') {
    e.preventDefault();
    return stepSheet(-1, false);
  }
  const k = e.key.toLowerCase();
  if (k === 'v') setTool('select');
  else if (k === 'l') setTool('line');
  else if (k === 'c') setTool('circle');
  else if (k === 'a') setTool('arc');
  else if (k === 'h') setTool('hatch');
  else if (k === 'f') setTool('fillet');
  else if (k === 'j') setTool('join');
  else if (k === 'x') setTool('explode');
  else if (k === 'm') setTool('move');
  else if (k === 'o') setTool('offset');
  else if (k === 't') setTool('text');
  else if (k === 'z') vp2d.zoomExtents();
});

// Mouse wheel directly on sheet pill bar cycles sheets
document.querySelector('#sheet-pills').addEventListener(
  'wheel',
  (ev) => {
    ev.preventDefault();
    const delta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
    if (Math.abs(delta) > 2) stepSheet(delta > 0 ? 1 : -1, true);
  },
  { passive: false }
);

// Shift/Alt + Wheel over 3D viewport also switches sheets
document.querySelector('#viewport-3d').addEventListener(
  'wheel',
  (ev) => {
    if (ev.shiftKey || ev.altKey || vp2d.shiftDown || vp2d.altDown) {
      ev.preventDefault();
      ev.stopPropagation();
      const delta = Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX;
      if (Math.abs(delta) > 2) stepSheet(delta > 0 ? 1 : -1, true);
    }
  },
  { passive: false, capture: true }
);

// Mouse Back / Forward side buttons (button 3 / 4) switch sheets
window.addEventListener('mouseup', (ev) => {
  if (ev.button === 3) {
    ev.preventDefault();
    stepSheet(-1, false);
  } else if (ev.button === 4) {
    ev.preventDefault();
    stepSheet(1, false);
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') vp2d.spaceDown = false;
});

// Drag & Drop PDF Import
const dropOverlay = document.querySelector('#drop-overlay');
let dragCounter = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragCounter++;
  dropOverlay.classList.add('visible');
});
window.addEventListener('dragleave', () => {
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) dropOverlay.classList.remove('visible');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragCounter = 0;
  dropOverlay.classList.remove('visible');
  const file = e.dataTransfer?.files?.[0];
  if (file) handleImportFile(file);
});

// ---------------- Boot with Real Multi-Sheet Sample AutoCAD PDF ----------------
(async () => {
  refreshAll();
  const initial = SAMPLE_DRAWINGS[0]; // Complete Drawing Set — 3 Sheets (A-101, M-204, E-308)
  const bytes = initial.buildPdf();
  await loadPdfBytes(bytes, initial.name, initial.suggestedScale, initial.pageScales || null);
})();
