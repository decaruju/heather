// A raglan pullover, laid flat. Real stitch geometry is rendered once into a tiling
// fabric texture (colour + normals), which then dresses the garment.
import * as THREE from 'three';
import { LT, ROW_RATIO, YARN_R, smooth, lerp, clamp, fiberStats, mulberry32, pick, due, atOnce } from './config.js';
import { buildKnit, buildHairs } from './knit.js';
import { buildBundle } from './ball.js';
import { hairMesh, hairGeometry } from './hairs.js';
import { studio, tableMaterial, plyRelief, PLY_GLSL } from './lighting.js';

const TILE_COLS = 12, TILE_ROWS = 16;
const RIB_BODY = 6, RIB_CUFF = 6, RIB_NECK = 2.6;
const PPS = 40, RADIAL = 14;   // fineness of the stitches baked into the fabric

const BAKE_VERT = /* glsl */ `
uniform vec4 uPly;
${PLY_GLSL}
varying vec2 vUv; varying float vZ; varying vec3 vN;
void main() { vUv = uv; vN = normal;
  vec3 p = position + normal * uPly.z * (plyRidge(uv, uPly) - 0.7);
  vZ = p.z;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`;
const BAKE_FRAG = /* glsl */ `
uniform sampler2D map; uniform float zLo; uniform float zHi;
varying vec2 vUv; varying float vZ; varying vec3 vN;
void main() {
  vec3 c = texture2D(map, vUv).rgb;
  // Deep between the stitches little light gets in.
  float dz = smoothstep(zLo, zHi, vZ);
  float ao = mix(0.04, 1.13, dz * dz * dz);
  ao *= 0.62 + 0.38 * clamp(normalize(vN).z, 0.0, 1.0);
  gl_FragColor = vec4(c * ao, 1.0);
}`;

// ---- The garment, laid flat, in centimetres. x across, y up the body, z off the table.
// Top-down raglan: the body columns run straight up and are cut by the raglan lines;
// the sleeve columns run along the sleeve and are cut by the same lines.
const Y_ARM = 38, HALF_CHEST = 25, FRONT_DROP = 5.5, BACK_DROP = 1.2;
const NB = [8.5, 62], NF = [7.5, 59];            // back and front neck points
const SLEEVE = 68, SLEEVE_END = 10, CUFF_W = 9.2;
const A = (68 * Math.PI) / 180;
const D = [Math.sin(A), -Math.cos(A)];           // along the sleeve fold
const Q = [D[1], -D[0]];                         // across the sleeve, towards the underarm
const toSleeve = (x, y) => [(x - NB[0]) * D[0] + (y - NB[1]) * D[1], (x - NB[0]) * Q[0] + (y - NB[1]) * Q[1]];
const [L_NF, Q_NF] = toSleeve(NF[0], NF[1]);
const [L_ARM, Q_ARM] = toSleeve(HALF_CHEST, Y_ARM);
const L_CUFF = SLEEVE - RIB_CUFF;
const sleeveWidth = (l) => (l <= L_ARM
  ? lerp(Q_NF, Q_ARM, clamp((l - L_NF) / (L_ARM - L_NF), 0, 1))
  : l <= L_CUFF ? lerp(Q_ARM, SLEEVE_END, (l - L_ARM) / (L_CUFF - L_ARM)) : CUFF_W);
const sleevePoint = (l, b) => { const w = sleeveWidth(l) * b; return [NB[0] + l * D[0] + w * Q[0], NB[1] + l * D[1] + w * Q[1]]; };
const sideX = (y) => lerp(23.4, HALF_CHEST, smooth((y - RIB_BODY) / 8));
const halfWidth = (y, neck) => (y <= Y_ARM ? sideX(y) : lerp(HALF_CHEST, neck[0], (y - Y_ARM) / (neck[1] - Y_ARM)));

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy), 0, 1);
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
const FOLD_END = sleevePoint(SLEEVE, 0), SEAM_END = sleevePoint(SLEEVE, 1);

// Height of the top layer above the table: the garment is flat at its folded
// edges and fuller in the middle, with a shallow groove along each raglan line.
function height(x, y) {
  const sx = x;   // the folds differ from one side to the other
  x = Math.abs(x);
  const d = Math.min(
    segDist(x, y, 23.4, 0, 23.4, RIB_BODY), segDist(x, y, 23.4, RIB_BODY, HALF_CHEST, 14),
    segDist(x, y, HALF_CHEST, 14, HALF_CHEST, Y_ARM),
    segDist(x, y, NB[0], NB[1], FOLD_END[0], FOLD_END[1]),
    segDist(x, y, HALF_CHEST, Y_ARM, SEAM_END[0], SEAM_END[1]));
  const e = 1 - clamp(d / 4.5, 0, 1), prof = Math.sqrt(1 - e * e);
  // Soft folds, as on any garment laid down by hand.
  const wr = 0.26 * Math.sin(sx * 0.19 + y * 0.13 + 1) * Math.sin(y * 0.16 - sx * 0.07) + 0.1 * Math.sin(sx * 0.41 - y * 0.33 + 2) + 0.04 * Math.sin(sx * 0.9 + y * 0.7);
  const dr = segDist(x, y, HALF_CHEST, Y_ARM, NF[0], NF[1]);
  return 0.3 + (1.6 + wr) * prof - 0.42 * Math.exp(-(dr * dr) / 0.35) * prof;
}

// A grid of nu x nv quads; fn(s, t) returns [x, y, z, u, v].
function grid(nu, nv, fn) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const p = fn(i / nu, j / nv);
    pos.push(p[0], p[1], p[2]); uv.push(p[3], p[4]);
  }
  const W = nu + 1;
  const ax = pos[3] - pos[0], ay = pos[4] - pos[1], bx = pos[W * 3] - pos[0], by = pos[W * 3 + 1] - pos[1];
  const up = ax * by - ay * bx > 0;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    if (up) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Front or back body panel between y0 and the neckline (or y1).
function bodyPanel(y0, y1, neck, drop, z) {
  const top = (s) => (y1 !== null ? y1 : neck[1] - drop * (1 - s * s));
  return grid(56, y1 !== null ? 8 : 64, (i, t) => {
    const s = i * 2 - 1, y = lerp(y0, top(s), t), x = s * halfWidth(y, neck);
    return [x, y, z === null ? height(x, y) : z, x, y];
  });
}

function sleevePanel(sx, l0, l1, nl) {
  return grid(nl, 20, (i, b) => {
    const l = lerp(l0, l1, i), [x, y] = sleevePoint(l, b);
    return [sx * x, y, height(x, y), sx * sleeveWidth(l) * b, -l];
  });
}

// Rib band along the neckline, 2.6 cm deep, turned towards the middle of the neck.
function collar(points, z) {
  let len = 0;
  const cum = points.map((p, i) => (i ? (len += Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1])) : 0));
  return grid(points.length - 1, 3, (i, t) => {
    const k = Math.round(i * (points.length - 1)), p = points[k];
    let nx = -p[0], ny = 58.5 - p[1];
    const nl = Math.hypot(nx, ny) || 1;
    const x = p[0] + (nx / nl) * RIB_NECK * t, y = p[1] + (ny / nl) * RIB_NECK * t;
    return [x, y, z === null ? height(p[0], p[1]) + 0.08 + 0.12 * Math.sin(Math.PI * t) : z, cum[k], RIB_NECK * t];
  });
}

// Two knit columns running along the raglan line, as in a top-down raglan.
function raglanStrip(sx, w) {
  const len = Math.hypot(HALF_CHEST - NF[0], Y_ARM - NF[1]);
  const tx = (NF[0] - HALF_CHEST) / len, ty = (NF[1] - Y_ARM) / len;
  return grid(4, 40, (i, t) => {
    const o = (i - 0.5) * 2 * w;
    const x = HALF_CHEST + tx * len * t - ty * o, y = Y_ARM + ty * len * t + tx * o;
    return [sx * x, y, height(x, y) + 0.2 * Math.sin(Math.PI * i) + 0.03, sx * o, len * t];
  });
}

// Loose fibers standing off the garment itself: the baked fabric is flat, so up
// close real hairs give it the fuzz a knitted surface has. `len` is in cm.
function* garmentHairs(meshes, count, spec, len) {
  const rng = mulberry32(77), SEG = 3;
  // Triangles of every panel, picked in proportion to their area.
  const tris = [], cum = [];
  let total = 0;
  for (const m of meshes) {
    const P = m.geometry.attributes.position, N = m.geometry.attributes.normal, I = m.geometry.index;
    if (!P || !N || !I) continue;
    for (let t = 0; t < I.count; t += 3) {
      const a = I.getX(t), b = I.getX(t + 1), c = I.getX(t + 2);
      const ux = P.getX(b) - P.getX(a), uy = P.getY(b) - P.getY(a), uz = P.getZ(b) - P.getZ(a);
      const vx = P.getX(c) - P.getX(a), vy = P.getY(c) - P.getY(a), vz = P.getZ(c) - P.getZ(a);
      total += 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
      tris.push([P, N, a, b, c]); cum.push(total);
    }
  }
  if (!tris.length) return new THREE.BufferGeometry();
  const pos = new Float32Array(count * SEG * 6), col = new Float32Array(count * SEG * 6);
  const c = new THREE.Color();
  let o = 0;
  for (let h = 0; h < count; h++) {
    if (due()) yield;
    const want = rng() * total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < want) lo = mid + 1; else hi = mid; }
    const [P, N, ia, ib, ic] = tris[lo];
    let u = rng(), v = rng(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const w = 1 - u - v, at = (A, f) => A[f](ia) * w + A[f](ib) * u + A[f](ic) * v;
    let nx = at(N, 'getX'), ny = at(N, 'getY'), nz = at(N, 'getZ');
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    let x = at(P, 'getX') + nx * len * 0.15, y = at(P, 'getY') + ny * len * 0.15, z = at(P, 'getZ') + nz * len * 0.15;
    // Hairs lie mostly along the fabric and lift off it a little.
    let dx = rng() * 2 - 1 + nx * 0.5, dy = rng() * 2 - 1 + ny * 0.5, dz = rng() * 0.6 + nz * 0.5;
    const step = (len * (0.5 + 1.5 * rng())) / SEG;
    const rgb = spec.colors[pick(spec.cum, rng())].rgb, lit = 0.55 + 0.45 * rng();
    c.setRGB(...rgb.map((q, k) => (q * 0.6 + spec.avg[k] * 0.4) / 255), THREE.SRGBColorSpace).multiplyScalar(lit);
    for (let s = 0; s < SEG; s++) {
      dx += (rng() - 0.5) * 1.2; dy += (rng() - 0.5) * 1.2; dz += (rng() - 0.6) * 0.5;
      const l = Math.hypot(dx, dy, dz) || 1;
      const ex = x + (dx / l) * step, ey = y + (dy / l) * step, ez = Math.max(z + (dz / l) * step, at(P, 'getZ') + 0.01);
      pos.set([x, y, z, ex, ey, ez], o);
      col.set([c.r, c.g, c.b, c.r, c.g, c.b], o);
      o += 6; x = ex; y = ey; z = ez;
    }
  }
  return yield* hairGeometry(pos, col);
}

export class Sweater {
  constructor(view, yarnTex, bumpTex, { tileSize = 2048 } = {}) {
    this.view = view;
    const s = view.scene;
    studio(s, { target: new THREE.Vector3(0, 31, 0), reach: 230, box: 85, normalBias: 0.12, bias: -0.0005,
      keyDir: [-0.6, 0.5, 0.62], fillDir: [0.7, -0.2, 0.7], rimDir: [0.2, 0.9, 0.35] });

    // Fabric tiles: stockinette and 2x2 rib.
    const rh = 1 / ROW_RATIO, r = YARN_R;
    const common = { cols: TILE_COLS + 4, rows: TILE_ROWS + 4, rh, r, texLen: LT * r, periodCols: TILE_COLS, periodRows: TILE_ROWS, pps: PPS, radial: RADIAL };
    const isPurl = (i) => (((i % 4) + 4) % 4) >= 2;
    this.tiles = [
      { knit: atOnce(buildKnit({ ...common, seed: 21 })) },
      { knit: atOnce(buildKnit({ ...common, seed: 22, purl: (i) => isPurl(i), zoff: (i) => (isPurl(i) ? -0.35 * r : 0.35 * r) })) },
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
    // Stray fibers lie over the stitches in the baked fabric too.
    this.bakeHairs = hairMesh(0.7);
    this.bakeHairs.onBeforeRender = () => {};
    this.bakeHairs.material.uniforms.uRes.value.set(tileSize, tileSize);
    this.bakeScene.add(this.bakeHairs);
    // The fibers the stitches are made of, baked into the fabric's colour.
    this.bakeBundle = hairMesh(0.55, 1);
    this.bakeBundle.onBeforeRender = () => {};
    this.bakeBundle.material.uniforms.uRes.value.set(tileSize, tileSize);
    this.bakeScene.add(this.bakeBundle);
    this.colorMat = new THREE.ShaderMaterial({
      vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG,
      uniforms: { map: { value: yarnTex }, zLo: { value: 0 }, zHi: { value: 1 } },
    });
    this.normalMat = new THREE.MeshNormalMaterial({ bumpMap: bumpTex, bumpScale: 1.2 });
    this.relief = plyRelief(this.normalMat, YARN_R);
    this.colorMat.uniforms.uPly = this.relief.uniform;

    // The garment.
    const [stock, rib] = this.tiles.map((t) => t.material);
    this.stock = stock;
    this.panels = [];
    this.fine = tileSize >= 2048;
    // Up close, loose fibers stand off the fabric.
    this.fuzzHairs = hairMesh(0.42, 1);
    this.fuzzHairs.visible = false;
    s.add(this.fuzzHairs);
    view.onRender.push((zoom) => { this.fuzzHairs.visible = this.fine && zoom > 1.8; });
    const add = (geometry, material, cast = true) => {
      const m = new THREE.Mesh(geometry, material);
      m.castShadow = cast; m.receiveShadow = true;
      if (cast) this.panels.push(m);
      s.add(m);
      return m;
    };
    const table = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), tableMaterial(60));
    table.receiveShadow = true;
    s.add(table);

    add(bodyPanel(RIB_BODY, null, NB, BACK_DROP, 0.2), stock, false);      // back, seen through the neck
    add(bodyPanel(RIB_BODY, null, NF, FRONT_DROP, null), stock);            // front
    add(bodyPanel(0, RIB_BODY, NF, 0, null), rib);                          // hem
    for (const sx of [-1, 1]) {
      add(sleevePanel(sx, L_NF, L_CUFF, 60), stock);
      add(sleevePanel(sx, L_CUFF, SLEEVE, 6), rib);
    }
    const neckline = (neck, drop) => {
      const pts = [];
      for (let k = 0; k <= 32; k++) {
        const sN = (k / 32) * 2 - 1, y = neck[1] - drop * (1 - sN * sN);
        pts.push([sN * halfWidth(y, neck), y]);
      }
      return pts;
    };
    const front = neckline(NF, FRONT_DROP);
    add(collar(neckline(NB, BACK_DROP), 0.27), rib, false);
    add(collar([[-NB[0], NB[1]], ...front, [NB[0], NB[1]]], null), rib);
    this.strips = [-1, 1].map((sx) => add(new THREE.BufferGeometry(), stock));
    this.gauge = 0;
    view.setFrame(new THREE.Vector3(0, 31, 0), new THREE.Vector3(0, -0.45, 1), 150, 70,
      { minAzimuthAngle: -1.3, maxAzimuthAngle: 1.3, minPolarAngle: 0.3, maxPolarAngle: 2.85 });
  }

  // Every fiber is built first, a slice at a time; the fabric is then baked and
  // swapped in at one go, so a build that is dropped halfway changes nothing.
  *update(spec) {
    const renderer = this.view.renderer;
    const lin = new THREE.Color().setRGB(spec.avg[0] / 255, spec.avg[1] / 255, spec.avg[2] / 255, THREE.SRGBColorSpace);
    const w = 10 / spec.weight.gauge; // stitch width in cm
    if (spec.weight.gauge !== this.gauge) {
      this.gauge = spec.weight.gauge;
      this.strips.forEach((m, i) => { m.geometry.dispose(); m.geometry = raglanStrip(i ? 1 : -1, w); });
    }
    this.relief(spec, RADIAL, this.tiles[0].knit.stitchLen / PPS / YARN_R);
    const built = [];
    for (const t of this.tiles) {
      const tn = t.knit.geometry.attributes.normal.array;
      const hairs = yield* buildHairs(t.knit, Math.round(spec.fuzz * (TILE_COLS + 4) * (TILE_ROWS + 4) * 14), spec);
      const bundle = yield* buildBundle(t.knit.geometry, (TILE_COLS + 4) * (TILE_ROWS + 4) * 45, spec, this.relief.uniform.value, RADIAL,
        { R: YARN_R, seen: (i) => tn[i * 3 + 2] > 0.15, flat: true });
      built.push({ hairs, bundle });
    }
    const rad = spec.weight.dia / 20; // yarn radius in cm
    const fuzz = this.fine ? yield* garmentHairs(this.panels, Math.round(40000 + 160000 * spec.fuzz), spec, rad * 3.2) : null;

    this.bakeHairs.material.uniforms.uWidth.value = fiberStats(spec).wf * 1.3 * YARN_R;
    this.bakeBundle.material.uniforms.uWidth.value = fiberStats(spec).wf * 1.5 * YARN_R;
    for (let k = 0; k < this.tiles.length; k++) {
      const t = this.tiles[k];
      if (k) yield;
      this.bakeMesh.geometry = t.knit.geometry;
      this.colorMat.uniforms.zLo.value = t.knit.zMin * 0.8;
      this.colorMat.uniforms.zHi.value = t.knit.zMax * 0.75;
      this.bakeMesh.material = this.colorMat;
      this.bakeHairs.geometry.dispose();
      this.bakeHairs.geometry = built[k].hairs;
      this.bakeHairs.visible = true;
      this.bakeBundle.geometry.dispose();
      this.bakeBundle.geometry = built[k].bundle;
      this.bakeBundle.visible = true;
      this.bakeScene.background.copy(lin).multiplyScalar(0.12);
      renderer.setRenderTarget(t.color);
      renderer.render(this.bakeScene, this.bakeCam);
      this.bakeMesh.material = this.normalMat;
      this.bakeHairs.visible = false;
      this.bakeBundle.visible = false;
      this.bakeScene.background.setRGB(0.5, 0.5, 1);
      renderer.setRenderTarget(t.normal);
      renderer.render(this.bakeScene, this.bakeCam);
      for (const tex of [t.color.texture, t.normal.texture]) {
        tex.repeat.set(1 / (TILE_COLS * w), 1 / ((TILE_ROWS * w) / ROW_RATIO));
      }
      t.material.sheen = 0.03 + 0.12 * spec.fuzz;
      t.material.sheenColor.copy(lin).multiplyScalar(1.15).addScalar(0.02);
      renderer.setRenderTarget(null);
    }
    if (fuzz) {
      this.fuzzHairs.material.uniforms.uWidth.value = fiberStats(spec).wf * 1.6 * rad;
      this.fuzzHairs.geometry.dispose();
      this.fuzzHairs.geometry = fuzz;
    }
    this.view.invalidate();
  }
}
