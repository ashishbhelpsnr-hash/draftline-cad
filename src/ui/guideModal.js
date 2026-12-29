/**
 * Draftline Interactive Novice User Guide
 * Written in clear, friendly plain English for someone who has never used AutoCAD.
 * Includes interactive "Try It Now" buttons so users learn by doing.
 */

import { ICONS } from './icons.js';

export function openUserGuideModal(actions = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal guide-modal" role="dialog" aria-modal="true" aria-label="Draftline User Guide">
      <div class="modal-header">
        <div style="display:flex;align-items:center;gap:8px;">
          <span style="color:var(--accent);display:flex;">${ICONS.book}</span>
          <h2>Draftline User Guide</h2>
          <span style="font-size:11px;color:var(--text-muted);font-weight:400;">Beginner Friendly</span>
        </div>
        <button class="btn-icon" data-close aria-label="Close">${ICONS.close}</button>
      </div>
      <div class="guide-layout">
        <nav class="guide-nav" aria-label="Guide sections">
          <button class="guide-nav-btn active" data-gsec="start">Start in 30s</button>
          <button class="guide-nav-btn" data-gsec="navigate">Moving Around</button>
          <button class="guide-nav-btn" data-gsec="tools">Tools Explained</button>
          <button class="guide-nav-btn" data-gsec="autocad">vs. AutoCAD</button>
          <button class="guide-nav-btn" data-gsec="faq">FAQ &amp; Tips</button>
        </nav>
        <div class="guide-content" id="guide-content"></div>
      </div>
    </div>
  `;

  const close = () => backdrop.remove();
  backdrop.querySelector('[data-close]').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const content = backdrop.querySelector('#guide-content');

  const sections = {
    start: `
      <h3>Convert your first PDF to CAD in 3 steps</h3>
      <p class="guide-lead">Never used CAD before? No problem. Draftline removes the 200+ confusing menus of AutoCAD so you can go from a flat PDF to an editable engineering drawing in under a minute.</p>
      <div class="guide-steps">
        <div class="guide-step">
          <span class="guide-num">1</span>
          <div>
            <strong>Drop in your PDF (or try the built-in 3-sheet set)</strong>
            <p>Drag any AutoCAD-exported PDF directly onto the canvas, or click <strong>Open</strong> in the top bar. Draftline reads every line, curve, circle, text label, and original layer locally on your computer — nothing is uploaded to a server.</p>
          </div>
        </div>
        <div class="guide-step">
          <span class="guide-num">2</span>
          <div>
            <strong>Check accuracy &amp; clean it up with one click</strong>
            <p>Click <strong>Compare</strong> in the top bar and drag the amber divider line to prove every converted line matches the original PDF. Then click <strong>Smart Optimize</strong> in the right panel to fix tiny gaps, straighten crooked walls, and remove duplicates automatically.</p>
          </div>
        </div>
        <div class="guide-step">
          <span class="guide-num">3</span>
          <div>
            <strong>Preview in 3D &amp; Export to AutoCAD</strong>
            <p>Click <strong>3D</strong> to watch walls, windows, and parts rise straight out of the 2D drawing. When ready, click <strong>Export</strong> and pick <strong>AutoCAD .DXF</strong> (opens in AutoCAD, LibreCAD, Rhino, Revit, Fusion, and more), <strong>.SVG</strong>, <strong>.PDF</strong>, or <strong>3D .OBJ / .STL</strong>.</p>
          </div>
        </div>
      </div>
      <div class="guide-actions">
        <button class="btn-primary" data-try="compare">Try Compare View</button>
        <button class="btn-outline" data-try="3d">Try 3D Extrusion</button>
        <button class="btn-outline" data-try="optimize">Run Smart Optimize</button>
        <button class="btn-outline" data-try="palette">Open Search (⌘K)</button>
      </div>
    `,

    navigate: `
      <h3>Moving around &amp; flipping sheets</h3>
      <p class="guide-lead">Everything works naturally with a mouse or trackpad — no memorization required.</p>
      <div class="guide-table">
        <div class="gt-row"><span><strong>Zoom in / out</strong></span><span>Scroll wheel over the canvas (zooms toward your cursor)</span></div>
        <div class="gt-row"><span><strong>Pan (move the page)</strong></span><span>Hold <kbd class="kbd">Space</kbd> + drag, or drag with the middle mouse button</span></div>
        <div class="gt-row"><span><strong>Fit whole drawing</strong></span><span>Press <kbd class="kbd">Z</kbd> or click the fit icon in the top bar</span></div>
        <div class="gt-row"><span><strong>Next / Previous sheet</strong></span><span><kbd class="kbd">Shift + Scroll</kbd>, scroll over the <code>‹ P1 P2 ›</code> bar, mouse Back/Forward buttons, or <kbd class="kbd">PgUp / PgDn</kbd></span></div>
        <div class="gt-row"><span><strong>Jump to any sheet</strong></span><span>Click the <code>1 / 3</code> counter next to <code>›</code> and type a page number</span></div>
        <div class="gt-row"><span><strong>Select many objects</strong></span><span>Drag <strong>left → right</strong> (selects fully inside) or <strong>right → left</strong> (selects anything touched)</span></div>
        <div class="gt-row"><span><strong>Find any tool by name</strong></span><span>Press <kbd class="kbd">⌘K</kbd> / <kbd class="kbd">Ctrl+K</kbd> and type plain English like <em>“round corner”</em> or <em>“export”</em></span></div>
        <div class="gt-row"><span><strong>Undo any mistake</strong></span><span><kbd class="kbd">⌘Z</kbd> / <kbd class="kbd">Ctrl+Z</kbd> (up to 80 steps back!)</span></div>
      </div>
      <p class="guide-note"><strong>Tip:</strong> The bottom-right switches (<code>OSNAP</code>, <code>ORTHO</code>, <code>GRID</code>) help your mouse click exact corners and draw perfectly straight lines automatically.</p>
    `,

    tools: `
      <h3>Every tool, explained in plain English</h3>
      <p class="guide-lead">Hover any icon on the left rail to see its name and shortcut. You never need to memorize cryptic codes — just press <kbd class="kbd">⌘K</kbd> and search what you want to do.</p>
      <div class="guide-subhead">Drawing Shapes</div>
      <div class="guide-table">
        <div class="gt-row"><span><strong>Line</strong> (<kbd class="kbd">L</kbd>)</span><span>Draw straight segments point-to-point. Right-click or Esc to stop.</span></div>
        <div class="gt-row"><span><strong>Polyline</strong> (<kbd class="kbd">PL</kbd>)</span><span>Draw one connected multi-segment shape (like a room outline).</span></div>
        <div class="gt-row"><span><strong>Rectangle &amp; Polygon</strong> (<kbd class="kbd">REC</kbd>, <kbd class="kbd">POL</kbd>)</span><span>Click two corners for a box, or center + edge for a hexagon/octagon/etc.</span></div>
        <div class="gt-row"><span><strong>Circle &amp; Arc</strong> (<kbd class="kbd">C</kbd>, <kbd class="kbd">A</kbd>)</span><span>Draw perfect circles (center + radius) or smooth 3-point curved arcs.</span></div>
        <div class="gt-row"><span><strong>Hatch / Fill</strong> (<kbd class="kbd">H</kbd>)</span><span>Click any closed shape to fill it with solid shading, diagonal stripes, or crosshatch.</span></div>
        <div class="gt-row"><span><strong>Text &amp; Dimension</strong> (<kbd class="kbd">T</kbd>, <kbd class="kbd">DI</kbd>)</span><span>Place labels or live measurement lines that update automatically.</span></div>
      </div>
      <div class="guide-subhead">Editing &amp; Precision</div>
      <div class="guide-table">
        <div class="gt-row"><span><strong>Move / Copy / Rotate / Mirror / Scale</strong></span><span>Select objects first, pick the tool, then click base and target points.</span></div>
        <div class="gt-row"><span><strong>Offset</strong> (<kbd class="kbd">O</kbd>)</span><span>Create a parallel copy of a wall or circle at an exact distance (great for wall thickness!).</span></div>
        <div class="gt-row"><span><strong>Trim</strong> (<kbd class="kbd">TR</kbd>)</span><span>Click the part of a line sticking past another line to snip it cleanly.</span></div>
        <div class="gt-row"><span><strong>Fillet / Round Corner</strong> (<kbd class="kbd">F</kbd>)</span><span>Click two lines to round their sharp corner into a smooth tangent arc.</span></div>
        <div class="gt-row"><span><strong>Repeat Pattern / Array</strong> (<kbd class="kbd">AR</kbd>)</span><span>Select an object and clone it into a grid (rows × columns) or a circle (bolt pattern!).</span></div>
        <div class="gt-row"><span><strong>Join &amp; Explode</strong> (<kbd class="kbd">J</kbd>, <kbd class="kbd">X</kbd>)</span><span>Fuse touching lines into one closed shape (for 3D/area), or split a shape back into lines.</span></div>
        <div class="gt-row"><span><strong>Calibrate Scale</strong> (<kbd class="kbd">CAL</kbd>)</span><span>Click two ends of a known wall (say labeled <code>5000 mm</code>), enter <code>5000</code> — the entire drawing rescales to true 1:1 size!</span></div>
        <div class="gt-row"><span><strong>Review Pin</strong> (<kbd class="kbd">PIN</kbd>)</span><span>Drop numbered feedback notes right on the drawing without touching your CAD export.</span></div>
      </div>
    `,

    autocad: `
      <h3>How Draftline compares to AutoCAD (2026 / 2027)</h3>
      <p class="guide-lead">AutoCAD is the industry workhorse — but it costs ~$2,095/yr, requires a steep learning curve, and struggles with everyday PDF-to-CAD workflows. Here is where Draftline matches and goes beyond it:</p>
      <div class="guide-compare">
        <div class="gc-head"><span>Capability</span><span>AutoCAD</span><span>Draftline</span></div>
        <div class="gc-row"><span><strong>Curve &amp; Circle Recovery</strong></span><span>Often splits PDF curves into tiny segments</span><span class="gc-win">Least-squares fits exact CIRCLE &amp; ARC entities</span></div>
        <div class="gc-row"><span><strong>Scanned / Raster PDFs</strong></span><span>Imports image only (no vector trace)</span><span class="gc-win">Automatic edge-tracing to editable vectors</span></div>
        <div class="gc-row"><span><strong>PDF vs CAD Accuracy Proof</strong></span><span>Manual visual eyeballing</span><span class="gc-win">Built-in Split-Curtain, Overlay &amp; Diff Map</span></div>
        <div class="gc-row"><span><strong>Live Room / Zone Area Detection</strong></span><span>Manual AREA / BOUNDARY command per room</span><span class="gc-win">Auto-detects closed zones with live m² badges &amp; CSV</span></div>
        <div class="gc-row"><span><strong>Instant 2D → 3D Extrusion</strong></span><span>Needs separate Revit ($3,005/yr) or manual 3D</span><span class="gc-win">One-click live 3D + OBJ / STL export</span></div>
        <div class="gc-row"><span><strong>3D Section Cut Slicing</strong></span><span>Complex SECTIONPLANE &amp; viewports</span><span class="gc-win">Live interactive horizontal 3D Section Cut slider</span></div>
        <div class="gc-row"><span><strong>Geometry Cleanup</strong></span><span>Manual palette (AutoCAD 2027)</span><span class="gc-win">1-Click Smart Optimize (gaps, angles, duplicates)</span></div>
        <div class="gc-row"><span><strong>Batch Multi-Sheet DXF Export</strong></span><span>Imports &amp; exports one PDF page at a time</span><span class="gc-win">1-click Batch Multi-Sheet DXF Export across all pages</span></div>
        <div class="gc-row"><span><strong>Smart Block Counting</strong></span><span>COUNT / Smart Blocks</span><span class="gc-win">Auto-discovers repeating shapes + CSV takeoff</span></div>
        <div class="gc-row"><span><strong>Review Markups (Trace)</strong></span><span>Included</span><span class="gc-win">Built-in numbered non-destructive Pins</span></div>
        <div class="gc-row"><span><strong>Beginner Usability</strong></span><span>200+ ribbon buttons &amp; cryptic commands</span><span class="gc-win">Minimal UI + plain-English ⌘K palette + Guide</span></div>
        <div class="gc-row"><span><strong>Privacy &amp; Cost</strong></span><span>$2,095/yr desktop install</span><span class="gc-win">100% local in browser · zero uploads</span></div>
      </div>
    `,

    faq: `
      <h3>Frequently asked questions</h3>
      <div class="guide-faq">
        <div>
          <strong>What is a DXF file — and will it open in AutoCAD?</strong>
          <p><code>.DXF</code> (Drawing Exchange Format) is Autodesk's universal open CAD format. Exported files from Draftline include real <code>HEADER</code>, <code>LAYER</code>, <code>LTYPE</code>, <code>LINE</code>, <code>LWPOLYLINE</code>, <code>CIRCLE</code>, <code>ARC</code>, and <code>TEXT</code> sections — compatible with AutoCAD R12 through 2027, LibreCAD, FreeCAD, Rhino, Revit, SolidWorks, and Fusion.</p>
        </div>
        <div>
          <strong>Why do my measurements look too small or too large after importing a PDF?</strong>
          <p>PDF files store sizes in paper points (<code>1/72 inch</code>), not real-world meters or feet. Click <strong>Calibrate</strong> in the <em>Convert</em> panel (or press <kbd class="kbd">CAL</kbd>), click both ends of any wall with a known length printed on the drawing, and type its true length. Everything rescales instantly.</p>
        </div>
        <div>
          <strong>What happens if I drop a scanned paper blueprint PDF?</strong>
          <p>When Draftline detects a PDF with images instead of vector lines, it automatically switches to <code>RASTER_TRACE</code> mode and traces the dark ink edges into editable CAD polylines. Then run <strong>Smart Optimize</strong> to straighten crooked lines and clean up tiny segments.</p>
        </div>
        <div>
          <strong>How do I save my work so I can continue later?</strong>
          <p>Click <strong>File → Save Project (.json)</strong> (or <kbd class="kbd">⌘S</kbd>). Re-open that file anytime via <strong>Open</strong> with all layers, review pins, and entities preserved losslessly.</p>
        </div>
        <div>
          <strong>What does “Topology Watertight” mean in the Audit tab?</strong>
          <p>It means the corners of your lines meet cleanly with zero microscopic gaps — essential for accurate room area totals, clean hatching, and solid 3D extrusions.</p>
        </div>
      </div>
      <div class="guide-actions">
        <button class="btn-primary" data-try="new">Create Blank Drawing</button>
        <button class="btn-outline" data-try="export">Open Export Hub</button>
        <button class="btn-outline" data-try="samples">Browse Sample PDFs</button>
      </div>
    `,
  };

  const renderSection = (id) => {
    backdrop.querySelectorAll('.guide-nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.gsec === id));
    content.innerHTML = sections[id];
    content.scrollTop = 0;
    content.querySelectorAll('[data-try]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.try;
        close();
        actions[k]?.();
      });
    });
  };

  backdrop.querySelectorAll('.guide-nav-btn').forEach((b) => {
    b.addEventListener('click', () => renderSection(b.dataset.gsec));
  });

  renderSection('start');
  document.body.appendChild(backdrop);
}
