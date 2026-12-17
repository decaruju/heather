// Studio lighting shared by the ball, the swatch and the sweater: a warm key light
// that casts soft shadows, a cool fill from the other side, a rim light that
// grazes the surface, and a dim sky. Also the paper-like table they sit on.
import * as THREE from 'three';
import { mulberry32, clamp, LT, pitches, plyGeom } from './config.js';

export function studio(scene, { target, reach, keyDir, fillDir, rimDir, box, bias = -0.0004, normalBias = 0.01, soft = 5, key: keyPower = 2.1, sky = 0.95 }) {
  scene.add(new THREE.HemisphereLight(0xfffcf8, 0xd6cec2, sky));
  const place = (light, dir) => {
    light.position.copy(target).addScaledVector(new THREE.Vector3(...dir).normalize(), reach);
    light.target.position.copy(target);
    scene.add(light, light.target);
    return light;
  };
  const key = place(new THREE.DirectionalLight(0xfff6ea, keyPower), keyDir);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -box, right: box, top: box, bottom: -box, near: reach * 0.2, far: reach * 2.2 });
  key.shadow.bias = bias;
  key.shadow.normalBias = normalBias;
  key.shadow.radius = soft;
  key.shadow.intensity = 0.62;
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
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec4 uPly;
        attribute vec3 aAxis;
        varying vec3 vPlyAxis;
        varying vec2 vPlyUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPlyUv = uv;
        vPlyAxis = normalMatrix * aAxis;
        transformed += normal * uPly.z * (max(sin(3.14159265 * fract(uPly.x * uv.y + uPly.y * uv.x)), 0.0) - 0.7);`);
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
          float slope = uPly.w * 2.0 * cos(3.14159265 * plyPhase);
          vec3 plyAxis = normalize(vPlyAxis);
          normal = normalize(normal
            - cross(plyAxis, normal) * slope * uPly.x / 6.2831853
            - plyAxis * slope * uPly.y / ${LT.toFixed(1)});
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
