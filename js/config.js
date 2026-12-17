// Shared constants and small helpers.

// dia: nominal yarn diameter in mm. gauge: stockinette stitches per 10 cm.
export const WEIGHTS = [
  { id: 'lace', name: 'Lace', dia: 0.8, gauge: 32 },
  { id: 'fingering', name: 'Fingering', dia: 1.2, gauge: 28 },
  { id: 'sport', name: 'Sport', dia: 1.6, gauge: 24 },
  { id: 'dk', name: 'DK', dia: 2.0, gauge: 22 },
  { id: 'worsted', name: 'Worsted', dia: 2.6, gauge: 18 },
  { id: 'aran', name: 'Aran', dia: 3.2, gauge: 16 },
  { id: 'bulky', name: 'Bulky', dia: 4.5, gauge: 13 },
  { id: 'super', name: 'Super bulky', dia: 7.0, gauge: 9 },
];

export const PLIES = [1, 2, 3, 4, 6, 8];

export const LT = 16;          // length of yarn covered by one texture period, in yarn radii
export const ROW_RATIO = 1.38; // rows per stitch (stockinette)
export const YARN_R = 0.2;    // yarn radius inside the fabric, in stitch widths

export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const smoothstep = (a, b, x) => smooth((x - a) / (b - a));

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Radius of one ply (a) and distance of its centre from the yarn axis (rp),
// for a yarn of outer radius 1.
export function plyGeom(n) {
  if (n === 1) return { a: 1, rp: 0 };
  const s = Math.sin(Math.PI / n);
  const a = 1 / (1 + 1 / s);
  return { a, rp: a / s };
}

// Length of one full turn, in yarn radii.
export function pitches(tau) {
  return { ply: lerp(11, 4.5, tau), single: lerp(14, 5, tau) };
}

// Number of fibers drawn in the close-up and their width in yarn radii.
// A real wool fiber is about 0.03 mm. The count is kept between 5000 and maxF,
// so fibers are drawn a little wider than life in thick yarns.
export function fiberStats(spec, maxF = 7000) {
  const { a } = plyGeom(spec.n);
  const N = Math.round(clamp(0.5 * (spec.weight.dia / 0.03) ** 2, Math.min(5000, maxF), maxF));
  const wf = 2 * a * Math.sqrt((0.56 * spec.n) / N);
  return { N, wf };
}

export function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function rgbToHex(rgb) {
  return '#' + rgb.map((c) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0')).join('');
}

const s2l = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const l2s = (c) => 255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

// Turns the interface state into what the generators need.
export function makeSpec(state) {
  const weight = WEIGHTS.find((w) => w.id === state.weight) || WEIGHTS[4];
  const total = state.fibers.reduce((s, f) => s + f.pct, 0) || 1;
  const colors = state.fibers.filter((f) => f.pct > 0).map((f) => ({ rgb: hexToRgb(f.color), w: f.pct / total }));
  if (!colors.length) colors.push({ rgb: hexToRgb(state.fibers[0].color), w: 1 });
  const cum = [];
  let acc = 0;
  const lin = [0, 0, 0];
  for (const c of colors) {
    acc += c.w; cum.push(acc);
    for (let k = 0; k < 3; k++) lin[k] += s2l(c.rgb[k]) * c.w;
  }
  cum[cum.length - 1] = 1;
  return {
    n: state.ply, tau: state.twist / 100, fuzz: state.fuzz / 100, patch: (state.blend ?? 50) / 100, weight,
    colors, cum, avg: lin.map(l2s),
  };
}

export function pick(cum, u) {
  for (let i = 0; i < cum.length; i++) if (u < cum[i]) return i;
  return cum.length - 1;
}

// Long builds are generators that give the page a turn now and then
// (`if (due()) yield;`), so the controls stay responsive while they run.
let sliceEnd = Infinity;
export const due = () => performance.now() > sliceEnd;
const channel = new MessageChannel();
const turn = () => new Promise((res) => { channel.port1.onmessage = res; channel.port2.postMessage(0); });

// Runs a build in short slices. Stops once alive() says a newer one replaced it;
// resolves to whether it finished.
export async function inSlices(gen, alive = () => true) {
  for (;;) {
    sliceEnd = performance.now() + 8;
    const r = gen.next();
    if (r.done) return true;
    await turn();
    if (!alive()) { gen.return(); return false; }
  }
}

// Runs a build to its end in one go.
export function atOnce(gen) {
  sliceEnd = Infinity;
  let r;
  do r = gen.next(); while (!r.done);
  return r.value;
}
