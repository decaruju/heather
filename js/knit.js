// Knitted fabric as real geometry: one tube per row, following the path of the yarn
// through its loops. Units are stitch widths.
import * as THREE from 'three';
import { mulberry32, smooth, lerp, pick, due } from './config.js';
import { hairGeometry } from './hairs.js';

const LOOP_A = 1.5; // how far the loop bulges sideways
const LIFT = 1.0;   // how much the base of a loop lies over the head of the loop below

export function* buildKnit({
  cols, rows, rh, r, purl = null, zoff = null, pps = 20, radial = 8,
  texLen, periodCols = 0, periodRows = 0, seed = 3,
}) {
  const h = 0.9 * rh, d = r, TAU = Math.PI * 2;

  // Length of yarn in one stitch, to scale the texture along the yarn.
  let stitchLen = 0;
  {
    let lx = 0, ly = 0, lz = 0;
    for (let k = 0; k <= 200; k++) {
      const t = -Math.PI + (TAU * k) / 200;
      const x = (t + LOOP_A * Math.sin(2 * t)) / TAU, y = h * Math.cos(t), z = -d * Math.cos(2 * t);
      if (k) stitchLen += Math.hypot(x - lx, y - ly, z - lz);
      lx = x; ly = y; lz = z;
    }
  }
  const uScale = periodCols
    ? Math.max(1, Math.round((periodCols * stitchLen) / texLen)) / (periodCols * stitchLen)
    : 1 / texLen;

  const P = cols * pps + 1, ring = radial + 1;
  const pos = new Float32Array(rows * P * ring * 3);
  const nor = new Float32Array(rows * P * ring * 3);
  const uv = new Float32Array(rows * P * ring * 2);
  const occ = new Float32Array(rows * P * ring * 3);
  const axis = new Int8Array(rows * P * ring * 3);
  const idx = new Uint32Array(rows * (P - 1) * radial * 6);
  const paths = [];
  const zLo = -(d + r) * 0.8, zHi = (d * 1.3 + r) * 0.75;
  let ip = 0;

  const sgn = (i, j) => (purl && purl(i, j) ? -1 : 1);
  const zo = (i, j) => (zoff ? zoff(i, j) : 0);
  const cosA = [], sinA = [];
  for (let k = 0; k <= radial; k++) { cosA.push(Math.cos((TAU * k) / radial)); sinA.push(Math.sin((TAU * k) / radial)); }

  for (let j = 0; j < rows; j++) {
    if (due()) yield;
    const path = new Float32Array(P * 3);
    for (let p = 0; p < P; p++) {
      const f = p / pps, i0 = Math.min(cols - 1, Math.floor(f)), fr = f - i0;
      const t = TAU * (f - 0.5);
      let s = sgn(i0, j), zz = zo(i0, j);
      if (fr < 0.25 && i0 > 0) {
        const m = 0.5 + 0.5 * smooth(fr / 0.25);
        s = lerp(sgn(i0 - 1, j), s, m); zz = lerp(zo(i0 - 1, j), zz, m);
      } else if (fr > 0.75 && i0 < cols - 1) {
        const m = 0.5 * smooth((fr - 0.75) / 0.25);
        s = lerp(s, sgn(i0 + 1, j), m); zz = lerp(zz, zo(i0 + 1, j), m);
      }
      path[p * 3] = (t + LOOP_A * Math.sin(2 * t)) / TAU - (cols - 1) / 2;
      path[p * 3 + 1] = h * Math.cos(t) + (j - (rows - 1) / 2) * rh;
      // Legs in front, head and feet behind. The lower half of each leg comes
      // forward and the upper half sinks back, so a new loop covers the top of
      // the one it was pulled through and each row shows a single V.
      const st = Math.sin(t);
      path[p * 3 + 2] = -s * d * (Math.cos(2 * t) + LIFT * Math.cos(t) * st * st) + zz;
    }
    paths.push(path);

    const rowRng = mulberry32(seed * 7919 + (periodRows ? j % periodRows : j) * 104729);
    let u = rowRng() * 10;
    const base = j * P * ring;
    for (let p = 0; p < P; p++) {
      const a = Math.max(0, p - 1) * 3, b = Math.min(P - 1, p + 1) * 3, c = p * 3;
      let tx = path[b] - path[a], ty = path[b + 1] - path[a + 1], tz = path[b + 2] - path[a + 2];
      const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
      // First normal: the z axis made perpendicular to the tangent.
      let n1x = -tx * tz, n1y = -ty * tz, n1z = 1 - tz * tz;
      const nl = Math.hypot(n1x, n1y, n1z); n1x /= nl; n1y /= nl; n1z /= nl;
      const n2x = ty * n1z - tz * n1y, n2y = tz * n1x - tx * n1z, n2z = tx * n1y - ty * n1x;
      if (p > 0) u += Math.hypot(path[c] - path[c - 3], path[c + 1] - path[c - 2], path[c + 2] - path[c - 1]) * uScale;
      for (let k = 0; k <= radial; k++) {
        const v = base + p * ring + k;
        const nx = cosA[k] * n1x + sinA[k] * n2x, ny = cosA[k] * n1y + sinA[k] * n2y, nz = cosA[k] * n1z + sinA[k] * n2z;
        pos[v * 3] = path[c] + nx * r; pos[v * 3 + 1] = path[c + 1] + ny * r; pos[v * 3 + 2] = path[c + 2] + nz * r;
        nor[v * 3] = nx; nor[v * 3 + 1] = ny; nor[v * 3 + 2] = nz;
        axis[v * 3] = tx * 127; axis[v * 3 + 1] = ty * 127; axis[v * 3 + 2] = tz * 127;
        uv[v * 2] = u; uv[v * 2 + 1] = k / radial;
        // Strands deep in the fabric, and faces turned into it, receive less light.
        // Deep between the stitches little light gets in.
        const dz = smooth((pos[v * 3 + 2] - zLo) / (zHi - zLo));
        const ao = (0.1 + 0.9 * dz * Math.sqrt(dz)) * (0.6 + 0.4 * Math.max(0, nz));
        occ[v * 3] = occ[v * 3 + 1] = occ[v * 3 + 2] = ao;
      }
      if (p < P - 1) {
        for (let k = 0; k < radial; k++) {
          const q = base + p * ring + k;
          idx[ip++] = q; idx[ip++] = q + 1; idx[ip++] = q + ring;
          idx[ip++] = q + 1; idx[ip++] = q + ring + 1; idx[ip++] = q + ring;
        }
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute('aAxis', new THREE.BufferAttribute(axis, 3, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(occ, 3));
  geometry.setIndex(new THREE.BufferAttribute(idx, 1));
  return { geometry, paths, r, stitchLen, zMin: -(d + r), zMax: d * 1.3 + r };
}

// Short loose fibers standing off the fabric surface.
export function* buildHairs(knit, count, spec, seed = 5) {
  const rng = mulberry32(seed), SEG = 5;
  const pos = new Float32Array(count * SEG * 6), col = new Float32Array(count * SEG * 6);
  const c = new THREE.Color();
  let o = 0;
  for (let hq = 0; hq < count; hq++) {
    if (due()) yield;
    const path = knit.paths[Math.floor(rng() * knit.paths.length)];
    const p = Math.floor(rng() * (path.length / 3)) * 3;
    let dx = rng() * 2 - 1, dy = rng() * 2 - 1, dz = rng() * 1.2 - 0.1;
    const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    let x = path[p] + dx * knit.r * 0.9, y = path[p + 1] + dy * knit.r * 0.9, z = path[p + 2] + dz * knit.r * 0.9;
    const len = knit.r * (1 + 3 * rng()) / SEG;
    const rgb = spec.colors[pick(spec.cum, rng())].rgb;
    c.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).multiplyScalar(1.2);
    for (let s = 0; s < SEG; s++) {
      dx += (rng() - 0.5) * 1.3; dy += (rng() - 0.5) * 1.3; dz += (rng() - 0.62) * 0.7;
      const l = Math.hypot(dx, dy, dz) || 1;
      const nx = x + (dx / l) * len, ny = y + (dy / l) * len, nz = z + (dz / l) * len;
      pos.set([x, y, z, nx, ny, nz], o);
      col.set([c.r, c.g, c.b, c.r, c.g, c.b], o);
      o += 6; x = nx; y = ny; z = nz;
    }
  }
  return yield* hairGeometry(pos, col);
}
