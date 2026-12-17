// Stray fibers drawn at their true width. Each segment is a thin strip that
// faces the camera. A fiber narrower than a pixel is drawn one pixel wide and
// faded by the same ratio, so fuzz is crisp up close and a faint halo from afar.
import * as THREE from 'three';
import { due } from './config.js';

const VERT = /* glsl */ `
uniform vec2 uRes;
uniform float uWidth, uHalo;
attribute vec3 aOther;
attribute vec2 aSide;
attribute float aWide;
attribute vec3 color;
varying vec3 vCol;
varying float vA;
varying vec2 vEdge;
void main() {
  vec4 c = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vec4 o = projectionMatrix * modelViewMatrix * vec4(aOther, 1.0);
  vec2 d = (o.xy / o.w - c.xy / c.w) * uRes;
  float l = length(d);
  d = l > 1e-5 ? d / l : vec2(1.0, 0.0);
  // Drawn a little wider than the fiber, with a soft edge.
  float px = uWidth * aWide * (1.35 + 1.5 * uHalo) * projectionMatrix[1][1] * uRes.y * 0.5 / c.w;
  float w = max(px, 1.0);
  vEdge = vec2(aSide.x * aSide.y, w);
  vA = min(px, 1.0);
  c.xy += vec2(-d.y, d.x) * aSide.x * aSide.y * w / uRes * c.w;
  gl_Position = c;
  vCol = color;
}`;

const FRAG = /* glsl */ `
uniform float uOpacity, uHalo;
varying vec3 vCol;
varying float vA;
varying vec2 vEdge;
void main() {
  // A fiber is round: brightest along its middle, fading out at the sides.
  float soft = vEdge.y > 1.5 ? 1.0 - smoothstep(0.3, 1.0, abs(vEdge.x)) : 1.0;
  // With a halo the fiber is a soft core inside a faint, wider glow of fuzz.
  if (uHalo > 0.0 && vEdge.y > 1.5) {
    float x = abs(vEdge.x) * (1.0 + 1.1 * uHalo);
    soft = max(1.0 - smoothstep(0.3, 1.0, x), 0.3 * exp(-3.0 * vEdge.x * vEdge.x) * (1.0 - smoothstep(0.8, 1.0, abs(vEdge.x))));
  }
  gl_FragColor = vec4(vCol * (0.85 + 0.25 * soft), vA * uOpacity * soft);
  #include <colorspace_fragment>
}`;

export function hairMesh(opacity = 0.8, halo = 0) {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: 0.01 }, uOpacity: { value: opacity }, uHalo: { value: halo } },
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.frustumCulled = false;
  mesh.onBeforeRender = (renderer) => renderer.getDrawingBufferSize(material.uniforms.uRes.value);
  return mesh;
}

// pos, col: two points per segment (x, y, z each), as for line segments.
// `wide`, optional: relative thickness of each segment's fiber.
export function* hairGeometry(pos, col, wide) {
  const segs = pos.length / 6;
  const p = new Float32Array(segs * 12), o = new Float32Array(segs * 12), c = new Float32Array(segs * 12);
  const side = new Int8Array(segs * 8), idx = new Uint32Array(segs * 6), wd = new Float32Array(segs * 4);
  for (let s = 0; s < segs; s++) {
    if ((s & 511) === 0 && due()) yield;
    for (let v = 0; v < 4; v++) {
      const a = s * 6 + (v < 2 ? 0 : 3), b = s * 6 + (v < 2 ? 3 : 0), w = (s * 4 + v) * 3;
      p[w] = pos[a]; p[w + 1] = pos[a + 1]; p[w + 2] = pos[a + 2];
      o[w] = pos[b]; o[w + 1] = pos[b + 1]; o[w + 2] = pos[b + 2];
      c[w] = col[a]; c[w + 1] = col[a + 1]; c[w + 2] = col[a + 2];
      wd[s * 4 + v] = wide ? wide[s] : 1;
      side[(s * 4 + v) * 2] = v % 2 ? 1 : -1;
      side[(s * 4 + v) * 2 + 1] = v < 2 ? 1 : -1;
    }
    idx.set([s * 4, s * 4 + 1, s * 4 + 2, s * 4 + 1, s * 4 + 3, s * 4 + 2], s * 6);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setAttribute('aOther', new THREE.BufferAttribute(o, 3));
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 2));
  g.setAttribute('aWide', new THREE.BufferAttribute(wd, 1));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
