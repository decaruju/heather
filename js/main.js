import * as THREE from 'three';
import { WEIGHTS, PLIES, ROW_RATIO, makeSpec, clamp, inSlices } from './config.js';
import { paintYarn, TW, TH } from './texture.js';
import { buildYarn, yarnMaterial, yarnGround } from './yarn.js';
import { View } from './view.js';
import { Swatch } from './swatch.js';
import { Sweater } from './sweater.js';
import { Ball } from './ball.js';

const MAX_FIBERS = 8;
const STORE = 'heather.saved';

const PRESETS = [
  { name: 'Storm', f: '2f4460-48_49648a-25_8aa0b8-15_1c2433-12', p: 3, w: 'worsted', t: 55, z: 35 },
  { name: 'Oatmeal', f: 'e6dcc8-60_c9b79a-24_8f7d66-11_f6f1e7-5', p: 2, w: 'aran', t: 40, z: 50 },
  { name: 'Charcoal', f: '2e2f33-55_4b4d52-25_8a8c90-14_d5d6d8-6', p: 4, w: 'dk', t: 60, z: 25 },
  { name: 'Forest', f: '23402e-48_3d6145-25_7c8f4e-12_16241b-9_c9b458-6', p: 3, w: 'worsted', t: 50, z: 40 },
  { name: 'Rose', f: 'b5687a-45_d59aa6-25_8d4a63-15_e9d6d2-10_6f6a8a-5', p: 2, w: 'fingering', t: 55, z: 30 },
  { name: 'Ember', f: 'a33a22-45_c9632b-25_6e2418-15_e0a13c-10_3c3a52-5', p: 3, w: 'aran', t: 50, z: 45 },
  { name: 'Rust heather', f: 'b5362a-30_d0602a-22_7a2a3a-12_7a78b8-15_e8a840-11_d8707a-10', p: 2, w: 'dk', t: 68, z: 70, b: 58 },
  { name: 'Moor', f: '6a4c7d-40_8f6fa0-25_3f3350-15_b9a2c4-10_5d7a5a-10', p: 1, w: 'bulky', t: 35, z: 60 },
  { name: 'Sea glass', f: '7fb3a6-40_a9cfc4-25_4d8a86-20_e3efe6-10_3f5f73-5', p: 4, w: 'sport', t: 60, z: 20 },
];

// ---------- state and its text form (used for the URL, presets and saved yarns)

function decode(q) {
  const get = (k) => q[k];
  const fibers = String(get('f') || '').split('_').map((s) => {
    const m = /^([0-9a-f]{6})-(\d+(?:\.\d+)?)$/i.exec(s);
    return m ? { color: '#' + m[1].toLowerCase(), pct: parseFloat(m[2]) } : null;
  }).filter(Boolean).slice(0, MAX_FIBERS);
  if (!fibers.length) return null;
  const total = fibers.reduce((s, f) => s + f.pct, 0);
  if (total <= 0) fibers.forEach((f) => { f.pct = 100 / fibers.length; });
  else fibers.forEach((f) => { f.pct = (f.pct * 100) / total; });
  const ply = PLIES.includes(+get('p')) ? +get('p') : 3;
  const weight = WEIGHTS.some((w) => w.id === get('w')) ? get('w') : 'worsted';
  const num = (v, d) => (Number.isFinite(+v) && v !== undefined && v !== '' ? clamp(Math.round(+v), 0, 100) : d);
  return { fibers, ply, weight, twist: num(get('t'), 50), fuzz: num(get('z'), 35), blend: num(get('b'), 50) };
}

function encode(s) {
  const f = s.fibers.map((x) => `${x.color.slice(1)}-${Math.round(x.pct * 10) / 10}`).join('_');
  return `f=${f}&p=${s.ply}&w=${s.weight}&t=${s.twist}&z=${s.fuzz}&b=${s.blend}`;
}

function fromHash(hash) {
  const q = {};
  for (const part of hash.replace(/^#/, '').split('&')) {
    const i = part.indexOf('=');
    if (i > 0) q[part.slice(0, i)] = decodeURIComponent(part.slice(i + 1));
  }
  return decode(q);
}

let state = fromHash(location.hash) || decode(PRESETS[0]);

// ---------- percentages that always total 100

function setPct(i, v) {
  const fibers = state.fibers;
  if (fibers.length === 1) { fibers[0].pct = 100; return; }
  v = clamp(v, 0, 100);
  const others = fibers.filter((_, k) => k !== i);
  const sum = others.reduce((s, f) => s + f.pct, 0);
  fibers[i].pct = v;
  for (const f of others) f.pct = sum > 1e-6 ? (f.pct * (100 - v)) / sum : (100 - v) / others.length;
}

// Whole-number percentages that still add up to 100.
function rounded() {
  const base = state.fibers.map((f) => Math.floor(f.pct));
  let left = 100 - base.reduce((s, v) => s + v, 0);
  const order = state.fibers.map((f, i) => [f.pct - base[i], i]).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (left-- <= 0) break; base[i]++; }
  return base;
}

// ---------- interface

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

function swatchDot(fibersText) {
  const parts = fibersText.split('_').map((s) => s.split('-'));
  const total = parts.reduce((s, p) => s + +p[1], 0);
  let acc = 0;
  const stops = parts.map(([c, p]) => {
    const a = (acc / total) * 100; acc += +p;
    return `#${c} ${a}% ${(acc / total) * 100}%`;
  });
  return el('i', { style: `background: conic-gradient(${stops.join(',')})` });
}

function load(text) {
  const q = Object.fromEntries(text.split('&').map((p) => p.split('=')));
  const s = decode(q);
  if (!s) return;
  state = s;
  renderAll();
  schedule();
}

function renderPresets() {
  $('presets').replaceChildren(...PRESETS.map((p) => {
    const b = el('button', { className: 'chip', type: 'button' }, swatchDot(p.f), p.name);
    b.onclick = () => load(`f=${p.f}&p=${p.p}&w=${p.w}&t=${p.t}&z=${p.z}&b=${p.b ?? 50}`);
    return b;
  }));
}

function readSaved() {
  try { const v = JSON.parse(localStorage.getItem(STORE)); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeSaved(list) {
  try { localStorage.setItem(STORE, JSON.stringify(list)); } catch { /* storage unavailable */ }
}
function renderSaved() {
  const list = readSaved();
  $('saved').replaceChildren(...list.map((s, i) => {
    const fText = (/f=([^&]*)/.exec(s.recipe) || [])[1] || '';
    const del = el('button', { className: 'del', type: 'button', title: 'Delete', textContent: '×' });
    del.onclick = (e) => { e.stopPropagation(); const l = readSaved(); l.splice(i, 1); writeSaved(l); renderSaved(); };
    const b = el('span', { className: 'chip', role: 'button', tabIndex: 0 }, swatchDot(fText), s.name, del);
    b.onclick = () => load(s.recipe);
    b.onkeydown = (e) => { if (e.key === 'Enter') load(s.recipe); };
    return b;
  }));
}

function renderFibers() {
  const one = state.fibers.length === 1;
  $('fibers').replaceChildren(...state.fibers.map((f, i) => {
    const color = el('input', { type: 'color', value: f.color, title: 'Fiber colour' });
    const hex = el('input', { type: 'text', className: 'hex', value: f.color, maxLength: 7, spellcheck: false });
    hex.setAttribute('aria-label', 'Hex colour');
    const range = el('input', { type: 'range', min: 0, max: 100, step: 1, value: f.pct });
    range.setAttribute('aria-label', 'Percentage');
    const del = el('button', { className: 'del', type: 'button', title: 'Remove fiber', textContent: '×', disabled: one });
    color.oninput = () => { f.color = color.value; hex.value = f.color; hex.classList.remove('bad'); syncFibers(); schedule(); };
    hex.oninput = () => {
      const m = /^#?([0-9a-f]{6})$/i.exec(hex.value.trim());
      hex.classList.toggle('bad', !m);
      if (m) { f.color = '#' + m[1].toLowerCase(); color.value = f.color; syncFibers(); schedule(); }
    };
    range.oninput = () => { setPct(i, +range.value); syncFibers(range); schedule(); };
    del.onclick = () => {
      state.fibers.splice(i, 1);
      const sum = state.fibers.reduce((s, x) => s + x.pct, 0);
      state.fibers.forEach((x) => { x.pct = sum > 0 ? (x.pct * 100) / sum : 100 / state.fibers.length; });
      renderFibers(); schedule();
    };
    return el('div', { className: 'fiber' }, color, hex, range, el('output'), del);
  }));
  $('addFiber').disabled = state.fibers.length >= MAX_FIBERS;
  syncFibers();
}

// Updates the numbers and the bar without rebuilding the rows (keeps the active drag).
function syncFibers(active) {
  const pct = rounded();
  [...$('fibers').children].forEach((row, i) => {
    const range = row.querySelector('input[type=range]');
    if (range !== active) range.value = state.fibers[i].pct;
    row.querySelector('output').textContent = pct[i] + '%';
  });
  $('blendBar').replaceChildren(...state.fibers.map((f) => el('span', { style: `flex:${f.pct} 0 0;background:${f.color}` })));
}

function renderSeg(id, items, current, onPick) {
  $(id).replaceChildren(...items.map(([value, label]) => {
    const b = el('button', { type: 'button', textContent: label });
    b.setAttribute('aria-pressed', String(value === current));
    b.onclick = () => onPick(value);
    return b;
  }));
}

function renderYarnControls() {
  renderSeg('ply', PLIES.map((p) => [p, p === 1 ? 'Single' : String(p)]), state.ply, (v) => { state.ply = v; renderYarnControls(); schedule(); });
  renderSeg('weight', WEIGHTS.map((w) => [w.id, w.name]), state.weight, (v) => { state.weight = v; renderYarnControls(); schedule(); });
  $('twist').value = state.twist; $('twistOut').textContent = state.twist;
  $('fuzz').value = state.fuzz; $('fuzzOut').textContent = state.fuzz;
  $('blend').value = state.blend; $('blendOut').textContent = state.blend;
}

function renderAll() { renderFibers(); renderYarnControls(); }

$('twist').oninput = (e) => { state.twist = +e.target.value; $('twistOut').textContent = state.twist; schedule(); };
$('fuzz').oninput = (e) => { state.fuzz = +e.target.value; $('fuzzOut').textContent = state.fuzz; schedule(); };
$('blend').oninput = (e) => { state.blend = +e.target.value; $('blendOut').textContent = state.blend; schedule(); };

$('addFiber').onclick = () => {
  if (state.fibers.length >= MAX_FIBERS) return;
  const share = 100 / (state.fibers.length + 1);
  state.fibers.forEach((f) => { f.pct *= 1 - share / 100; });
  const hue = Math.floor(Math.random() * 360);
  const c = new THREE.Color().setHSL(hue / 360, 0.35, 0.6);
  state.fibers.push({ color: '#' + c.getHexString(), pct: share });
  renderFibers(); schedule();
};

$('saveForm').onsubmit = (e) => {
  e.preventDefault();
  const name = $('saveName').value.trim() || `Yarn ${readSaved().length + 1}`;
  const list = readSaved().filter((s) => s.name !== name);
  list.push({ name, recipe: encode(state) });
  writeSaved(list);
  $('saveName').value = '';
  renderSaved();
};

$('copyLink').onclick = async () => {
  history.replaceState(null, '', '#' + encode(state));
  const b = $('copyLink');
  try { await navigator.clipboard.writeText(location.href); b.textContent = 'Link copied'; }
  catch { b.textContent = 'Copy the address bar'; }
  setTimeout(() => { b.textContent = 'Copy share link'; }, 1800);
};

window.addEventListener('hashchange', () => {
  const s = fromHash(location.hash);
  if (s && encode(s) !== encode(state)) { state = s; renderAll(); schedule(); }
});

// ---------- 3D

const small = window.matchMedia('(max-width: 860px)').matches || (navigator.deviceMemory && navigator.deviceMemory <= 4);
let views = null, yarnMesh, swatch, sweater, ball, colorTex, bumpTex;
const colorCanvas = el('canvas', { width: TW, height: TH });
const bumpCanvas = el('canvas', { width: TW, height: TH });

function init3d() {
  const box = (name) => document.querySelector(`.view[data-view=${name}] .canvas`);
  views = {
    yarn: new View(box('yarn'), { fov: 26, near: 0.5, far: 80, dof: small ? 0 : 0.03 }),
    ball: new View(box('ball'), { fov: 26, near: 0.5, far: 80, shadows: true, dof: small ? 0 : 0.024, contrast: 1.9 }),
    swatch: new View(box('swatch'), { fov: 26, near: 1, far: 300, shadows: true, dof: small ? 0 : 0.028, contrast: 1.3 }),
    sweater: new View(box('sweater'), { fov: 26, near: 10, far: 2000, shadows: true, dof: small ? 0 : 0.02, contrast: 1.7 }),
  };
  const aniso = views.swatch.renderer.capabilities.getMaxAnisotropy();
  const tex = (canvas, srgb) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  colorTex = tex(colorCanvas, true);
  bumpTex = tex(bumpCanvas, false);

  yarnMesh = new THREE.Mesh(new THREE.BufferGeometry(), yarnMaterial());
  yarnMesh.frustumCulled = false;
  views.yarn.scene.add(yarnMesh, yarnGround('#ece7df'));
  views.yarn.setFrame(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(0.25, 0.22, 1), 0.1, 6.6);

  ball = new Ball(views.ball, colorTex, bumpTex, { small });
  swatch = new Swatch(views.swatch, colorTex, bumpTex, { small });
  sweater = new Sweater(views.sweater, colorTex, bumpTex, { tileSize: small ? 1024 : 2048 });

  for (const fig of document.querySelectorAll('.view')) {
    const name = fig.dataset.view;
    fig.querySelector('[data-act=save]').onclick = () => views[name].snapshot(`heather-${name}.png`);
    fig.querySelector('[data-act=expand]').onclick = (e) => {
      const stage = $('stage'), on = !fig.classList.contains('on');
      document.querySelectorAll('.view').forEach((f) => f.classList.remove('on'));
      stage.classList.toggle('solo', on);
      fig.classList.toggle('on', on);
      e.currentTarget.textContent = on ? '⤡' : '⤢';
      e.currentTarget.title = on ? 'Back to all views' : 'Enlarge';
    };
  }
}

// Each view is rebuilt in turn, the strand first, in short slices of work so the
// controls stay responsive. A newer change drops the build in progress.
let run = 0;
function apply() {
  const spec = makeSpec(state), mine = ++run;
  const fig = (name) => document.querySelector(`.view[data-view=${name}]`);
  const meta = (name, text) => { fig(name).querySelector('.meta').textContent = text; };
  const w = spec.weight;
  const strand = `${state.ply === 1 ? 'Singles' : state.ply + '-ply'} ${w.name.toLowerCase()} · about ${w.dia} mm`;
  meta('yarn', strand);
  meta('swatch', `10 × 10 cm · ${w.gauge} sts × ${Math.round(w.gauge * ROW_RATIO)} rows · garter border`);
  meta('ball', 'hand-wound');
  meta('sweater', 'Raglan pullover, laid flat · 2×2 rib');
  history.replaceState(null, '', '#' + encode(state));
  for (const name of Object.keys(views)) fig(name).classList.add('busy');
  const done = (name) => fig(name).classList.remove('busy');

  inSlices((function* () {
    const built = yield* buildYarn(spec, { maxFibers: small ? 2500 : 7000 });
    yarnMesh.geometry.dispose();
    yarnMesh.geometry = built.geometry;
    for (const [k, v] of Object.entries(built.uniforms)) yarnMesh.material.uniforms[k].value = v;
    views.yarn.invalidate();
    meta('yarn', `${strand} · ${built.fibers.toLocaleString('en')} fibers drawn`);
    done('yarn');

    yield* paintYarn(spec, colorCanvas, bumpCanvas);
    colorTex.needsUpdate = bumpTex.needsUpdate = true;
    yield;
    for (const [name, part] of [['ball', ball], ['swatch', swatch], ['sweater', sweater]]) {
      yield* part.update(spec);
      done(name);
      yield;
    }
  })(), () => mine === run).catch((err) => console.error(err));
}

let timer = 0;
function schedule() {
  if (!views) return;
  clearTimeout(timer);
  timer = setTimeout(apply, 60);
}

renderPresets();
renderSaved();
renderAll();
try {
  init3d();
  apply();
} catch (err) {
  console.error(err);
  const box = $('error');
  box.hidden = false;
  box.textContent = 'This preview needs WebGL 2, which is not available in this browser.';
}
