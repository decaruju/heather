// A hand-wound ball: bands of parallel wraps, each band laid over the last in a
// new direction. Thinner yarn makes a ball with more, finer wraps.
import * as THREE from 'three';
import { LT, mulberry32, clamp, pick } from './config.js';

const BANDS = 20, PITCH = 2.1, SEG = 128;

// Units: yarn radius = 1. Rb is the radius of the ball.
// Wraps are laid one after the other over a height map of the ball, so each
// strand rests on the ones wound before it instead of passing through them.
function buildBall(Rb, radial) {
  const rng = mulberry32(31);
  const perBand = Math.max(4, Math.round((0.42 * Rb) / PITCH));
  const Rc = Rb - 6;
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
    for (let j = 0; j < perBand; j++) {
      const h0 = (shift + (j - (perBand - 1) / 2) * PITCH + (rng() - 0.5) * 0.3) / Rb;
      const ph = rng() * 6.283, wob = (0.1 + 0.2 * rng()) / Rb;
      for (let k = 0; k < M; k++) {
        const th = (k / M) * 6.28318530718;
        const h = clamp(h0 + wob * Math.sin(2 * th + ph), -0.95, 0.95), rho = Math.sqrt(1 - h * h);
        const c = rho * Math.cos(th), s = rho * Math.sin(th);
        const x = n.x * h + e1.x * c + e2.x * s, y = n.y * h + e1.y * c + e2.y * s, z = n.z * h + e1.z * c + e2.z * s;
        dirs[k * 3] = x; dirs[k * 3 + 1] = y; dirs[k * 3 + 2] = z;
        cells[k] = cell(x, y, z);
        rad[k] = Math.min(surf[cells[k]], Rc + 7) + 1;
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
        const v = rad[k] + 0.75;
        if (rad[k] > top) top = rad[k];
        if (surf[cells[k]] < v) surf[cells[k]] = v;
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
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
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
    s.add(new THREE.HemisphereLight(0xffffff, 0xcfc6b8, 1.7));
    const key = new THREE.DirectionalLight(0xfff6ea, 2.7);
    key.position.set(-3, 5, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 2.2, bottom: -2.2, near: 1, far: 16 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.004;
    key.shadow.intensity = 0.55;
    key.shadow.radius = 6;
    s.add(key);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0xf1ede7, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    ground.receiveShadow = true;
    s.add(ground);

    this.material = new THREE.MeshPhysicalMaterial({ map: yarnTex, bumpMap: bumpTex, bumpScale: 0.4, roughness: 1, sheen: 0.4, sheenRoughness: 0.85 });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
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
    this.material.sheen = 0.15 + 0.7 * spec.fuzz;
    this.material.sheenColor.copy(lin).multiplyScalar(1.15).addScalar(0.02);
    this.view.invalidate();
  }
}
