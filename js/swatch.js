// A 10 cm stockinette swatch with a garter-stitch border, every stitch as geometry.
import * as THREE from 'three';
import { LT, ROW_RATIO, YARN_R } from './config.js';
import { buildKnit, buildHairs } from './knit.js';

export class Swatch {
  constructor(view, yarnTex, bumpTex) {
    this.view = view;
    const s = view.scene;
    s.add(new THREE.HemisphereLight(0xffffff, 0xcfc6b8, 1.5));
    const key = new THREE.DirectionalLight(0xfff6ea, 2.5);
    key.position.set(-7, 9, 13);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 40 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.012;
    key.shadow.radius = 4;
    key.shadow.intensity = 0.7;
    s.add(key);

    this.table = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshStandardMaterial({ color: 0xf1ede7, roughness: 1 }),
    );
    this.table.receiveShadow = true;
    s.add(this.table);

    this.material = new THREE.MeshPhysicalMaterial({
      map: yarnTex, bumpMap: bumpTex, bumpScale: 0.6, roughness: 0.95, metalness: 0,
      sheen: 0.4, sheenRoughness: 0.85,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    s.add(this.mesh);
    this.hairs = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false }),
    );
    this.mesh.add(this.hairs);
    this.gauge = 0;
    view.setFrame(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.16, 1), 11.6, 11.6,
      { minAzimuthAngle: -1.3, maxAzimuthAngle: 1.3, minPolarAngle: 0.3, maxPolarAngle: 2.85 });
  }

  update(spec) {
    const cols = spec.weight.gauge, rows = Math.round(cols * ROW_RATIO), rh = 1 / ROW_RATIO;
    if (cols !== this.gauge) {
      this.gauge = cols;
      const bc = Math.max(2, Math.round(cols * 0.1));
      const br = Math.max(4, 2 * Math.round((rows * 0.1) / 2));
      this.knit = buildKnit({
        cols, rows, rh, r: YARN_R, texLen: LT * YARN_R,
        purl: (i, j) => (i < bc || i >= cols - bc || j < br || j >= rows - br) && j % 2 === 1,
      });
      this.mesh.geometry.dispose();
      this.mesh.geometry = this.knit.geometry;
      const w = 10 / cols;
      this.mesh.scale.setScalar(w);
      this.table.position.z = this.knit.zMin * w - 0.01;
      this.cols = cols; this.rows = rows;
    }
    const lin = spec.avg.map((c) => c / 255);
    this.material.sheen = 0.15 + 0.7 * spec.fuzz;
    this.material.sheenColor.setRGB(...lin.map((c) => Math.min(1, c * 1.15 + 0.06)), THREE.SRGBColorSpace);
    this.hairs.geometry.dispose();
    this.hairs.geometry = buildHairs(this.knit, Math.round(spec.fuzz * cols * rows * 9), spec);
    this.hairs.visible = spec.fuzz > 0.02;
    this.view.invalidate();
  }
}
