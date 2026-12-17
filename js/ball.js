// A hand-wound ball: bands of parallel wraps, each band laid over the last in a
// new direction. Thinner yarn makes a ball with more, finer wraps.
import * as THREE from 'three';
import { LT, mulberry32, clamp, pick, smoothstep, fiberStats, due } from './config.js';
import { studio, tableMaterial, plyRelief, fuzzShells } from './lighting.js';
import { hairMesh, hairGeometry } from './hairs.js';

const BANDS = 18, PITCH = 2.12;
const TAPC = [0, 1, 0.5, -0.5, -1, -0.5, 0.5], TAPS = [0, 0, 0.866, 0.866, 0, -0.866, -0.866];

// Units: yarn radius = 1. Rb is the radius of the ball.
// Wraps are laid one after the other over a height map of the ball, so each
// strand rests on the ones wound before it instead of passing through them.
function* buildBall(Rb, radial, SEG) {
  const rng = mulberry32(31);
  const perBand = Math.max(4, Math.round((clamp(0.56 - (Rb - 35) * 0.009, 0.34, 0.56) * Rb) / PITCH));
  const Rc = Rb - 8;
  // Height map on the six faces of a cube: cells of even size, no poles.
  // A cell is about one yarn radius wide everywhere (the faces are warped to even them out).
  const N = Math.ceil((1.5708 * Rb) / 1.0);
  const warp = (t) => Math.atan(t) * 1.2732395;
  const surf = new Float32Array(6 * N * N).fill(Rc);
  const cell = (x, y, z) => {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    let f, a, b, m;
    if (ax >= ay && ax >= az) { f = x > 0 ? 0 : 1; a = y; b = z; m = ax; }
    else if (ay >= az) { f = y > 0 ? 2 : 3; a = x; b = z; m = ay; }
    else { f = z > 0 ? 4 : 5; a = x; b = y; m = az; }
    const i = Math.min(N - 1, Math.floor(((warp(a / m) + 1) / 2) * N)), j = Math.min(N - 1, Math.floor(((warp(b / m) + 1) / 2) * N));
    return (f * N + j) * N + i;
  };
  // The same map read smoothly, blending the four nearest cells of a face.
  const height = (x, y, z) => {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    let f, a, b, m;
    if (ax >= ay && ax >= az) { f = x > 0 ? 0 : 1; a = y; b = z; m = ax; }
    else if (ay >= az) { f = y > 0 ? 2 : 3; a = x; b = z; m = ay; }
    else { f = z > 0 ? 4 : 5; a = x; b = y; m = az; }
    const fi = clamp(((warp(a / m) + 1) / 2) * N - 0.5, 0, N - 1.001), fj = clamp(((warp(b / m) + 1) / 2) * N - 0.5, 0, N - 1.001);
    const i = Math.floor(fi), j = Math.floor(fj), wi = fi - i, wj = fj - j, o = (f * N + j) * N + i;
    return (surf[o] * (1 - wi) + surf[o + 1] * wi) * (1 - wj) + (surf[o + N] * (1 - wi) + surf[o + N + 1] * wi) * wj;
  };
  const sub = Math.ceil((6.283 * Rb) / (0.7 * SEG)), M = SEG * sub;
  const half = Math.max(1, Math.round((1.6 * M) / (6.283 * Rb))), reach = 2 * half;
  const dirs = new Float32Array(M * 3), rad = new Float32Array(M), tmp = new Float32Array(M);
  const cells = new Int32Array(M);

  const ring = radial + 1, wraps = BANDS * perBand;
  const pos = new Float32Array(wraps * (SEG + 1) * ring * 3);
  const nor = new Float32Array(pos.length);
  const axis = new Int8Array(pos.length);
  const uv = new Float32Array(wraps * (SEG + 1) * ring * 2);
  const idx = new Uint32Array(wraps * SEG * radial * 6);
  const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const P = new Float32Array((SEG + 1) * 3);
  let vp = 0, ip = 0, top = Rc;

  // Each band goes where the ball is lowest, as a hand winding it would: of a
  // few random directions, keep the one whose path lies deepest.
  const cand = new THREE.Vector3();
  for (let g = 0; g < BANDS; g++) {
    let best = Infinity;
    for (let c = 0; c < 48; c++) {
      cand.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1);
      if (cand.lengthSq() < 0.05) continue;
      cand.normalize();
      e1.set(1, 0, 0); if (Math.abs(cand.x) > 0.9) e1.set(0, 1, 0);
      e1.cross(cand).normalize(); e2.crossVectors(cand, e1);
      let sum = 0;
      for (let k = 0; k < 96; k++) {
        const th = (k / 96) * 6.2831853, ct = Math.cos(th), st = Math.sin(th);
        // Across the width of the band, not just along its middle.
        for (let w = -1; w <= 1; w++) {
          const hh = (w * 0.3 * perBand * PITCH) / Rb, rho = Math.sqrt(1 - hh * hh);
          const v = height(cand.x * hh + (e1.x * ct + e2.x * st) * rho, cand.y * hh + (e1.y * ct + e2.y * st) * rho, cand.z * hh + (e1.z * ct + e2.z * st) * rho) - Rc;
          sum += v * v;
        }
      }
      if (sum < best) { best = sum; n.copy(cand); }
    }
    e1.set(1, 0, 0); if (Math.abs(n.x) > 0.9) e1.set(0, 1, 0);
    e1.cross(n).normalize(); e2.crossVectors(n, e1);
    const shift = (rng() - 0.5) * 0.06 * Rb;
    // Wraps of one band lie side by side: they only see the bands below.
    const pendC = [], pendV = [];
    // The wraps of a band wander together, so neighbours never cut into each other.
    const ph = rng() * 6.283, wob = (0.1 + 0.2 * rng()) / Rb;
    for (let j = 0; j < perBand; j++) {
      if (due()) yield;
      const h0 = (shift + (j - (perBand - 1) / 2) * PITCH + (rng() - 0.5) * 0.08) / Rb;
      for (let k = 0; k < M; k++) {
        const th = (k / M) * 6.28318530718;
        const h = clamp(h0 + wob * Math.sin(2 * th + ph), -0.95, 0.95), rho = Math.sqrt(1 - h * h);
        const c = rho * Math.cos(th), s = rho * Math.sin(th);
        const x = n.x * h + e1.x * c + e2.x * s, y = n.y * h + e1.y * c + e2.y * s, z = n.z * h + e1.z * c + e2.z * s;
        dirs[k * 3] = x; dirs[k * 3 + 1] = y; dirs[k * 3 + 2] = z;
        const c0 = cell(x, y, z), ci = c0 % N, cj = Math.floor(c0 / N) % N, cf = c0 - cj * N - ci;
        cells[k] = c0;
        // Rest on the strand under this spot, or lean on one right beside it.
        let m = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const v = surf[cf + clamp(cj + dj, 0, N - 1) * N + clamp(ci + di, 0, N - 1)] + (di || dj ? 0.5 : 1);
          if (v > m) m = v;
        }
        rad[k] = Math.min(m, Rc + 18);
      }
      // Keep the strand taut: it bridges from one strand below to the next in a
      // smooth curve. Widening the bumps and then blurring by the same reach
      // never dips below what the strand rests on.
      for (let k = 0; k < M; k++) {
        let a = 0;
        for (let d = -reach; d <= reach; d++) { const v = rad[(k + d + M) % M]; if (v > a) a = v; }
        tmp[k] = a;
      }
      for (let pass = 0; pass < 2; pass++) {
        const src = pass ? rad : tmp, dst = pass ? tmp : rad;
        for (let k = 0; k < M; k++) {
          let a = 0;
          for (let d = -half; d <= half; d++) a += src[(k + d + M) % M];
          dst[k] = a / (2 * half + 1);
        }
      }
      rad.set(tmp);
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
          axis[vp * 3] = tx * 127; axis[vp * 3 + 1] = ty * 127; axis[vp * 3 + 2] = tz * 127;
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
    // Record the top of each strand of the band: full height over its middle, less at its sides.
    for (let q = 0; q < pendC.length; q++) {
      const c0 = pendC[q], ci = c0 % N, cj = Math.floor(c0 / N) % N, cf = c0 - cj * N - ci;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const o = cf + clamp(cj + dj, 0, N - 1) * N + clamp(ci + di, 0, N - 1), v = pendV[q] - (di || dj ? 0.5 : 0);
        if (surf[o] < v) surf[o] = v;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('aAxis', new THREE.BufferAttribute(axis, 3, true));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  // Occlusion: strands buried under later wraps, and faces turned towards the
  // middle of the ball, receive less light.
  const occ = new Float32Array(pos.length);
  for (let v = 0; v < pos.length; v += 3) {
    if (v % 3000 === 0 && due()) yield;
    const cx = pos[v] - nor[v], cy = pos[v + 1] - nor[v + 1], cz = pos[v + 2] - nor[v + 2];
    const r = Math.hypot(cx, cy, cz), ox = cx / r, oy = cy / r, oz = cz / r;
    // How far the strand lies under the surface, averaged over a few spots
    // around it so the shading has no hard patches.
    let ux = oy, uy = -ox, uz = 0;
    if (Math.abs(oz) > 0.9) { ux = 0; uy = oz; uz = -oy; }
    const ul = Math.hypot(ux, uy, uz); ux /= ul; uy /= ul; uz /= ul;
    const wx = oy * uz - oz * uy, wy = oz * ux - ox * uz, wz = ox * uy - oy * ux;
    let bury = 0;
    for (let q = 0; q < 7; q++) {
      const e = q ? 1.7 / r : 0, ca = e * TAPC[q], sa = e * TAPS[q];
      const depth = height(ox + ux * ca + wx * sa, oy + uy * ca + wy * sa, oz + uz * ca + wz * sa) - 1 - r;
      bury += clamp(depth / 3, 0, 1);
    }
    const facing = nor[v] * ox + nor[v + 1] * oy + nor[v + 2] * oz;
    occ[v] = occ[v + 1] = occ[v + 2] = (0.42 + 0.58 * smoothstep(-0.7, 0.8, facing)) * (1 - 0.4 * bury / 7);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(occ, 3));
  // Height of the finished surface in a given direction, for placing stray fibers.
  const surface = height;
  return { geo, core: Rc, top: top + 1, surface };
}

// Stray fibers curling over the surface of the ball.
function* buildHairs(ball, count, spec) {
  const rng = mulberry32(41), LONG = 18, SHORT = 5;
  const pos = new Float32Array(count * LONG * 6), col = new Float32Array(count * LONG * 6);
  const p = new THREE.Vector3(), t = new THREE.Vector3(), o = new THREE.Vector3(), c = new THREE.Color();
  let w = 0;
  for (let h = 0; h < count; h++) {
    if (due()) yield;
    o.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize();
    p.copy(o).multiplyScalar(ball.surface(o.x, o.y, o.z) + 0.05 + rng() * 0.5);
    t.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).cross(o).normalize();
    // Most are short fuzz lying close to the strands; a few are long wisps
    // that wander in loose curves.
    const long = rng() < 0.1, segs = long ? LONG : SHORT;
    const step = long ? 0.3 + 0.25 * rng() : 0.14 + 0.2 * rng();
    let bend = (rng() - 0.5) * (long ? 0.5 : 0.9), lift = (rng() - 0.45) * 0.12;
    const rgb = spec.colors[pick(spec.cum, rng())].rgb;
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).multiplyScalar(1.05 + 0.5 * rng());
    for (let s = 0; s < segs; s++) {
      pos[w] = p.x; pos[w + 1] = p.y; pos[w + 2] = p.z;
      o.copy(p).normalize();
      bend = clamp(bend + (rng() - 0.5) * 0.3, -0.7, 0.7);
      lift = clamp(lift + (rng() - 0.5) * 0.08, -0.15, 0.2);
      t.applyAxisAngle(o, bend);
      p.addScaledVector(t, step).addScaledVector(o, lift * step * 3);
      const len = p.length(), floor = ball.surface(p.x / len, p.y / len, p.z / len) + 0.03;
      if (len < floor) p.setLength(floor);
      pos[w + 3] = p.x; pos[w + 4] = p.y; pos[w + 5] = p.z;
      for (let k = 0; k < 6; k += 3) { col[w + k] = c.r; col[w + k + 1] = c.g; col[w + k + 2] = c.b; }
      w += 6;
    }
  }
  return yield* hairGeometry(pos.subarray(0, w), col.subarray(0, w));

}

// The fibers that make up the outer strands, drawn one by one: each follows its
// ply along the strand, lies in the ply's relief, and now and then loops out of
// the bundle and back. Colours come in patches, as carded wool is never evenly mixed.
// `R` is the yarn radius in the units of the geometry, `light` points to the key
// light, `seen(i)` says whether vertex i is on a visible side, and `shadow(x, y, z)`
// how much key light reaches a point (1 = all of it). `flat` leaves the fibers
// unshaded, for baking into a texture that is lit later.
export function* buildBundle(g, count, spec, ply, radial, { R = 1, light = [0, 0, 1], seen, shadow = null, flat = false }) {
  const P = g.attributes.position.array, N = g.attributes.normal.array;
  const A = g.attributes.aAxis.array, UV = g.attributes.uv.array, O = g.attributes.color ? g.attributes.color.array : null;
  const ring = radial + 1, nv = P.length / 3, K = 10, rng = mulberry32(97);
  const pos = new Float32Array(count * K * 6), col = new Float32Array(count * K * 6), wide = new Float32Array(count * K);
  const fr = (x) => x - Math.floor(x);
  const hash = (x) => fr(Math.sin(x) * 43758.5453);
  const swell = (u) => { const sl = Math.max(Math.sin(u * 1.3 + 0.4) * Math.sin(u * 0.37 + 2.0), 0); return 0.11 * Math.sin(u * 2.3) + 0.08 * Math.sin(u * 5.9 + 1.7) + 0.045 * Math.sin(u * 13.0 + 0.6) + 0.02 * Math.sin(u * 31.0 + 2.2) + 0.24 * sl * sl * sl - 0.02; };
  const kl = Math.hypot(...light), kx = light[0] / kl, ky = light[1] / kl, kz = light[2] / kl;
  const c = new THREE.Color(), pt = [0, 0, 0];
  let w = 0;
  // Fibers come in tufts: a handful that lie side by side and lift together.
  let tuft = 0, tuftI = 0, tuftDir = 0, tuftAmp = 0, tuftPh = 0, tuftCol = 0, tuftLit = 1;
  for (let f = 0; f < count; f++) {
    if (due()) yield;
    let i = -1;
    if (tuft > 0) {
      tuft--;
      i = tuftI + Math.round((rng() - 0.5) * 4.4) + ring * Math.round((rng() - 0.5) * 4.4);
      if (i < 0 || i >= nv || i % ring >= radial || !seen(i)) i = -1;
    }
    const lone = i < 0;
    for (let tries = 0; lone && tries < 12; tries++) {
      i = Math.floor(rng() * nv);
      if (i % ring < radial && seen(i)) break;
      i = -1;
    }
    if (i < 0) continue;
    if (lone) { tuft = 3 + Math.floor(rng() * 7); tuftI = i; tuftDir = (rng() - 0.5) * (rng() < 0.15 ? 1.8 : 0.5); tuftAmp = rng() < 0.3 ? 0.1 + 0.4 * rng() * spec.fuzz : 0.03 * rng(); tuftPh = rng() * 6.28; tuftLit = 0.75 + 0.5 * rng(); }
    const a3 = i * 3, nx = N[a3], ny = N[a3 + 1], nz = N[a3 + 2];
    let ax = A[a3] / 127, ay = A[a3 + 1] / 127, az = A[a3 + 2] / 127;
    const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
    let tx = P[a3 + 3] - P[a3], ty = P[a3 + 4] - P[a3 + 1], tz = P[a3 + 5] - P[a3 + 2];
    const tn = tx * nx + ty * ny + tz * nz, ta = tx * ax + ty * ay + tz * az;
    tx -= nx * tn + ax * ta; ty -= ny * tn + ay * ta; tz -= nz * tn + az * ta;
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    const cx = P[a3] - nx * R, cy = P[a3 + 1] - ny * R, cz = P[a3 + 2] - nz * R;
    // Wool has fine and coarse hairs.
    const thick = 0.6 + 1.1 * rng() * rng();
    const u0 = UV[i * 2], v0 = UV[i * 2 + 1];
    const theta = Math.atan(-(ply.y / ply.x) * (6.2832 / LT)) + tuftDir + (rng() - 0.5) * 0.45;
    // No two fibers alike: long and short, straight and crimped.
    const ct = Math.cos(theta), st = Math.sin(theta), step = 0.18 + 0.5 * rng() * rng() + 0.12 * rng();
    const crimp = 0.03 + 0.16 * rng() * rng(), cf = 1.2 + 1.6 * rng();
    const base = 0.015 + 0.04 * rng(), amp = tuftAmp * (0.3 + 1.1 * rng()), ph = tuftPh + (rng() - 0.5) * 2.2;
    // Which colours are common here: a patch of the blend, not the whole of it.
    const patch = hash(Math.floor(u0 * 2.63) * 12.99 + Math.floor(v0 * 3) * 78.23 + 3.1);
    // A tuft is mostly fibers of one colour, the more so the patchier the blend.
    if (lone || rng() > 0.15 + 0.55 * spec.patch) tuftCol = pick(spec.cum, clamp((1 - 0.9 * spec.patch) * rng() + 0.9 * spec.patch * patch + (rng() - 0.5) * 0.5 * spec.patch, 0, 0.9999));
    const rgb = spec.colors[tuftCol].rgb.map((v, k) => v * 0.33 + spec.avg[k] * 0.67);   // fibers pick up colour from their neighbours
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).multiplyScalar((0.4 + 1.2 * rng()) * tuftLit * (O && !flat ? O[a3] : 1));
    let px = 0, py = 0, pz = 0, shade = 0;
    for (let s = 0; s <= K; s++) {
      const tau = (s - K / 2) * step, a = tau * ct, phi = tau * st + crimp * Math.sin(s * cf + ph);
      const u = u0 + a / LT, v = v0 + phi / 6.2832, band = ply.x * v + ply.y * u + 0.11 * Math.sin(u * 9.1 + 0.7) + 0.06 * Math.sin(u * 23.3 + 2.1);
      const idx = ((Math.floor(band) % ply.x) + ply.x) % ply.x;
      const ridge = Math.max(Math.sin(Math.PI * fr(band)), 0) * (0.72 + 0.56 * hash(idx * 37.7 + 1.3));
      const loop = Math.sin((Math.PI * s) / K);
      const r = R * (1 + swell(u) + base + amp * loop * loop) + ply.z * (ridge - 0.7);
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const rx = nx * cp + tx * sp, ry = ny * cp + ty * sp, rz = nz * cp + tz * sp;
      pt[0] = cx + ax * a * R + rx * r; pt[1] = cy + ay * a * R + ry * r; pt[2] = cz + az * a * R + rz * r;
      // Shadow is worked out at every point along the fiber.
      const sun = shadow ? shadow(pt[0], pt[1], pt[2]) : 1;
      const lit = flat ? 1 : 0.42 + 1.3 * sun * Math.max(0, rx * kx + ry * ky + rz * kz);
      if (s > 0) {
        pos[w] = px; pos[w + 1] = py; pos[w + 2] = pz; pos[w + 3] = pt[0]; pos[w + 4] = pt[1]; pos[w + 5] = pt[2];
        const l = (lit + shade) / 2;
        for (let k = 0; k < 6; k += 3) { col[w + k] = c.r * l; col[w + k + 1] = c.g * l; col[w + k + 2] = c.b * l; }
        wide[w / 6] = thick;
        w += 6;
      }
      px = pt[0]; py = pt[1]; pz = pt[2]; shade = lit;
    }
  }
  return yield* hairGeometry(pos.subarray(0, w), col.subarray(0, w), wide);
}

export class Ball {
  constructor(view, yarnTex, bumpTex, { small = false } = {}) {
    this.view = view;
    this.small = small;
    const s = view.scene;
    studio(s, { target: new THREE.Vector3(), reach: 7, box: 2.3, normalBias: 0.004, bias: -0.0008, mapSize: small ? 2048 : 4096,
      keyDir: [-0.5, 0.75, 0.45], fillDir: [0.8, 0.25, 0.55], rimDir: [0.1, 0.5, -0.85], key: 4.95, sky: 3.3, soft: 3, shade: 0.72 });

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), tableMaterial(40));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    ground.receiveShadow = true;
    ground.material.color.setScalar(0.4);   // the ball is lit brighter than the other views; keep the table the same tone
    s.add(ground);

    this.material = new THREE.MeshPhysicalMaterial({ map: yarnTex, bumpMap: bumpTex, bumpScale: 0.4, roughness: 1, vertexColors: true, sheen: 0.4, sheenRoughness: 0.85 });
    this.relief = plyRelief(this.material, 1);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    // Strands cast soft shadows on each other, on top of the baked occlusion.
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    // Under the outer wraps there is more yarn, not a smooth ball.
    const coreTex = yarnTex.clone();
    coreTex.repeat.set(14, 40);
    this.coreTex = coreTex;
    this.coreMat = new THREE.MeshStandardMaterial({ roughness: 1, map: coreTex });
    this.core = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.coreMat);
    this.mesh.add(this.core);
    // Up close the strands get a coat of fine fibers.
    this.fuzz = fuzzShells(this.mesh, { map: yarnTex, vertexColors: true }, this.relief.uniform, 1, 3);
    view.onRender.push((zoom) => this.fuzz.show(!small && this.fine && zoom > 1.25));
    this.hairs = hairMesh(0.32);
    this.mesh.add(this.hairs);
    // Closer still, the outer strands are drawn fiber by fiber.
    this.bundle = hairMesh(0.44, 1);
    this.mesh.add(this.bundle);
    view.onRender.push((zoom) => { this.bundle.visible = !small && this.fine && zoom > 1.25; });
    s.add(this.mesh);
    this.Rb = 0;
    view.setFrame(new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(0.3, 0.38, 1), 3.1, 2.9, { minPolarAngle: 0.15, maxPolarAngle: 1.5 });
  }

  // The outer strands, fiber by fiber.
  *fibers(spec, ball) {
    const O = ball.geo.attributes.color.array, L = [-0.5, 0.75, 0.45], ll = Math.hypot(...L);
    // Is the way to the key light blocked by other strands of the ball?
    const shadow = (x, y, z) => {
      let hit = 0;
      for (const t of [1.2, 2.2, 3.4, 5]) {
        const qx = x + (L[0] / ll) * t, qy = y + (L[1] / ll) * t, qz = z + (L[2] / ll) * t, len = Math.hypot(qx, qy, qz);
        if (len < ball.surface(qx / len, qy / len, qz / len) - 0.45) hit++;
      }
      return 1 - 0.9 * Math.min(1, hit / 2);
    };
    return yield* buildBundle(ball.geo, 96000, spec, this.relief.uniform.value, 16, { light: L, seen: (i) => O[i * 3] > 0.5, shadow });
  }

  // Everything is built first, a slice at a time, and swapped in at the end, so
  // a build that is dropped halfway leaves the ball as it was.
  *update(spec) {
    // A ball about 8 cm across, measured in yarn radii.
    const Rb = Math.round(clamp(80 / spec.weight.dia, 22, 60));
    let { ball, fine, seg } = this;
    if (Rb !== this.Rb) {
      fine = Rb <= 40 && !this.small;
      seg = fine ? Math.min(480, Math.round((6.283 * Rb) / 0.45)) : 192;
      ball = yield* buildBall(Rb, fine ? 16 : 8, seg);
    }
    this.relief(spec, fine ? 16 : 8, (6.283 * Rb) / seg);
    const hairs = yield* buildHairs(ball, Math.round(spec.fuzz * (this.small ? 12000 : 48000)), spec);
    const bundle = fine ? yield* this.fibers(spec, ball) : new THREE.BufferGeometry();

    if (ball !== this.ball) {
      this.Rb = Rb; this.fine = fine; this.seg = seg; this.ball = ball;
      this.mesh.geometry.dispose();
      this.mesh.geometry = ball.geo;
      this.core.scale.setScalar(ball.core);
      this.mesh.scale.setScalar(1 / ball.top);
    }
    this.fuzz.update(spec);
    const lin = new THREE.Color().setRGB(spec.avg[0] / 255, spec.avg[1] / 255, spec.avg[2] / 255, THREE.SRGBColorSpace);
    this.coreMat.color.setScalar(0.38);
    this.coreTex.needsUpdate = true;
    this.hairs.material.uniforms.uWidth.value = (fiberStats(spec).wf * 1.3) / ball.top;
    this.hairs.geometry.dispose();
    this.hairs.geometry = hairs;
    this.bundle.material.uniforms.uWidth.value = (fiberStats(spec).wf * 1.75) / ball.top;
    this.bundle.geometry.dispose();
    this.bundle.geometry = bundle;
    this.material.sheen = 0.08 + 0.3 * spec.fuzz;
    this.material.sheenColor.copy(lin).multiplyScalar(1.15).addScalar(0.02);
    this.view.invalidate();
  }
}
