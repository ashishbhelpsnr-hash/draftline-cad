/**
 * Vektrym Modals
 * - Export Hub (DXF R2018/R2000/R12, SVG, Vector PDF, 3D OBJ/STL, CSV, JSON + Live DXF Inspector)
 * - Sample AutoCAD PDF Gallery (Load or Download genuine multi-layer PDFs)
 * - Keyboard Shortcuts & Command Line Reference
 */

import { ICONS } from './icons.js';
import {
  exportToDXF,
  exportToSVG,
  exportToVectorPDF,
  exportToOBJ,
  exportToSTL,
  exportToCSV,
  downloadBlob,
} from '../core/exporters.js';
import { SAMPLE_DRAWINGS } from '../core/samplePdf.js';

function createModal(title, bodyHtml, wide = false) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="modal-header">
        <h2>${title}</h2>
        <button class="btn-icon" data-close aria-label="Close">${ICONS.close}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.querySelector('[data-close]').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  document.body.appendChild(backdrop);
  return { backdrop, close };
}

function createAiDrawer(title, bodyHtml, callbacks = {}) {
  const prev = document.querySelector('#ai-studio-drawer');
  if (prev) prev.remove();

  const workspace = document.querySelector('.workspace');
  const inspector = document.querySelector('#inspector');
  const hadInspector = inspector && !inspector.classList.contains('collapsed');
  if (hadInspector) inspector.classList.add('collapsed');

  const drawer = document.createElement('aside');
  drawer.id = 'ai-studio-drawer';
  drawer.className = 'ai-drawer';
  drawer.innerHTML = `
    <div class="ai-drawer-header">
      <h2>
        <span style="color:var(--accent);">✦</span>
        <span class="ai-drawer-title-text">${title}</span>
      </h2>
      <div style="display:flex;align-items:center;gap:4px;">
        <button class="tab-win-btn ai-drawer-extra-btns" id="ai-drawer-wide" title="Toggle wide split view">↔</button>
        <button class="tab-win-btn" id="ai-drawer-min" title="Minimize/Expand drawer so full drawing is visible">_</button>
        <button class="tab-win-btn close" id="ai-drawer-close" title="Close AI Studio">${ICONS.close}</button>
      </div>
    </div>
    <div class="ai-drawer-body">${bodyHtml}</div>
  `;

  const close = () => {
    drawer.remove();
    if (hadInspector && inspector) inspector.classList.remove('collapsed');
    callbacks.onDrawerClose?.();
    requestAnimationFrame(() => callbacks.onViewportResize?.());
  };

  drawer.querySelector('#ai-drawer-close').addEventListener('click', close);
  drawer.querySelector('#ai-drawer-wide')?.addEventListener('click', () => {
    drawer.classList.toggle('wide');
    requestAnimationFrame(() => callbacks.onViewportResize?.());
  });
  drawer.querySelector('#ai-drawer-min').addEventListener('click', () => {
    drawer.classList.toggle('minimized');
    requestAnimationFrame(() => callbacks.onViewportResize?.());
  });

  if (workspace) workspace.appendChild(drawer);
  else document.body.appendChild(drawer);

  requestAnimationFrame(() => callbacks.onViewportResize?.());
  return { backdrop: drawer, close };
}

export function openExportModal(doc, theme, toast, onBatchDxf) {
  const slug = (doc.title || 'drawing').replace(/[^a-zA-Z0-9_\-]+/g, '_').toLowerCase();
  const { backdrop, close } = createModal(
    'Export CAD Drawing',
    `
      <div class="ctrl-row" style="padding-bottom:6px;border-bottom:1px solid var(--border)">
        <span class="ctrl-label">AutoCAD DXF Compatibility</span>
        <select class="ctrl-select" id="exp-dxf-ver">
          <option value="R2018">AutoCAD R2018 (AC1032)</option>
          <option value="R2000">AutoCAD R2000 (AC1015)</option>
          <option value="R12">AutoCAD R12 (AC1009)</option>
        </select>
      </div>
      <div class="export-grid">
        <button class="export-card" data-exp="dxf">
          <div><strong>AutoCAD .DXF</strong><span>Layers, linetypes, arcs, circles, text</span></div>
          ${ICONS.download}
        </button>
        ${doc.pageCount > 1 ? `
        <button class="export-card" data-exp="batch-dxf">
          <div><strong>Batch Export All Sheets (.DXF)</strong><span>Export all ${doc.pageCount} sheets as DXF</span></div>
          ${ICONS.layers}
        </button>` : ''}
        <button class="export-card" data-exp="svg">
          <div><strong>Vector .SVG</strong><span>Grouped layers, crisp lineweights</span></div>
          ${ICONS.download}
        </button>
        <button class="export-card" data-exp="pdf">
          <div><strong>Vector .PDF</strong><span>Edited CAD back to clean PDF</span></div>
          ${ICONS.download}
        </button>
        <button class="export-card" data-exp="obj">
          <div><strong>3D Model .OBJ</strong><span>Extruded walls, columns &amp; parts</span></div>
          ${ICONS.cube}
        </button>
        <button class="export-card" data-exp="stl">
          <div><strong>3D Solid .STL</strong><span>Watertight mesh for CAD / printing</span></div>
          ${ICONS.cube}
        </button>
        <button class="export-card" data-exp="csv">
          <div><strong>Takeoff .CSV</strong><span>Lengths, closed areas &amp; block counts</span></div>
          ${ICONS.file}
        </button>
        <button class="export-card" data-exp="json">
          <div><strong>Vektrym .JSON</strong><span>Lossless editable project file</span></div>
          ${ICONS.download}
        </button>
        <button class="export-card" data-exp="inspect">
          <div><strong>Inspect DXF Source</strong><span>Read &amp; copy raw DXF output</span></div>
          ${ICONS.code}
        </button>
      </div>
    `
  );

  const getVer = () => backdrop.querySelector('#exp-dxf-ver').value;

  backdrop.querySelectorAll('[data-exp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.exp;
      if (kind === 'dxf') {
        const ver = getVer();
        downloadBlob(exportToDXF(doc, ver), `${slug}_${ver.toLowerCase()}.dxf`, 'application/dxf');
        toast(`Exported ${slug}_${ver.toLowerCase()}.dxf`, 'ok');
      } else if (kind === 'batch-dxf') {
        const ver = getVer();
        if (typeof onBatchDxf === 'function') {
          close();
          onBatchDxf(ver);
        } else {
          toast('Batch multi-sheet DXF export is not available for this drawing', 'info');
        }
      } else if (kind === 'svg') {
        downloadBlob(exportToSVG(doc, theme === 'light'), `${slug}.svg`, 'image/svg+xml');
        toast(`Exported ${slug}.svg`, 'ok');
      } else if (kind === 'pdf') {
        downloadBlob(exportToVectorPDF(doc), `${slug}_cad.pdf`, 'application/pdf');
        toast(`Exported ${slug}_cad.pdf`, 'ok');
      } else if (kind === 'obj') {
        downloadBlob(exportToOBJ(doc), `${slug}.obj`, 'text/plain');
        toast(`Exported ${slug}.obj`, 'ok');
      } else if (kind === 'stl') {
        downloadBlob(exportToSTL(doc), `${slug}.stl`, 'model/stl');
        toast(`Exported ${slug}.stl`, 'ok');
      } else if (kind === 'csv') {
        downloadBlob(exportToCSV(doc), `${slug}_takeoff.csv`, 'text/csv');
        toast(`Exported ${slug}_takeoff.csv`, 'ok');
      } else if (kind === 'json') {
        downloadBlob(JSON.stringify(doc, null, 2), `${slug}.vektrym.json`, 'application/json');
        toast(`Saved ${slug}.vektrym.json`, 'ok');
      } else if (kind === 'inspect') {
        const dxf = exportToDXF(doc, getVer());
        openDxfInspector(dxf, toast);
      }
    });
  });
}

function openDxfInspector(dxfText, toast) {
  const lines = dxfText.split('\n');
  const snippet = lines.length > 600 ? lines.slice(0, 600).join('\n') + `\n... (${lines.length - 600} more lines)` : dxfText;
  const { backdrop } = createModal(
    `DXF Source Inspector (${lines.length.toLocaleString()} lines)`,
    `
      <pre class="dxf-preview">${snippet.replace(/</g, '&lt;')}</pre>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button class="btn-primary" id="btn-copy-dxf">Copy Full DXF</button>
      </div>
    `,
    true
  );
  backdrop.querySelector('#btn-copy-dxf').addEventListener('click', () => {
    navigator.clipboard?.writeText(dxfText);
    toast('Copied DXF source to clipboard', 'ok');
  });
}

export function openSamplesModal(onLoadSample, toast) {
  const { backdrop, close } = createModal(
    'Sample AutoCAD Vector PDFs',
    `
      <p style="margin:0;color:var(--text-secondary);font-size:12px;">
        Each sample generates a genuine multi-layer PDF 1.5 file with Optional Content Groups (/OCG layers), Bezier arcs, hatches, and text — then runs it through our real PDF-to-CAD parser.
      </p>
      <div class="sample-list">
        ${SAMPLE_DRAWINGS.map(
          (s) => `
          <div class="sample-item">
            <div class="sample-info">
              <strong>${s.name}</strong>
              <span>${s.subtitle} · Scale ${s.scaleHint}</span>
            </div>
            <div class="sample-actions">
              <button class="btn-outline" data-dl="${s.id}" title="Download raw PDF">PDF</button>
              <button class="btn-primary" data-open="${s.id}">Convert</button>
            </div>
          </div>`
        ).join('')}
      </div>
    `
  );

  backdrop.querySelectorAll('[data-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = SAMPLE_DRAWINGS.find((x) => x.id === btn.dataset.open);
      if (s) {
        close();
        onLoadSample(s);
      }
    });
  });

  backdrop.querySelectorAll('[data-dl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const s = SAMPLE_DRAWINGS.find((x) => x.id === btn.dataset.dl);
      if (s) {
        const bytes = s.buildPdf();
        downloadBlob(bytes, `${s.id}_autocad_sample.pdf`, 'application/pdf');
        toast(`Downloaded ${s.id}_autocad_sample.pdf`, 'ok');
      }
    });
  });
}

export function openShortcutsModal() {
  const shortcuts = [
    ['Select / Marquee', 'V / ESC'],
    ['Line', 'L'],
    ['Polyline', 'PL'],
    ['Rectangle', 'REC'],
    ['Circle', 'C'],
    ['Arc (3-Point)', 'A'],
    ['Dimension', 'DI'],
    ['Text Note', 'T'],
    ['Measure Distance', 'ME'],
    ['Move', 'M'],
    ['Copy', 'CO'],
    ['Rotate', 'RO'],
    ['Mirror', 'MI'],
    ['Scale', 'SC'],
    ['Offset', 'O'],
    ['Trim', 'TR'],
    ['Erase Selected', 'DEL / E'],
    ['Zoom Extents', 'Z'],
    ['Undo / Redo', '⌘Z / ⌘⇧Z'],
    ['Compare / 3D View', '2 / 3'],
    ['Calibrate Scale', 'CAL'],
    ['Focus Command Line', '/'],
    ['New / Open File', '⌘N / ⌘O'],
    ['Save / Export', '⌘S / ⌘E'],
    ['Prev / Next Sheet', 'Shift+Scroll'],
    ['Prev / Next Sheet (Keys)', 'PgUp / PgDn'],
  ];

  createModal(
    'AutoCAD Aliases & Shortcuts',
    `
      <div class="shortcut-grid">
        ${shortcuts
          .map(
            ([label, key]) => `<div class="shortcut-row"><span>${label}</span><span class="kbd">${key}</span></div>`
          )
          .join('')}
      </div>
      <p style="margin:4px 0 0;color:var(--text-muted);font-size:11px;">
        Tip: Type relative coordinates like <code>@500,0</code> or polar <code>@1200&lt;45</code> directly in the command line while drafting.
      </p>
    `
  );
}

export function openNewDrawingModal(onCreate) {
  const { backdrop, close } = createModal(
    'New Drawing',
    `
      <div class="ctrl-row">
        <span class="ctrl-label">Drawing Name</span>
        <input class="ctrl-input" id="new-doc-title" value="Untitled Drawing" style="width:240px;" />
      </div>
      <div class="ctrl-row">
        <span class="ctrl-label">Units</span>
        <select class="ctrl-select" id="new-doc-unit" style="width:240px;">
          <option value="mm">Millimeters (mm)</option>
          <option value="cm">Centimeters (cm)</option>
          <option value="m">Meters (m)</option>
          <option value="in">Inches (in)</option>
          <option value="ft">Feet (ft)</option>
        </select>
      </div>
      <div class="ctrl-row">
        <span class="ctrl-label">Sheet Size</span>
        <select class="ctrl-select" id="new-doc-sheet" style="width:240px;">
          <option value="842x595">ISO A3 Landscape (420 × 297 mm)</option>
          <option value="595x842">ISO A3 Portrait (297 × 420 mm)</option>
          <option value="1191x842">ISO A2 Landscape (594 × 420 mm)</option>
          <option value="1224x792">ANSI B / Tabloid (17 × 11 in)</option>
          <option value="2592x1728">ARCH D (36 × 24 in)</option>
        </select>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:6px;">
        <button class="btn-outline" id="new-doc-cancel">Cancel</button>
        <button class="btn-primary" id="new-doc-create">Create Blank Drawing</button>
      </div>
    `
  );
  const titleInput = backdrop.querySelector('#new-doc-title');
  titleInput.focus();
  titleInput.select();

  const submit = () => {
    const title = titleInput.value.trim() || 'Untitled Drawing';
    const unit = backdrop.querySelector('#new-doc-unit').value;
    const [w, h] = backdrop.querySelector('#new-doc-sheet').value.split('x').map(Number);
    close();
    onCreate({ title, unit, pageWidth: w, pageHeight: h });
  };
  backdrop.querySelector('#new-doc-cancel').addEventListener('click', close);
  backdrop.querySelector('#new-doc-create').addEventListener('click', submit);
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
}

/**
 * Plain-English Command Palette (⌘K / Ctrl+K)
 * Lets novices search any CAD action by everyday words or classic AutoCAD aliases.
 */
export function openCommandPalette(commands) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop palette-backdrop';
  backdrop.innerHTML = `
    <div class="palette" role="dialog" aria-modal="true" aria-label="Quick Action Search">
      <div class="palette-input-row">
        <span style="color:var(--accent);display:flex;">${ICONS.search}</span>
        <input class="palette-input" id="pal-input" placeholder="What do you want to do? (e.g. round corner, clean up, 3d, hatch, export…)" autocomplete="off" spellcheck="false" />
        <span class="kbd">ESC</span>
      </div>
      <div class="palette-list" id="pal-list"></div>
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const input = backdrop.querySelector('#pal-input');
  const listEl = backdrop.querySelector('#pal-list');
  let activeIdx = 0;
  let filtered = commands.slice();

  const render = () => {
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-hint" style="border:none;">No matching actions. Try “line”, “clean”, “3d”, “guide”, or “export”.</div>`;
      return;
    }
    listEl.innerHTML = filtered
      .slice(0, 12)
      .map(
        (c, i) => `
      <button class="palette-item ${i === activeIdx ? 'active' : ''}" data-pidx="${i}">
        <div>
          <strong>${c.title}</strong>
          <span>${c.desc}</span>
        </div>
        ${c.key ? `<span class="kbd">${c.key}</span>` : ''}
      </button>`
      )
      .join('');
    listEl.querySelectorAll('[data-pidx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = filtered[Number(btn.dataset.pidx)];
        close();
        cmd?.run();
      });
    });
  };

  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    filtered = q
      ? commands.filter((c) => `${c.title} ${c.desc} ${c.keywords || ''} ${c.key || ''}`.toLowerCase().includes(q))
      : commands.slice();
    activeIdx = 0;
    render();
  });

  input.addEventListener('keydown', (e) => {
    const max = Math.min(filtered.length, 12);
    if (e.key === 'Escape') return close();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % Math.max(1, max);
      render();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + Math.max(1, max)) % Math.max(1, max);
      render();
    } else if (e.key === 'Enter' && filtered[activeIdx]) {
      e.preventDefault();
      const cmd = filtered[activeIdx];
      close();
      cmd.run();
    }
  });

  render();
  document.body.appendChild(backdrop);
  input.focus();
}

/**
 * Repeat Pattern / Array Modal (Rectangular Grid or Polar Bolt Circle)
 */
export function openArrayModal(unitLabel, onApply) {
  const { backdrop, close } = createModal(
    'Repeat Pattern (Array)',
    `
      <div class="segmented" style="width:100%;justify-content:center;">
        <button class="seg-btn active" data-amode="rect" style="flex:1;justify-content:center;">Rectangular Grid</button>
        <button class="seg-btn" data-amode="polar" style="flex:1;justify-content:center;">Circular / Polar</button>
      </div>
      <div id="arr-rect-fields" style="display:flex;flex-direction:column;gap:8px;">
        <div class="ctrl-row"><span class="ctrl-label">Columns</span><input class="ctrl-input mono" id="arr-cols" type="number" min="1" max="30" value="3" /></div>
        <div class="ctrl-row"><span class="ctrl-label">Rows</span><input class="ctrl-input mono" id="arr-rows" type="number" min="1" max="30" value="2" /></div>
        <div class="ctrl-row"><span class="ctrl-label">Spacing X (${unitLabel})</span><input class="ctrl-input mono" id="arr-dx" type="number" step="10" value="500" /></div>
        <div class="ctrl-row"><span class="ctrl-label">Spacing Y (${unitLabel})</span><input class="ctrl-input mono" id="arr-dy" type="number" step="10" value="500" /></div>
      </div>
      <div id="arr-polar-fields" style="display:none;flex-direction:column;gap:8px;">
        <div class="ctrl-row"><span class="ctrl-label">Total Copies</span><input class="ctrl-input mono" id="arr-count" type="number" min="2" max="60" value="6" /></div>
        <div class="ctrl-row"><span class="ctrl-label">Total Angle (°)</span><input class="ctrl-input mono" id="arr-angle" type="number" min="15" max="360" value="360" /></div>
        <div class="ctrl-row"><span class="ctrl-label">Orbit Radius (${unitLabel})</span><input class="ctrl-input mono" id="arr-radius" type="number" min="0" step="10" value="400" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;padding-top:6px;">
        <button class="btn-outline" id="arr-cancel">Cancel</button>
        <button class="btn-primary" id="arr-apply">Create Pattern</button>
      </div>
    `
  );
  let mode = 'rect';
  backdrop.querySelectorAll('[data-amode]').forEach((b) => {
    b.addEventListener('click', () => {
      mode = b.dataset.amode;
      backdrop.querySelectorAll('[data-amode]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      backdrop.querySelector('#arr-rect-fields').style.display = mode === 'rect' ? 'flex' : 'none';
      backdrop.querySelector('#arr-polar-fields').style.display = mode === 'polar' ? 'flex' : 'none';
    });
  });
  backdrop.querySelector('#arr-cancel').addEventListener('click', close);
  backdrop.querySelector('#arr-apply').addEventListener('click', () => {
    close();
    if (mode === 'rect') {
      onApply({
        mode: 'rect',
        cols: Math.max(1, parseInt(backdrop.querySelector('#arr-cols').value, 10) || 1),
        rows: Math.max(1, parseInt(backdrop.querySelector('#arr-rows').value, 10) || 1),
        dx: parseFloat(backdrop.querySelector('#arr-dx').value) || 0,
        dy: parseFloat(backdrop.querySelector('#arr-dy').value) || 0,
      });
    } else {
      onApply({
        mode: 'polar',
        count: Math.max(2, parseInt(backdrop.querySelector('#arr-count').value, 10) || 6),
        totalAngle: parseFloat(backdrop.querySelector('#arr-angle').value) || 360,
        radius: Math.max(0, parseFloat(backdrop.querySelector('#arr-radius').value) || 0),
      });
    }
  });
}

/**
 * AI CAD Assistant Modal (Local Insights, Smart Layering, Natural-Language Copilot)
 */
export function openAiAssistantModal(report, callbacks) {
  const issuesHtml =
    report.issues.length === 0
      ? `<div style="padding:10px 12px;border-radius:var(--radius-sm);background:rgba(82,183,136,0.1);border:1px solid rgba(82,183,136,0.28);color:var(--emerald);font-size:11.5px;">✓ Drawing looks clean — no structural or layering issues detected.</div>`
      : report.issues
          .map(
            (it) => `
          <div style="padding:8px 10px;border-radius:var(--radius-xs);background:var(--bg-elevated);border:1px solid var(--border);font-size:11.5px;display:flex;align-items:center;gap:8px;">
            <span style="color:${it.severity === 'warn' ? 'var(--coral)' : it.severity === 'tip' ? 'var(--brass)' : 'var(--accent)'};font-weight:600;">${it.severity === 'warn' ? '!' : '✦'}</span>
            <span>${it.text}</span>
          </div>`
          )
          .join('');

  const { backdrop, close } = createAiDrawer(
    'AI Copilot & Cross-Sheet Q&A',
    `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius-sm);">
        <div>
          <div style="font-size:9.5px;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-muted);">Discipline</div>
          <div style="font-size:12.5px;font-weight:600;color:var(--accent);margin-top:1px;">${report.discipline}</div>
        </div>
        <div style="text-align:right;font-family:var(--font-mono);font-size:10px;color:var(--text-secondary);">
          <div>${report.counts.total} objects · ${report.layerCount} layers</div>
          <div>${report.counts.texts || 0} labels detected</div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:6px;">
        <div class="section-header"><span>Ask AI Across All Sheets (Plain English)</span></div>
        <div style="display:flex;gap:6px;">
          <input class="ctrl-input" id="ai-ask-input" type="text" placeholder="e.g. 'dewatering pump terminals', 'show spare', 'audit'..." style="flex:1;height:30px;padding:0 10px;font-size:11.5px;" />
          <button class="btn-primary" id="ai-ask-run" style="height:30px;padding:0 12px;">Ask</button>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button class="btn-outline" data-ai-chip="audit all terminals" style="height:22px;padding:0 7px;font-size:10px;">✦ Audit Terminals</button>
          <button class="btn-outline" data-ai-chip="list spare terminals" style="height:22px;padding:0 7px;font-size:10px;">SPARE Pins</button>
          <button class="btn-outline" data-ai-chip="list all terminals" style="height:22px;padding:0 7px;font-size:10px;">All Terminals</button>
        </div>
        <div id="ai-qa-wrap" style="display:none;flex-direction:column;gap:6px;margin-top:2px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border-radius:var(--radius-xs);background:rgba(72,169,230,0.10);border:1px solid rgba(72,169,230,0.28);font-size:11px;">
            <span id="ai-qa-answer" style="color:var(--text-primary);"></span>
            <button class="btn-outline" id="ai-qa-export" style="height:22px;padding:0 8px;font-size:10px;flex-shrink:0;">Export CSV</button>
          </div>
          <div id="ai-qa-results" style="max-height:280px;overflow-y:auto;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg-elevated);"></div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:6px;">
        <button class="btn-primary" id="ai-act-vision" style="justify-content:center;height:34px;">
          ✦ Open AI Vision Terminal Trainer &amp; Verifier
        </button>
      </div>

      <div style="display:flex;flex-direction:column;gap:6px;">
        <div class="section-header"><span>Quick CAD Diagnostics</span></div>
        ${issuesHtml}
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button class="btn-outline" id="ai-act-layers" style="justify-content:flex-start;padding:7px 9px;height:auto;">
          <span><strong>✦ Classify Layers</strong><br><span style="font-size:9.5px;color:var(--text-secondary)">Sort geometry &amp; text</span></span>
        </button>
        <button class="btn-outline" id="ai-act-optimize" style="justify-content:flex-start;padding:7px 9px;height:auto;">
          <span><strong>✦ Smart Optimize</strong><br><span style="font-size:9.5px;color:var(--text-secondary)">Heal gaps &amp; snap</span></span>
        </button>
        <button class="btn-outline" id="ai-act-purge" style="justify-content:flex-start;padding:7px 9px;height:auto;">
          <span><strong>✦ Purge &amp; Clean</strong><br><span style="font-size:9.5px;color:var(--text-secondary)">Remove noise</span></span>
        </button>
        <button class="btn-outline" id="ai-act-takeoff" style="justify-content:flex-start;padding:7px 9px;height:auto;">
          <span><strong>✦ Quantity Takeoff</strong><br><span style="font-size:9.5px;color:var(--text-secondary)">Export lengths CSV</span></span>
        </button>
      </div>
    `,
    callbacks
  );

  const askInput = backdrop.querySelector('#ai-ask-input');
  const qaWrap = backdrop.querySelector('#ai-qa-wrap');
  const qaAnswer = backdrop.querySelector('#ai-qa-answer');
  const qaResults = backdrop.querySelector('#ai-qa-results');
  let lastMatches = [];

  const submitAsk = async () => {
    const q = askInput.value.trim();
    if (!q) return;
    if (callbacks.onTryCommand && callbacks.onTryCommand(q)) return;
    qaWrap.style.display = 'flex';
    qaAnswer.textContent = 'Sifting cleanly through all sheets…';
    qaResults.innerHTML = '';

    const res = await callbacks.onAskAllPages(q);
    lastMatches = res.matches || [];
    qaAnswer.textContent = res.answer;

    if (lastMatches.length === 0) {
      qaResults.innerHTML = `<div style="padding:10px;font-size:11px;color:var(--text-secondary);text-align:center;">No matching entries across ${res.pageCount} page(s).</div>`;
      return;
    }

    qaResults.innerHTML = lastMatches
      .slice(0, 300)
      .map(
        (m, idx) => `
        <div class="qa-row vt-row" data-qa-idx="${idx}" style="display:grid;grid-template-columns:56px 1fr 1.2fr auto;gap:6px;align-items:center;padding:6px 8px;border-bottom:1px solid var(--border);font-size:10.5px;cursor:pointer;" title="Click to jump to ${m.pageLabel} (sheet remains visible)">
          <span class="page-tab-badge" style="text-align:center;">${m.pageLabel}</span>
          <strong style="font-family:var(--font-mono);color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${m.primary}</strong>
          <span style="color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${m.secondary}</span>
          <span style="font-family:var(--font-mono);font-size:9.5px;color:var(--accent);">${m.badge || 'Go →'}</span>
        </div>`
      )
      .join('');

    qaResults.querySelectorAll('[data-qa-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        qaResults.querySelectorAll('.active-row').forEach((r) => r.classList.remove('active-row'));
        row.classList.add('active-row');
        const item = lastMatches[Number(row.dataset.qaIdx)];
        if (item) callbacks.onJumpToMatch(item);
      });
    });
  };

  backdrop.querySelectorAll('[data-ai-chip]').forEach((chip) => {
    chip.addEventListener('click', () => {
      askInput.value = chip.dataset.aiChip;
      submitAsk();
    });
  });
  backdrop.querySelector('#ai-qa-export').addEventListener('click', () => {
    callbacks.onExportQa(lastMatches);
  });
  backdrop.querySelector('#ai-ask-run').addEventListener('click', submitAsk);
  askInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitAsk();
  });
  backdrop.querySelector('#ai-act-vision').addEventListener('click', () => { callbacks.onOpenVision(); });
  backdrop.querySelector('#ai-act-layers').addEventListener('click', () => { callbacks.onClassifyLayers(); });
  backdrop.querySelector('#ai-act-optimize').addEventListener('click', () => { callbacks.onOptimize(); });
  backdrop.querySelector('#ai-act-purge').addEventListener('click', () => { callbacks.onPurge(); });
  backdrop.querySelector('#ai-act-takeoff').addEventListener('click', () => { callbacks.onTakeoff(); });
  setTimeout(() => askInput.focus(), 20);
}

/**
 * Split-Screen AI Vision Trainer Drawer (Unobstructed Canvas + Live Tethers + Safety Gate)
 */
export function openVisionTrainerModal(doc, model, callbacks) {
  const sheetNum = doc?.activePage || 1;
  const pageCount = doc?.pageCount || 1;
  const detectedPrefix = callbacks.getDetectedPrefix?.() || '';
  const ocrWords = callbacks.getOcrWords?.() || [];
  const textEnts = (doc?.entities || []).filter((e) => e.type === 'TEXT' && (e.text || '').trim());
  const allPickables = [
    ...textEnts.map((t) => ({ id: t.id, label: `${t.text.trim().slice(0, 44)} (${t.layer || '0'})` })),
    ...ocrWords.slice(0, 120).map((w) => ({ id: w.id, label: `${w.text.trim().slice(0, 44)} (OCR)` })),
  ];
  const textOptions = allPickables
    .slice(0, 200)
    .map((t) => `<option value="${t.id}">${t.label}</option>`)
    .join('');

  const { backdrop } = createAiDrawer(
    `AI Vision Studio · Sheet P${sheetNum}/${pageCount}`,
    `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius-sm);">
        <div style="min-width:0;">
          <div style="font-size:11.5px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${model.name}</div>
          <div id="vt-stats" style="font-family:var(--font-mono);font-size:10px;color:var(--text-secondary);margin-top:2px;"></div>
        </div>
        <div style="display:flex;gap:4px;flex-shrink:0;">
          <button class="btn-outline" id="vt-api-toggle" style="height:24px;padding:0 7px;font-size:10px;" title="Optional Gemini Vision API key">API</button>
          <button class="btn-outline" id="vt-reset" style="height:24px;padding:0 7px;font-size:10px;">Reset</button>
        </div>
      </div>

      <div id="vt-api-box" style="display:none;gap:5px;align-items:center;padding:7px 8px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg-elevated);">
        <input class="ctrl-input" id="vt-api-key" type="password" placeholder="Optional Gemini Vision API key" value="${callbacks.getApiKey?.() || ''}" style="flex:1;height:26px;padding:0 8px;font-size:10.5px;" />
        <button class="btn-primary" id="vt-api-save" style="height:26px;padding:0 8px;font-size:10.5px;">Save</button>
        <button class="btn-outline" id="vt-api-scan" style="height:26px;padding:0 8px;font-size:10.5px;">Run</button>
      </div>

      <div style="display:flex;flex-direction:column;gap:7px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
          <div class="section-header" style="margin:0;"><span>1. Teach on Live Sheet</span></div>
          <div style="display:inline-flex;align-items:center;gap:4px;">
            <span style="font-size:10px;color:var(--text-secondary);">Block:</span>
            <input class="ctrl-input mono" id="vt-prefix-inp" type="text" value="${model.sheetPrefixes?.[sheetNum] ?? detectedPrefix}" placeholder="TBOP1 / X10" style="width:76px;height:22px;padding:0 6px;font-size:10.5px;" />
            <button class="btn-outline" id="vt-prefix-apply" style="height:22px;padding:0 7px;font-size:10px;">Set</button>
          </div>
        </div>
        <div style="display:flex;gap:5px;align-items:center;flex-wrap:wrap;">
          <button class="btn-primary" id="vt-pick-canvas" style="height:26px;padding:0 9px;font-size:10.5px;" title="Drawing stays visible — click Terminal then Description on canvas">⊕ Pick on Drawing</button>
          <button class="btn-outline" id="vt-ocr-sheet" style="height:26px;padding:0 8px;font-size:10.5px;color:var(--accent);" title="Read outlined vector text on this sheet offline">✦ Scan OCR</button>
          ${pageCount > 1 ? `<button class="btn-outline" id="vt-audit-all" style="height:26px;padding:0 8px;font-size:10.5px;color:var(--emerald);" title="Cross-check all sheets for missing or conflicting terminals">✦ Audit (${pageCount})</button>` : ''}
        </div>
        <div id="vt-progress" style="display:none;font-family:var(--font-mono);font-size:10px;color:var(--accent);"></div>
        <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto;gap:5px;align-items:center;">
          <select class="ctrl-select" id="vt-seed-key" title="Pick key text from drawing" style="min-width:0;width:100%;height:26px;font-size:10.5px;">
            <option value="">— Terminal —</option>
            ${textOptions}
          </select>
          <select class="ctrl-select" id="vt-seed-desc" title="Optional associated description" style="min-width:0;width:100%;height:26px;font-size:10.5px;">
            <option value="">— Description —</option>
            ${textOptions}
          </select>
          <button class="btn-outline" id="vt-add-seed" style="height:26px;padding:0 8px;font-size:10.5px;">+ Teach</button>
        </div>
      </div>

      <div id="vt-safety-bar" class="vt-safety-bar"></div>
      <div id="vt-audit-box" style="display:none;flex-direction:column;gap:5px;padding:8px 9px;border:1px solid var(--border);border-radius:var(--radius-xs);background:var(--bg-elevated);max-height:140px;overflow-y:auto;font-size:10.5px;"></div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
        <div class="segmented" style="padding:1px;">
          <button class="seg-btn active" data-vtfilter="all" style="height:21px;padding:0 7px;font-size:10px;">All</button>
          <button class="seg-btn" data-vtfilter="review" style="height:21px;padding:0 7px;font-size:10px;">Review ⚠</button>
          <button class="seg-btn" data-vtfilter="ACTIVE" style="height:21px;padding:0 7px;font-size:10px;">Active</button>
          <button class="seg-btn" data-vtfilter="SPARE" style="height:21px;padding:0 7px;font-size:10px;">SPARE</button>
        </div>
        <div style="display:flex;gap:5px;">
          <button class="btn-outline" id="vt-search" style="height:24px;padding:0 8px;font-size:10px;">Refresh</button>
          <button class="btn-primary" id="vt-export" style="height:24px;padding:0 9px;font-size:10px;">Export Schedule</button>
        </div>
      </div>

      <div id="vt-export-gate" style="display:none;flex-direction:column;gap:6px;padding:8px 10px;border-radius:var(--radius-xs);border:1px solid rgba(245,158,11,0.55);background:rgba(245,158,11,0.12);font-size:10.5px;">
        <strong style="color:var(--brass);">⚠ Safety Check Before Export</strong>
        <span id="vt-gate-msg" style="color:var(--text-primary);"></span>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn-primary" id="vt-exp-verified" style="height:24px;padding:0 8px;font-size:10px;">Export Verified Only</button>
          <button class="btn-outline" id="vt-exp-flagged" style="height:24px;padding:0 8px;font-size:10px;">Export Full Draft + Review Flags</button>
          <button class="btn-outline" id="vt-exp-cancel" style="height:24px;padding:0 7px;font-size:10px;">Cancel</button>
        </div>
      </div>

      <div id="vt-results" style="flex:1;min-height:190px;max-height:46vh;overflow-y:auto;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--bg-elevated);"></div>
    `,
    callbacks
  );

  let currentResults = [];
  let filterMode = 'all';
  let editingIdx = -1;
  let activeRowId = null;

  const setProgress = (msg) => {
    const el = backdrop.querySelector('#vt-progress');
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.style.display = 'block';
      el.textContent = msg;
    }
  };

  const refreshView = () => {
    const statsEl = backdrop.querySelector('#vt-stats');
    const offsetPos = model.positives.filter((p) => (p.sheetNum || 1) === sheetNum && p.descText && (Math.abs(p.dx) > 1 || Math.abs(p.dy) > 1));
    const offsetStr = offsetPos.length
      ? ` · Offset (${Math.round(offsetPos.reduce((a, p) => a + p.dx, 0) / offsetPos.length)}, ${Math.round(offsetPos.reduce((a, p) => a + p.dy, 0) / offsetPos.length)})`
      : '';
    statsEl.textContent = `v${model.version || 1} · ${model.positives.length} ✓ · ${model.negatives.length} ✕${offsetStr}`;

    currentResults = callbacks.onSearch() || [];
    const verifiedCount = currentResults.filter((r) => !r.needsReview && r.descText !== '—').length;
    const reviewCount = currentResults.filter((r) => r.needsReview && r.descText !== '—').length;
    const missingCount = currentResults.filter((r) => !r.descText || r.descText === '—').length;

    const safetyEl = backdrop.querySelector('#vt-safety-bar');
    if (currentResults.length === 0) {
      safetyEl.className = 'vt-safety-bar';
      safetyEl.innerHTML = `<span style="color:var(--text-secondary);">No terminals on P${sheetNum} yet. Click <strong>⊕ Pick</strong> or <strong>✦ Scan OCR</strong>.</span>`;
    } else if (reviewCount === 0 && missingCount === 0) {
      safetyEl.className = 'vt-safety-bar safe';
      safetyEl.innerHTML = `<span>✓ <strong>${verifiedCount}/${currentResults.length}</strong> high-confidence matches</span><span style="font-family:var(--font-mono);color:var(--emerald);">READY</span>`;
    } else {
      safetyEl.className = 'vt-safety-bar warn';
      safetyEl.innerHTML = `<span><strong>${verifiedCount}</strong> OK · <strong>${reviewCount}</strong> review ⚠ · <strong>${missingCount}</strong> unassigned</span><span style="font-family:var(--font-mono);color:var(--brass);">CHECK BEFORE USE</span>`;
    }

    const visible = currentResults.filter((r) => {
      if (filterMode === 'all') return true;
      if (filterMode === 'review') return r.needsReview || !r.descText || r.descText === '—';
      return r.statusTag === filterMode;
    });

    callbacks.onTethersChange?.(visible, activeRowId);

    const resEl = backdrop.querySelector('#vt-results');
    if (visible.length === 0) {
      resEl.innerHTML = `<div style="padding:16px;text-align:center;color:var(--text-secondary);font-size:11px;">No rows match this filter. Try <strong>All</strong>, <strong>✦ Scan OCR</strong>, or <strong>⊕ Pick on Drawing</strong>.</div>`;
      return;
    }

    const latestOcr = callbacks.getOcrWords?.() || [];
    const descOptionsHtml = Array.from(
      new Set([
        ...textEnts.map((t) => t.text.trim()),
        ...latestOcr.map((w) => w.text.trim()),
      ])
    )
      .filter((s) => s.length >= 2)
      .slice(0, 250)
      .map((s) => `<option value="${s.replace(/"/g, '&quot;')}"></option>`)
      .join('');

    resEl.innerHTML =
      `<datalist id="vt-desc-list">${descOptionsHtml}</datalist>` +
      visible
        .map((r) => {
          const idx = currentResults.indexOf(r);
          if (editingIdx === idx) {
            return `
              <div class="vt-row" style="display:grid;grid-template-columns:86px 1fr auto;gap:5px;align-items:center;padding:6px 7px;border-bottom:1px solid var(--border);background:var(--bg-active);">
                <input class="ctrl-input mono" id="vt-edit-key" value="${r.keyText}" style="height:24px;padding:0 5px;font-size:10.5px;" />
                <input class="ctrl-input" id="vt-edit-desc" list="vt-desc-list" value="${r.descText}" placeholder="Type or pick description…" style="height:24px;padding:0 6px;font-size:10.5px;" />
                <span style="display:flex;gap:3px;">
                  <button class="btn-primary" id="vt-edit-save" style="height:24px;padding:0 7px;font-size:10px;">Save</button>
                  <button class="btn-outline" id="vt-edit-cancel" style="height:24px;padding:0 6px;font-size:10px;">Esc</button>
                </span>
              </div>`;
          }
          const isUnassigned = !r.descText || r.descText === '—';
          const statusColor = isUnassigned ? 'var(--coral)' : r.status === 'verified' || (!r.needsReview && r.confidence >= 92) ? 'var(--emerald)' : 'var(--brass)';
          const isAct = activeRowId && r.id === activeRowId;
          return `
            <div class="vt-row ${isAct ? 'active-row' : ''}" data-vt-idx="${idx}" style="display:grid;grid-template-columns:86px 1fr 44px 72px;gap:5px;align-items:center;padding:5px 8px;border-bottom:1px solid var(--border);font-size:11px;cursor:pointer;" title="Click to focus on drawing · ${r.basis || 'AI'} (${r.confidence}%)">
              <strong style="font-family:var(--font-mono);color:${statusColor};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${r.keyText}">${r.keyText}</strong>
              <span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${r.descText}">${r.descText}</span>
              <span style="font-family:var(--font-mono);font-size:9px;color:${statusColor};text-align:center;border:1px solid ${statusColor};border-radius:3px;padding:1px 2px;">${isUnassigned ? 'MISS' : r.statusTag === 'SPARE' ? 'SPARE' : `${r.confidence}%`}</span>
              <span style="display:flex;justify-content:flex-end;gap:1px;">
                <button class="tab-win-btn" data-vt-edit="${idx}" title="Edit & train AI">✎</button>
                <button class="tab-win-btn" data-vt-ok="${idx}" title="Verify match (+)" style="color:var(--emerald);font-weight:700;">✓</button>
                <button class="tab-win-btn close" data-vt-bad="${idx}" title="Reject (−)" style="color:var(--coral);font-weight:700;">✕</button>
              </span>
            </div>`;
        })
        .join('');

    if (editingIdx !== -1) {
      const saveEdit = () => {
        const item = currentResults[editingIdx];
        const nk = resEl.querySelector('#vt-edit-key').value.trim();
        const nd = resEl.querySelector('#vt-edit-desc').value.trim();
        editingIdx = -1;
        if (item && nk) callbacks.onEditItem(item, nk, nd);
        refreshView();
      };
      resEl.querySelector('#vt-edit-save')?.addEventListener('click', saveEdit);
      resEl.querySelector('#vt-edit-cancel')?.addEventListener('click', () => {
        editingIdx = -1;
        refreshView();
      });
      resEl.querySelectorAll('#vt-edit-key, #vt-edit-desc').forEach((inp) => {
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') saveEdit();
          else if (e.key === 'Escape') {
            editingIdx = -1;
            refreshView();
          }
        });
      });
      setTimeout(() => resEl.querySelector('#vt-edit-desc')?.focus(), 10);
    }

    resEl.querySelectorAll('[data-vt-idx]').forEach((row) => {
      row.addEventListener('pointerenter', () => {
        const item = currentResults[Number(row.dataset.vtIdx)];
        if (item) callbacks.onTethersChange?.(visible, item.id);
      });
      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const item = currentResults[Number(row.dataset.vtIdx)];
        if (item) {
          activeRowId = item.id;
          resEl.querySelectorAll('.active-row').forEach((r) => r.classList.remove('active-row'));
          row.classList.add('active-row');
          callbacks.onTethersChange?.(visible, activeRowId);
          callbacks.onFocusItem(item);
        }
      });
    });
    resEl.querySelectorAll('[data-vt-edit]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        editingIdx = Number(btn.dataset.vtEdit);
        refreshView();
      });
    });
    resEl.querySelectorAll('[data-vt-ok]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = currentResults[Number(btn.dataset.vtOk)];
        if (item) {
          callbacks.onFeedback(item, true);
          refreshView();
        }
      });
    });
    resEl.querySelectorAll('[data-vt-bad]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const item = currentResults[Number(btn.dataset.vtBad)];
        if (item) {
          callbacks.onFeedback(item, false);
          refreshView();
        }
      });
    });
  };

  backdrop.querySelectorAll('[data-vtfilter]').forEach((b) => {
    b.addEventListener('click', () => {
      backdrop.querySelectorAll('[data-vtfilter]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      filterMode = b.dataset.vtfilter;
      refreshView();
    });
  });

  backdrop.querySelector('#vt-api-toggle').addEventListener('click', () => {
    const box = backdrop.querySelector('#vt-api-box');
    box.style.display = box.style.display === 'none' ? 'flex' : 'none';
  });
  backdrop.querySelector('#vt-api-save').addEventListener('click', () => {
    callbacks.onSaveApiKey(backdrop.querySelector('#vt-api-key').value);
  });
  backdrop.querySelector('#vt-api-scan').addEventListener('click', async () => {
    const key = backdrop.querySelector('#vt-api-key').value.trim();
    callbacks.onSaveApiKey(key);
    setProgress('Running Vision AI API on current sheet…');
    try {
      await callbacks.onRunApiScan(key);
      setProgress('');
      refreshView();
    } catch (err) {
      setProgress(`Vision API error: ${err.message}`);
    }
  });

  backdrop.querySelector('#vt-prefix-apply').addEventListener('click', () => {
    const val = backdrop.querySelector('#vt-prefix-inp').value.trim().toUpperCase();
    callbacks.onSetPrefix(val);
    refreshView();
  });

  backdrop.querySelector('#vt-ocr-sheet').addEventListener('click', async () => {
    setProgress('Scanning outlined vector labels (upright + 90° vertical)…');
    try {
      await callbacks.onScanSheetOcr({ includeRotated90: textEnts.length < 18 });
      const updatedPrefix = callbacks.getDetectedPrefix?.();
      if (updatedPrefix && !backdrop.querySelector('#vt-prefix-inp').value.trim()) {
        backdrop.querySelector('#vt-prefix-inp').value = updatedPrefix;
      }
      const freshOcr = callbacks.getOcrWords?.() || [];
      const freshHtml = [
        ...textEnts.map((t) => `<option value="${t.id}">${t.text.trim().slice(0, 44)} (${t.layer || '0'})</option>`),
        ...freshOcr.slice(0, 120).map((w) => `<option value="${w.id}">${w.text.trim().slice(0, 44)} (OCR)</option>`),
      ].slice(0, 200).join('');
      backdrop.querySelector('#vt-seed-key').innerHTML = `<option value="">— Terminal —</option>${freshHtml}`;
      backdrop.querySelector('#vt-seed-desc').innerHTML = `<option value="">— Description —</option>${freshHtml}`;
      setProgress('');
      refreshView();
    } catch (err) {
      setProgress(`OCR error: ${err.message}`);
    }
  });

  backdrop.querySelector('#vt-audit-all')?.addEventListener('click', async () => {
    setProgress('Auditing all sheets for cross-sheet conflicts & unverified terminals…');
    try {
      const audit = await callbacks.onAuditAll?.();
      setProgress('');
      const box = backdrop.querySelector('#vt-audit-box');
      box.style.display = 'flex';
      if (!audit) return;
      const conflictHtml = audit.conflicts
        .slice(0, 12)
        .map(
          (c) =>
            `<div style="color:var(--coral);">⛔ <strong>${c.keyText}</strong>: ${c.variants.map((v) => `P${v.sheetNum}="${v.descText}"`).join(' vs ')}</div>`
        )
        .join('');
      box.innerHTML = `
        <div><strong>Audit (${audit.total} pins across document):</strong> ${audit.verifiedCount} ✓ · ${audit.reviewCount} review ⚠ · ${audit.missingCount} unassigned · <strong>${audit.conflictCount} conflicts ⛔</strong></div>
        ${conflictHtml || `<div style="color:var(--emerald);">✓ Zero cross-sheet naming conflicts detected.</div>`}
      `;
    } catch (err) {
      setProgress(`Audit error: ${err.message}`);
    }
  });

  // Pick Example keeps drawer docked so user can view & pick directly on live sheet!
  backdrop.querySelector('#vt-pick-canvas').addEventListener('click', () => {
    callbacks.onPickOnCanvas();
  });

  backdrop.querySelector('#vt-add-seed').addEventListener('click', () => {
    const keyId = backdrop.querySelector('#vt-seed-key').value;
    const descId = backdrop.querySelector('#vt-seed-desc').value;
    if (!keyId) {
      callbacks.onTeachEmpty?.();
      return;
    }
    callbacks.onTeachFromIds(keyId, descId || null);
    refreshView();
  });

  backdrop.querySelector('#vt-search').addEventListener('click', refreshView);
  backdrop.querySelector('#vt-reset').addEventListener('click', () => {
    callbacks.onReset();
    refreshView();
  });

  const gateBox = backdrop.querySelector('#vt-export-gate');
  backdrop.querySelector('#vt-export').addEventListener('click', () => {
    if (!currentResults.length) return callbacks.onExport(currentResults, 'all');
    const unverified = currentResults.filter((r) => r.needsReview || !r.descText || r.descText === '—');
    if (unverified.length > 0) {
      backdrop.querySelector('#vt-gate-msg').textContent = `${unverified.length} of ${currentResults.length} terminal(s) require human review (OCR / unassigned / <92%). Never issue unverified rows directly into field termination without checking.`;
      gateBox.style.display = 'flex';
    } else {
      callbacks.onExport(currentResults, 'all');
    }
  });
  backdrop.querySelector('#vt-exp-verified').addEventListener('click', () => {
    gateBox.style.display = 'none';
    callbacks.onExport(currentResults.filter((r) => !r.needsReview && r.descText && r.descText !== '—'), 'verified');
  });
  backdrop.querySelector('#vt-exp-flagged').addEventListener('click', () => {
    gateBox.style.display = 'none';
    callbacks.onExport(currentResults, 'flagged');
  });
  backdrop.querySelector('#vt-exp-cancel').addEventListener('click', () => {
    gateBox.style.display = 'none';
  });

  refreshView();

  // Automatically trigger OCR ONLY for pure vector-path PDFs with very little embedded text/annotations
  if (textEnts.length < 18 && ocrWords.length === 0 && callbacks.hasRefCanvas?.()) {
    setTimeout(() => backdrop.querySelector('#vt-ocr-sheet')?.click(), 80);
  }
}



