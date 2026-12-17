// One 3D viewport: renderer, camera, orbit controls, render on demand.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';

export class View {
  constructor(el, { fov = 28, bg = '#ece7df', near = 0.1, far = 1000, shadows = false, dof = 0, contrast = 0 } = {}) {
    this.el = el;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.NoToneMapping;
    if (shadows) {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
    }
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(bg);
    this.camera = new THREE.PerspectiveCamera(fov, 1, near, far);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.addEventListener('change', () => this.invalidate());
    this.frame = null;
    this.frameDist = 1;
    this.onRender = [];   // called before each frame with how far in the camera is (1 = the starting view)
    if (dof) { this.lens = makeLens(dof); this.lens.contrast = contrast; }
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }

  // Keeps a box of w x h (world units, facing the camera) inside the viewport.
  setFrame(target, dir, w, h, limits = null) {
    if (limits) Object.assign(this.controls, limits);
    this.frame = { target: target.clone(), dir: dir.clone().normalize(), w, h };
    this.applyFrame();
  }

  applyFrame() {
    const f = this.frame;
    if (!f) return;
    const t = Math.tan((this.camera.fov * Math.PI) / 360);
    const dist = Math.max(f.h / 2 / t, f.w / 2 / (t * this.camera.aspect));
    this.camera.position.copy(f.target).addScaledVector(f.dir, dist);
    this.controls.target.copy(f.target);
    this.frameDist = dist;
    this.controls.minDistance = dist * 0.25;
    this.controls.maxDistance = dist * 1.6;
    this.controls.update();
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    if (this.lens) {
      const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      this.lens.target.setSize(size.x, size.y);
      this.lens.material.uniforms.uRes.value.copy(size);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.applyFrame();
    this.invalidate();
  }

  invalidate() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
  }

  render() {
    const r = this.renderer;
    const zoom = this.frameDist / this.camera.position.distanceTo(this.controls.target);
    for (const f of this.onRender) f(zoom);
    if (!this.lens) { r.render(this.scene, this.camera); return; }
    // Draw the scene off screen, then through the lens: sharp where the middle
    // of the picture is, softer in front of and behind that distance.
    const u = this.lens.material.uniforms;
    u.uNear.value = this.camera.near; u.uFar.value = this.camera.far;
    // As with a real lens, the closer the shot, the shallower the focus.
    u.uContrast.value = this.lens.contrast * Math.min(1, Math.max(0, (zoom - 1) / 2));
    u.uStrength.value = this.lens.strength * Math.min(1.6, Math.max(0.12, 0.12 + (zoom - 1) / 2));
    r.setRenderTarget(this.lens.target);
    r.render(this.scene, this.camera);
    r.setRenderTarget(null);
    r.render(this.lens.scene, this.lens.camera);
  }

  snapshot(filename) {
    this.render();
    this.renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
  }
}

// A camera lens with a shallow depth of field, as in a close-up photograph.
// It focuses on whatever is at the middle of the picture. `strength` sets how
// fast things blur away from that distance.
function makeLens(strength) {
  const target = new THREE.WebGLRenderTarget(4, 4, { samples: 4, type: THREE.HalfFloatType });
  target.depthTexture = new THREE.DepthTexture(4, 4);
  const material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      tColor: { value: target.texture }, tDepth: { value: target.depthTexture },
      uRes: { value: new THREE.Vector2(4, 4) }, uNear: { value: 0.1 }, uFar: { value: 1000 }, uStrength: { value: strength }, uContrast: { value: 0 },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D tColor; uniform sampler2D tDepth;
      uniform vec2 uRes; uniform float uNear, uFar, uStrength, uContrast;
      varying vec2 vUv;
      float dist(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        return uNear * uFar / (uFar - d * (uFar - uNear));
      }
      void main() {
        // Focus on the nearest thing around the middle of the picture.
        float focus = 1e9;
        for (int i = 0; i < 9; i++) {
          vec2 o = vec2(float(i - (i / 3) * 3) - 1.0, float(i / 3) - 1.0) * 0.035;
          focus = min(focus, dist(vec2(0.5) + o));
        }
        float maxR = 0.011 * uRes.y;
        float zc = dist(vUv);
        float cocC = min(maxR, uStrength * abs(zc - focus) / zc * uRes.y);
        vec3 sum = texture2D(tColor, vUv).rgb;
        float wsum = 1.0;
        if (cocC > 0.6) {
          float spin = 6.2831853 * fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
          for (int i = 1; i <= 40; i++) {
            float fi = float(i);
            float r = sqrt(fi / 40.0) * maxR, a = fi * 2.39996323 + spin;
            vec2 uv = vUv + vec2(cos(a), sin(a)) * r / uRes;
            float z = dist(uv);
            float coc = min(maxR, uStrength * abs(z - focus) / z * uRes.y);
            if (z > zc) coc = min(coc, cocC);   // what lies behind does not spill over what is in front
            float w = smoothstep(r - 1.0, r + 1.0, coc);
            sum += texture2D(tColor, uv).rgb * w;
            wsum += w;
          }
        }
        // A close-up photograph has more contrast than the eye sees: deepen the
        // shadows and lift the lights, the more so the closer the camera is.
        vec3 tone = pow(max(sum / wsum, 0.0), vec3(1.0 / 2.2));
        float lum = max(dot(tone, vec3(0.3, 0.59, 0.11)), 1e-4), pivot = 0.37, k = 1.0 + uContrast;
        // Brighter than white stays as it is (a power of a negative number is undefined).
        float bent = lum < pivot ? pivot * pow(lum / pivot, k) : lum < 1.0 ? 1.0 - (1.0 - pivot) * pow((1.0 - lum) / (1.0 - pivot), k) : lum;
        tone = tone * bent / lum;
        tone = clamp(mix(vec3(bent), tone, 1.0 + uContrast * (0.11 - 0.1 * smoothstep(0.3, 0.7, bent))), 0.0, 1.0);
        gl_FragColor = vec4(pow(tone, vec3(2.2)), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  scene.add(quad);
  return { target, material, scene, camera: new THREE.Camera(), strength };
}
