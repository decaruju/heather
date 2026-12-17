// Close-up of the yarn: every fiber is a camera-facing ribbon shaded as a thin,
// scaly, slightly translucent cylinder.
import * as THREE from 'three';
import { plyGeom, pitches, fiberStats, mulberry32, pick, smoothstep, due } from './config.js';

const NOISE = /* glsl */ `
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float vnoise(float x) { float i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(hash(i), hash(i + 1.0), f); }`;

const VERT = /* glsl */ `
attribute vec4 aTan;
attribute vec4 aCol;
attribute vec2 aWid;
uniform vec3 uKey;
uniform float uN, uRp, uA, uKp;
varying vec3 vCol; varying float vAo; varying float vSide; varying float vLit; varying float vAlong; varying float vId;
varying vec3 vT; varying vec3 vS; varying vec3 vV; varying vec3 vNy;
${NOISE}
vec3 srgb2lin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 t = normalize(normalMatrix * aTan.xyz);
  vec3 v = normalize(-mv.xyz);
  vec3 s = normalize(cross(t, v));
  float side = sign(aTan.w);
  // No two fibers are alike: the thickness wanders along each one.
  float w = aWid.x * (0.82 + 0.36 * vnoise(position.x * 0.5 + aWid.y * 37.0));
  mv.xyz += s * side * w * 0.5;

  // Light is absorbed on its way through the plies. Each ply is a disc in the
  // cross-section of the yarn; the length of the path from this fiber towards
  // the light inside those discs gives how much light is left.
  vec2 d = uKey.yz;
  float slant = max(length(d), 0.3);
  d = normalize(d);
  float path = 0.0;
  for (int i = 0; i < 8; i++) {
    if (float(i) >= uN) break;
    float th = 6.2831853 * float(i) / uN + uKp * position.x;
    vec2 oc = position.yz - uRp * vec2(cos(th), sin(th));
    float b = dot(oc, d), disc = b * b - dot(oc, oc) + uA * uA;
    if (disc > 0.0) { float q = sqrt(disc); path += max(0.0, (q - b) - max(-b - q, 0.0)); }
  }
  vLit = exp(-1.5 * path / slant);

  vT = t; vS = s; vV = v; vSide = side;
  vNy = normalize(normalMatrix * vec3(0.0, position.yz + vec2(1e-5)));
  vCol = srgb2lin(aCol.rgb);
  vAo = aCol.a;
  vAlong = position.x;
  vId = aWid.y;
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform vec3 uKey; uniform vec3 uFill; uniform float uScale;
varying vec3 vCol; varying float vAo; varying float vSide; varying float vLit; varying float vAlong; varying float vId;
varying vec3 vT; varying vec3 vS; varying vec3 vV; varying vec3 vNy;
${NOISE}
float sinTo(vec3 t, vec3 d) { float c = dot(t, d); return sqrt(max(0.0, 1.0 - c * c)); }
void main() {
  vec3 T = normalize(vT), V = normalize(vV), S = normalize(vS);
  vec3 Nc = normalize(cross(S, T));
  if (dot(Nc, V) < 0.0) Nc = -Nc;
  float s = clamp(vSide, -1.0, 1.0);
  vec3 nf = normalize(S * s + Nc * sqrt(1.0 - s * s));   // the fiber as a thin cylinder

  // Surface of an animal hair: a straight shaft covered in cuticle scales. Each
  // scale edge is a faint, slightly curved line across the fiber, at uneven
  // intervals. Nothing spirals: the pattern is symmetric about the fiber's axis.
  // It fades out when smaller than a pixel.
  float along = vAlong * uScale;
  float sc = along + 0.45 * vnoise(along * 0.6 + vId * 53.0) - 0.16 * s * s + vId * 17.3;
  float seen = clamp(1.0 - fwidth(sc) * 1.3, 0.0, 1.0);
  float saw = fract(sc);
  float edge = 1.0 - smoothstep(0.0, 0.14, saw);
  float tone = 0.9 + 0.2 * vnoise(vAlong * 0.9 + vId * 11.0);
  vec3 albedo = vCol * tone * (1.0 - 0.13 * edge * seen);
  vec3 Ts = normalize(T + nf * (saw - 0.5) * 0.1 * seen);

  vec3 L = normalize((viewMatrix * vec4(uKey, 0.0)).xyz);
  vec3 Lf = normalize((viewMatrix * vec4(uFill, 0.0)).xyz);
  vec3 H = normalize(L + V);
  // Wool is matte: almost all diffuse, with only a trace of glint off the scales
  // and a faint coloured sheen from light that went through the fiber and back.
  float diff = mix(sinTo(T, L), 1.0, 0.25) * clamp(0.55 + 0.45 * dot(nf, L), 0.0, 1.0);
  float glint = pow(sinTo(normalize(Ts - nf * 0.1), H), 40.0) * 0.012;
  float sheen = pow(sinTo(normalize(Ts + nf * 0.14), H), 14.0) * 0.05;
  // Light from behind passes through thin fibers and makes loose ones glow.
  float through = pow(clamp(dot(V, -L), 0.0, 1.0), 3.0) * 0.12;
  vec3 keyCol = vec3(1.0, 0.97, 0.93) * 0.95;
  vec3 col = (albedo * (diff * 0.95 + sheen + through) + glint) * keyCol * vLit;
  col += albedo * sinTo(T, Lf) * 0.16 * vec3(0.87, 0.91, 1.0) * mix(1.0, vAo, 0.6) * (0.4 + 0.6 * vLit);
  vec3 Ny = normalize(vNy);
  col += albedo * (0.23 + 0.09 * Ny.y) * vAo;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function yarnMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
    uniforms: {
      uKey: { value: KEY }, uFill: { value: new THREE.Vector3(0.65, 0.15, 0.7).normalize() },
      uN: { value: 1 }, uRp: { value: 0 }, uA: { value: 1 }, uKp: { value: 0 }, uScale: { value: 30 },
    },
  });
}

const KEY = new THREE.Vector3(-0.45, 0.75, 0.6).normalize();

// The soft shadow the strand throws on the surface below it.
export function yarnGround(bg, depth = 1.9) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.ShaderMaterial({
    uniforms: { uBg: { value: new THREE.Color(bg) }, uZ: { value: (-depth * KEY.z) / KEY.y } },
    vertexShader: 'varying vec3 vP; void main() { vP = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }',
    fragmentShader: `uniform vec3 uBg; uniform float uZ; varying vec3 vP;
      void main() { float d = (vP.z - uZ) / 1.25; gl_FragColor = vec4(uBg * (1.0 - 0.3 * exp(-d * d)), 1.0);
      #include <colorspace_fragment>
      }`,
  }));
  m.rotation.x = -Math.PI / 2;
  m.position.y = -depth;
  return m;
}

export function* buildYarn(spec, { maxFibers = 7000, points = 170, L = 34 } = {}) {
  const rng = mulberry32(11);
  const { n, tau, fuzz, colors, cum, avg } = spec;
  const { a, rp } = plyGeom(n);
  const { N, wf } = fiberStats(spec, maxFibers);
  const { ply: Pp, single: Ps } = pitches(tau);
  const kp = n > 1 ? (2 * Math.PI) / Pp : 0;
  const ks = n > 1 ? -1.3 * kp : (2 * Math.PI) / Ps;
  const Nf = Math.round((0.08 + fuzz) * N * 0.45), Pf = 34;

  const totalPts = (N + n) * points + Nf * Pf;
  const pos = new Float32Array(totalPts * 6);
  const tan = new Int8Array(totalPts * 8);
  const col = new Uint8Array(totalPts * 8);
  const wid = new Float32Array(totalPts * 4);
  const idx = new Uint32Array(((N + n) * (points - 1) + Nf * (Pf - 1)) * 6);
  let vp = 0, ip = 0, fid = 0.137;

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
        wid[v * 2] = width; wid[v * 2 + 1] = fid;
      }
      if (i < P - 1) {
        const q = vp + i * 2;
        idx[ip++] = q; idx[ip++] = q + 1; idx[ip++] = q + 2;
        idx[ip++] = q + 1; idx[ip++] = q + 3; idx[ip++] = q + 2;
      }
    }
    vp += P * 2;
    fid = (fid + 0.618034) % 1;
  };

  // Packed among others, a fiber takes on some of the colour around it (k);
  // a fly-away keeps its own.
  const fiberColor = (u, k = 0) => {
    const c = colors[pick(cum, u)].rgb, j = 0.9 + 0.2 * rng();
    return [0, 1, 2].map((i) => Math.min(255, (c[i] * (1 - k) + avg[i] * k) * j));
  };

  // The body of each ply, under the fibers drawn one by one: gaps between
  // them show more wool, not a hole.
  for (let p = 0; p < n; p++) {
    const th0 = (2 * Math.PI * p) / n;
    for (let i = 0; i < points; i++) {
      const x = -L / 2 + (L * i) / (points - 1), th = th0 + kp * x;
      px[i] = x; py[i] = rp * Math.cos(th); pz[i] = rp * Math.sin(th); ao[i] = 1;
    }
    emit(points, avg[0] * 0.62, avg[1] * 0.62, avg[2] * 0.62, a * 1.8);
  }

  for (let f = 0; f < N; f++) {
    if (due()) yield;
    const th0 = (2 * Math.PI * (f % n)) / n;
    const loose = 1 + fuzz * 0.16 * rng() ** 3;
    // Only fibers near the surface of a ply can be seen, so they all go there.
    const rho0 = a * (0.84 + 0.16 * Math.sqrt(rng())) * loose;
    const phi0 = rng() * 2 * Math.PI;
    const km = (2 * Math.PI) / (3 + 5 * rng()), pm = rng() * 6.283;
    const a1 = 0.01 + 0.025 * rng() + fuzz * 0.02, k1 = 6.283 / (1.7 + 1.6 * rng()), p1 = rng() * 6.283;
    const a2 = 0.01 + 0.025 * rng() + fuzz * 0.02, k2 = 6.283 / (1.7 + 1.6 * rng()), p2 = rng() * 6.283;
    const c = fiberColor((f + 0.5) / N, 0.2);
    // Fibers are not combed dead parallel: each winds at its own rate and crosses its neighbours.
    const ksf = ks * (0.55 + 0.9 * rng());
    for (let i = 0; i < points; i++) {
      const x = -L / 2 + (L * i) / (points - 1);
      const th = th0 + kp * x, ph = phi0 + ksf * x;
      const rho = Math.min(rho0 * (1 + 0.1 * Math.sin(km * x + pm)), a * 1.15);
      const ct = Math.cos(th), st = Math.sin(th);
      const oy = rho * Math.cos(ph), oz = rho * Math.sin(ph);
      px[i] = x;
      py[i] = rp * ct + oy * ct - oz * st + a1 * Math.sin(k1 * x + p1);
      pz[i] = rp * st + oy * st + oz * ct + a2 * Math.sin(k2 * x + p2);
      ao[i] = n > 1
        ? 0.42 + 0.58 * smoothstep(-0.5, 0.8, (Math.cos(ph) * rho) / a)
        : 0.5 + 0.5 * smoothstep(0.45, 1, rho / a);
    }
    emit(points, c[0], c[1], c[2], wf);
  }

  // Fly-away fibers leave the surface and form the halo.
  for (let f = 0; f < Nf; f++) {
    if (due()) yield;
    const th0 = (2 * Math.PI * Math.floor(rng() * n)) / n;
    // Most are short fuzz that barely leaves the surface; a few reach far out.
    const far = rng() < 0.2;
    const x0 = (rng() - 0.5) * L, len = far ? 0.6 + 1.6 * rng() : 0.3 + 0.9 * rng(), dir = rng() < 0.5 ? -1 : 1;
    const phi0 = n > 1 ? (rng() - 0.5) * 2.4 : rng() * 6.283;
    const ext = (far ? 0.2 + 1.1 * rng() ** 2 : 0.03 + 0.14 * rng()) * (0.3 + fuzz);
    const swirl = (rng() - 0.5) * (far ? 2 : 3.5);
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
    emit(Pf, c[0], c[1], c[2], wf * 0.6);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aTan', new THREE.BufferAttribute(tan, 4, true));
  g.setAttribute('aCol', new THREE.BufferAttribute(col, 4, true));
  g.setAttribute('aWid', new THREE.BufferAttribute(wid, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), L);
  return { geometry: g, fibers: N + Nf, uniforms: { uN: n, uRp: rp, uA: a * 1.03, uKp: kp, uScale: 1 / (wf * 1.6) } };
}
