// Paints the surface of the yarn, unrolled: u runs along the yarn, v around it.
// Every streak is one fiber, coloured by the recipe. Both canvases tile in u and v.
import { LT, pitches, mulberry32, fiberStats, pick, due } from './config.js';

export const TW = 2048;
export const TH = 512;

export function* paintYarn(spec, colorCanvas, bumpCanvas) {
  const rng = mulberry32(7);
  const ctx = colorCanvas.getContext('2d', { willReadFrequently: true });
  const btx = bumpCanvas.getContext('2d', { willReadFrequently: true });
  const { n, tau, fuzz, colors, cum, avg } = spec;
  const patchy = 0.2 + 1.6 * spec.patch;   // 1 at the middle of the Blend control
  const pxU = TW / LT;              // pixels per yarn radius, along
  const pxV = TH / (2 * Math.PI);   // pixels per yarn radius, around

  ctx.globalAlpha = btx.globalAlpha = 1;
  ctx.fillStyle = `rgb(${avg.map((c) => Math.round(c * 0.9)).join(',')})`;
  ctx.fillRect(0, 0, TW, TH);
  btx.fillStyle = '#505050';
  btx.fillRect(0, 0, TW, TH);

  const { wf } = fiberStats(spec);
  const lw = Math.max(1.3, wf * pxV * 1.5);
  ctx.lineCap = btx.lineCap = 'round';
  ctx.lineJoin = btx.lineJoin = 'round';
  ctx.lineWidth = btx.lineWidth = lw;

  // Draws a polyline on both canvases, repeated across the edges so the result tiles.
  const stroke = (pts, style, gray, alpha, bumpOnly = false) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < pts.length; i += 2) {
      if (pts[i] < minX) minX = pts[i];
      if (pts[i] > maxX) maxX = pts[i];
      if (pts[i + 1] < minY) minY = pts[i + 1];
      if (pts[i + 1] > maxY) maxY = pts[i + 1];
    }
    const sx = -Math.floor(minX / TW) * TW, sy = -Math.floor(minY / TH) * TH;
    ctx.strokeStyle = style; ctx.globalAlpha = bumpOnly ? 0 : alpha;
    btx.strokeStyle = gray; btx.globalAlpha = alpha;
    for (let ox = sx - TW; ox <= sx; ox += TW) {
      if (maxX + ox < -lw || minX + ox > TW + lw) continue;
      for (let oy = sy - TH; oy <= sy; oy += TH) {
        if (maxY + oy < -lw || minY + oy > TH + lw) continue;
        ctx.beginPath(); btx.beginPath();
        ctx.moveTo(pts[0] + ox, pts[1] + oy); btx.moveTo(pts[0] + ox, pts[1] + oy);
        for (let i = 2; i < pts.length; i += 2) {
          ctx.lineTo(pts[i] + ox, pts[i + 1] + oy); btx.lineTo(pts[i] + ox, pts[i + 1] + oy);
        }
        ctx.stroke(); btx.stroke();
      }
    }
  };

  // Fibers of one colour cling together in tufts: each patch of the surface leans
  // towards one colour of the recipe. This keeps the heather flecked from a distance.
  const CU = 30, CV = 5, lean = new Uint8Array(CU * CV);
  for (let i = 0; i < lean.length; i++) lean[i] = pick(cum, rng());
  const fiberStyle = (x = -1, y = 0, leanP = 0.58) => {
    let ci = pick(cum, rng());
    if (x >= 0 && rng() < leanP) {
      const cu = Math.floor((x / TW) * CU) % CU, cv = (((Math.floor((y / TH) * CV) % CV) + CV) % CV);
      ci = lean[cv * CU + cu];
    }
    // In the body of the yarn the fibers sit packed between others, which mutes
    // each one towards the blend. Stray fibers on top (x < 0) keep their own colour.
    const c = colors[ci].rgb, k = x >= 0 ? 0.1 : 0;
    const j = 0.9 + 0.2 * rng();
    const ch = (i) => Math.min(255, (c[i] * (1 - k) + avg[i] * k) * j) | 0;
    return [ch(0), ch(1), ch(2)];
  };
  const css = (c, k = 1) => `rgb(${Math.min(255, c[0] * k) | 0},${Math.min(255, c[1] * k) | 0},${Math.min(255, c[2] * k) | 0})`;
  // One fiber. Wool is matte, so the colour stays flat; only the bump map gets a
  // raised middle, which lets the light pick each fiber out without a gloss.
  const fiber = (pts, c, width, alpha) => {
    const g = 90 + rng() * 110;
    ctx.lineWidth = btx.lineWidth = width;
    stroke(pts, css(c), css([g, g, g], 0.75), alpha);
    if (width * 0.5 < 0.6) return;
    btx.lineWidth = width * 0.5;
    stroke(pts, '#000', css([g, g, g], 1.2), alpha, true);
  };

  const { ply: Pp, single: Ps } = pitches(tau);
  let m = 0;
  // A wide pass of fiber bundles first, single fibers over it.
  const passes = [{ every: 14, width: 7, alpha: 0.9, lean: 0.92 }, { every: 1, width: 1, alpha: 0.45, lean: 0.5 }];
  if (n > 1) {
    // Plies show as diagonal bands. A fiber crosses its band from one groove to the other.
    m = Math.max(1, Math.round((n * LT) / Pp));
    const dx = ((LT * n) / m) / (n * 1.3);
    const count = Math.min(45000, Math.round((3 * TW * TH) / (dx * pxU * 0.75 * lw)));
    const SEG = 10;
    const pts = new Float32Array((SEG + 1) * 2);
    for (const pass of passes) for (let f = 0; f < count; f += pass.every) {
      if (due()) yield;
      const j = Math.floor(rng() * n), x0 = rng() * LT;
      const s0 = rng() * 0.3, s1 = 1 - rng() * 0.3;
      for (let k = 0; k <= SEG; k++) {
        const s = s0 + ((s1 - s0) * k) / SEG;
        const x = x0 + s * dx;
        const b = 0.5 + 0.5 * Math.cos(Math.PI * s);
        const q = j + b + (m * x) / LT;
        pts[k * 2] = x * pxU;
        pts[k * 2 + 1] = (q / n) * TH;
      }
      fiber(pts, fiberStyle(pts[SEG], pts[SEG + 1], Math.min(0.97, pass.lean * patchy)), lw * pass.width, pass.alpha);
    }
    // Shade the grooves between plies. Their relief is in the geometry.
    const LUT = 1024, shade = new Float32Array(LUT);
    for (let i = 0; i < LUT; i++) {
      const sn = Math.sin((Math.PI * (i + 0.5)) / LUT);
      shade[i] = 0.7 + 0.3 * Math.pow(sn, 0.45);
    }
    const img = ctx.getImageData(0, 0, TW, TH), d = img.data;
    for (let y = 0; y < TH; y++) {
      if (due()) yield;
      const qy = (n * y) / TH;
      for (let x = 0; x < TW; x++) {
        const q = qy - (m * x) / TW;
        const li = ((q - Math.floor(q)) * LUT) | 0;
        const i = (y * TW + x) * 4, g = shade[li];
        d[i] *= g; d[i + 1] *= g; d[i + 2] *= g;
      }
    }
    ctx.putImageData(img, 0, 0);
  } else {
    // Singles: fibers wind around the yarn in one direction.
    const mf = Math.max(1, Math.round(LT / Ps));
    const count = Math.min(45000, Math.round((3 * TW * TH) / (3.5 * pxU * lw)));
    const pts = new Float32Array(8);
    for (const pass of passes) for (let f = 0; f < count; f += pass.every) {
      if (due()) yield;
      const len = 2 + 3 * rng(), x0 = rng() * LT, v0 = rng();
      for (let k = 0; k < 4; k++) {
        const x = x0 + (len * k) / 3;
        pts[k * 2] = x * pxU;
        pts[k * 2 + 1] = (v0 + (mf * x) / LT) * TH + (k === 1 || k === 2 ? (rng() - 0.5) * 6 : 0);
      }
      fiber(pts, fiberStyle(pts[2], pts[3], Math.min(0.97, pass.lean * patchy)), lw * pass.width, pass.alpha);
    }
  }
  ctx.lineWidth = btx.lineWidth = lw;

  // Loose surface fibers lie over the structure and soften it.
  const loose = Math.round((0.1 + fuzz) * 9000);
  ctx.lineWidth = btx.lineWidth = Math.max(1, lw * 0.55);
  const pts = new Float32Array(10);
  for (let f = 0; f < loose; f++) {
    if (due()) yield;
    const x0 = rng() * TW, y0 = rng() * TH;
    const ang = (rng() - 0.5) * 1.7, len = 0.3 + 1.1 * rng();
    const ex = Math.cos(ang) * len * pxU, ey = Math.sin(ang) * len * pxV;
    const bend = (rng() - 0.5) * 0.9;
    for (let k = 0; k < 5; k++) {
      const s = k / 4, off = Math.sin(Math.PI * s) * bend;
      pts[k * 2] = x0 + ex * s - ey * off;
      pts[k * 2 + 1] = y0 + ey * s + ex * off * (pxV / pxU);
    }
    stroke(pts, css(fiberStyle(), 1.08), '#e0e0e0', 0.35 + 0.35 * rng());
  }
  ctx.globalAlpha = btx.globalAlpha = 1;
}
