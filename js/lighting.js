// Studio lighting shared by the ball, the swatch and the sweater: a warm key light
// that casts soft shadows, a cool fill from the other side, a rim light that
// grazes the surface, and a dim sky. Also the paper-like table they sit on.
import * as THREE from 'three';
import { mulberry32, clamp, LT, pitches, plyGeom } from './config.js';

export function studio(scene, { target, reach, keyDir, fillDir, rimDir, box, bias = -0.0004, normalBias = 0.01, soft = 5, key: keyPower = 2.1, sky = 0.95, mapSize = 2048, shade = 0.62 }) {
  scene.add(new THREE.HemisphereLight(0xfffcf8, 0xd6cec2, sky));
  const place = (light, dir) => {
    light.position.copy(target).addScaledVector(new THREE.Vector3(...dir).normalize(), reach);
    light.target.position.copy(target);
    scene.add(light, light.target);
    return light;
  };
  const key = place(new THREE.DirectionalLight(0xfff6ea, keyPower), keyDir);
  key.castShadow = true;
  key.shadow.mapSize.set(mapSize, mapSize);
  Object.assign(key.shadow.camera, { left: -box, right: box, top: box, bottom: -box, near: reach * 0.2, far: reach * 2.2 });
  key.shadow.bias = bias;
  key.shadow.normalBias = normalBias;
  key.shadow.radius = soft;
  key.shadow.intensity = shade;
  place(new THREE.DirectionalLight(0xe4ebff, 0.5), fillDir);
  place(new THREE.DirectionalLight(0xffffff, 0.6), rimDir);
  return key;
}

// Gives a yarn tube the relief of its plies: the surface sinks into the grooves
// between plies, in step with the bands painted in the yarn texture.
// `radius` is the radius of the tube in the units of its geometry. The relief
// fades out where the mesh is too coarse to carry it: `around` is the number of
// vertices around the tube, `along` the distance between rings in yarn radii.
// Height of the ply relief at a point of the yarn surface, 0 in a groove and
// about 1 on the crest of a ply. No two plies are quite as plump as each other.
export const PLY_GLSL = /* glsl */ `
// Where a point sits across the plies. The twist is never quite even, so the
// plies run a little tighter here and looser there.
float plyPhase(vec2 uv, vec4 ply) {
  return ply.x * uv.y + ply.y * uv.x + 0.11 * sin(uv.x * 9.1 + 0.7) + 0.06 * sin(uv.x * 23.3 + 2.1);
}
float plyPlump(vec2 uv, vec4 ply) {
  float idx = mod(floor(plyPhase(uv, ply)), ply.x);
  return 0.72 + 0.56 * fract(sin(idx * 37.7 + 1.3) * 43758.5453);
}
float plyRidge(vec2 uv, vec4 ply) {
  return max(sin(3.14159265 * fract(plyPhase(uv, ply))), 0.0) * plyPlump(uv, ply);
}
// Hand-spun yarn is never even: it swells and thins, with a slub now and then.
float yarnSwell(float u) {
  float slub = max(sin(u * 1.3 + 0.4) * sin(u * 0.37 + 2.0), 0.0);
  return 0.11 * sin(u * 2.3) + 0.08 * sin(u * 5.9 + 1.7) + 0.045 * sin(u * 13.0 + 0.6) + 0.02 * sin(u * 31.0 + 2.2) + 0.24 * slub * slub * slub - 0.02;
}`;

// Fragment shaders only.
const STRAY_GLSL = /* glsl */ `
// One family of loose fibers lying across the yarn at an angle: returns how much
// of the pixel a fiber covers, and a random number that is the fiber's own.
float strayFiber(vec2 uv, float ang, float seed, out float rnd) {
  vec2 p = uv * vec2(16.0, 6.2831853);
  float c = cos(ang), s = sin(ang);
  vec2 q = vec2(c * p.x + s * p.y, c * p.y - s * p.x) * vec2(0.7, 8.0);
  float row = floor(q.y);
  q.x += fract(sin(row * 91.7 + seed) * 43758.5) * 7.0;
  rnd = fract(sin(dot(vec2(floor(q.x), row), vec2(12.9898, 78.233)) + seed) * 43758.5453);
  float along = fract(q.x);
  float bend = (fract(rnd * 57.31) - 0.5) * 0.6 * sin(6.2831853 * along + rnd * 9.0);
  float across = abs(fract(q.y) - 0.5 - bend);
  float fw = fwidth(q.y);
  return step(0.25, rnd) * sin(3.14159265 * along) * (1.0 - smoothstep(0.17 - fw, 0.17 + fw, across)) * clamp(1.0 - fw * 1.3, 0.0, 1.0);
}`;

export function plyRelief(material, radius) {
  const uPly = { value: new THREE.Vector4(1, 0, 0, 0) };
  const uPatch = { value: 0.6 };   // how patchy the colours are, from the Blend control
  if (material) material.onBeforeCompile = (shader) => {
    shader.uniforms.uPly = uPly;
    shader.uniforms.uPatch = uPatch;
    shader.uniforms.uThick = { value: radius };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec4 uPly; uniform float uThick;
        ${PLY_GLSL}
        attribute vec3 aAxis;
        varying vec3 vPlyAxis;
        varying vec2 vPlyUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPlyUv = uv;
        vPlyAxis = normalMatrix * aAxis;
        // Hand-spun yarn is never even: it swells and thins along its length.
        transformed += normal * (uPly.z * (plyRidge(uv, uPly) - 0.7)
          + uThick * yarnSwell(uv.x));`);
    // Lean the normal with the slope of the relief, so each ply shades as a round lobe.
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `
        uniform vec4 uPly;
        uniform float uPatch;
        ${PLY_GLSL}
        ${STRAY_GLSL}
        varying vec3 vPlyAxis;
        varying vec2 vPlyUv;
        float gFiberSlope = 0.0;
        float plyHash(vec2 v) { return fract(sin(dot(v, vec2(127.1, 311.7))) * 43758.5453); }
        void main() {`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        {
          float plyPhase = fract(uPly.x * vPlyUv.y + uPly.y * vPlyUv.x);
          float slope = uPly.w * 1.9 * cos(3.14159265 * plyPhase) * plyPlump(vPlyUv, uPly);
          vec3 plyAxis = normalize(vPlyAxis);
          // Each fiber is a tiny round ridge, so the strand has no smooth skin.
          normal -= cross(plyAxis, normal) * gFiberSlope;
          normal = normalize(normal
            - cross(plyAxis, normal) * slope * uPly.x / 6.2831853
            - plyAxis * slope * uPly.y / ${LT.toFixed(1)});
        }`)
      // Fine detail that stays crisp however close the camera comes: single
      // fibers as thin light and dark streaks along the yarn, and a dark line
      // deep in each groove between plies.
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 fc = vPlyUv * vec2(17.0, 230.0);
          // Wool has crimp: the fibers waver along their length.
          fc.y += 0.9 * sin(vPlyUv.x * 150.0 + vPlyUv.y * 37.0) + 0.6 * sin(vPlyUv.x * 61.0 - vPlyUv.y * 90.0) + 0.5 * sin(vPlyUv.x * 23.0 + vPlyUv.y * 17.0);
          float row = floor(fc.y);
          float x = fc.x + fract(sin(row * 127.1) * 43758.5453) * 31.0;
          float a = fract(sin((floor(x) + row * 57.0) * 12.9898) * 43758.5453);
          float b = fract(sin((floor(x) + 1.0 + row * 57.0) * 12.9898) * 43758.5453);
          float fx = fract(x);
          float streak = mix(a, b, fx * fx * (3.0 - 2.0 * fx));
          float seen = clamp(1.0 - fwidth(fc.y) * 0.8, 0.0, 1.0);
          float round = sin(3.14159265 * fract(fc.y));
          diffuseColor.rgb *= 1.0 + seen * ((streak - 0.5) * 0.44 + (round - 0.64) * 0.26);
          gFiberSlope = seen * 0.45 * cos(3.14159265 * fract(fc.y)) * (0.4 + streak);
          // Carded wool is never evenly mixed: broad soft patches run warmer and
          // brighter or cooler and darker, the more so the more colourful the blend.
          vec2 pc = vPlyUv * vec2(2.63, 3.0) + vec2(0.7 * sin(vPlyUv.x * 0.83), 0.0);
          vec2 pi = floor(pc), pf = fract(pc);
          pf = pf * pf * (3.0 - 2.0 * pf);
          #define PH(o) plyHash(vec2(pi.x + o.x, mod(pi.y + o.y, 3.0)))
          float pn = mix(mix(PH(vec2(0.0, 0.0)), PH(vec2(1.0, 0.0)), pf.x), mix(PH(vec2(0.0, 1.0)), PH(vec2(1.0, 1.0)), pf.x), pf.y);
          float hi = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
          float sat = (hi - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(hi, 0.001);
          vec3 tint = mix(vec3(0.8, 0.77, 1.05), vec3(1.25, 1.08, 0.8), smoothstep(0.25, 0.75, pn));
          // Seen from afar the patches blend into the yarn's overall colour.
          float near = uPatch * clamp(1.0 - fwidth(vPlyUv.y) * 14.0, 0.3, 1.0);
          diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.92 + 0.16 * pn), tint, clamp(sat * 1.6, 0.0, 1.0)), near);
          float ridge = plyRidge(vPlyUv, uPly);
          diffuseColor.rgb *= 1.0 - 0.82 * uPly.w / 0.36 * (1.0 - smoothstep(0.0, 0.58, ridge));
          // The surface is a tangle: fibers of the blend lie across the strand
          // every which way, each in its own colour.
          #ifdef USE_MAP
          for (int i = 0; i < 4; i++) {
            float fi = float(i), rnd;
            float cov = strayFiber(vPlyUv, 0.45 + fi * 0.8 - step(1.5, fi) * 3.3, fi * 17.0, rnd);
            if (cov > 0.01) {
              vec3 fcol = texture2D(map, vMapUv + vec2(rnd * 3.1, rnd * 0.71 + fi * 0.13)).rgb;
              float lum = dot(fcol, vec3(0.3, 0.6, 0.1));
              fcol = max(mix(vec3(lum), fcol, 1.4), 0.0) * (0.75 + 0.9 * fract(rnd * 31.7));
              diffuseColor.rgb = mix(diffuseColor.rgb, fcol, cov * 0.9);
            }
          }
          #endif
        }`);
  };
  if (material) material.customProgramCacheKey = () => 'ply-relief';
  const set = (spec, around, along) => {
    uPatch.value = 0.8 * spec.patch;
    const n = spec.n;
    if (n < 2) { uPly.value.set(1, 0, 0, 0); return; }
    const m = Math.max(1, Math.round((n * LT) / pitches(spec.tau).ply));
    const { rp } = plyGeom(n);
    const fine = clamp((around / n - 2) / 2, 0, 1) * clamp((LT / m / along - 2) / 1.5, 0, 1);
    const depth = Math.min(0.36, 0.5 * (1 - rp * Math.cos(Math.PI / n))) * fine;
    uPly.value.set(n, m, depth * radius, depth);
  };
  set.uniform = uPly;
  return set;
}

// A coat of fine fibers standing off a yarn tube: the same mesh drawn again in a
// few layers, each a little further out, keeping only thin streaks. Every streak
// is one fiber that lifts off the yarn and lies back down, so the strand gets a
// soft, hairy outline. `uPly` is the uniform of the relief the tube already has.
export function fuzzShells(mesh, props, uPly, radius, layers = 4) {
  const uFuzz = { value: 0 };
  const shells = [];
  for (let i = 0; i < layers; i++) {
    const uLayer = { value: (i + 1) / layers };
    // The first layer lies along the yarn, the others across it at their own angle.
    const uAng = { value: i === 0 ? 0 : (i % 2 ? 0.55 : -0.8) * (1 + 0.3 * i) };
    const material = new THREE.MeshPhysicalMaterial({ ...props, roughness: 1, alphaToCoverage: true });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uPly, uFuzz, uLayer, uAng, uThick: { value: radius } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform vec4 uPly; uniform float uFuzz, uLayer, uThick;
          ${PLY_GLSL}
          varying vec2 vPlyUv;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vPlyUv = uv;
          transformed += normal * (uFuzz * uLayer + uThick * yarnSwell(uv.x)
            + uPly.z * (plyRidge(uv, uPly) - 0.7));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `
          uniform float uLayer, uAng;
          varying vec2 vPlyUv;
          void main() {`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec2 fp = vPlyUv * vec2(16.0, 6.2831853);
            float ca = cos(uAng), sa = sin(uAng);
            vec2 fc = vec2(ca * fp.x + sa * fp.y, ca * fp.y - sa * fp.x) * vec2(1.0, 13.4);
            float row = floor(fc.y);
            fc.x += fract(sin(row * 91.7) * 43758.5) * 7.0;
            float rnd = fract(sin(dot(vec2(floor(fc.x), row), vec2(12.9898, 78.233))) * 43758.5453);
            float rnd2 = fract(rnd * 57.31);
            float along = fract(fc.x);
            float lift = rnd * sin(3.14159265 * along) * step(0.15, rnd2);
            float across = abs(fract(fc.y) - 0.5 - (rnd2 - 0.5) * 0.4 * sin(6.2831853 * along));
            float fw = fwidth(fc.y);
            float cover = smoothstep(uLayer * 0.9 - 0.1, uLayer * 0.9, lift) * (1.0 - smoothstep(0.15 - fw, 0.15 + fw, across));
            if (cover < 0.04) discard;
            diffuseColor.a = cover;
            // A fiber of the coat has its own colour from the blend, not that of the spot under it.
            #ifdef USE_MAP
              diffuseColor.rgb = texture2D(map, vMapUv + vec2(rnd * 3.1, rnd2 * 0.71)).rgb;
            #endif
            float lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
            diffuseColor.rgb = max(mix(vec3(lum), diffuseColor.rgb, 1.25), 0.0) * (1.05 + 0.5 * rnd2);
          }`);
    };
    material.customProgramCacheKey = () => 'fuzz-shell';
    const shell = new THREE.Mesh(mesh.geometry, material);
    shell.receiveShadow = mesh.receiveShadow;
    mesh.add(shell);
    shells.push(shell);
  }
  return {
    // Call after the tube changes or the recipe does. `shown` hides the coat when it would not be seen.
    update(spec) { uFuzz.value = radius * (0.04 + 0.17 * spec.fuzz); for (const sh of shells) sh.geometry = mesh.geometry; },
    show(on) { for (const sh of shells) sh.visible = on; },
  };
}

let paper = null;
export function tableMaterial(repeat) {
  if (!paper) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const ctx = c.getContext('2d'), img = ctx.createImageData(256, 256), rng = mulberry32(5);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 236 + rng() * 14 + (rng() < 0.03 ? -10 : 0);
      img.data[i] = v; img.data[i + 1] = v - 3; img.data[i + 2] = v - 9; img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    paper = new THREE.CanvasTexture(c);
    paper.wrapS = paper.wrapT = THREE.RepeatWrapping;
    paper.colorSpace = THREE.SRGBColorSpace;
  }
  const map = paper.clone();
  map.repeat.set(repeat, repeat);
  map.needsUpdate = true;
  return new THREE.MeshStandardMaterial({ map, roughness: 1 });
}
