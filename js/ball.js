// A hand-wound ball: bands of parallel wraps, each band laid over the last in a
// new direction. Thinner yarn makes a ball with more, finer wraps.
import * as THREE from 'three';
import { LT, mulberry32, clamp, pick, smoothstep } from './config.js';
import { studio, tableMaterial } from './lighting.js';

const BANDS = 20, PITCH = 2.1, SEG = 128;

// Units: yarn radius = 1. Rb is the radius of the ball.
// Wraps are laid one after the other over a height map of the ball, so each
// strand rests on the ones wound before it instead of passing through them.
function buildBall(Rb, radial) {
  const rng = mulberry32(31);
  const perBand = Math.max(4, Math.round((0.42 * Rb) / PITCH));
  const Rc = Rb - 8;
  // Height map on the six faces of a cube: cells of even size, no poles.
  const N = Math.ceil((2 * Rb) / 1.9);
  const surf = new Float32Array(6 * N * N).fill(Rc);
  const cell = (x, y, z) => {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    let f, a, b, m;
    if (ax >= ay && ax >= az) { f = x > 0 ? 0 : 1; a = y; b = z; m = ax; }
    else if (ay >= az) { f = y > 0 ? 2 : 3; a = x; b = z; m = ay; }
    else { f = z > 0 ? 4 : 5; a = x; b = y; m = az; }
    const i = Math.min(N - 1, Math.floor(((a / m + 1) / 2) * N)), j = Math.min(N - 1, Math.floor(((b / m + 1) / 2) * N));
    return (f * N + j) * N + i;
  };
  const sub = Math.ceil((6.283 * Rb) / (0.9 * SEG)), M = SEG * sub;
  const dirs = new Float32Array(M * 3), rad = new Float32Array(M), tmp = new Float32Array(M);
  const cells = new Int32Array(M);

  const ring = radial + 1, wraps = BANDS * perBand;
  const pos = new Float32Array(wraps * (SEG + 1) * ring * 3);
  const nor = new Float32Array(pos.length);
  const uv = new Float32Array(wraps * (SEG + 1) * ring * 2);
  const idx = new Uint32Array(wraps * SEG * radial * 6);
  const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const P = new Float32Array((SEG + 1) * 3);
  let vp = 0, ip = 0, top = Rc;

  // Band directions spread evenly over the sphere, taken in a shuffled order.
  const order = [...Array(BANDS).keys()];
  for (let i = BANDS - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (let g = 0; g < BANDS; g++) {
    const yy = 1 - (2 * (order[g] + 0.5)) / BANDS, rr = Math.sqrt(1 - yy * yy), ga = order[g] * 2.39996 + 0.7;
    n.set(rr * Math.cos(ga), yy, rr * Math.sin(ga));
    e1.set(1, 0, 0); if (Math.abs(n.x) > 0.9) e1.set(0, 1, 0);
    e1.cross(n).normalize(); e2.crossVectors(n, e1);
    const shift = (rng() - 0.5) * 0.3 * Rb;
    // Wraps of one band lie side by side: they only see the bands below.
    const pendC = [], pendV = [];
    for (let j = 0; j < perBand; j++) {
      const h0 = (shift + (j - (perBand - 1) / 2) * PITCH + (rng() - 0.5) * 0.3) / Rb;
      const ph = rng() * 6.283, wob = (0.1 + 0.2 * rng()) / Rb;
      for (let k = 0; k < M; k++) {
        const th = (k / M) * 6.28318530718;
        const h = clamp(h0 + wob * Math.sin(2 * th + ph), -0.95, 0.95), rho = Math.sqrt(1 - h * h);
        const c = rho * Math.cos(th), s = rho * Math.sin(th);
        const x = n.x * h + e1.x * c + e2.x * s, y = n.y * h + e1.y * c + e2.y * s, z = n.z * h + e1.z * c + e2.z * s;
        dirs[k * 3] = x; dirs[k * 3 + 1] = y; dirs[k * 3 + 2] = z;
        const c0 = cell(x, y, z), ci = c0 % N, cj = Math.floor(c0 / N) % N, cf = c0 - cj * N - ci;
        cells[k] = c0;
        // Rest on the highest strand under this spot or right beside it.
        let m = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const v = surf[cf + clamp(cj + dj, 0, N - 1) * N + clamp(ci + di, 0, N - 1)];
          if (v > m) m = v;
        }
        rad[k] = Math.min(m, Rc + 13) + 1;
      }
      // Keep the strand taut: smooth its radius, never below what it rests on.
      for (let pass = 0; pass < 4; pass++) {
        for (let k = 0; k < M; k++) {
          let a = 0;
          for (let d = -5; d <= 5; d++) a += rad[(k + d * sub + M * 8) % M];
          tmp[k] = Math.max(rad[k], a / 11);
        }
        rad.set(tmp);
      }
      for (let k = 0; k < M; k++) {
        if (rad[k] > top) top = rad[k];
        pendC.push(cells[k]); pendV.push(rad[k] + 1);
      }
      for (let k = 0; k <= SEG; k++) {
        const f = (k % SEG) * sub;
        P[k * 3] = dirs[f * 3] * rad[f]; P[k * 3 + 1] = dirs[f * 3 + 1] * rad[f]; P[k * 3 + 2] = dirs[f * 3 + 2] * rad[f];
      }
      const turns = Math.max(1, Math.round((6.283 * Rb) / LT)), u0 = rng();
      const base = vp;
      for (let k = 0; k <= SEG; k++) {
        const a = ((k + SEG - 1) % SEG) * 3, b = ((k + 1) % SEG) * 3, c = k * 3;
        let tx = P[b] - P[a], ty = P[b + 1] - P[a + 1], tz = P[b + 2] - P[a + 2];
        const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
        const ol = Math.hypot(P[c], P[c + 1], P[c + 2]);
        let ox = P[c] / ol, oy = P[c + 1] / ol, oz = P[c + 2] / ol;
        const od = ox * tx + oy * ty + oz * tz;
        ox -= tx * od; oy -= ty * od; oz -= tz * od;
        const o2 = Math.hypot(ox, oy, oz); ox /= o2; oy /= o2; oz /= o2;
        const bx = ty * oz - tz * oy, by = tz * ox - tx * oz, bz = tx * oy - ty * ox;
        for (let q = 0; q <= radial; q++) {
          const al = (q / radial) * 6.28318530718, ca = Math.cos(al), sa = Math.sin(al);
          const nx = ca * ox + sa * bx, ny = ca * oy + sa * by, nz = ca * oz + sa * bz;
          pos[vp * 3] = P[c] + nx; pos[vp * 3 + 1] = P[c + 1] + ny; pos[vp * 3 + 2] = P[c + 2] + nz;
          nor[vp * 3] = nx; nor[vp * 3 + 1] = ny; nor[vp * 3 + 2] = nz;
          uv[vp * 2] = u0 + (k / SEG) * turns; uv[vp * 2 + 1] = q / radial;
          vp++;
        }
        if (k < SEG) {
          for (let q = 0; q < radial; q++) {
            const v = base + k * ring + q;
            idx[ip++] = v; idx[ip++] = v + ring; idx[ip++] = v + 1;
            idx[ip++] = v + 1; idx[ip++] = v + ring; idx[ip++] = v + ring + 1;
          }
        }
      }
    }
    for (let q = 0; q < pendC.length; q++) if (surf[pendC[q]] < pendV[q]) surf[pendC[q]] = pendV[q];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  // Occlusion: strands buried under later wraps, and faces turned towards the
  // middle of the ball, receive less light.
  const occ = new Float32Array(pos.length);
  for (let v = 0; v < pos.length; v += 3) {
    const cx = pos[v] - nor[v], cy = pos[v + 1] - nor[v + 1], cz = pos[v + 2] - nor[v + 2];
    const r = Math.hypot(cx, cy, cz), ox = cx / r, oy = cy / r, oz = cz / r;
    const depth = surf[cell(ox, oy, oz)] - 1 - r;
    const facing = nor[v] * ox + nor[v + 1] * oy + nor[v + 2] * oz;
    occ[v] = occ[v + 1] = occ[v + 2] = (0.5 + 0.5 * smoothstep(-0.7, 0.7, facing)) * (1 - 0.5 * clamp(depth / 2.5, 0, 1));
  }
  geo.setAttribute('color', new THREE.BufferAttribute(occ, 3));
  // Height of the finished surface in a given direction, for placing stray fibers.
  const surface = (x, y, z) => surf[cell(x, y, z)];
  return { geo, core: Rc, top: top + 1, surface };
}

// Stray fibers curling over the surface of the ball.
function buildHairs(ball, count, spec) {
  const rng = mulberry32(41), SEG = 7;
  const pos = new Float32Array(count * SEG * 6), col = new Float32Array(count * SEG * 6);
  const p = new THREE.Vector3(), t = new THREE.Vector3(), o = new THREE.Vector3(), c = new THREE.Color();
  let w = 0;
  for (let h = 0; h < count; h++) {
    o.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize();
    p.copy(o).multiplyScalar(ball.surface(o.x, o.y, o.z) + 0.1 + rng() * 0.7);
    t.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).cross(o).normalize();
    const step = 0.4 + 0.5 * rng(), curl = (rng() - 0.5) * 1.6, lift = (rng() - 0.6) * 0.2;
    const rgb = spec.colors[pick(spec.cum, rng())].rgb;
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).multiplyScalar(1.25);
    for (let s = 0; s < SEG; s++) {
      pos[w] = p.x; pos[w + 1] = p.y; pos[w + 2] = p.z;
      o.copy(p).normalize();
      t.applyAxisAngle(o, curl + (rng() - 0.5) * 0.8);
      p.addScaledVector(t, step).addScaledVector(o, lift);
      const floor = ball.surface(p.x / p.length(), p.y / p.length(), p.z / p.length());
      if (p.length() < floor) p.setLength(floor);
      pos[w + 3] = p.x; pos[w + 4] = p.y; pos[w + 5] = p.z;
      for (let k = 0; k < 6; k += 3) { col[w + k] = c.r; col[w + k + 1] = c.g; col[w + k + 2] = c.b; }
      w += 6;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export class Ball {
  constructor(view, yarnTex, bumpTex) {
    this.view = view;
    const s = view.scene;
    studio(s, { target: new THREE.Vector3(), reach: 7, box: 2.3, soft: 1.5, normalBias: 0.014,
      keyDir: [-0.5, 0.75, 0.45], fillDir: [0.8, 0.25, 0.55], rimDir: [0.1, 0.5, -0.85] });

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), tableMaterial(40));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    ground.receiveShadow = true;
    s.add(ground);

    this.material = new THREE.MeshPhysicalMaterial({ map: yarnTex, bumpMap: bumpTex, bumpScale: 0.4, roughness: 1, vertexColors: true, sheen: 0.4, sheenRoughness: 0.85 });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    // The strands shade each other through the baked occlusion; shadow-mapping
    // them as well buries the whole ball in its own shadow.
    this.mesh.castShadow = true;
    this.coreMat = new THREE.MeshStandardMaterial({ roughness: 1 });
    this.core = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.coreMat);
    this.mesh.add(this.core);
    this.hairs = new THREE.LineSegments(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.45, depthWrite: false }));
    this.mesh.add(this.hairs);
    s.add(this.mesh);
    this.Rb = 0;
    view.setFrame(new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(0.3, 0.38, 1), 3.1, 2.9, { minPolarAngle: 0.15, maxPolarAngle: 1.5 });
  }

  update(spec) {
    // A ball about 7 cm across, measured in yarn radii.
    const Rb = Math.round(clamp(70 / spec.weight.dia, 22, 60));
    if (Rb !== this.Rb) {
      this.Rb = Rb;
      this.ball = buildBall(Rb, Rb > 40 ? 6 : 8);
      this.mesh.geometry.dispose();
      this.mesh.geometry = this.ball.geo;
      this.core.scale.setScalar(this.ball.core);
      this.mesh.scale.setScalar(1 / this.ball.top);
    }
    const lin = new THREE.Color().setRGB(spec.avg[0] / 255, spec.avg[1] / 255, spec.avg[2] / 255, THREE.SRGBColorSpace);
    this.coreMat.color.copy(lin).multiplyScalar(0.45);
    this.hairs.geometry.dispose();
    this.hairs.geometry = buildHairs(this.ball, Math.round(spec.fuzz * 4000), spec);
    this.material.sheen = 0.08 + 0.3 * spec.fuzz;
    this.material.sheenColor.copy(lin).multiplyScalar(1.15).addScalar(0.02);
    this.view.invalidate();
  }
}
