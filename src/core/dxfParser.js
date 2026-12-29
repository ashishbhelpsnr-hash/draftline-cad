/**
 * Draftline DXF & SVG Importer
 * Allows opening existing AutoCAD .DXF or .SVG files in addition to PDFs.
 */

import { uid, createLayer } from './cadModel.js';
import { degToRad } from './geometry.js';

const ACI_HEX = {
  1: '#E07A5F', 2: '#F4D03F', 3: '#65C18C', 4: '#48A9E6',
  5: '#5D8AA8', 6: '#D9A05B', 7: '#E8ECF2', 8: '#8C95A4', 9: '#B4BDC9',
};

export function parseDXF(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    pairs.push([lines[i].trim(), lines[i + 1].trim()]);
  }

  const entities = [];
  const layerMap = new Map();
  const ensureLayer = (name, color = '#E8ECF2') => {
    const n = name || '0';
    if (!layerMap.has(n)) layerMap.set(n, createLayer(n, { color }));
    return n;
  };

  let inEntities = false;
  let i = 0;
  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === '0' && val === 'SECTION' && pairs[i + 1]?.[1] === 'ENTITIES') {
      inEntities = true;
      i += 2;
      continue;
    }
    if (inEntities && code === '0' && val === 'ENDSEC') {
      break;
    }
    if (!inEntities) {
      i++;
      continue;
    }

    if (code === '0') {
      const type = val;
      const fields = [];
      i++;
      while (i < pairs.length && pairs[i][0] !== '0') {
        fields.push(pairs[i]);
        i++;
      }
      const get = (c, def = null) => {
        const f = fields.find((x) => x[0] === String(c));
        return f ? f[1] : def;
      };
      const layer = ensureLayer(get(8, '0'));
      const aci = Number(get(62, 0));
      const color = ACI_HEX[aci] || undefined;

      if (type === 'LINE') {
        entities.push({
          id: uid('l'),
          type: 'LINE',
          layer,
          color,
          x1: parseFloat(get(10, 0)),
          y1: parseFloat(get(20, 0)),
          x2: parseFloat(get(11, 0)),
          y2: parseFloat(get(21, 0)),
        });
      } else if (type === 'CIRCLE') {
        entities.push({
          id: uid('c'),
          type: 'CIRCLE',
          layer,
          color,
          cx: parseFloat(get(10, 0)),
          cy: parseFloat(get(20, 0)),
          r: parseFloat(get(40, 1)),
        });
      } else if (type === 'ARC') {
        entities.push({
          id: uid('a'),
          type: 'ARC',
          layer,
          color,
          cx: parseFloat(get(10, 0)),
          cy: parseFloat(get(20, 0)),
          r: parseFloat(get(40, 1)),
          startAngle: degToRad(parseFloat(get(50, 0))),
          endAngle: degToRad(parseFloat(get(51, 90))),
        });
      } else if (type === 'LWPOLYLINE') {
        const pts = [];
        for (let k = 0; k < fields.length; k++) {
          if (fields[k][0] === '10') {
            const y = fields[k + 1]?.[0] === '20' ? parseFloat(fields[k + 1][1]) : 0;
            pts.push({ x: parseFloat(fields[k][1]), y });
          }
        }
        if (pts.length >= 2) {
          entities.push({
            id: uid('pl'),
            type: 'LWPOLYLINE',
            layer,
            color,
            points: pts,
            closed: (parseInt(get(70, 0), 10) & 1) === 1,
          });
        }
      } else if (type === 'TEXT' || type === 'MTEXT') {
        entities.push({
          id: uid('t'),
          type: 'TEXT',
          layer,
          color,
          x: parseFloat(get(10, 0)),
          y: parseFloat(get(20, 0)),
          height: parseFloat(get(40, 8)),
          text: String(get(1, '')).replace(/\\P/g, ' '),
          rotation: degToRad(parseFloat(get(50, 0))),
        });
      }
      continue;
    }
    i++;
  }

  if (layerMap.size === 0) ensureLayer('0');
  return { entities, layers: Array.from(layerMap.values()) };
}

export function parseSVG(svgText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const entities = [];
  const layerMap = new Map();
  const ensureLayer = (name) => {
    const n = name || 'SVG-IMPORT';
    if (!layerMap.has(n)) layerMap.set(n, createLayer(n, { color: '#E8ECF2' }));
    return n;
  };
  const layer = ensureLayer('SVG-IMPORT');
  const flipY = (y) => -y;

  doc.querySelectorAll('line').forEach((el) => {
    entities.push({
      id: uid('l'),
      type: 'LINE',
      layer,
      x1: parseFloat(el.getAttribute('x1') || 0),
      y1: flipY(parseFloat(el.getAttribute('y1') || 0)),
      x2: parseFloat(el.getAttribute('x2') || 0),
      y2: flipY(parseFloat(el.getAttribute('y2') || 0)),
    });
  });
  doc.querySelectorAll('rect').forEach((el) => {
    const x = parseFloat(el.getAttribute('x') || 0);
    const y = parseFloat(el.getAttribute('y') || 0);
    const w = parseFloat(el.getAttribute('width') || 0);
    const h = parseFloat(el.getAttribute('height') || 0);
    if (w > 0 && h > 0) {
      entities.push({
        id: uid('pl'),
        type: 'LWPOLYLINE',
        layer,
        closed: true,
        points: [
          { x, y: flipY(y) },
          { x: x + w, y: flipY(y) },
          { x: x + w, y: flipY(y + h) },
          { x, y: flipY(y + h) },
        ],
      });
    }
  });
  doc.querySelectorAll('circle').forEach((el) => {
    entities.push({
      id: uid('c'),
      type: 'CIRCLE',
      layer,
      cx: parseFloat(el.getAttribute('cx') || 0),
      cy: flipY(parseFloat(el.getAttribute('cy') || 0)),
      r: parseFloat(el.getAttribute('r') || 1),
    });
  });
  doc.querySelectorAll('text').forEach((el) => {
    const t = el.textContent?.trim();
    if (!t) return;
    entities.push({
      id: uid('t'),
      type: 'TEXT',
      layer,
      x: parseFloat(el.getAttribute('x') || 0),
      y: flipY(parseFloat(el.getAttribute('y') || 0)),
      height: parseFloat(el.getAttribute('font-size') || 10),
      text: t,
    });
  });

  return { entities, layers: Array.from(layerMap.values()) };
}
