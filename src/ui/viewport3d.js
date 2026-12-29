/**
 * Draftline Real-Time 3D Extrusion Viewport (Three.js)
 * Automatically extrudes closed 2D CAD walls, columns, cylinders, and profiles
 * into an interactive architectural/mechanical 3D model with crisp edges and soft lighting.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { getDocumentBBox, defaultExtrudeHeight } from '../core/cadModel.js';
import { TAU } from '../core/geometry.js';

export class Viewport3D {
  constructor(container) {
    this.container = container;
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.modelGroup = null;
    this.gridHelper = null;
    this.rafId = null;
    this.active = false;
    this.style = 'clay'; // 'clay' | 'blueprint' | 'wireframe'
    this.heightScale = 1.0;
    this.theme = 'dark';
    this.doc = null;
    this.sectionY = null;
    this.sectionFraction = 1.0;
    this.maxHeight = 3200;
    this._clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e9);
  }

  _init() {
    if (this.renderer) return;
    const w = Math.max(1, this.container.clientWidth || 800);
    const h = Math.max(1, this.container.clientHeight || 600);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(this.theme === 'light' ? 0xf2f1ec : 0x0e1012);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 1, 500000);
    this.camera.position.set(12000, 9500, 14000);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.495;

    // Studio Architectural Lighting
    const hemi = new THREE.HemisphereLight(0xf2f6ff, 0x262930, 0.9);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff4e0, 1.35);
    key.position.set(12000, 18000, 10000);
    key.castShadow = true;
    key.shadow.mapSize.width = 2048;
    key.shadow.mapSize.height = 2048;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x6fb3e8, 0.55);
    rim.position.set(-10000, 8000, -10000);
    this.scene.add(rim);

    this.modelGroup = new THREE.Group();
    this.scene.add(this.modelGroup);

    window.addEventListener('resize', () => this.resize());
  }

  setActive(isActive, doc = null) {
    this.active = isActive;
    if (isActive) {
      this._init();
      this.resize();
      if (doc) this.loadDocument(doc);
      this._animate();
    } else if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  setTheme(theme) {
    this.theme = theme;
    if (this.scene) {
      this.scene.background = new THREE.Color(theme === 'light' ? 0xf2f1ec : 0x0e1012);
    }
    if (this.active && this.doc) this.loadDocument(this.doc, false);
  }

  setStyle(style) {
    this.style = style;
    if (this.doc) this.loadDocument(this.doc, false);
  }

  setHeightScale(scale) {
    this.heightScale = scale;
    if (this.doc) this.loadDocument(this.doc, false);
  }

  setSectionCut(fraction) {
    if (fraction == null || Number(fraction) >= 0.99) {
      this.sectionY = null;
      this.sectionFraction = 1.0;
      if (this.renderer) this.renderer.localClippingEnabled = false;
      return null;
    }

    const f = Math.max(0, Math.min(1, Number(fraction) || 0));
    this.sectionFraction = f;
    const maxH = this.maxHeight > 0 ? this.maxHeight : 3200 * this.heightScale;
    const cutHeight = f * maxH;
    this.sectionY = cutHeight;
    this._clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), cutHeight);

    if (this.renderer) this.renderer.localClippingEnabled = true;
    if (this.modelGroup) {
      this.modelGroup.traverse((obj) => {
        if (obj.material && !obj.userData?.isSlab) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            const hadPlanes = Array.isArray(m.clippingPlanes) && m.clippingPlanes.length > 0;
            m.clippingPlanes = [this._clipPlane];
            if (!hadPlanes) m.needsUpdate = true;
          }
        }
      });
    }
    return this.sectionY;
  }

  resize() {
    if (!this.renderer || !this.container) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  loadDocument(doc, resetCam = true) {
    this.doc = doc;
    if (!this.scene || !this.modelGroup) return;

    // Clear previous geometry
    while (this.modelGroup.children.length > 0) {
      const child = this.modelGroup.children[0];
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
      this.modelGroup.remove(child);
    }
    if (this.gridHelper) {
      this.scene.remove(this.gridHelper);
      this.gridHelper = null;
    }

    const bb = getDocumentBBox(doc);
    const cx = (bb.minX + bb.maxX) * 0.5;
    const cy = (bb.minY + bb.maxY) * 0.5;
    const dw = Math.max(10, bb.maxX - bb.minX);
    const dh = Math.max(10, bb.maxY - bb.minY);
    const maxDim = Math.max(dw, dh);

    // Subtle ground grid
    const gridSize = maxDim * 1.8;
    const gridColor = this.theme === 'light' ? 0xd2d0c8 : 0x22262c;
    this.gridHelper = new THREE.GridHelper(gridSize, 24, gridColor, gridColor);
    this.gridHelper.position.y = -2;
    this.scene.add(this.gridHelper);

    // Base architectural slab
    const slabGeo = new THREE.PlaneGeometry(dw * 1.12, dh * 1.12);
    const slabMat = new THREE.MeshStandardMaterial({
      color: this.style === 'blueprint' ? 0x10253a : this.theme === 'light' ? 0xe9e7df : 0x171a1f,
      roughness: 0.92,
      metalness: 0.05,
    });
    const slab = new THREE.Mesh(slabGeo, slabMat);
    slab.userData.isSlab = true;
    slab.rotation.x = -Math.PI / 2;
    slab.position.y = -1;
    slab.receiveShadow = true;
    this.modelGroup.add(slab);

    const isWire = this.style === 'wireframe';
    const isBlue = this.style === 'blueprint';
    const edgeColor = isBlue ? 0x5cc2ff : this.theme === 'light' ? 0x3b4048 : 0x0c0e11;
    const edgeMat = new THREE.LineBasicMaterial({
      color: edgeColor,
      transparent: true,
      opacity: isWire ? 0.85 : 0.45,
      clippingPlanes: this.sectionY !== null ? [this._clipPlane] : [],
    });

    // Flat 2D CAD lines drawn on floor plane for context
    const linePoints = [];
    for (const e of doc.entities) {
      const layer = doc.layers.find((l) => l.name === e.layer);
      if (layer && !layer.visible) continue;
      if (e.type === 'LINE') {
        linePoints.push(new THREE.Vector3(e.x1 - cx, 0.5, -(e.y1 - cy)));
        linePoints.push(new THREE.Vector3(e.x2 - cx, 0.5, -(e.y2 - cy)));
      } else if (e.type === 'LWPOLYLINE' && e.points?.length >= 2) {
        const count = e.closed ? e.points.length : e.points.length - 1;
        for (let i = 0; i < count; i++) {
          const a = e.points[i];
          const b = e.points[(i + 1) % e.points.length];
          linePoints.push(new THREE.Vector3(a.x - cx, 0.5, -(a.y - cy)));
          linePoints.push(new THREE.Vector3(b.x - cx, 0.5, -(b.y - cy)));
        }
      }
    }
    if (linePoints.length > 0) {
      const floorGeo = new THREE.BufferGeometry().setFromPoints(linePoints);
      const floorMat = new THREE.LineBasicMaterial({
        color: isBlue ? 0x48a9e6 : this.theme === 'light' ? 0x6a727e : 0x545e6c,
        transparent: true,
        opacity: 0.45,
      });
      this.modelGroup.add(new THREE.LineSegments(floorGeo, floorMat));
    }

    let maxH = 0;

    // Extrude closed polylines & circles
    for (const e of doc.entities) {
      const layer = doc.layers.find((l) => l.name === e.layer);
      if (layer && !layer.visible) continue;
      if (String(e.layer).toUpperCase().includes('TITLE')) continue;
      const isCol = e.layer?.includes('COL') || e.layer?.includes('BOLT');
      const baseH = e.extrudeHeight ?? layer?.extrudeHeight ?? defaultExtrudeHeight(e.layer);
      const h = (baseH > 0 ? baseH : 0) * this.heightScale + (isCol && baseH > 0 ? 18 * this.heightScale : 0);
      if (h <= 0.5) continue;

      let shape = null;
      if (e.type === 'LWPOLYLINE' && e.closed && e.points?.length >= 3) {
        shape = new THREE.Shape();
        shape.moveTo(e.points[0].x - cx, e.points[0].y - cy);
        for (let i = 1; i < e.points.length; i++) {
          shape.lineTo(e.points[i].x - cx, e.points[i].y - cy);
        }
        shape.closePath();
      } else if (e.type === 'CIRCLE' && e.r > 1.5) {
        shape = new THREE.Shape();
        shape.absarc(e.cx - cx, e.cy - cy, e.r, 0, TAU, false);
      }

      if (!shape) continue;

      try {
        const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);

        const colHex = isCol
          ? 0xd9a05b
          : e.layer?.includes('WIND')
          ? 0x48a9e6
          : isBlue
          ? 0x1e4d78
          : this.theme === 'light'
          ? 0xf4f2ec
          : 0x363c46;

        const mat = new THREE.MeshStandardMaterial({
          color: colHex,
          roughness: e.layer?.includes('WIND') ? 0.25 : 0.78,
          metalness: e.layer?.includes('GEAR') || e.layer?.includes('BOLT') ? 0.45 : 0.08,
          transparent: isWire || e.layer?.includes('WIND') || isBlue,
          opacity: isWire ? 0.08 : e.layer?.includes('WIND') ? 0.55 : isBlue ? 0.85 : 1.0,
          side: THREE.DoubleSide,
          clippingPlanes: this.sectionY !== null ? [this._clipPlane] : [],
          clipShadows: true,
          polygonOffset: isCol,
          polygonOffsetFactor: isCol ? -2 : 0,
          polygonOffsetUnits: isCol ? -2 : 0,
        });

        if (h > maxH) maxH = h;

        const mesh = new THREE.Mesh(geo, mat);
        if (isCol) mesh.renderOrder = 2;
        mesh.castShadow = !isWire;
        mesh.receiveShadow = true;
        this.modelGroup.add(mesh);

        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 22), edgeMat);
        if (isCol) edges.renderOrder = 3;
        this.modelGroup.add(edges);
      } catch {
        // Skip malformed self-intersecting polygons
      }
    }

    this.maxHeight = maxH > 0 ? maxH : 3200 * this.heightScale;
    if (this.sectionY !== null) {
      this.setSectionCut(this.sectionFraction);
    }

    if (resetCam) {
      this.camera.position.set(maxDim * 0.72, maxDim * 0.56, maxDim * 0.78);
      this.controls.target.set(0, maxDim * 0.04, 0);
      this.controls.update();
    }
  }

  _animate() {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(() => this._animate());
    this.controls?.update();
    this.renderer?.render(this.scene, this.camera);
  }
}
