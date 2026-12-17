// Close-up of the yarn: every fiber is a camera-facing ribbon shaded as a thin cylinder.
import * as THREE from 'three';
import { plyGeom, pitches, fiberStats, mulberry32, pick, smoothstep } from './config.js';

const VERT = /* glsl */ `
attribute vec4 aTan;
attribute vec4 aCol;
attribute float aWid;
varying vec3 vCol; varying float vAo; varying float vSide;
varying vec3 vT; varying vec3 vS; varying vec3 vV; varying vec3 vNy;
vec3 srgb2lin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 t = normalize(normalMatrix * aTan.xyz);
  vec3 v = normalize(-mv.xyz);
  vec3 s = normalize(cross(t, v));
  float side = sign(aTan.w);
  mv.xyz += s * side * aWid * 0.5;
  vT = t; vS = s; vV = v; vSide = side;
  vNy = normalize(normalMatrix * vec3(0.0, position.yz + vec2(1e-5)));
  vCol = srgb2lin(aCol.rgb);
  vAo = aCol.a;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec3 uKey;
varying vec3 vCol; varying float vAo; varying float vSide;
varying vec3 vT; varying vec3 vS; varying vec3 vV; varying vec3 vNy;
void main() {
  vec3 T = normalize(vT), V = normalize(vV), S = normalize(vS);
  vec3 Nc = normalize(cross(S, T));
  if (dot(Nc, V) < 0.0) Nc = -Nc;
  float s = clamp(vSide, -1.0, 1.0);
  vec3 nf = normalize(S * s + Nc * sqrt(1.0 - s * s));
  vec3 L = normalize((viewMatrix * vec4(uKey, 0.0)).xyz);
  vec3 Ny = normalize(vNy);
  float wrap = clamp((dot(Ny, L) + 0.4) / 1.4, 0.0, 1.0);
  float fib = dot(nf, L) * 0.5 + 0.5;
  float tl = dot(T, L);
  float kk = sqrt(max(0.0, 1.0 - tl * tl));
  float diff = wrap * mix(0.7, 1.0, fib) * mix(0.8, 1.0, kk);
  vec3 H = normalize(L + V);
  float th = dot(T, H);
  float spec = pow(sqrt(max(0.0, 1.0 - th * th)), 70.0) * 0.09 * wrap;
  float amb = 0.3 + 0.08 * Ny.y;
  vec3 col = (vCol * (amb + diff * 0.78) + spec) * vAo;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function yarnMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
    uniforms: { uKey: { value: new THREE.Vector3(-0.45, 0.75, 0.6).normalize() } },
  });
}

export function buildYarn(spec, { maxFibers = 7000, points = 120, L = 22 } = {}) {
  const rng = mulberry32(11);
  const { n, tau, fuzz, colors, cum, avg } = spec;
  const { a, rp } = plyGeom(n);
  const { N, wf } = fiberStats(spec, maxFibers);
  const { ply: Pp, single: Ps } = pitches(tau);
  const kp = n > 1 ? (2 * Math.PI) / Pp : 0;
  const ks = n > 1 ? -1.3 * kp : (2 * Math.PI) / Ps;
  const Nf = Math.round(fuzz * N * 0.07), Pf = 28;

  const totalPts = (N + n) * points + Nf * Pf;
  const pos = new Float32Array(totalPts * 6);
  const tan = new Int8Array(totalPts * 8);
  const col = new Uint8Array(totalPts * 8);
  const wid = new Float32Array(totalPts * 2);
  const idx = new Uint32Array(((N + n) * (points - 1) + Nf * (Pf - 1)) * 6);
  let vp = 0, ip = 0;

  const px = new Float32Array(points), py = new Float32Array(points), pz = new Float32Array(points);
  const ao = new Float32Array(points);

  const emit = (P, r, g, b, width) => {
    for (let i = 0; i < P; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(P - 1, i + 1);
      let tx = px[i1] - px[i0], ty = py[i1] - py[i0], tz = pz[i1] - pz[i0];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      const av = Math.round(ao[i] * 255);
      for (let s = 0; s < 2; s++) {
        const v = vp + i * 2 + s;
        pos[v * 3] = px[i]; pos[v * 3 + 1] = py[i]; pos[v * 3 + 2] = pz[i];
        tan[v * 4] = tx * 127; tan[v * 4 + 1] = ty * 127; tan[v * 4 + 2] = tz * 127;
        tan[v * 4 + 3] = s ? 127 : -127;
        col[v * 4] = r; col[v * 4 + 1] = g; col[v * 4 + 2] = b; col[v * 4 + 3] = av;
        wid[v] = width;
      }
      if (i < P - 1) {
        const q = vp + i * 2;
        idx[ip++] = q; idx[ip++] = q + 1; idx[ip++] = q + 2;
        idx[ip++] = q + 1; idx[ip++] = q + 3; idx[ip++] = q + 2;
      }
    }
    vp += P * 2;
  };

  const fiberColor = (u) => {
    const c = colors[pick(cum, u)].rgb, j = 0.9 + 0.2 * rng();
    return [Math.min(255, c[0] * j), Math.min(255, c[1] * j), Math.min(255, c[2] * j)];
  };

  // Dark cores stop light from showing through the plies.
  for (let p = 0; p < n; p++) {
    const th0 = (2 * Math.PI * p) / n;
    for (let i = 0; i < points; i++) {
      const x = -L / 2 + (L * i) / (points - 1), th = th0 + kp * x;
      px[i] = x; py[i] = rp * Math.cos(th); pz[i] = rp * Math.sin(th); ao[i] = 1;
    }
    emit(points, avg[0] * 0.3, avg[1] * 0.3, avg[2] * 0.3, a * 0.9);
  }

  for (let f = 0; f < N; f++) {
    const th0 = (2 * Math.PI * (f % n)) / n;
    const loose = 1 + fuzz * 0.22 * rng() ** 3;
    const rho0 = a * Math.sqrt(0.2 + 0.8 * rng()) * loose;
    const phi0 = rng() * 2 * Math.PI;
    const km = (2 * Math.PI) / (3 + 5 * rng()), pm = rng() * 6.283;
    const a1 = 0.012 + 0.03 * rng() + fuzz * 0.02, k1 = 6.283 / (0.7 + rng()), p1 = rng() * 6.283;
    const a2 = 0.012 + 0.03 * rng() + fuzz * 0.02, k2 = 6.283 / (0.7 + rng()), p2 = rng() * 6.283;
    const c = fiberColor((f + 0.5) / N);
    for (let i = 0; i < points; i++) {
      const x = -L / 2 + (L * i) / (points - 1);
      const th = th0 + kp * x, ph = phi0 + ks * x;
      const rho = Math.min(rho0 * (1 + 0.15 * Math.sin(km * x + pm)), a * 1.25);
      const ct = Math.cos(th), st = Math.sin(th);
      const oy = rho * Math.cos(ph), oz = rho * Math.sin(ph);
      px[i] = x;
      py[i] = rp * ct + oy * ct - oz * st + a1 * Math.sin(k1 * x + p1);
      pz[i] = rp * st + oy * st + oz * ct + a2 * Math.sin(k2 * x + p2);
      ao[i] = n > 1
        ? 0.36 + 0.64 * smoothstep(-0.5, 0.8, (Math.cos(ph) * rho) / a)
        : 0.5 + 0.5 * smoothstep(0.45, 1, rho / a);
    }
    emit(points, c[0], c[1], c[2], wf);
  }

  // Fly-away fibers leave the surface and form the halo.
  for (let f = 0; f < Nf; f++) {
    const th0 = (2 * Math.PI * Math.floor(rng() * n)) / n;
    const x0 = (rng() - 0.5) * L, len = 0.6 + 1.6 * rng(), dir = rng() < 0.5 ? -1 : 1;
    const phi0 = n > 1 ? (rng() - 0.5) * 2.4 : rng() * 6.283;
    const ext = (0.2 + 1.1 * rng() ** 2) * (0.3 + fuzz);
    const swirl = (rng() - 0.5) * 2;
    const a1 = 0.03 + 0.05 * rng(), k1 = 6.283 / (0.5 + rng()), p1 = rng() * 6.283;
    const a2 = 0.03 + 0.05 * rng(), k2 = 6.283 / (0.5 + rng()), p2 = rng() * 6.283;
    const c = fiberColor(rng());
    for (let i = 0; i < Pf; i++) {
      const s = i / (Pf - 1), x = x0 + dir * s * len;
      const th = th0 + kp * x, ph = phi0 + ks * (x - x0) * (1 - s) + swirl * s;
      const rho = a * (1 + ext * Math.pow(s, 1.5));
      const ct = Math.cos(th), st = Math.sin(th);
      const oy = rho * Math.cos(ph), oz = rho * Math.sin(ph), cr = 1 + 3 * s;
      px[i] = x;
      py[i] = rp * ct + oy * ct - oz * st + a1 * cr * Math.sin(k1 * x + p1);
      pz[i] = rp * st + oy * st + oz * ct + a2 * cr * Math.sin(k2 * x + p2);
      ao[i] = 1;
    }
    emit(Pf, c[0], c[1], c[2], wf * 0.85);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aTan', new THREE.BufferAttribute(tan, 4, true));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
  g.setAttribute('aWid', new THREE.BufferAttribute(wid, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), L);
  return { geometry: g, fibers: N + Nf };
}
