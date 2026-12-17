// Studio lighting shared by the ball, the swatch and the sweater: a warm key light
// that casts soft shadows, a cool fill from the other side, a rim light that
// grazes the surface, and a dim sky. Also the paper-like table they sit on.
import * as THREE from 'three';
import { mulberry32 } from './config.js';

export function studio(scene, { target, reach, keyDir, fillDir, rimDir, box, bias = -0.0004, normalBias = 0.01, soft = 5 }) {
  scene.add(new THREE.HemisphereLight(0xfffcf8, 0xd6cec2, 0.95));
  const place = (light, dir) => {
    light.position.copy(target).addScaledVector(new THREE.Vector3(...dir).normalize(), reach);
    light.target.position.copy(target);
    scene.add(light, light.target);
    return light;
  };
  const key = place(new THREE.DirectionalLight(0xfff6ea, 2.1), keyDir);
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
