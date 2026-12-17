// One 3D viewport: renderer, camera, orbit controls, render on demand.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

export class View {
  constructor(el, { fov = 28, bg = '#ece7df', near = 0.1, far = 1000, shadows = false } = {}) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.NoToneMapping;
    if (shadows) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
    }
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(bg);
    this.camera = new THREE.PerspectiveCamera(fov, 1, near, far);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.addEventListener('change', () => this.invalidate());
    this.frame = null;
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  // Keeps a box of w x h (world units, facing the camera) inside the viewport.
  setFrame(target, dir, w, h, limits = null) {
    if (limits) Object.assign(this.controls, limits);
    this.frame = { target: target.clone(), dir: dir.clone().normalize(), w, h };
    this.applyFrame();
  }

  applyFrame() {
    const f = this.frame;
    if (!f) return;
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    const dist = Math.max(f.h / 2 / t, f.w / 2 / (t * this.camera.aspect));
    this.camera.position.copy(f.target).addScaledVector(f.dir, dist);
    this.controls.target.copy(f.target);
    this.controls.minDistance = dist * 0.25;
    this.controls.maxDistance = dist * 1.6;
    this.controls.update();
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyFrame();
    this.invalidate();
  }

  invalidate() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
  }

  render() { this.renderer.render(this.scene, this.camera); }

  snapshot(filename) {
    this.render();
    this.renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
  }
}
