// A 10 cm stockinette swatch with a garter-stitch border, every stitch as geometry.
import * as THREE from 'three';
import { LT, ROW_RATIO, YARN_R, fiberStats } from './config.js';
import { hairMesh } from './hairs.js';
import { buildBundle } from './ball.js';
import { buildKnit, buildHairs } from './knit.js';
import { studio, tableMaterial, plyRelief, fuzzShells } from './lighting.js';

export class Swatch {
  constructor(view, yarnTex, bumpTex, { small = false } = {}) {
    this.view = view;
    this.small = small;
    const s = view.scene;
    studio(s, { target: new THREE.Vector3(), reach: 22, box: 8, normalBias: 0.012, key: 2.75, sky: 1.1, shade: 0.85,
      keyDir: [-0.55, 0.6, 0.58], fillDir: [0.7, -0.2, 0.7], rimDir: [0.2, 0.9, 0.35] });

    this.table = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), tableMaterial(40));
    this.table.receiveShadow = true;
    s.add(this.table);

    this.material = new THREE.MeshPhysicalMaterial({
      map: yarnTex, bumpMap: bumpTex, bumpScale: 0.4, roughness: 1, metalness: 0, vertexColors: true,
      sheen: 0.4, sheenRoughness: 0.85,
    });
    this.relief = plyRelief(this.material, YARN_R);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    s.add(this.mesh);
    this.fuzz = fuzzShells(this.mesh, { map: yarnTex, vertexColors: true }, this.relief.uniform, YARN_R, 3);
    view.onRender.push((zoom) => this.fuzz.show(!small && this.pps > 30 && zoom > 1.2));
    // A dark sheet just behind the stitches: the small gaps between them show
    // shadow, as they do in a real fabric, not the bright table.
    this.backMat = new THREE.MeshBasicMaterial();
    this.back = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.backMat);
    this.mesh.add(this.back);
    this.hairs = hairMesh(0.5);
    this.mesh.add(this.hairs);
    // Up close the stitches are drawn fiber by fiber.
    this.bundle = hairMesh(0.6, 1);
    this.mesh.add(this.bundle);
    view.onRender.push((zoom) => { this.bundle.visible = !small && this.pps > 30 && zoom > 1.2; });
    this.gauge = 0;
    view.setFrame(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.16, 1), 11.6, 11.6,
      { minAzimuthAngle: -1.3, maxAzimuthAngle: 1.3, minPolarAngle: 0.3, maxPolarAngle: 2.85 });
  }

  // Everything is built first, a slice at a time, and swapped in at the end, so
  // a build that is dropped halfway leaves the swatch as it was.
  *update(spec) {
    const cols = spec.weight.gauge, rows = Math.round(cols * ROW_RATIO), rh = 1 / ROW_RATIO;
    let { knit, pps, radial } = this;
    if (cols !== this.gauge) {
      // Coarser tubes when there are many stitches, or on a small device.
      const fine = cols <= 24 && !this.small;
      pps = fine ? 44 : 22; radial = fine ? 16 : 10;
      const bc = Math.max(2, Math.round(cols * 0.1));
      const br = Math.max(4, 2 * Math.round((rows * 0.1) / 2));
      knit = yield* buildKnit({
        cols, rows, rh, r: YARN_R, texLen: LT * YARN_R, pps, radial,
        purl: (i, j) => (i < bc || i >= cols - bc || j < br || j >= rows - br) && j % 2 === 1,
      });
    }
    this.relief(spec, radial, knit.stitchLen / pps / YARN_R);
    const hairs = yield* buildHairs(knit, Math.round(spec.fuzz * cols * rows * (this.small ? 9 : 24)), spec);
    let bundle = new THREE.BufferGeometry();
    if (pps > 30) {
      const N = knit.geometry.attributes.normal.array;
      bundle = yield* buildBundle(knit.geometry, cols * rows * 70, spec, this.relief.uniform.value, radial,
        { R: YARN_R, light: [-0.55, 0.6, 0.58], seen: (i) => N[i * 3 + 2] > 0.15 });
    }

    if (knit !== this.knit) {
      this.gauge = cols; this.pps = pps; this.radial = radial; this.knit = knit;
      this.mesh.geometry.dispose();
      this.mesh.geometry = knit.geometry;
      const w = 10 / cols;
      this.mesh.scale.setScalar(w);
      this.table.position.z = knit.zMin * w - 0.01;
      this.cols = cols; this.rows = rows;
      this.back.scale.set(cols - 0.6, rows * rh - 0.5, 1);
      this.back.position.z = knit.zMin * 0.35;
    }
    this.backMat.color.setRGB(...spec.avg.map((c) => (c / 255) * 0.04), THREE.SRGBColorSpace);
    this.fuzz.update(spec);
    const lin = spec.avg.map((c) => c / 255);
    this.material.sheen = 0.08 + 0.3 * spec.fuzz;
    this.material.sheenColor.setRGB(...lin.map((c) => Math.min(1, c * 1.15 + 0.06)), THREE.SRGBColorSpace);
    this.hairs.material.uniforms.uWidth.value = fiberStats(spec).wf * 1.3 * YARN_R * (10 / cols);
    this.hairs.geometry.dispose();
    this.hairs.geometry = hairs;
    this.hairs.visible = spec.fuzz > 0.02;
    this.bundle.material.uniforms.uWidth.value = fiberStats(spec).wf * 2.0 * YARN_R * (10 / cols);
    this.bundle.geometry.dispose();
    this.bundle.geometry = bundle;
    this.view.invalidate();
  }
}
