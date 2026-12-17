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
export function plyRelief(material, radius) {
  const uPly = { value: new THREE.Vector4(1, 0, 0, 0) };
  if (material) material.onBeforeCompile = (shader) => {
    shader.uniforms.uPly = uPly;
    shader.uniforms.uThick = { value: radius };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec4 uPly; uniform float uThick;
        attribute vec3 aAxis;
        varying vec3 vPlyAxis;
        varying vec2 vPlyUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPlyUv = uv;
        vPlyAxis = normalMatrix * aAxis;
        // Hand-spun yarn is never even: it swells and thins along its length.
        transformed += normal * (uPly.z * (max(sin(3.14159265 * fract(uPly.x * uv.y + uPly.y * uv.x)), 0.0) - 0.7)
          + uThick * (0.07 * sin(uv.x * 2.3 + uv.y * 0.0) + 0.05 * sin(uv.x * 5.9 + 1.7)));`);
    // Lean the normal with the slope of the relief, so each ply shades as a round lobe.
    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', `
        uniform vec4 uPly;
        varying vec3 vPlyAxis;
        varying vec2 vPlyUv;
        void main() {`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
        {
          float plyPhase = fract(uPly.x * vPlyUv.y + uPly.y * vPlyUv.x);
          float slope = uPly.w * 1.9 * cos(3.14159265 * plyPhase);
          vec3 plyAxis = normalize(vPlyAxis);
          normal = normalize(normal
            - cross(plyAxis, normal) * slope * uPly.x / 6.2831853
            - plyAxis * slope * uPly.y / ${LT.toFixed(1)});
        }`)
      // Fine detail that stays crisp however close the camera comes: single
      // fibers as thin light and dark streaks along the yarn, and a dark line
      // deep in each groove between plies.
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec2 fc = vPlyUv * vec2(9.0, 230.0);
          float row = floor(fc.y);
          float x = fc.x + fract(sin(row * 127.1) * 43758.5453) * 31.0;
          float a = fract(sin((floor(x) + row * 57.0) * 12.9898) * 43758.5453);
          float b = fract(sin((floor(x) + 1.0 + row * 57.0) * 12.9898) * 43758.5453);
          float fx = fract(x);
          float streak = mix(a, b, fx * fx * (3.0 - 2.0 * fx));
          float seen = clamp(1.0 - fwidth(fc.y) * 0.8, 0.0, 1.0);
          float round = sin(3.14159265 * fract(fc.y));
          diffuseColor.rgb *= 1.0 + seen * ((streak - 0.5) * 0.36 + (round - 0.64) * 0.22);
          float ridge = max(sin(3.14159265 * fract(uPly.x * vPlyUv.y + uPly.y * vPlyUv.x)), 0.0);
          diffuseColor.rgb *= 1.0 - 0.45 * uPly.w / 0.36 * (1.0 - smoothstep(0.0, 0.3, ridge));
        }`);
  };
  if (material) material.customProgramCacheKey = () => 'ply-relief';
  const set = (spec, around, along) => {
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
    const material = new THREE.MeshPhysicalMaterial({ ...props, roughness: 1, alphaToCoverage: true });
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uPly, uFuzz, uLayer, uThick: { value: radius } });
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>
          uniform vec4 uPly; uniform float uFuzz, uLayer, uThick;
          varying vec2 vPlyUv;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vPlyUv = uv;
          transformed += normal * (uFuzz * uLayer + uThick * (0.07 * sin(uv.x * 2.3 + uv.y * 0.0) + 0.05 * sin(uv.x * 5.9 + 1.7))
            + uPly.z * (max(sin(3.14159265 * fract(uPly.x * uv.y + uPly.y * uv.x)), 0.0) - 0.7));`);
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', `
          uniform float uLayer;
          varying vec2 vPlyUv;
          void main() {`)
        .replace('#include <map_fragment>', `#include <map_fragment>
          {
            vec2 fc = vPlyUv * vec2(16.0, 84.0);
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
            diffuseColor.rgb *= 1.15 + 0.35 * uLayer;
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
