/**
 * Draftline Authentic AutoCAD-Style Vector PDF Generator
 * Produces real, valid PDF 1.5 binary files complete with:
 *   - Optional Content Groups (/OCProperties & /OC /Lx BDC ... EMC) = AutoCAD Layers!
 *   - Exact vector lines, rectangles, cubic Bezier circles/arcs (just like DWG To PDF.pc3)
 *   - Dashed & Centerline dash patterns
 *   - Solid/hatched fills
 *   - Embedded Helvetica annotations & room labels
 *
 * All generated PDFs are parsed directly by our real pdfParser.js pipeline!
 */

const KAPPA = 0.5522847498307936; // Bezier constant for exact 90° circular arc

function f(n) {
  return Number(n).toFixed(2);
}

function escapePdfText(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function hexToPdfRgb(hex) {
  const h = (hex || '#111111').replace('#', '');
  const r = (parseInt(h.slice(0, 2), 16) || 0) / 255;
  const g = (parseInt(h.slice(2, 4), 16) || 0) / 255;
  const b = (parseInt(h.slice(4, 6), 16) || 0) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

class PdfBuilder {
  constructor(width = 842, height = 595, title = 'Draftline CAD Drawing') {
    this.width = width;
    this.height = height;
    this.title = title;
    this.layers = new Map(); // name -> tag (L1, L2...)
    this.ops = [];
    this.curLayer = null;
  }

  layer(name) {
    if (this.curLayer === name) return this;
    if (this.curLayer) this.ops.push('EMC');
    if (!this.layers.has(name)) {
      this.layers.set(name, `L${this.layers.size + 1}`);
    }
    const tag = this.layers.get(name);
    this.ops.push(`/OC /${tag} BDC`);
    this.curLayer = name;
    return this;
  }

  endLayer() {
    if (this.curLayer) {
      this.ops.push('EMC');
      this.curLayer = null;
    }
    return this;
  }

  strokeStyle(hex, width = 0.72, dash = null) {
    this.ops.push(`${hexToPdfRgb(hex)} RG`);
    this.ops.push(`${f(width)} w`);
    if (dash && dash.length) {
      this.ops.push(`[${dash.map((d) => f(d)).join(' ')}] 0 d`);
    } else {
      this.ops.push(`[] 0 d`);
    }
    return this;
  }

  fillStyle(hex) {
    this.ops.push(`${hexToPdfRgb(hex)} rg`);
    return this;
  }

  line(x1, y1, x2, y2) {
    this.ops.push(`${f(x1)} ${f(y1)} m ${f(x2)} ${f(y2)} l S`);
    return this;
  }

  polyline(pts, closed = false) {
    if (pts.length < 2) return this;
    const parts = [`${f(pts[0][0])} ${f(pts[0][1])} m`];
    for (let i = 1; i < pts.length; i++) parts.push(`${f(pts[i][0])} ${f(pts[i][1])} l`);
    parts.push(closed ? 'h S' : 'S');
    this.ops.push(parts.join(' '));
    return this;
  }

  rect(x, y, w, h, mode = 'S') {
    this.ops.push(`${f(x)} ${f(y)} ${f(w)} ${f(h)} re ${mode}`);
    return this;
  }

  /** Draw exact circle using 4 cubic Beziers (identical to AutoCAD DWG-to-PDF output). */
  circle(cx, cy, r, mode = 'S') {
    const k = r * KAPPA;
    const p = [
      `${f(cx + r)} ${f(cy)} m`,
      `${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)} c`,
      `${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)} c`,
      `${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)} c`,
      `${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)} c`,
      `h ${mode}`,
    ];
    this.ops.push(p.join(' '));
    return this;
  }

  /** Draw CCW circular arc from a1 to a2 (radians) via cubic Bezier segments. */
  arc(cx, cy, r, a1, a2) {
    let sweep = a2 - a1;
    if (sweep <= 0) sweep += Math.PI * 2;
    const segs = Math.max(1, Math.ceil(sweep / (Math.PI / 2)));
    const da = sweep / segs;
    const k = (4 / 3) * Math.tan(da / 4) * r;
    const sx = cx + Math.cos(a1) * r;
    const sy = cy + Math.sin(a1) * r;
    const parts = [`${f(sx)} ${f(sy)} m`];
    for (let i = 0; i < segs; i++) {
      const t0 = a1 + i * da;
      const t1 = t0 + da;
      const x0 = cx + Math.cos(t0) * r, y0 = cy + Math.sin(t0) * r;
      const x3 = cx + Math.cos(t1) * r, y3 = cy + Math.sin(t1) * r;
      const x1 = x0 - Math.sin(t0) * k, y1 = y0 + Math.cos(t0) * k;
      const x2 = x3 + Math.sin(t1) * k, y2 = y3 - Math.cos(t1) * k;
      parts.push(`${f(x1)} ${f(y1)} ${f(x2)} ${f(y2)} ${f(x3)} ${f(y3)} c`);
    }
    parts.push('S');
    this.ops.push(parts.join(' '));
    return this;
  }

  text(x, y, str, size = 8, hex = '#222222') {
    this.ops.push(
      `BT /F1 ${f(size)} Tf ${hexToPdfRgb(hex)} rg 1 0 0 1 ${f(x)} ${f(y)} Tm (${escapePdfText(str)}) Tj ET`
    );
    return this;
  }

  dimH(x1, x2, yDim, yBase1, yBase2, label, hex = '#2D7DB3') {
    this.strokeStyle(hex, 0.35);
    this.line(x1, yBase1, x1, yDim + 6);
    this.line(x2, yBase2, x2, yDim + 6);
    this.line(x1 - 5, yDim, x2 + 5, yDim);
    // Architectural tick marks
    this.strokeStyle(hex, 0.65);
    this.line(x1 - 3, yDim - 3, x1 + 3, yDim + 3);
    this.line(x2 - 3, yDim - 3, x2 + 3, yDim + 3);
    this.text((x1 + x2) * 0.5 - label.length * 1.9, yDim + 3.5, label, 6.8, hex);
    return this;
  }

  dimV(y1, y2, xDim, xBase1, xBase2, label, hex = '#2D7DB3') {
    this.strokeStyle(hex, 0.35);
    this.line(xBase1, y1, xDim - 6, y1);
    this.line(xBase2, y2, xDim - 6, y2);
    this.line(xDim, y1 - 5, xDim, y2 + 5);
    this.strokeStyle(hex, 0.65);
    this.line(xDim - 3, y1 - 3, xDim + 3, y1 + 3);
    this.line(xDim - 3, y2 - 3, xDim + 3, y2 + 3);
    this.text(xDim - 18, (y1 + y2) * 0.5 - 2, label, 6.5, hex);
    return this;
  }

  hatchRect45(x, y, w, h, step = 6, hex = '#778290') {
    this.strokeStyle(hex, 0.25);
    for (let d = -h; d < w; d += step) {
      const x1 = Math.max(x, x + d);
      const y1 = y + Math.max(0, -d);
      const x2 = Math.min(x + w, x + d + h);
      const y2 = y + Math.min(h, w - d);
      if (x2 > x1 && y2 > y1) {
        this.line(x1, y1, x2, y2);
      }
    }
    return this;
  }

  build() {
    this.endLayer();
    const stream = this.ops.join('\n');
    const objs = [];
    const addObj = (body) => {
      objs.push(body);
      return objs.length;
    };

    // 1: Catalog (placeholder, updated after OCG ids allocated)
    const catalogId = addObj('');
    // 2: Pages
    const pagesId = addObj(`<< /Type /Pages /Kids [3 0 R] /Count 1 >>`);
    // 3: Page (placeholder)
    const pageId = addObj('');
    // 4: Font Helvetica
    const fontId = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
    // 5: Content stream
    const streamBytes = new TextEncoder().encode(stream);
    const contentId = addObj(
      `<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream`
    );

    // 6..N: Optional Content Groups (AutoCAD layers)
    const ocgIds = [];
    const propsEntries = [];
    for (const [name, tag] of this.layers.entries()) {
      const id = addObj(`<< /Type /OCG /Name (${escapePdfText(name)}) >>`);
      ocgIds.push(`${id} 0 R`);
      propsEntries.push(`/${tag} ${id} 0 R`);
    }

    // Fill catalog with OCProperties
    objs[catalogId - 1] =
      `<< /Type /Catalog /Pages ${pagesId} 0 R /OCProperties << /OCGs [${ocgIds.join(' ')}] /D << /ON [${ocgIds.join(' ')}] /Order [${ocgIds.join(' ')}] >> >> >>`;

    // Fill page
    objs[pageId - 1] =
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${f(this.width)} ${f(this.height)}] /Resources << /Font << /F1 ${fontId} 0 R >> /Properties << ${propsEntries.join(' ')} >> >> /Contents ${contentId} 0 R >>`;

    // Metadata Info dict
    const infoId = addObj(
      `<< /Title (${escapePdfText(this.title)}) /Producer (AutoCAD PDF - High Quality Print / Draftline Engine) /Creator (AutoCAD Architecture 2026) >>`
    );

    // Assemble PDF with exact byte offsets
    let pdf = '%PDF-1.5\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [0];
    for (let i = 0; i < objs.length; i++) {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
    }
    const xrefPos = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n`;
    pdf += `0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

    // Convert to Uint8Array (Latin-1 bytes for binary header compatibility)
    const out = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i++) out[i] = pdf.charCodeAt(i) & 0xff;
    return out;
  }
}

/**
 * Combine multiple PdfBuilder sheets into one genuine multi-page PDF 1.5 with unified /OCProperties.
 */
function buildMultiPagePdf(builders, title = 'Complete Drawing Set') {
  const objs = [];
  const addObj = (body) => {
    objs.push(body);
    return objs.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const fontId = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);

  // Collect unified OCG layers across all sheets
  const layerNameToId = new Map();
  const ocgRefs = [];
  for (const b of builders) {
    b.endLayer();
    for (const name of b.layers.keys()) {
      if (!layerNameToId.has(name)) {
        const id = addObj(`<< /Type /OCG /Name (${escapePdfText(name)}) >>`);
        layerNameToId.set(name, id);
        ocgRefs.push(`${id} 0 R`);
      }
    }
  }

  const pageRefs = [];
  for (const b of builders) {
    const stream = b.ops.join('\n');
    const streamBytes = new TextEncoder().encode(stream);
    const contentId = addObj(`<< /Length ${streamBytes.length} >>\nstream\n${stream}\nendstream`);
    const propsEntries = [];
    for (const [name, tag] of b.layers.entries()) {
      propsEntries.push(`/${tag} ${layerNameToId.get(name)} 0 R`);
    }
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${f(b.width)} ${f(b.height)}] /Resources << /Font << /F1 ${fontId} 0 R >> /Properties << ${propsEntries.join(' ')} >> >> /Contents ${contentId} 0 R >>`
    );
    pageRefs.push(`${pageId} 0 R`);
  }

  objs[pagesId - 1] = `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageRefs.length} >>`;
  objs[catalogId - 1] =
    `<< /Type /Catalog /Pages ${pagesId} 0 R /OCProperties << /OCGs [${ocgRefs.join(' ')}] /D << /ON [${ocgRefs.join(' ')}] /Order [${ocgRefs.join(' ')}] >> >> >>`;

  const infoId = addObj(
    `<< /Title (${escapePdfText(title)}) /Producer (AutoCAD PDF - Multi-Sheet Set / Draftline Engine) /Creator (AutoCAD Architecture 2026) >>`
  );

  let pdf = '%PDF-1.5\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  for (let i = 0; i < objs.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n`;
  pdf += `0000000000 65535 f \n`;
  for (let i = 1; i <= objs.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  const out = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) out[i] = pdf.charCodeAt(i) & 0xff;
  return out;
}

export const SAMPLE_DRAWINGS = [
  {
    id: 'multiset',
    name: 'Complete Drawing Set — 3 Sheets',
    subtitle: 'Multi-page PDF (A-101, M-204, E-308) · Test Sheet Scroll',
    scaleHint: 'MULTI',
    suggestedScale: 32,
    pageScales: [32, 1, 1],
    buildPdf: () =>
      buildMultiPagePdf(
        [createFloorPlanBuilder(), createGearsetBuilder(), createPidBuilder()],
        'Complete Drawing Set (3 Sheets)'
      ),
  },
  {
    id: 'floorplan',
    name: 'Villa Meridian — A-101',
    subtitle: 'Architectural Ground Floor Plan',
    scaleHint: '1 : 50',
    suggestedScale: 32, // mm per PDF pt (approx 1:50-ish architectural scale: 480pt ~= 15,360mm)
    buildPdf: buildFloorPlanPdf,
  },
  {
    id: 'gearbox',
    name: 'Planetary Gearset — M-204',
    subtitle: 'Mechanical Assembly & Section',
    scaleHint: '1 : 2',
    suggestedScale: 1,
    buildPdf: buildGearsetPdf,
  },
  {
    id: 'pid',
    name: 'Process Control Loop — E-308',
    subtitle: 'Hydraulic P&ID Instrumentation',
    scaleHint: 'NTS',
    suggestedScale: 1,
    buildPdf: buildPidPdf,
  },
];

function drawTitleBlock(p, sheetNo, title, subtitle, scaleStr) {
  p.layer('G-TITLE');
  p.strokeStyle('#1D242C', 1.15);
  p.rect(20, 20, 802, 555, 'S');
  p.strokeStyle('#5A6573', 0.45);
  p.rect(26, 26, 790, 543, 'S');

  // Compact architectural title strip at bottom right
  const tx = 580, ty = 26, tw = 236, th = 72;
  p.fillStyle('#F3F4F6');
  p.strokeStyle('#1D242C', 0.85);
  p.rect(tx, ty, tw, th, 'B');
  p.line(tx, ty + 24, tx + tw, ty + 24);
  p.line(tx, ty + 48, tx + tw, ty + 48);
  p.line(tx + 172, ty, tx + 172, ty + 48);

  p.text(tx + 8, ty + 56, title, 8.8, '#1A2028');
  p.text(tx + 8, ty + 32, subtitle, 6.8, '#525E6B');
  p.text(tx + 8, ty + 9.5, `SCALE ${scaleStr}   |   UNITS: MM`, 6.2, '#525E6B');
  p.text(tx + 182, ty + 28, sheetNo, 11.5, '#1D242C');
  p.text(tx + 182, ty + 9.5, 'REV C', 6.2, '#525E6B');
}

function createFloorPlanBuilder() {
  const p = new PdfBuilder(842, 595, 'Villa Meridian - Floor Plan A-101');
  drawTitleBlock(p, 'A-101', 'VILLA MERIDIAN — GROUND FLOOR', 'ARCH. EXPORT · AUTOCAD 2026', '1:50');

  // Building footprint coordinates (origin at ox, oy)
  const ox = 140, oy = 152, W = 520, H = 310, tw = 11; // wall thickness

  // Structural Grid (dashed centerlines + bubbles)
  p.layer('S-GRID');
  const gridXs = [ox + 5.5, ox + 190, ox + 350, ox + W - 5.5];
  const gridLabels = ['A', 'B', 'C', 'D'];
  gridXs.forEach((gx, idx) => {
    p.strokeStyle('#C25B41', 0.35, [9, 3, 2, 3]);
    p.line(gx, oy - 48, gx, oy + H + 34);
    p.strokeStyle('#C25B41', 0.55);
    p.circle(gx, oy + H + 46, 10, 'S');
    p.text(gx - 2.6, oy + H + 43.2, gridLabels[idx], 7.5, '#C25B41');
  });
  const gridYs = [oy + 5.5, oy + 168, oy + H - 5.5];
  const gridYLabels = ['1', '2', '3'];
  gridYs.forEach((gy, idx) => {
    p.strokeStyle('#C25B41', 0.35, [9, 3, 2, 3]);
    p.line(ox - 46, gy, ox + W + 34, gy);
    p.strokeStyle('#C25B41', 0.55);
    p.circle(ox - 58, gy, 10, 'S');
    p.text(ox - 60.4, gy - 2.6, gridYLabels[idx], 7.5, '#C25B41');
  });

  // Exterior & Interior Walls (thick architectural poché + crisp outlines)
  p.layer('A-WALL');
  p.strokeStyle('#161C24', 1.45);
  // Top wall (with window cutouts)
  p.rect(ox, oy + H - tw, 85, tw, 'S');
  p.rect(ox + 165, oy + H - tw, 120, tw, 'S');
  p.rect(ox + 365, oy + H - tw, 155, tw, 'S');
  // Bottom wall (with entry & terrace openings)
  p.rect(ox, oy, 118, tw, 'S');
  p.rect(ox + 162, oy, 110, tw, 'S');
  p.rect(ox + 372, oy, 148, tw, 'S');
  // Left wall (with window)
  p.rect(ox, oy, tw, 92, 'S');
  p.rect(ox, oy + 178, tw, 132, 'S');
  // Right wall (with window)
  p.rect(ox + W - tw, oy, tw, 105, 'S');
  p.rect(ox + W - tw, oy + 200, tw, 110, 'S');

  // Interior partitions
  p.strokeStyle('#1F2733', 1.1);
  // Vertical partition between Living & Kitchen/Study
  p.rect(ox + 186, oy + 164, 8, H - 164 - tw, 'S');
  // Vertical partition between Master Bath & Bedroom
  p.rect(ox + 346, oy + tw, 8, 124, 'S');
  p.rect(ox + 346, oy + 176, 8, H - 176 - tw, 'S');
  // Horizontal spine wall
  p.rect(ox + tw, oy + 164, 118, 8, 'S');
  p.rect(ox + 176, oy + 164, 116, 8, 'S');
  p.rect(ox + 346, oy + 164, 163, 8, 'S');

  // Subtle wall hatch fill on exterior corners (real hatch entities!)
  p.layer('A-HATCH');
  p.hatchRect45(ox, oy + H - tw, 85, tw, 6, '#6A7685');
  p.hatchRect45(ox + 165, oy + H - tw, 120, tw, 6, '#6A7685');
  p.hatchRect45(ox + 365, oy + H - tw, 155, tw, 6, '#6A7685');
  p.hatchRect45(ox, oy, 118, tw, 6, '#6A7685');
  p.hatchRect45(ox + 372, oy, 148, tw, 6, '#6A7685');

  // Structural Columns (repeating block modules!)
  p.layer('S-COL');
  p.strokeStyle('#B37A2F', 1.2);
  p.fillStyle('#E9D5B4');
  const colPositions = [
    [ox, oy], [ox + 184, oy], [ox + 344, oy], [ox + W - 14, oy],
    [ox, oy + H - 14], [ox + 184, oy + H - 14], [ox + 344, oy + H - 14], [ox + W - 14, oy + H - 14],
  ];
  for (const [cx, cy] of colPositions) {
    p.rect(cx, cy, 14, 14, 'B');
  }

  // Windows (double glazing frame lines)
  p.layer('A-WIND');
  p.strokeStyle('#2F85C0', 0.65);
  const drawHWindow = (x, y, len) => {
    p.rect(x, y, len, tw, 'S');
    p.line(x, y + tw * 0.36, x + len, y + tw * 0.36);
    p.line(x, y + tw * 0.64, x + len, y + tw * 0.64);
  };
  const drawVWindow = (x, y, len) => {
    p.rect(x, y, tw, len, 'S');
    p.line(x + tw * 0.36, y, x + tw * 0.36, y + len);
    p.line(x + tw * 0.64, y, x + tw * 0.64, y + len);
  };
  drawHWindow(ox + 85, oy + H - tw, 80);
  drawHWindow(ox + 285, oy + H - tw, 80);
  drawHWindow(ox + 272, oy, 100);
  drawVWindow(ox, oy + 92, 86);
  drawVWindow(ox + W - tw, oy + 105, 95);

  // Doors (repeating quarter-circle Bezier swing arcs -> reconstructed as exact CAD ARCs!)
  p.layer('A-DOOR');
  p.strokeStyle('#2E8B57', 0.72);
  // Main Entry door
  p.line(ox + 118, oy + tw, ox + 118, oy + tw + 44);
  p.arc(ox + 118, oy + tw, 44, 0, Math.PI / 2);
  // Interior Bedroom door
  p.line(ox + 176, oy + 164, ox + 176, oy + 164 - 40);
  p.arc(ox + 176, oy + 164, 40, Math.PI, Math.PI * 1.5);
  // Study door
  p.line(ox + 346, oy + 132, ox + 346 - 40, oy + 132);
  p.arc(ox + 346, oy + 132, 40, Math.PI / 2, Math.PI);
  // Suite door
  p.line(ox + 346, oy + 172, ox + 346 + 40, oy + 172);
  p.arc(ox + 346, oy + 172, 40, -Math.PI / 2, 0);

  // Architectural Furniture (clean thin lines + rounded circles)
  p.layer('A-FURN');
  p.strokeStyle('#6C7684', 0.45);
  // Living room L-sofa
  p.rect(ox + 36, oy + 42, 108, 32, 'S');
  p.rect(ox + 36, oy + 74, 32, 54, 'S');
  // Coffee table
  p.rect(ox + 84, oy + 88, 52, 30, 'S');
  // Dining table + 6 chairs (auto-discovered repeating blocks!)
  p.rect(ox + 216, oy + 62, 92, 48, 'S');
  for (let i = 0; i < 3; i++) {
    p.rect(ox + 224 + i * 29, oy + 48, 18, 11, 'S');
    p.rect(ox + 224 + i * 29, oy + 113, 18, 11, 'S');
  }
  // Kitchen island & stove burners (exact circles!)
  p.rect(ox + 214, oy + 206, 98, 32, 'S');
  p.rect(ox + 194, oy + 266, 152, 33, 'S');
  p.circle(ox + 222, oy + 282, 6, 'S');
  p.circle(ox + 238, oy + 282, 6, 'S');
  p.circle(ox + 222, oy + 274, 4.5, 'S');
  p.circle(ox + 238, oy + 274, 4.5, 'S');
  // Sink basin
  p.rect(ox + 288, oy + 273, 34, 20, 'S');
  p.circle(ox + 305, oy + 283, 2.5, 'S');
  // Master Bed
  p.rect(ox + 392, oy + 206, 92, 84, 'S');
  p.rect(ox + 399, oy + 270, 34, 15, 'S');
  p.rect(ox + 443, oy + 270, 34, 15, 'S');
  // Nightstands (repeating)
  p.rect(ox + 368, oy + 266, 18, 18, 'S');
  p.rect(ox + 490, oy + 266, 18, 18, 'S');
  // Study desk & lounge chair circle
  p.rect(ox + 382, oy + 32, 92, 28, 'S');
  p.circle(ox + 428, oy + 76, 11, 'S');
  // Staircase in upper-left hall
  p.rect(ox + 30, oy + 196, 128, 76, 'S');
  for (let i = 1; i <= 10; i++) {
    p.line(ox + 30 + i * 11.6, oy + 196, ox + 30 + i * 11.6, oy + 272);
  }
  // Stair direction arrow
  p.line(ox + 30, oy + 234, ox + 148, oy + 234);
  p.line(ox + 142, oy + 229, ox + 148, oy + 234);
  p.line(ox + 142, oy + 239, ox + 148, oy + 234);

  // Dimensions
  p.layer('A-DIM');
  p.dimH(ox, ox + W, oy - 30, oy, oy, '16,640');
  p.dimH(ox, ox + 190, oy - 16, oy, oy, '6,080');
  p.dimH(ox + 190, ox + 350, oy - 16, oy, oy, '5,120');
  p.dimH(ox + 350, ox + W, oy - 16, oy, oy, '5,440');
  p.dimV(oy, oy + H, ox - 32, ox, ox, '9,920');
  p.dimV(oy, oy + 168, ox - 18, ox, ox, '5,380');
  p.dimV(oy + 168, oy + H, ox - 18, ox, ox, '4,540');

  // Room Tags & Area Callouts
  p.layer('A-ANNO');
  p.text(ox + 68, oy + 138, 'LIVING SALON', 7.2, '#1A2028');
  p.text(ox + 76, oy + 128, '31.4 m2', 6.0, '#586473');
  p.text(ox + 236, oy + 136, 'DINING', 7.2, '#1A2028');
  p.text(ox + 235, oy + 126, '27.8 m2', 6.0, '#586473');
  p.text(ox + 238, oy + 248, 'KITCHEN', 7.2, '#1A2028');
  p.text(ox + 238, oy + 238, '23.1 m2', 6.0, '#586473');
  p.text(ox + 408, oy + 188, 'MASTER SUITE', 7.2, '#1A2028');
  p.text(ox + 422, oy + 178, '24.6 m2', 6.0, '#586473');
  p.text(ox + 405, oy + 108, 'STUDIO / OFFICE', 7.0, '#1A2028');
  p.text(ox + 419, oy + 98, '28.9 m2', 6.0, '#586473');
  p.text(ox + 64, oy + 281, 'STAIR GALLERY', 6.8, '#1A2028');

  // Minimalist North Arrow
  const nx = 738, ny = 492;
  p.strokeStyle('#1D242C', 0.8);
  p.circle(nx, ny, 16, 'S');
  p.line(nx, ny - 16, nx, ny + 22);
  p.line(nx, ny + 22, nx - 6, ny + 8);
  p.line(nx, ny + 22, nx + 6, ny + 8);
  p.text(nx - 2.8, ny + 26, 'N', 7.5, '#1D242C');

  return p;
}

function buildFloorPlanPdf() {
  return createFloorPlanBuilder().build();
}

function createGearsetBuilder() {
  const p = new PdfBuilder(842, 595, 'Planetary Gearset M-204');
  drawTitleBlock(p, 'M-204', 'PLANETARY GEARSET ASSEMBLY', 'SECTION A-A & FRONT VIEW', '1:2');

  const cx = 290, cy = 305;

  // Centerlines
  p.layer('S-GRID');
  p.strokeStyle('#C25B41', 0.35, [10, 3, 2, 3]);
  p.line(cx - 195, cy, cx + 195, cy);
  p.line(cx, cy - 195, cx, cy + 195);
  p.circle(cx, cy, 152, 'S');
  p.circle(cx, cy, 78, 'S');

  // Outer Ring Housing
  p.layer('M-BODY');
  p.strokeStyle('#161C24', 1.35);
  p.circle(cx, cy, 168, 'S');
  p.circle(cx, cy, 136, 'S');
  p.strokeStyle('#2F85C0', 0.55, [4, 2]);
  p.circle(cx, cy, 122, 'S');

  // 12 Bolt Holes around outer flange (auto-discovered block pattern!)
  p.layer('M-BOLT');
  p.strokeStyle('#B37A2F', 0.9);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const bx = cx + Math.cos(a) * 152;
    const by = cy + Math.sin(a) * 152;
    p.circle(bx, by, 7.5, 'S');
  }

  // Helper to draw gear teeth polyline
  const drawGear = (gx, gy, rRoot, rTip, teeth, phase = 0) => {
    const pts = [];
    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i++) {
      const a = phase + i * step;
      pts.push([gx + Math.cos(a) * rRoot, gy + Math.sin(a) * rRoot]);
      pts.push([gx + Math.cos(a + step * 0.18) * rTip, gy + Math.sin(a + step * 0.18) * rTip]);
      pts.push([gx + Math.cos(a + step * 0.50) * rTip, gy + Math.sin(a + step * 0.50) * rTip]);
      pts.push([gx + Math.cos(a + step * 0.68) * rRoot, gy + Math.sin(a + step * 0.68) * rRoot]);
    }
    p.polyline(pts, true);
  };

  // Sun Gear (center)
  p.layer('M-GEAR');
  p.strokeStyle('#1D242C', 0.95);
  drawGear(cx, cy, 31, 41, 14, 0);
  p.circle(cx, cy, 18, 'S');
  // Keyway notch
  p.rect(cx - 4, cy + 16, 8, 7, 'S');

  // 3 Planet Gears
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3 + Math.PI / 6;
    const px = cx + Math.cos(a) * 78;
    const py = cy + Math.sin(a) * 78;
    drawGear(px, py, 30, 39, 12, i * 0.2);
    p.circle(px, py, 14, 'S');
    p.circle(px, py, 8, 'S');
  }

  // Cross-Section A-A on right side
  const sx = 585, sy = 152, sw = 110, sh = 306;
  p.layer('M-BODY');
  p.strokeStyle('#161C24', 1.25);
  p.rect(sx, sy, sw, sh, 'S');
  p.rect(sx + 18, sy + 52, sw - 36, sh - 104, 'S');
  // Central shaft
  p.rect(sx - 24, sy + 132, sw + 48, 42, 'S');

  // Section Hatching
  p.layer('A-HATCH');
  p.hatchRect45(sx, sy, sw, 36, 6, '#657282');
  p.hatchRect45(sx, sy + sh - 36, sw, 36, 6, '#657282');
  p.hatchRect45(sx + 18, sy + 52, 22, 62, 5, '#657282');
  p.hatchRect45(sx + 18, sy + sh - 114, 22, 62, 5, '#657282');

  p.layer('S-GRID');
  p.strokeStyle('#C25B41', 0.35, [10, 3, 2, 3]);
  p.line(sx - 38, cy, sx + sw + 38, cy);

  // Dimensions & Notes
  p.layer('A-DIM');
  p.dimH(cx - 168, cx + 168, cy - 196, cy - 20, cy - 20, 'Ø336.0');
  p.dimH(sx, sx + sw, sy - 22, sy, sy, '110.0 ±0.05');
  p.dimV(sy, sy + sh, sx + sw + 38, sx + sw, sx + sw, '336');

  p.layer('A-ANNO');
  p.text(cx - 56, cy + 184, 'FRONT VIEW — 3:1 RATIO', 8.0, '#1A2028');
  p.text(sx + 12, sy + sh + 16, 'SECTION A-A', 8.0, '#1A2028');
  p.text(sx - 22, sy - 38, 'MATERIAL: 4140 ALLOY STEEL (HRC 54)', 6.8, '#525E6B');
  p.text(sx - 22, sy - 50, '12x M10 BOLT CIRCLE Ø304.0', 6.8, '#525E6B');

  return p;
}

function buildGearsetPdf() {
  return createGearsetBuilder().build();
}

function createPidBuilder() {
  const p = new PdfBuilder(842, 595, 'Process Control Loop E-308');
  drawTitleBlock(p, 'E-308', 'HYDRAULIC CONTROL LOOP P&ID', 'PRESSURE & FLOW REGULATION', 'NTS');

  // Tanks / Vessels
  p.layer('P-VESSEL');
  p.strokeStyle('#161C24', 1.3);
  // Supply Tank T-101
  p.rect(92, 210, 96, 155, 'S');
  p.arc(140, 365, 48, 0, Math.PI);
  p.arc(140, 210, 48, Math.PI, Math.PI * 2);

  // Reactor / Accumulator V-202
  p.rect(488, 225, 112, 145, 'S');
  p.arc(544, 370, 56, 0, Math.PI);
  p.arc(544, 225, 56, Math.PI, Math.PI * 2);

  // Heat Exchanger E-301
  p.circle(698, 298, 36, 'S');
  p.polyline([[666, 298], [682, 314], [700, 282], [716, 314], [730, 298]], false);

  // Main Process Piping
  p.layer('P-PIPE');
  p.strokeStyle('#2F85C0', 1.35);
  p.line(188, 265, 250, 265);
  p.line(294, 265, 376, 265);
  p.line(412, 265, 488, 265);
  p.line(600, 298, 662, 298);
  p.line(734, 298, 785, 298);
  p.line(544, 426, 544, 468);
  p.line(544, 468, 140, 468);
  p.line(140, 468, 140, 413);

  // Pump P-101
  p.layer('P-EQUIP');
  p.strokeStyle('#1D242C', 1.1);
  p.circle(272, 265, 22, 'S');
  p.polyline([[260, 253], [290, 265], [260, 277], [260, 253]], true);

  // Control Valve FCV-202 (bowtie symbol)
  p.polyline([[376, 253], [376, 277], [412, 253], [412, 277], [376, 253]], true);
  p.line(394, 265, 394, 298);
  p.arc(394, 298, 14, 0, Math.PI);
  p.line(380, 298, 408, 298);

  // Instrumentation Bubbles (repeating block circles!)
  p.layer('I-INST');
  p.strokeStyle('#B37A2F', 0.9);
  const insts = [
    [332, 368, 'FT', '101'],
    [394, 384, 'FIC', '202'],
    [544, 492, 'PT', '104'],
    [698, 390, 'TT', '301'],
  ];
  for (const [ix, iy, code, num] of insts) {
    p.circle(ix, iy, 19, 'S');
    p.line(ix - 19, iy, ix + 19, iy);
    p.text(ix - code.length * 2.2, iy + 4, code, 6.5, '#8A5C20');
    p.text(ix - num.length * 2.1, iy - 9, num, 6.2, '#8A5C20');
  }

  // Dashed Signal Lines
  p.layer('I-SIGNAL');
  p.strokeStyle('#C25B41', 0.55, [4, 3]);
  p.line(332, 265, 332, 349);
  p.line(351, 368, 375, 384);
  p.line(394, 365, 394, 312);
  p.line(698, 334, 698, 371);

  // Labels
  p.layer('A-ANNO');
  p.text(118, 290, 'T-101', 8.5, '#1A2028');
  p.text(106, 276, 'SUPPLY TANK', 6.2, '#525E6B');
  p.text(254, 229, 'P-101', 7.2, '#1A2028');
  p.text(376, 236, 'FCV-202', 7.2, '#1A2028');
  p.text(524, 304, 'V-202', 8.5, '#1A2028');
  p.text(510, 290, 'ACCUMULATOR', 6.2, '#525E6B');
  p.text(682, 248, 'E-301', 7.2, '#1A2028');
  p.text(744, 308, 'OUTLET', 6.5, '#2F85C0');

  return p;
}

function buildPidPdf() {
  return createPidBuilder().build();
}
