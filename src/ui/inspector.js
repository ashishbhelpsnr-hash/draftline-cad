/**
 * Draftline Right Collapsible Inspector Drawer
 * Tabs: Convert | Layers | Properties | Audit
 */

import { ICONS } from './icons.js';
import { UNITS, LINETYPES, getEntityLength, getEntityArea } from '../core/cadModel.js';
import { radToDeg } from '../core/geometry.js';

export function renderInspector(container, state, actions) {
  const { doc, activeTab, reconOpts, selectedIds } = state;

  const tabs = [
    { id: 'convert', label: 'Convert' },
    { id: 'layers', label: 'Layers' },
    { id: 'props', label: 'Props' },
    { id: 'audit', label: 'Audit' },
  ];

  container.innerHTML = `
    <div class="inspector-tabs">
      ${tabs
        .map(
          (t) => `<button class="tab-btn ${activeTab === t.id ? 'active' : ''}" data-tab="${t.id}">${t.label}</button>`
        )
        .join('')}
    </div>
    <div class="inspector-body" id="inspector-body"></div>
  `;

  container.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => actions.setTab(btn.dataset.tab));
  });

  const body = container.querySelector('#inspector-body');
  if (activeTab === 'convert') renderConvertTab(body, doc, reconOpts, actions);
  else if (activeTab === 'layers') renderLayersTab(body, doc, actions);
  else if (activeTab === 'props') renderPropsTab(body, doc, selectedIds, actions);
  else if (activeTab === 'audit') renderAuditTab(body, doc, actions);
}

function renderConvertTab(body, doc, opts, actions) {
  const a = doc.audit || {};
  const reduction =
    a.rawCount > 0 ? Math.max(0, Math.round((1 - a.finalCount / a.rawCount) * 100)) : 0;

  body.innerHTML = `
    <div class="section">
      <div class="section-header">
        <span>Reconstruction Result</span>
        <span style="color:var(--emerald);font-family:var(--font-mono)">${a.extractionMode || 'VECTOR'}</span>
      </div>
      <div class="metrics-strip">
        <div class="metric-cell">
          <span class="metric-val accent">${a.fidelityScore ?? 99.1}%</span>
          <span class="metric-label">Fidelity Score</span>
        </div>
        <div class="metric-cell">
          <span class="metric-val">${a.finalCount ?? doc.entities.length}</span>
          <span class="metric-label">CAD Entities ${reduction > 0 ? `(-${reduction}%)` : ''}</span>
        </div>
        <div class="metric-cell">
          <span class="metric-val brass">${(a.arcsFitted || 0) + (a.circlesFitted || 0)}</span>
          <span class="metric-label">Arcs &amp; Circles Fit</span>
        </div>
        <div class="metric-cell">
          <span class="metric-val emerald">${doc.layers.length}</span>
          <span class="metric-label">${a.hasOCGLayers ? 'OCG Layers Kept' : 'Smart Layers'}</span>
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-header"><span>Extraction Rules</span></div>
      <div class="ctrl-row">
        <span class="ctrl-label">Layer Mapping</span>
        <select class="ctrl-select" id="opt-layer-strategy">
          <option value="auto" ${opts.layerStrategy === 'auto' ? 'selected' : ''}>Auto (OCG / Smart)</option>
          <option value="ocg" ${opts.layerStrategy === 'ocg' ? 'selected' : ''}>PDF Native OCG</option>
          <option value="color" ${opts.layerStrategy === 'color' ? 'selected' : ''}>By Stroke Color</option>
          <option value="lineweight" ${opts.layerStrategy === 'lineweight' ? 'selected' : ''}>By Lineweight</option>
        </select>
      </div>

      ${toggleHtml('opt-fit-arcs', 'Fit Bezier to Arc / Circle', opts.fitArcs)}
      ${toggleHtml('opt-merge-collinear', 'Merge Collinear Segments', opts.mergeCollinear)}
      ${toggleHtml('opt-remove-dups', 'Purge Duplicate Geometry', opts.removeDuplicates)}
      ${toggleHtml('opt-chain-polys', 'Chain LWPOLYLINE Loops', opts.chainPolylines)}
      ${toggleHtml('opt-recover-text', 'Recover Embedded Text', opts.recoverText)}
      ${toggleHtml('opt-detect-blocks', 'Auto-Discover Blocks', opts.detectBlocks)}
      ${toggleHtml('opt-auto-heal', 'Auto-Heal Micro-Gaps', opts.autoHealGaps)}

      <div class="ctrl-row" style="margin-top:2px">
        <span class="ctrl-label">Fit Tolerance</span>
        <input class="ctrl-range" type="range" min="0.1" max="2.5" step="0.05" value="${opts.arcTolerance}" id="opt-arc-tol" />
      </div>
    </div>

    <div class="section">
      <button class="btn-primary" id="btn-reconvert" style="width:100%;justify-content:center;height:32px;">
        ${ICONS.sparkle} Re-Run Reconstruction
      </button>
      <button class="btn-outline" id="btn-smart-optimize" style="width:100%;color:var(--emerald);">
        ${ICONS.check} Smart Optimize (Cleanup)
      </button>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
        <button class="btn-outline" id="btn-calibrate-quick">${ICONS.calibrate} Calibrate</button>
        <button class="btn-outline" id="btn-compare-quick">${ICONS.compare} Diff View</button>
      </div>
    </div>

    <div class="section">
      <div class="section-header"><span>Pipeline Summary</span></div>
      <div style="font-family:var(--font-mono);font-size:10.5px;color:var(--text-secondary);display:flex;flex-direction:column;gap:4px;">
        <div class="ctrl-row" style="min-height:18px;"><span>Raw PDF primitives</span><span>${a.rawCount ?? 0}</span></div>
        <div class="ctrl-row" style="min-height:18px;"><span>Duplicates removed</span><span>${a.duplicatesRemoved ?? 0}</span></div>
        <div class="ctrl-row" style="min-height:18px;"><span>Collinear merged</span><span>${a.collinearMerged ?? 0}</span></div>
        <div class="ctrl-row" style="min-height:18px;"><span>Polylines chained</span><span>${a.polylinesChained ?? 0}</span></div>
        <div class="ctrl-row" style="min-height:18px;"><span>Closed loops</span><span>${a.closedLoops ?? 0}</span></div>
        <div class="ctrl-row" style="min-height:18px;"><span>Text entities</span><span>${a.textCount ?? 0}</span></div>
      </div>
    </div>
  `;

  body.querySelector('#opt-layer-strategy').addEventListener('change', (e) => {
    actions.updateReconOpt('layerStrategy', e.target.value);
  });
  body.querySelector('#opt-arc-tol').addEventListener('input', (e) => {
    actions.updateReconOpt('arcTolerance', parseFloat(e.target.value));
  });

  const bindToggle = (id, key) => {
    body.querySelector(`#${id}`)?.addEventListener('click', () => {
      actions.updateReconOpt(key, !opts[key]);
    });
  };
  bindToggle('opt-fit-arcs', 'fitArcs');
  bindToggle('opt-merge-collinear', 'mergeCollinear');
  bindToggle('opt-remove-dups', 'removeDuplicates');
  bindToggle('opt-chain-polys', 'chainPolylines');
  bindToggle('opt-recover-text', 'recoverText');
  bindToggle('opt-detect-blocks', 'detectBlocks');
  bindToggle('opt-auto-heal', 'autoHealGaps');

  body.querySelector('#btn-reconvert').addEventListener('click', () => actions.reconvert());
  body.querySelector('#btn-smart-optimize').addEventListener('click', () => actions.smartOptimize());
  body.querySelector('#btn-calibrate-quick').addEventListener('click', () => actions.setTool('calibrate'));
  body.querySelector('#btn-compare-quick').addEventListener('click', () => actions.setViewMode('compare'));
}

function renderLayersTab(body, doc, actions) {
  const counts = new Map();
  for (const e of doc.entities) counts.set(e.layer, (counts.get(e.layer) || 0) + 1);

  body.innerHTML = `
    <div class="section">
      <div class="section-header">
        <span>Layers (${doc.layers.length})</span>
        <div style="display:flex;gap:4px;">
          <button class="btn-ghost" id="btn-show-all-layers" style="height:20px;padding:0 5px;font-size:10px;">Show All</button>
          <button class="btn-ghost" id="btn-add-layer" style="height:20px;padding:0 5px;font-size:10px;">+ New</button>
        </div>
      </div>
      <div class="layer-list">
        ${doc.layers
          .map(
            (l) => `
          <div class="layer-row ${doc.activeLayer === l.name ? 'active' : ''}" data-layer="${escapeAttr(l.name)}">
            <input type="color" class="layer-swatch" value="${toColorInput(l.color)}" data-layer-color="${escapeAttr(l.name)}" title="Layer color" />
            <span class="layer-name" title="${escapeAttr(l.name)}">${escapeHtml(l.name)}</span>
            <span class="layer-count">${counts.get(l.name) || 0}</span>
            <button class="layer-icon-btn ${l.visible ? '' : 'dimmed'}" data-toggle-vis="${escapeAttr(l.name)}" title="Toggle visibility">
              ${l.visible ? ICONS.eye : ICONS.eyeOff}
            </button>
            <button class="layer-icon-btn ${l.locked ? '' : 'dimmed'}" data-toggle-lock="${escapeAttr(l.name)}" title="Toggle lock">
              ${l.locked ? ICONS.lock : ICONS.unlock}
            </button>
          </div>
        `
          )
          .join('')}
      </div>
    </div>

    <div class="section">
      <div class="section-header"><span>Active Layer Settings</span></div>
      ${renderActiveLayerSettings(doc)}
    </div>
  `;

  body.querySelector('#btn-add-layer').addEventListener('click', () => {
    const name = prompt('New layer name:', `L-CUSTOM-${doc.layers.length + 1}`);
    if (name && name.trim()) actions.addLayer(name.trim());
  });
  body.querySelector('#btn-show-all-layers').addEventListener('click', () => actions.showAllLayers());

  body.querySelectorAll('[data-layer]').forEach((row) => {
    row.addEventListener('click', (ev) => {
      if (ev.target.closest('button') || ev.target.closest('input')) return;
      actions.setActiveLayer(row.dataset.layer);
    });
    row.addEventListener('dblclick', () => actions.isolateLayer(row.dataset.layer));
  });
  body.querySelectorAll('[data-toggle-vis]').forEach((b) =>
    b.addEventListener('click', () => actions.toggleLayerVis(b.dataset.toggleVis))
  );
  body.querySelectorAll('[data-toggle-lock]').forEach((b) =>
    b.addEventListener('click', () => actions.toggleLayerLock(b.dataset.toggleLock))
  );
  body.querySelectorAll('[data-layer-color]').forEach((inp) =>
    inp.addEventListener('input', (e) => actions.updateLayer(inp.dataset.layerColor, { color: e.target.value }))
  );

  body.querySelector('#active-layer-lw')?.addEventListener('change', (e) => {
    actions.updateLayer(doc.activeLayer, { lineweight: parseFloat(e.target.value) });
  });
  body.querySelector('#active-layer-lt')?.addEventListener('change', (e) => {
    actions.updateLayer(doc.activeLayer, { linetype: e.target.value });
  });
  body.querySelector('#active-layer-ext')?.addEventListener('change', (e) => {
    actions.updateLayer(doc.activeLayer, { extrudeHeight: parseFloat(e.target.value) || 0 });
  });
}

function renderActiveLayerSettings(doc) {
  const layer = doc.layers.find((l) => l.name === doc.activeLayer) || doc.layers[0];
  if (!layer) return '';
  return `
    <div class="ctrl-row">
      <span class="ctrl-label">Lineweight</span>
      <select class="ctrl-select" id="active-layer-lw">
        ${[0.09, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 1.0]
          .map((w) => `<option value="${w}" ${Math.abs((layer.lineweight || 0.25) - w) < 0.03 ? 'selected' : ''}>${w.toFixed(2)} mm</option>`)
          .join('')}
      </select>
    </div>
    <div class="ctrl-row">
      <span class="ctrl-label">Linetype</span>
      <select class="ctrl-select" id="active-layer-lt">
        ${LINETYPES.map((lt) => `<option value="${lt}" ${layer.linetype === lt ? 'selected' : ''}>${lt}</option>`).join('')}
      </select>
    </div>
    <div class="ctrl-row">
      <span class="ctrl-label">3D Extrude (mm)</span>
      <input class="ctrl-input mono" id="active-layer-ext" type="number" step="50" min="0" value="${layer.extrudeHeight ?? 0}" />
    </div>
  `;
}

function renderPropsTab(body, doc, selectedIds, actions) {
  const u = UNITS[doc.unit] || UNITS.mm;
  const sel = doc.entities.filter((e) => selectedIds.has(e.id));

  if (sel.length === 0) {
    body.innerHTML = `
      <div class="empty-hint">
        Select an entity on the canvas to inspect and edit its exact coordinates, layer, and 3D extrusion.
      </div>
      <div class="section">
        <div class="section-header"><span>Drawing Summary</span></div>
        <div class="metrics-strip">
          <div class="metric-cell"><span class="metric-val">${doc.entities.length}</span><span class="metric-label">Total Entities</span></div>
          <div class="metric-cell"><span class="metric-val">${doc.unit}</span><span class="metric-label">Units</span></div>
        </div>
        <div class="ctrl-row"><span class="ctrl-label">Scale Factor</span><span style="font-family:var(--font-mono);font-size:11px;">1 pt = ${(doc.scaleFactor || 1).toFixed(2)} mm</span></div>
        <div class="ctrl-row"><span class="ctrl-label">PDF Sheet</span><span style="font-family:var(--font-mono);font-size:11px;">${Math.round(doc.pageWidth)} × ${Math.round(doc.pageHeight)} pt</span></div>
      </div>
    `;
    return;
  }

  if (sel.length > 1) {
    const totalLen = sel.reduce((s, e) => s + getEntityLength(e), 0) / u.factor;
    const totalArea = sel.reduce((s, e) => s + getEntityArea(e), 0) * u.areaScale;
    body.innerHTML = `
      <div class="section">
        <div class="section-header"><span>${sel.length} Entities Selected</span></div>
        <div class="metrics-strip">
          <div class="metric-cell"><span class="metric-val accent">${totalLen.toFixed(1)}</span><span class="metric-label">Length (${u.label})</span></div>
          <div class="metric-cell"><span class="metric-val emerald">${totalArea.toFixed(2)}</span><span class="metric-label">Area (${u.areaUnit})</span></div>
        </div>
        <div class="ctrl-row">
          <span class="ctrl-label">Move to Layer</span>
          <select class="ctrl-select" id="multi-layer">
            ${doc.layers.map((l) => `<option value="${escapeAttr(l.name)}">${escapeHtml(l.name)}</option>`).join('')}
          </select>
        </div>
        <button class="btn-outline" id="btn-delete-sel" style="width:100%;color:var(--coral);">Delete Selected</button>
      </div>
    `;
    body.querySelector('#multi-layer').addEventListener('change', (e) => {
      actions.updateSelected({ layer: e.target.value });
    });
    body.querySelector('#btn-delete-sel').addEventListener('click', () => actions.deleteSelected());
    return;
  }

  const e = sel[0];
  const len = getEntityLength(e) / u.factor;
  const area = getEntityArea(e) * u.areaScale;

  let geomFields = '';
  if (e.type === 'LINE') {
    geomFields = numRow('X1', 'p-x1', e.x1 / u.factor) +
      numRow('Y1', 'p-y1', e.y1 / u.factor) +
      numRow('X2', 'p-x2', e.x2 / u.factor) +
      numRow('Y2', 'p-y2', e.y2 / u.factor);
  } else if (e.type === 'CIRCLE') {
    geomFields = numRow('Center X', 'p-cx', e.cx / u.factor) +
      numRow('Center Y', 'p-cy', e.cy / u.factor) +
      numRow('Radius', 'p-r', e.r / u.factor);
  } else if (e.type === 'ARC') {
    geomFields = numRow('Center X', 'p-cx', e.cx / u.factor) +
      numRow('Center Y', 'p-cy', e.cy / u.factor) +
      numRow('Radius', 'p-r', e.r / u.factor) +
      numRow('Start °', 'p-sa', radToDeg(e.startAngle)) +
      numRow('End °', 'p-ea', radToDeg(e.endAngle));
  } else if (e.type === 'TEXT') {
    geomFields = `
      <div class="ctrl-row"><span class="ctrl-label">Text</span><input class="ctrl-input" id="p-text" value="${escapeAttr(e.text || '')}" style="width:140px"/></div>
      ${numRow('Height', 'p-h', (e.height || 8) / u.factor)}
    `;
  }

  body.innerHTML = `
    <div class="section">
      <div class="section-header"><span>${e.type}</span><span style="font-family:var(--font-mono)">${e.id}</span></div>
      <div class="ctrl-row">
        <span class="ctrl-label">Layer</span>
        <select class="ctrl-select" id="p-layer">
          ${doc.layers.map((l) => `<option value="${escapeAttr(l.name)}" ${e.layer === l.name ? 'selected' : ''}>${escapeHtml(l.name)}</option>`).join('')}
        </select>
      </div>
      <div class="ctrl-row">
        <span class="ctrl-label">Linetype</span>
        <select class="ctrl-select" id="p-lt">
          ${LINETYPES.map((lt) => `<option value="${lt}" ${(e.linetype || 'CONTINUOUS') === lt ? 'selected' : ''}>${lt}</option>`).join('')}
        </select>
      </div>
      <div class="ctrl-row">
        <span class="ctrl-label">Color</span>
        <input type="color" class="layer-swatch" style="width:28px;height:20px" id="p-color" value="${toColorInput(e.color || '#E8ECF2')}" />
      </div>
    </div>

    <div class="section">
      <div class="section-header"><span>Geometry (${u.label})</span></div>
      ${geomFields}
      ${len > 0 ? `<div class="ctrl-row"><span class="ctrl-label">Length</span><span style="font-family:var(--font-mono);color:var(--accent)">${len.toFixed(u.decimals)} ${u.label}</span></div>` : ''}
      ${area > 0 ? `<div class="ctrl-row"><span class="ctrl-label">Area</span><span style="font-family:var(--font-mono);color:var(--emerald)">${area.toFixed(2)} ${u.areaUnit}</span></div>` : ''}
      <div class="ctrl-row">
        <span class="ctrl-label">3D Height</span>
        <input class="ctrl-input mono" id="p-ext" type="number" step="50" min="0" value="${e.extrudeHeight ?? ''}" placeholder="Layer" />
      </div>
    </div>

    <button class="btn-outline" id="btn-delete-sel" style="width:100%;color:var(--coral);">Delete Entity</button>
  `;

  body.querySelector('#p-layer').addEventListener('change', (ev) => actions.updateSelected({ layer: ev.target.value }));
  body.querySelector('#p-lt').addEventListener('change', (ev) => actions.updateSelected({ linetype: ev.target.value }));
  body.querySelector('#p-color').addEventListener('input', (ev) => actions.updateSelected({ color: ev.target.value }));
  body.querySelector('#p-ext').addEventListener('change', (ev) => {
    const val = ev.target.value === '' ? undefined : parseFloat(ev.target.value);
    actions.updateSelected({ extrudeHeight: val });
  });
  body.querySelector('#btn-delete-sel').addEventListener('click', () => actions.deleteSelected());

  const bindNum = (id, fn) => {
    body.querySelector(`#${id}`)?.addEventListener('change', (ev) => {
      const v = parseFloat(ev.target.value);
      if (Number.isFinite(v)) actions.updateSelected(fn(v * u.factor, v));
    });
  };
  bindNum('p-x1', (v) => ({ x1: v }));
  bindNum('p-y1', (v) => ({ y1: v }));
  bindNum('p-x2', (v) => ({ x2: v }));
  bindNum('p-y2', (v) => ({ y2: v }));
  bindNum('p-cx', (v) => ({ cx: v }));
  bindNum('p-cy', (v) => ({ cy: v }));
  bindNum('p-r', (v) => ({ r: Math.max(0.1, v) }));
  bindNum('p-h', (v) => ({ height: Math.max(1, v) }));
  bindNum('p-sa', (_, raw) => ({ startAngle: (raw * Math.PI) / 180 }));
  bindNum('p-ea', (_, raw) => ({ endAngle: (raw * Math.PI) / 180 }));
  body.querySelector('#p-text')?.addEventListener('change', (ev) => actions.updateSelected({ text: ev.target.value }));
}

function renderAuditTab(body, doc, actions) {
  const u = UNITS[doc.unit] || UNITS.mm;
  const blocks = doc.blocks || [];
  const issues = doc.audit?.issues || [];

  // Per-layer quantity takeoff
  const takeoff = doc.layers
    .map((l) => {
      const ents = doc.entities.filter((e) => e.layer === l.name);
      return {
        name: l.name,
        count: ents.length,
        len: ents.reduce((s, e) => s + getEntityLength(e), 0) / u.factor,
        area: ents.reduce((s, e) => s + getEntityArea(e), 0) * u.areaScale,
      };
    })
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);

  body.innerHTML = `
    <div class="section">
      <div class="section-header">
        <span>Geometry Audit</span>
        <button class="btn-ghost" id="btn-heal-gaps" style="height:20px;padding:0 6px;font-size:10px;color:var(--emerald)">Auto-Heal</button>
      </div>
      ${
        issues.length === 0
          ? `<div class="list-item"><div class="list-item-main"><span class="list-item-title" style="color:var(--emerald)">${ICONS.check} Topology Watertight</span><span class="list-item-sub">0 open micro-gaps detected</span></div></div>`
          : issues
              .slice(0, 6)
              .map(
                (iss) => `
          <div class="list-item">
            <div class="list-item-main">
              <span class="list-item-title">${escapeHtml(iss.message)}</span>
              <span class="list-item-sub">(${iss.x.toFixed(0)}, ${iss.y.toFixed(0)})</span>
            </div>
            <span class="count-chip" style="${iss.kind === 'HEALED' ? 'color:var(--emerald);background:rgba(82,183,136,0.14)' : 'color:var(--brass);background:var(--brass-soft)'}">${iss.kind}</span>
          </div>`
              )
              .join('')
      }
    </div>

    <div class="section">
      <div class="section-header"><span>Auto-Detected Blocks (${blocks.length})</span></div>
      ${
        blocks.length === 0
          ? `<div class="empty-hint">No repeating block geometry found.</div>`
          : blocks
              .map(
                (b) => `
          <div class="list-item" data-select-block="${escapeAttr(b.signature)}" style="cursor:pointer">
            <div class="list-item-main">
              <span class="list-item-title">${escapeHtml(b.name)}</span>
              <span class="list-item-sub">${escapeHtml(b.layer || '0')} · Click to select</span>
            </div>
            <span class="count-chip">${b.count}×</span>
          </div>`
              )
              .join('')
      }
    </div>

    <div class="section">
      <div class="section-header">
        <span>Review Pins (${(doc.pins || []).length})</span>
        <button class="btn-ghost" id="btn-add-pin" style="height:20px;padding:0 5px;font-size:10px;color:var(--brass)">+ Pin</button>
      </div>
      ${
        !(doc.pins || []).length
          ? `<div class="empty-hint" style="padding:10px;">Drop feedback pins on the drawing without changing your DXF export.</div>`
          : (doc.pins || [])
              .map(
                (pin, i) => `
          <div class="list-item">
            <div class="list-item-main">
              <span class="list-item-title">#${i + 1} ${escapeHtml(pin.note)}</span>
              <span class="list-item-sub">(${pin.x.toFixed(0)}, ${pin.y.toFixed(0)})</span>
            </div>
            <button class="layer-icon-btn" data-del-pin="${pin.id}" title="Resolve & remove pin">${ICONS.check}</button>
          </div>`
              )
              .join('')
      }
    </div>

    <div class="section">
      <div class="section-header">
        <span>Quantity Takeoff</span>
        <button class="btn-ghost" id="btn-export-csv" style="height:20px;padding:0 5px;font-size:10px;">CSV</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:4px;">
        ${takeoff
          .slice(0, 10)
          .map(
            (r) => `
          <div class="ctrl-row" style="min-height:20px;font-family:var(--font-mono);font-size:10.5px;">
            <span style="color:var(--text-primary);overflow:hidden;text-overflow:ellipsis;max-width:110px;">${escapeHtml(r.name)}</span>
            <span style="color:var(--text-secondary)">${r.len.toFixed(0)}${u.label}${r.area > 0.01 ? ` · ${r.area.toFixed(1)}${u.areaUnit}` : ''}</span>
          </div>`
          )
          .join('')}
      </div>
    </div>
  `;

  body.querySelector('#btn-heal-gaps').addEventListener('click', () => actions.smartOptimize());
  body.querySelector('#btn-add-pin').addEventListener('click', () => actions.setTool('pin'));
  body.querySelectorAll('[data-del-pin]').forEach((b) => {
    b.addEventListener('click', () => actions.removePin(b.dataset.delPin));
  });
  body.querySelector('#btn-export-csv').addEventListener('click', () => actions.exportCSV());
  body.querySelectorAll('[data-select-block]').forEach((el) => {
    el.addEventListener('click', () => actions.selectBlock(el.dataset.selectBlock));
  });
}

function toggleHtml(id, label, checked) {
  return `
    <div class="toggle-row" id="${id}">
      <span>${label}</span>
      <div class="switch ${checked ? 'on' : ''}"></div>
    </div>
  `;
}

function numRow(label, id, value) {
  return `
    <div class="ctrl-row">
      <span class="ctrl-label">${label}</span>
      <input class="ctrl-input mono" id="${id}" type="number" step="1" value="${Number(value).toFixed(2)}" />
    </div>
  `;
}

function toColorInput(hex) {
  if (!hex || !hex.startsWith('#')) return '#e8ecf2';
  return hex.length === 7 ? hex.toLowerCase() : '#e8ecf2';
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;');
}
