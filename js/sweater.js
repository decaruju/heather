// A raglan pullover. Real stitch geometry is rendered once into a tiling fabric
// texture (colour + normals), which then dresses a procedural 3D garment.
import * as THREE from 'three';
import { LT, ROW_RATIO, YARN_R, smooth, lerp } from './config.js';
import { buildKnit } from './knit.js';

const TILE_COLS = 12, TILE_ROWS = 16;
const RIB_BODY = 6, RIB_CUFF = 6, RIB_NECK = 3;

const BAKE_VERT = /* glsl */ `
varying vec2 vUv; varying float vZ; varying vec3 vN;
void main() { vUv = uv; vZ = position.z; vN = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BAKE_FRAG = /* glsl */ `
uniform sampler2D map; uniform float zLo; uniform float zHi;
varying vec2 vUv; varying float vZ; varying vec3 vN;
void main() {
  vec3 c = texture2D(map, vUv).rgb;
  float ao = mix(0.5, 1.0, smoothstep(zLo, zHi, vZ));
  ao *= 0.82 + 0.18 * clamp(normalize(vN).z, 0.0, 1.0);
  gl_FragColor = vec4(c * ao, 1.0);
}`;

// Builds tube panels from rings. Each strip is one knitted panel: its texture
// columns stay straight and are cut off at the seams, as shaping does in a real garment.
function panels(rings, strips, seg, wrinkle) {
  const pos = [], uv = [], idx = [];
  const p = new THREE.Vector3(), rad = new THREE.Vector3();
  for (const st of strips) {
    const base = pos.length / 3, start = idx.length;
    for (const R of rings) {
      const pts = [], cum = [0];
      for (let k = 0; k <= seg; k++) {
        const phi = st[0] + ((st[1] - st[0]) * k) / seg;
        rad.copy(R.ex).multiplyScalar(R.rx * Math.cos(phi)).addScaledVector(R.ez, R.rz * Math.sin(phi));
        p.copy(R.c).add(rad);
        const wv = wrinkle * (
          Math.sin(p.x * 0.31 + p.y * 0.17 + 1.3) * Math.sin(p.y * 0.23 - p.z * 0.4 + 0.5)
          + 0.5 * Math.sin(p.x * 0.8 + p.z * 0.6 + p.y * 0.45));
        p.addScaledVector(rad.normalize(), wv);
        pts.push(p.x, p.y, p.z);
        if (k) cum.push(cum[k - 1] + Math.hypot(p.x - pts[k * 3 - 3], p.y - pts[k * 3 - 2], p.z - pts[k * 3 - 1]));
      }
      const mid = cum[seg / 2];
      for (let k = 0; k <= seg; k++) { pos.push(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]); uv.push(cum[k] - mid, R.v); }
    }
    for (let ri = 0; ri < rings.length - 1; ri++) {
      for (let k = 0; k < seg; k++) {
        const a = base + ri * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    // Make the outside the front face.
    const [a, c, b] = [idx[start], idx[start + 1], idx[start + 2]].map((i) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    const nrm = c.clone().sub(a).cross(b.clone().sub(a));
    if (nrm.dot(a.clone().sub(rings[0].c)) < 0) {
      for (let i = start; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const BODY_STRIPS = [[0, Math.PI], [Math.PI, 2 * Math.PI]];       // front and back
const SLEEVE_STRIPS = [[Math.PI, 3 * Math.PI]];                   // seam under the arm

function torsoRing(y, v) {
  const HEM = RIB_BODY, ARM = 41, NECK = 61.5, TOP = NECK + RIB_NECK;
  let rx, rz, tilt = 0;
  if (y <= HEM) { rx = 21.4; rz = 10.8; }
  else if (y <= ARM) { const t = smooth((y - HEM) / 5); rx = lerp(21.4, 23, t); rz = lerp(10.8, 12, t); }
  else if (y <= NECK) {
    const t = (y - ARM) / (NECK - ARM);
    rx = lerp(23, 9.8, Math.pow(t, 1.1)); rz = lerp(12, 8.6, smooth(t)); tilt = -0.26 * t * t;
  } else { const t = (y - NECK) / (TOP - NECK); rx = lerp(9.8, 9.1, t); rz = lerp(8.6, 8.1, t); tilt = -0.26; }
  return { c: new THREE.Vector3(0, y, 0), ex: X, ez: new THREE.Vector3(0, tilt, 1).normalize(), rx, rz, v };
}

function torso(y0, y1, step, wrinkle) {
  const rings = [];
  let v = y0, prev = null;
  const n = Math.round((y1 - y0) / step);
  for (let i = 0; i <= n; i++) {
    const R = torsoRing(y0 + ((y1 - y0) * i) / n, 0);
    if (prev) v += Math.hypot(R.c.y - prev.c.y, R.rz - prev.rz);
    R.v = v; prev = R; rings.push(R);
  }
  return panels(rings, BODY_STRIPS, 48, wrinkle);
}

function sleeve(sx, l0, l1, step, wrinkle) {
  const P0 = new THREE.Vector3(sx * 7.6, 59.2, 0);
  const dir = new THREE.Vector3(sx * 0.7, -0.71, 0.03).normalize();
  const ex = new THREE.Vector3(sx * 0.71, 0.7, 0).normalize();
  const CUFF = 69 - RIB_CUFF, rings = [];
  const n = Math.round((l1 - l0) / step);
  for (let i = 0; i <= n; i++) {
    const l = l0 + ((l1 - l0) * i) / n;
    let ru, rz;
    if (l < 24) { const t = smooth(l / 24); ru = lerp(0.4, 7, t); rz = lerp(4.5, 7.6, t); }
    else if (l < CUFF) { const t = (l - 24) / (CUFF - 24); ru = lerp(7, 4.4, t); rz = lerp(7.6, 4.4, t); }
    else { ru = rz = 3.9; }
    rings.push({ c: P0.clone().addScaledVector(dir, l), ex, ez: Z, rx: ru, rz, v: -l });
  }
  return panels(rings, SLEEVE_STRIPS, 40, wrinkle);
}

export class Sweater {
  constructor(view, yarnTex, bumpTex, { tileSize = 2048 } = {}) {
    this.view = view;
    const s = view.scene;
    s.add(new THREE.HemisphereLight(0xffffff, 0xbfb6a8, 1.25));
    const key = new THREE.DirectionalLight(0xfff6ea, 2.8);
    key.position.set(-110, 170, 120);
    key.target.position.set(0, 32, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -75, right: 75, top: 55, bottom: -55, near: 50, far: 400 });
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.35;
    key.shadow.radius = 4;
    s.add(key, key.target);

    // Fabric tiles: stockinette and 2x2 rib.
    const rh = 1 / ROW_RATIO, r = YARN_R;
    const common = { cols: TILE_COLS + 4, rows: TILE_ROWS + 4, rh, r, texLen: LT * r, periodCols: TILE_COLS, periodRows: TILE_ROWS, pps: 24, radial: 10 };
    const isPurl = (i) => (((i % 4) + 4) % 4) >= 2;
    this.tiles = [
      { knit: buildKnit({ ...common, seed: 21 }) },
      { knit: buildKnit({ ...common, seed: 22, purl: (i) => isPurl(i), zoff: (i) => (isPurl(i) ? -0.35 * r : 0.35 * r) }) },
    ];
    const rtOpts = { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, samples: 4 };
    const aniso = view.renderer.capabilities.getMaxAnisotropy();
    for (const t of this.tiles) {
      t.color = new THREE.WebGLRenderTarget(tileSize, tileSize, { ...rtOpts, type: THREE.HalfFloatType });
      t.normal = new THREE.WebGLRenderTarget(tileSize, tileSize, rtOpts);
      t.color.texture.anisotropy = t.normal.texture.anisotropy = aniso;
      t.material = new THREE.MeshPhysicalMaterial({
        map: t.color.texture, normalMap: t.normal.texture, roughness: 1, metalness: 0,
        side: THREE.DoubleSide, sheen: 0.4, sheenRoughness: 0.9,
      });
    }
    this.bakeScene = new THREE.Scene();
    this.bakeScene.background = new THREE.Color();
    this.bakeCam = new THREE.OrthographicCamera(-TILE_COLS / 2, TILE_COLS / 2, (TILE_ROWS * rh) / 2, (-TILE_ROWS * rh) / 2, 0.1, 10);
    this.bakeCam.position.z = 5;
    this.bakeMesh = new THREE.Mesh(this.tiles[0].knit.geometry);
    this.bakeScene.add(this.bakeMesh);
    this.colorMat = new THREE.ShaderMaterial({
      vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG,
      uniforms: { map: { value: yarnTex }, zLo: { value: 0 }, zHi: { value: 1 } },
    });
    this.normalMat = new THREE.MeshNormalMaterial({ bumpMap: bumpTex, bumpScale: 1.2 });

    // The garment, in centimetres.
    const [stock, rib] = this.tiles.map((t) => t.material);
    const add = (geometry, material) => {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = m.receiveShadow = true;
      s.add(m);
    };
    add(torso(RIB_BODY, 61.5, 1, 0.3), stock);
    add(torso(0, RIB_BODY, 1, 0.3), rib);
    add(torso(61.5, 61.5 + RIB_NECK, 0.75, 0.3), rib);
    for (const sx of [-1, 1]) {
      add(sleeve(sx, 0, 69 - RIB_CUFF, 1, 0.25), stock);
      add(sleeve(sx, 69 - RIB_CUFF, 69, 1, 0.25), rib);
    }
    view.setFrame(new THREE.Vector3(0, 33, 0), new THREE.Vector3(0.12, 0.1, 1), 122, 74);
  }

  update(spec) {
    const renderer = this.view.renderer;
    const lin = new THREE.Color().setRGB(spec.avg[0] / 255, spec.avg[1] / 255, spec.avg[2] / 255, THREE.SRGBColorSpace);
    const w = 10 / spec.weight.gauge; // stitch width in cm
    for (const t of this.tiles) {
      this.bakeMesh.geometry = t.knit.geometry;
      this.colorMat.uniforms.zLo.value = t.knit.zMin * 0.8;
      this.colorMat.uniforms.zHi.value = t.knit.zMax * 0.75;
      this.bakeMesh.material = this.colorMat;
      this.bakeScene.background.copy(lin).multiplyScalar(0.12);
      renderer.setRenderTarget(t.color);
      renderer.render(this.bakeScene, this.bakeCam);
      this.bakeMesh.material = this.normalMat;
      this.bakeScene.background.setRGB(0.5, 0.5, 1);
      renderer.setRenderTarget(t.normal);
      renderer.render(this.bakeScene, this.bakeCam);
      for (const tex of [t.color.texture, t.normal.texture]) {
        tex.repeat.set(1 / (TILE_COLS * w), 1 / ((TILE_ROWS * w) / ROW_RATIO));
      }
      t.material.sheen = 0.15 + 0.7 * spec.fuzz;
      t.material.sheenColor.copy(lin).multiplyScalar(1.15).addScalar(0.02);
    }
    renderer.setRenderTarget(null);
    this.view.invalidate();
  }
}
